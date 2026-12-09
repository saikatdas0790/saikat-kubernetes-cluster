package com.atmzaiinformationtechnologyltd.agentplease.routes.home

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransitionTransportMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransition
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransitionResult
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class HomeMachine(
    private val user: PasskeyUser,
    initialState: State = State.SignedIn(user),
    private val actors: Actors,
    private val scope: CoroutineScope
) {
    sealed interface State {
        data class SignedIn(val user: PasskeyUser) : State
        data class SigningOut(val user: PasskeyUser) : State
        data class Failed(val user: PasskeyUser, val message: String) : State
        data object SignedOut : State
    }

    sealed interface Event {
        data object SignOutRequested : Event
        data object SignOutCompleted : Event
        data class SignOutFailed(val message: String) : Event
    }

    sealed interface Effect {
        data object EndSession : Effect
    }

    data class Transition(
        val state: State,
        val effect: Effect? = null
    )

    data class Actors(
        val endSession: suspend () -> Unit
    )

    private val _state = MutableStateFlow(initialState)
    val state: StateFlow<State> = _state.asStateFlow()

    fun send(event: Event) {
        val transition = transition(_state.value, event)
        _state.value = transition.state
        transition.effect?.let(::run)
    }

    private fun run(effect: Effect) {
        scope.launch {
            when (effect) {
                Effect.EndSession -> {
                    try {
                        actors.endSession()
                        send(Event.SignOutCompleted)
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.SignOutFailed(
                                (error as? AgentPleaseApiError)?.message
                                    ?: error.message
                                    ?: error.toString()
                            )
                        )
                    }
                }
            }
        }
    }

    companion object {
        fun transition(from: State, on: Event): Transition =
            when (from) {
                is State.SignedIn ->
                    when (on) {
                        Event.SignOutRequested ->
                            Transition(
                                State.SigningOut(from.user),
                                Effect.EndSession
                            )
                        else -> Transition(from)
                    }
                is State.Failed ->
                    when (on) {
                        Event.SignOutRequested ->
                            Transition(
                                State.SigningOut(from.user),
                                Effect.EndSession
                            )
                        else -> Transition(from)
                    }
                is State.SigningOut ->
                    when (on) {
                        Event.SignOutCompleted ->
                            Transition(State.SignedOut)
                        is Event.SignOutFailed ->
                            Transition(
                                State.Failed(from.user, on.message)
                            )
                        else -> Transition(from)
                    }
                State.SignedOut -> Transition(from)
            }
    }
}

fun liveHomeActors(
    transport: TransportActors
): HomeMachine.Actors =
    HomeMachine.Actors(
        endSession = {
            val result = TransitionTransportMachine.perform(
                TransitionTransportMachine.Request.User(
                    userId = "anonymous",
                    transition = UserTransition.SessionEnded
                ),
                transport
            )
            if (result !is UserTransitionResult.SessionEnded) {
                throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected session end response."
                )
            }
        }
    )