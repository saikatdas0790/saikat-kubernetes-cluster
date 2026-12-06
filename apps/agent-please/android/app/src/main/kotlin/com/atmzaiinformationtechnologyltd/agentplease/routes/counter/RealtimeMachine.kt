package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransitionTransportMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransition
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransitionResult
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

class RealtimeMachine(
    initialState: State = State.Idle,
    private val transport: TransportActors? = null,
    private val client: OkHttpClient = OkHttpClient(),
    private val baseUrl: String = "https://api.agentp.lease",
    private val scope: CoroutineScope
) {
    sealed interface State {
        data object Idle : State
        data class Connecting(val attempt: Int) : State
        data object Live : State
        data class Retrying(val attempt: Int, val message: String) : State
        data object Stopped : State
    }

    sealed interface Event {
        data object StartRequested : Event
        data object StopRequested : Event
        data object ConnectionOpened : Event
        data object ConnectionClosed : Event
        data class ConnectionFailed(val message: String) : Event
        data class CounterReceived(
            val counter: Int,
            val version: Int
        ) : Event
        data object RetryElapsed : Event
    }

    sealed interface Effect {
        data class Connect(val attempt: Int) : Effect
        data object Disconnect : Effect
        data class ScheduleRetry(val attempt: Int) : Effect
        data class PublishCounter(
            val counter: Int,
            val version: Int
        ) : Effect
        data object NotifyCatchUp : Effect
    }

    data class Transition(
        val state: State,
        val effect: Effect? = null
    )

    sealed interface ConnectionEvent {
        data object Opened : ConnectionEvent
        data class CounterReceived(
            val counter: Int,
            val version: Int
        ) : ConnectionEvent
    }

    data class Connection(
        val events: Flow<ConnectionEvent>,
        val cancel: () -> Unit
    )

    private val _state = MutableStateFlow(initialState)
    val state: StateFlow<State> = _state.asStateFlow()
    var onCounter: ((Int, Int) -> Unit)? = null
    var onCatchUp: (() -> Unit)? = null
    private val json = Json { ignoreUnknownKeys = true }

    private var connection: Connection? = null
    private var connectionJob: Job? = null
    private var retryJob: Job? = null

    fun send(event: Event) {
        val transition = transition(_state.value, event)
        _state.value = transition.state
        transition.effect?.let(::run)
    }

    private fun run(effect: Effect) {
        when (effect) {
            is Effect.Connect -> {
                retryJob?.cancel()
                connectionJob?.cancel()
                connectionJob = scope.launch {
                    try {
                        val activeTransport = transport
                            ?: throw IllegalStateException(
                                "The realtime transport is not available."
                            )
                        val ticket = when (
                            val result = TransitionTransportMachine.perform(
                                TransitionTransportMachine.Request.User(
                                    transition =
                                        UserTransition.RealtimeTicketRequested,
                                    userId = "anonymous"
                                ),
                                activeTransport
                            )
                        ) {
                            is UserTransitionResult.RealtimeTicketIssued ->
                                result
                            else ->
                                throw AgentPleaseApiError(
                                    statusCode = 200,
                                    body = result.toString(),
                                    message =
                                        "Unexpected realtime ticket response."
                                )
                        }
                        val url = baseUrl.toHttpUrl().newBuilder()
                            .addPathSegment("user")
                            .addPathSegment(ticket.userId)
                            .addPathSegment("ws")
                            .addQueryParameter("ticket", ticket.ticket)
                            .build()
                        val socketReference =
                            AtomicReference<WebSocket?>(null)
                        val events = callbackFlow {
                            val listener = object : WebSocketListener() {
                                override fun onOpen(
                                    webSocket: WebSocket,
                                    response: Response
                                ) {
                                    trySend(ConnectionEvent.Opened)
                                }

                                override fun onMessage(
                                    webSocket: WebSocket,
                                    text: String
                                ) {
                                    val message = runCatching {
                                        json.decodeFromString<
                                            RealtimeServerMessage>(text)
                                    }.getOrNull() ?: return
                                    if (message.type != "counter.snapshot" &&
                                        message.type != "counter.updated"
                                    ) {
                                        return
                                    }
                                    if (message.payload.counter < 0) return
                                    if (message.payload.version < 0) return
                                    trySend(
                                        ConnectionEvent.CounterReceived(
                                            message.payload.counter,
                                            message.payload.version
                                        )
                                    )
                                }

                                override fun onClosing(
                                    webSocket: WebSocket,
                                    code: Int,
                                    reason: String
                                ) {
                                    webSocket.close(code, reason)
                                    close()
                                }

                                override fun onClosed(
                                    webSocket: WebSocket,
                                    code: Int,
                                    reason: String
                                ) {
                                    close()
                                }

                                override fun onFailure(
                                    webSocket: WebSocket,
                                    t: Throwable,
                                    response: Response?
                                ) {
                                    close(t)
                                }
                            }
                            val request =
                                Request.Builder().url(url).build()
                            socketReference.set(
                                client.newWebSocket(request, listener)
                            )
                            awaitClose {
                                socketReference.getAndSet(null)?.cancel()
                            }
                        }
                        val established = Connection(
                            events = events,
                            cancel = {
                                socketReference.getAndSet(null)?.cancel()
                            }
                        )
                        connection = established
                        established.events.collect { event ->
                            when (event) {
                                ConnectionEvent.Opened ->
                                    send(Event.ConnectionOpened)
                                is ConnectionEvent.CounterReceived ->
                                    send(
                                        Event.CounterReceived(
                                            event.counter,
                                            event.version
                                        )
                                    )
                            }
                        }
                        send(Event.ConnectionClosed)
                    } catch (error: kotlinx.coroutines.CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.ConnectionFailed(
                                error.message ?: error.toString()
                            )
                        )
                    }
                }
            }
            Effect.Disconnect -> {
                retryJob?.cancel()
                connectionJob?.cancel()
                connectionJob = null
                connection?.cancel()
                connection = null
            }
            is Effect.ScheduleRetry -> {
                retryJob?.cancel()
                retryJob = scope.launch {
                    try {
                        val delaySeconds =
                            minOf(30, 1 shl minOf(effect.attempt, 5))
                        delay(delaySeconds * 1000L)
                        send(Event.RetryElapsed)
                    } catch (error: kotlinx.coroutines.CancellationException) {
                        throw error
                    } catch (_: Throwable) {
                        // ! A cancelled retry must not trigger another connection.
                    }
                }
            }
            is Effect.PublishCounter ->
                onCounter?.invoke(effect.counter, effect.version)
            Effect.NotifyCatchUp -> onCatchUp?.invoke()
        }
    }

    companion object {
        fun transition(from: State, on: Event): Transition =
            when (from) {
                State.Idle, State.Stopped -> when (on) {
                    Event.StartRequested ->
                        Transition(
                            State.Connecting(attempt = 0),
                            Effect.Connect(attempt = 0)
                        )
                    else -> Transition(from)
                }
                is State.Connecting -> when (on) {
                    Event.ConnectionOpened ->
                        if (from.attempt > 0) {
                            Transition(State.Live, Effect.NotifyCatchUp)
                        } else {
                            Transition(State.Live)
                        }
                    is Event.ConnectionFailed ->
                        Transition(
                            State.Retrying(
                                attempt = from.attempt + 1,
                                message = on.message
                            ),
                            Effect.ScheduleRetry(from.attempt + 1)
                        )
                    Event.ConnectionClosed ->
                        Transition(
                            State.Retrying(
                                attempt = from.attempt + 1,
                                message = "The realtime connection closed."
                            ),
                            Effect.ScheduleRetry(from.attempt + 1)
                        )
                    else -> Transition(from)
                }
                State.Live -> when (on) {
                    is Event.CounterReceived ->
                        Transition(
                            from,
                            Effect.PublishCounter(on.counter, on.version)
                        )
                    Event.ConnectionClosed ->
                        Transition(
                            State.Retrying(
                                attempt = 1,
                                message = "The realtime connection closed."
                            ),
                            Effect.ScheduleRetry(1)
                        )
                    is Event.ConnectionFailed ->
                        Transition(
                            State.Retrying(
                                attempt = 1,
                                message = on.message
                            ),
                            Effect.ScheduleRetry(1)
                        )
                    else -> Transition(from)
                }
                is State.Retrying -> when (on) {
                    Event.RetryElapsed ->
                        Transition(
                            State.Connecting(attempt = from.attempt),
                            Effect.Connect(attempt = from.attempt)
                        )
                    else -> Transition(from)
                }
            }.let { transition ->
                if (on is Event.StopRequested && from !is State.Stopped) {
                    Transition(State.Stopped, Effect.Disconnect)
                } else {
                    transition
                }
            }
    }
}

@Serializable
private data class RealtimeServerMessage(
    val type: String,
    val payload: Payload
) {
    @Serializable
    data class Payload(
        val counter: Int,
        val version: Int
    )
}