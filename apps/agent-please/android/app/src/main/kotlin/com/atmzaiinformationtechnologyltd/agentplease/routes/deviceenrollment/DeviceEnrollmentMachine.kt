package com.atmzaiinformationtechnologyltd.agentplease.routes.deviceenrollment

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PairingStatus
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.StartedPairing
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransitionTransportMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransition
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransitionResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class DeviceEnrollmentMachine(
    val userId: String,
    val origin: String = "https://agentp.lease",
    initialState: State = State.Idle,
    private val actors: Actors,
    private val scope: CoroutineScope
) {
    sealed interface State {
        data object Idle : State
        data object Starting : State
        data class Showing(val pairing: StartedPairing) : State
        data class Cancelling(val pairing: StartedPairing) : State
        data object Consumed : State
        data object Cancelled : State
        data object Expired : State
        data class Failed(val message: String) : State
    }

    sealed interface Event {
        data object StartRequested : Event
        data class PairingStarted(val pairing: StartedPairing) : Event
        data class PairingStartFailed(val message: String) : Event
        data class StatusReceived(val status: PairingStatus) : Event
        data class StatusFailed(val message: String) : Event
        data object CancelRequested : Event
        data object CancelCompleted : Event
        data class CancelFailed(val message: String) : Event
        data object Dismissed : Event
    }

    sealed interface Effect {
        data object Start : Effect
        data class Poll(val pairingId: String) : Effect
        data class PollAfterDelay(val pairingId: String) : Effect
        data class Cancel(val pairingId: String) : Effect
    }

    data class Transition(
        val state: State,
        val effect: Effect? = null
    )

    data class Actors(
        val startPairing: suspend (String) -> StartedPairing,
        val pairingStatus: suspend (String, String) -> PairingStatus,
        val cancelPairing: suspend (String, String) -> PairingStatus
    )

    private val _state = MutableStateFlow(initialState)
    val state: StateFlow<State> = _state.asStateFlow()

    val pairingUrl: String?
        get() {
            val showing = _state.value as? State.Showing ?: return null
            val encodedCode = java.net.URLEncoder.encode(
                showing.pairing.code,
                "UTF-8"
            ).replace("+", "%20")
            return "${origin.trimEnd('/')}/link#code=$encodedCode"
        }

    fun send(event: Event) {
        val transition = transition(_state.value, event)
        _state.value = transition.state
        transition.effect?.let(::run)
    }

    private fun run(effect: Effect) {
        scope.launch {
            when (effect) {
                Effect.Start ->
                    try {
                        send(
                            Event.PairingStarted(
                                actors.startPairing(userId)
                            )
                        )
                    } catch (error: kotlinx.coroutines.CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.PairingStartFailed(
                                error.message ?: error.toString()
                            )
                        )
                    }
                is Effect.Poll ->
                    try {
                        send(
                            Event.StatusReceived(
                                actors.pairingStatus(
                                    userId,
                                    effect.pairingId
                                )
                            )
                        )
                    } catch (error: kotlinx.coroutines.CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.StatusFailed(
                                error.message ?: error.toString()
                            )
                        )
                    }
                is Effect.PollAfterDelay -> {
                    kotlinx.coroutines.delay(2_000)
                    try {
                        send(
                            Event.StatusReceived(
                                actors.pairingStatus(
                                    userId,
                                    effect.pairingId
                                )
                            )
                        )
                    } catch (error: kotlinx.coroutines.CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.StatusFailed(
                                error.message ?: error.toString()
                            )
                        )
                    }
                }
                is Effect.Cancel ->
                    try {
                        val status = actors.cancelPairing(
                            userId,
                            effect.pairingId
                        )
                        if (status == PairingStatus.Cancelled) {
                            send(Event.CancelCompleted)
                        } else {
                            send(
                                Event.CancelFailed(
                                    "The pairing ended with status ${status.wireValue}."
                                )
                            )
                        }
                    } catch (error: kotlinx.coroutines.CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.CancelFailed(
                                error.message ?: error.toString()
                            )
                        )
                    }
            }
        }
    }

    companion object {
        fun transition(from: State, on: Event): Transition =
            when (from) {
                State.Idle -> when (on) {
                    Event.StartRequested ->
                        Transition(State.Starting, Effect.Start)
                    else -> Transition(from)
                }
                State.Starting -> when (on) {
                    is Event.PairingStarted ->
                        Transition(
                            State.Showing(on.pairing),
                            Effect.Poll(on.pairing.pairingId)
                        )
                    is Event.PairingStartFailed ->
                        Transition(State.Failed(on.message))
                    else -> Transition(from)
                }
                is State.Showing -> when (on) {
                    is Event.StatusReceived ->
                        when (on.status) {
                            PairingStatus.Pending, PairingStatus.Claimed ->
                                Transition(
                                    from,
                                    Effect.PollAfterDelay(from.pairing.pairingId)
                                )
                            PairingStatus.Consumed ->
                                Transition(State.Consumed)
                            PairingStatus.Cancelled ->
                                Transition(State.Cancelled)
                            PairingStatus.Expired, PairingStatus.Failed ->
                                Transition(State.Expired)
                        }
                    is Event.StatusFailed ->
                        Transition(State.Failed(on.message))
                    Event.CancelRequested ->
                        Transition(
                            State.Cancelling(from.pairing),
                            Effect.Cancel(from.pairing.pairingId)
                        )
                    else -> Transition(from)
                }
                is State.Cancelling -> when (on) {
                    Event.CancelCompleted -> Transition(State.Cancelled)
                    is Event.CancelFailed ->
                        Transition(State.Failed(on.message))
                    else -> Transition(from)
                }
                State.Consumed -> when (on) {
                    Event.Dismissed -> Transition(State.Idle)
                    else -> Transition(from)
                }
                State.Cancelled -> when (on) {
                    Event.Dismissed -> Transition(State.Idle)
                    else -> Transition(from)
                }
                State.Expired -> when (on) {
                    Event.StartRequested ->
                        Transition(State.Starting, Effect.Start)
                    Event.Dismissed -> Transition(State.Idle)
                    else -> Transition(from)
                }
                is State.Failed -> when (on) {
                    Event.StartRequested ->
                        Transition(State.Starting, Effect.Start)
                    Event.Dismissed -> Transition(State.Idle)
                    else -> Transition(from)
                }
            }
    }
}

fun liveDeviceEnrollmentActors(
    transport: TransportActors
): DeviceEnrollmentMachine.Actors =
    DeviceEnrollmentMachine.Actors(
        startPairing = { userId ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition = UserTransition.PairingStarted,
                        userId = userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.PairingStarted -> result.pairing
                else -> throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected pairing start response."
                )
            }
        },
        pairingStatus = { userId, pairingId ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition =
                            UserTransition.PairingStatusRequested(pairingId),
                        userId = userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.PairingStatusReceived -> result.status
                else -> throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected pairing status response."
                )
            }
        },
        cancelPairing = { userId, pairingId ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition =
                            UserTransition.PairingCancelled(pairingId),
                        userId = userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.PairingCancelledReceived ->
                    result.status
                else -> throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected pairing cancellation response."
                )
            }
        }
    )