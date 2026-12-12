package com.atmzaiinformationtechnologyltd.agentplease.routes.settings

import android.content.Context
import android.os.Build
import android.util.Base64
import androidx.credentials.CredentialManager
import androidx.credentials.SignalCurrentUserDetailsRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransitionTransportMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransition
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransitionResult
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject

class AccountSettingsMachine(
    private val user: PasskeyUser,
    initialState: State = State.Editing(user, null),
    private val actors: Actors,
    private val scope: CoroutineScope
) {
    sealed interface State {
        data class Editing(
            val user: PasskeyUser,
            val errorMessage: String?
        ) : State

        data class Saving(val user: PasskeyUser) : State

        data class NotifyingProvider(val user: PasskeyUser) : State

        data class Saved(val user: PasskeyUser) : State
    }

    sealed interface Event {
        data class SaveRequested(
            val name: String,
            val displayName: String
        ) : Event

        data class UpdateCompleted(val user: PasskeyUser) : Event

        data class UpdateFailed(val message: String) : Event

        data object ProviderNotified : Event

        data object Dismissed : Event
    }

    sealed interface Effect {
        data class Update(
            val name: String,
            val displayName: String
        ) : Effect

        data class NotifyProvider(val user: PasskeyUser) : Effect
    }

    data class Transition(
        val state: State,
        val effect: Effect? = null
    )

    data class Actors(
        val updateAccountProfile: suspend (
            String,
            String
        ) -> PasskeyUser,
        val signalAccountMetadata: suspend (PasskeyUser) -> Unit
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
                is Effect.Update -> {
                    try {
                        send(
                            Event.UpdateCompleted(
                                actors.updateAccountProfile(
                                    effect.name,
                                    effect.displayName
                                )
                            )
                        )
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.UpdateFailed(
                                (error as? AgentPleaseApiError)?.message
                                    ?: error.message
                                    ?: error.toString()
                            )
                        )
                    }
                }
                is Effect.NotifyProvider -> {
                    actors.signalAccountMetadata(effect.user)
                    send(Event.ProviderNotified)
                }
            }
        }
    }

    companion object {
        fun transition(from: State, on: Event): Transition =
            when (from) {
                is State.Editing ->
                    when (on) {
                        is Event.SaveRequested ->
                            saveTransition(from.user, on)
                        else -> Transition(from)
                    }
                is State.Saved ->
                    when (on) {
                        is Event.SaveRequested ->
                            saveTransition(from.user, on)
                        Event.Dismissed ->
                            Transition(State.Editing(from.user, null))
                        else -> Transition(from)
                    }
                is State.Saving ->
                    when (on) {
                        is Event.UpdateCompleted ->
                            Transition(
                                State.NotifyingProvider(on.user),
                                Effect.NotifyProvider(on.user)
                            )
                        is Event.UpdateFailed ->
                            Transition(
                                State.Editing(from.user, on.message)
                            )
                        else -> Transition(from)
                    }
                is State.NotifyingProvider ->
                    when (on) {
                        Event.ProviderNotified ->
                            Transition(State.Saved(from.user))
                        else -> Transition(from)
                    }
            }

        private fun saveTransition(
            user: PasskeyUser,
            event: Event.SaveRequested
        ): Transition {
            val name = event.name.trim()
            val displayName = event.displayName.trim()
            return if (
                name.isEmpty() ||
                name.length > 200 ||
                displayName.isEmpty() ||
                displayName.length > 200
            ) {
                Transition(
                    State.Editing(
                        user,
                        "The account name and display name must each be " +
                            "between 1 and 200 characters."
                    )
                )
            } else {
                Transition(
                    State.Saving(user),
                    Effect.Update(name, displayName)
                )
            }
        }
    }
}

fun liveAccountSettingsActors(
    context: Context,
    transport: TransportActors,
    userId: String
): AccountSettingsMachine.Actors =
    AccountSettingsMachine.Actors(
        updateAccountProfile = { name, displayName ->
            val result = TransitionTransportMachine.perform(
                TransitionTransportMachine.Request.User(
                    transition = UserTransition.AccountProfileUpdate(
                        name = name,
                        displayName = displayName
                    ),
                    userId = userId
                ),
                transport
            )
            if (result !is UserTransitionResult.AccountProfileUpdated) {
                throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected account update response."
                )
            }
            result.user
        },
        signalAccountMetadata = { user ->
            if (Build.VERSION.SDK_INT >= 35) {
                try {
                    val userIdBytes = user.id.toByteArray(Charsets.UTF_8)
                    val userHandle = Base64.encodeToString(
                        userIdBytes,
                        Base64.URL_SAFE or
                            Base64.NO_WRAP or
                            Base64.NO_PADDING
                    )
                    val request = SignalCurrentUserDetailsRequest(
                        JSONObject()
                            .put("rpId", "agentp.lease")
                            .put("userId", userHandle)
                            .put("name", user.name)
                            .put("displayName", user.displayName)
                            .toString()
                    )
                    CredentialManager
                        .create(context.applicationContext)
                        .signalCredentialState(request)
                } catch (_: Throwable) {
                    // Provider metadata updates are best-effort.
                }
            }
        }
    )