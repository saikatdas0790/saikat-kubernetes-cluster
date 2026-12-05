package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import com.atmzaiinformationtechnologyltd.agentplease.routes.counter.realtime.RealtimeMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.CounterSnapshot
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class CounterMachine(
    initialState: State = State.Loading,
    private val actors: Actors,
    val realtime: RealtimeMachine,
    private val scope: CoroutineScope
) {
    sealed interface State {
        data object Loading : State
        data class Ready(val snapshot: CounterSnapshot) : State
        data class Incrementing(val snapshot: CounterSnapshot) : State
        data class SigningOut(val snapshot: CounterSnapshot) : State
        data class Failed(
            val snapshot: CounterSnapshot,
            val message: String
        ) : State
        data class LoadFailed(val message: String) : State
        data object SignedOut : State
    }

    sealed interface Event {
        data object Appeared : Event
        data class CounterLoaded(val snapshot: CounterSnapshot) : Event
        data class CounterLoadFailed(val message: String) : Event
        data object IncrementRequested : Event
        data class IncrementCompleted(val snapshot: CounterSnapshot) : Event
        data class IncrementFailed(val message: String) : Event
        data object SignOutRequested : Event
        data object SignOutCompleted : Event
        data class SignOutFailed(val message: String) : Event
        data class RealtimeCounterReceived(val counter: Int) : Event
    }

    sealed interface Effect {
        data object ReadCounter : Effect
        data object IncrementCounter : Effect
        data object EndSession : Effect
        data object StartRealtime : Effect
        data object StopRealtime : Effect
    }

    data class Transition(
        val state: State,
        val effect: Effect? = null
    )

    data class Snapshot(
        val user: PasskeyUser,
        val counter: Int
    )

    data class Actors(
        val readCounter: suspend () -> CounterSnapshot,
        val incrementCounter: suspend () -> CounterSnapshot,
        val endSession: suspend () -> Unit
    )

    private val _state = MutableStateFlow(initialState)
    val state: StateFlow<State> = _state.asStateFlow()

    init {
        realtime.onCounter = { counter ->
            send(Event.RealtimeCounterReceived(counter))
        }
    }

    fun send(event: Event) {
        val transition = transition(_state.value, event)
        _state.value = transition.state
        transition.effect?.let(::run)
    }

    private fun run(effect: Effect) {
        scope.launch {
            when (effect) {
                Effect.ReadCounter ->
                    try {
                        send(Event.CounterLoaded(actors.readCounter()))
                    } catch (error: kotlinx.coroutines.CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.CounterLoadFailed(
                                error.message ?: error.toString()
                            )
                        )
                    }
                Effect.IncrementCounter ->
                    try {
                        send(
                            Event.IncrementCompleted(
                                actors.incrementCounter()
                            )
                        )
                    } catch (error: kotlinx.coroutines.CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.IncrementFailed(
                                error.message ?: error.toString()
                            )
                        )
                    }
                Effect.EndSession ->
                    try {
                        actors.endSession()
                        send(Event.SignOutCompleted)
                    } catch (error: kotlinx.coroutines.CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.SignOutFailed(
                                error.message ?: error.toString()
                            )
                        )
                    }
                Effect.StartRealtime ->
                    realtime.send(RealtimeMachine.Event.StartRequested)
                Effect.StopRealtime ->
                    realtime.send(RealtimeMachine.Event.StopRequested)
            }
        }
    }

    companion object {
        fun transition(from: State, on: Event): Transition =
            when (from) {
                State.Loading -> when (on) {
                    Event.Appeared ->
                        Transition(State.Loading, Effect.ReadCounter)
                    is Event.CounterLoaded ->
                        Transition(
                            State.Ready(on.snapshot),
                            Effect.StartRealtime
                        )
                    is Event.CounterLoadFailed ->
                        Transition(State.LoadFailed(on.message))
                    else -> Transition(from)
                }
                is State.Ready -> when (on) {
                    Event.IncrementRequested ->
                        Transition(
                            State.Incrementing(from.snapshot),
                            Effect.IncrementCounter
                        )
                    Event.SignOutRequested ->
                        Transition(
                            State.SigningOut(from.snapshot),
                            Effect.EndSession
                        )
                    is Event.RealtimeCounterReceived ->
                        Transition(
                            State.Ready(
                                CounterSnapshot(
                                    user = from.snapshot.user,
                                    counter = on.counter
                                )
                            )
                        )
                    else -> Transition(from)
                }
                is State.Incrementing -> when (on) {
                    is Event.IncrementCompleted ->
                        Transition(State.Ready(on.snapshot))
                    is Event.IncrementFailed ->
                        Transition(
                            State.Failed(from.snapshot, on.message)
                        )
                    else -> Transition(from)
                }
                is State.SigningOut -> when (on) {
                    Event.SignOutCompleted ->
                        Transition(State.SignedOut, Effect.StopRealtime)
                    is Event.SignOutFailed ->
                        Transition(
                            State.Failed(from.snapshot, on.message)
                        )
                    else -> Transition(from)
                }
                is State.Failed -> when (on) {
                    Event.IncrementRequested ->
                        Transition(
                            State.Incrementing(from.snapshot),
                            Effect.IncrementCounter
                        )
                    Event.SignOutRequested ->
                        Transition(
                            State.SigningOut(from.snapshot),
                            Effect.EndSession
                        )
                    is Event.RealtimeCounterReceived ->
                        Transition(
                            State.Failed(
                                CounterSnapshot(
                                    user = from.snapshot.user,
                                    counter = on.counter
                                ),
                                from.message
                            )
                        )
                    else -> Transition(from)
                }
                is State.LoadFailed -> when (on) {
                    Event.Appeared ->
                        Transition(State.Loading, Effect.ReadCounter)
                    else -> Transition(from)
                }
                State.SignedOut -> Transition(from)
            }
    }
}