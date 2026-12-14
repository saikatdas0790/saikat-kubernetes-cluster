package com.atmzaiinformationtechnologyltd.agentplease.routes.settings

import android.content.Context
import android.os.Build
import android.util.Base64
import androidx.credentials.CredentialManager
import androidx.credentials.SignalCurrentUserDetailsRequest
import com.atmzaiinformationtechnologyltd.agentplease.routes.live.ConversationStore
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

        data class ConfirmingDeletion(val user: PasskeyUser) : State

        data class Deleting(val user: PasskeyUser) : State

        data class Deleted(
            val user: PasskeyUser,
            val localCleanupFailed: Boolean
        ) : State
    }

    sealed interface Event {
        data class SaveRequested(
            val accountName: String
        ) : Event

        data class UpdateCompleted(val user: PasskeyUser) : Event

        data class UpdateFailed(val message: String) : Event

        data object ProviderNotified : Event

        data object Dismissed : Event

        data object DeleteRequested : Event

        data object DeleteConfirmed : Event

        data object DeleteCancelled : Event

        data class DeleteCompleted(
            val localCleanupFailed: Boolean
        ) : Event

        data class DeleteFailed(val message: String) : Event
    }

    sealed interface Effect {
        data class Update(
            val accountName: String
        ) : Effect

        data class NotifyProvider(val user: PasskeyUser) : Effect

        data object DeleteAccount : Effect
    }

    data class Transition(
        val state: State,
        val effect: Effect? = null
    )

    data class Actors(
        val updateAccountProfile: suspend (String) -> PasskeyUser,
        val signalAccountMetadata: suspend (PasskeyUser) -> Unit,
        val deleteAccount: suspend () -> Boolean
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
                                    effect.accountName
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
                Effect.DeleteAccount -> {
                    try {
                        send(
                            Event.DeleteCompleted(
                                actors.deleteAccount()
                            )
                        )
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.DeleteFailed(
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
                is State.Editing ->
                    when (on) {
                        is Event.SaveRequested ->
                            saveTransition(from.user, on)
                        Event.DeleteRequested ->
                            Transition(State.ConfirmingDeletion(from.user))
                        else -> Transition(from)
                    }
                is State.Saved ->
                    when (on) {
                        is Event.SaveRequested ->
                            saveTransition(from.user, on)
                        Event.DeleteRequested ->
                            Transition(State.ConfirmingDeletion(from.user))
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
                is State.ConfirmingDeletion ->
                    when (on) {
                        Event.DeleteConfirmed ->
                            Transition(
                                State.Deleting(from.user),
                                Effect.DeleteAccount
                            )
                        Event.DeleteCancelled ->
                            Transition(State.Editing(from.user, null))
                        else -> Transition(from)
                    }
                is State.Deleting ->
                    when (on) {
                        is Event.DeleteCompleted ->
                            Transition(
                                State.Deleted(
                                    from.user,
                                    on.localCleanupFailed
                                )
                            )
                        is Event.DeleteFailed ->
                            Transition(
                                State.Editing(from.user, on.message)
                            )
                        else -> Transition(from)
                    }
                is State.Deleted -> Transition(from)
            }

        private fun saveTransition(
            user: PasskeyUser,
            event: Event.SaveRequested
        ): Transition {
            val accountName = event.accountName.trim()
            return if (accountName.isEmpty() || accountName.length > 200) {
                Transition(
                    State.Editing(
                        user,
                        "The account name must be between 1 and 200 " +
                            "characters."
                    )
                )
            } else {
                Transition(
                    State.Saving(user),
                    Effect.Update(accountName)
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
        updateAccountProfile = { accountName ->
            val result = TransitionTransportMachine.perform(
                TransitionTransportMachine.Request.User(
                    transition = UserTransition.AccountProfileUpdate(
                        name = accountName,
                        displayName = accountName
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
        },
        deleteAccount = {
            val result = TransitionTransportMachine.perform(
                TransitionTransportMachine.Request.User(
                    transition = UserTransition.AccountDelete,
                    userId = userId
                ),
                transport
            )
            if (result !is UserTransitionResult.AccountDeleted) {
                throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected account deletion response."
                )
            }
            var localCleanupFailed = false
            try {
                ConversationStore(
                    context.applicationContext
                ).deleteAllForUser(userId)
            } catch (_: Throwable) {
                localCleanupFailed = true
            }
            localCleanupFailed
        }
    )