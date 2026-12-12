package com.atmzaiinformationtechnologyltd.agentplease.routes.auth

import android.app.Activity
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AuthenticationCredential
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AuthenticationOptions
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PairingClaim
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PairingTransition
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PairingTransitionResult
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.RegistrationCredential
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.RegistrationOptions
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransitionTransportMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransition
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransitionResult
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.infrastructure.Serializer
import java.net.URI
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class AuthMachine(
    initialState: State = State.CheckingSupport(),
    private val actors: Actors,
    private val scope: CoroutineScope,
    private val idGenerator: () -> String = {
        UUID.randomUUID().toString().lowercase()
    }
) {
    sealed interface State {
        data class CheckingSupport(
            val pendingLinkCode: String? = null
        ) : State
        data object Unsupported : State
        data object Idle : State
        data object RequestingLoginOptions : State
        data class AwaitingLoginPasskey(
            val options: AuthenticationOptions
        ) : State
        data class VerifyingLogin(
            val credential: AuthenticationCredential
        ) : State
        data object ChoosingPath : State
        data class CreatingAccount(
            val state: CreatingAccountState
        ) : State
        data class LinkingDevice(
            val state: LinkingDeviceState
        ) : State
        data class Authenticated(val user: PasskeyUser) : State
        data class Failed(val message: String) : State
    }

    sealed interface CreatingAccountState {
        data class RequestingOptions(val userId: String) : CreatingAccountState
        data class AwaitingPasskey(
            val userId: String,
            val options: RegistrationOptions
        ) : CreatingAccountState
        data class Submitting(
            val userId: String,
            val credential: RegistrationCredential
        ) : CreatingAccountState
    }

    sealed interface LinkingDeviceState {
        data class EnteringCode(val code: String) : LinkingDeviceState
        data class Scanning(val code: String) : LinkingDeviceState
        data class ReadingQrCode(val code: String) : LinkingDeviceState
        data class ScannerFailed(
            val code: String,
            val message: String
        ) : LinkingDeviceState
        data class Claiming(val code: String) : LinkingDeviceState
        data class RequestingEnrollmentOptions(
            val claim: PairingClaim
        ) : LinkingDeviceState
        data class AwaitingEnrollmentPasskey(
            val claim: PairingClaim,
            val options: RegistrationOptions
        ) : LinkingDeviceState
        data class CompletingEnrollment(
            val claim: PairingClaim,
            val credential: RegistrationCredential
        ) : LinkingDeviceState
    }

    sealed interface Event {
        data object Appeared : Event
        data class SupportChecked(val supported: Boolean) : Event
        data object ContinueRequested : Event
        data object CreateRequested : Event
        data class CreateRequestedWithUserId(val userId: String) : Event
        data class LinkRequested(val code: String?) : Event
        data object LinkBackRequested : Event
        data class LoginOptionsReceived(
            val options: AuthenticationOptions
        ) : Event
        data class LoginOptionsFailed(val message: String) : Event
        data class LoginAssertionCompleted(
            val credential: AuthenticationCredential
        ) : Event
        data object LoginAssertionCancelled : Event
        data class LoginAssertionFailed(val message: String) : Event
        data class LoginVerified(val user: PasskeyUser) : Event
        data class LoginVerificationFailed(val message: String) : Event
        data class RegistrationOptionsReceived(
            val userId: String,
            val options: RegistrationOptions
        ) : Event
        data class RegistrationOptionsFailed(val message: String) : Event
        data class RegistrationPasskeyCompleted(
            val userId: String,
            val credential: RegistrationCredential
        ) : Event
        data class RegistrationPasskeyFailed(val message: String) : Event
        data class RegistrationVerified(val user: PasskeyUser) : Event
        data class RegistrationVerificationFailed(val message: String) : Event
        data class CodeChanged(val code: String) : Event
        data object CodeSubmitted : Event
        data object ScanRequested : Event
        data object ScanRetryRequested : Event
        data object ScannerStarted : Event
        data object ScanCancelled : Event
        data class ScannerFailed(val message: String) : Event
        data class QrCodeDetected(val code: String) : Event
        data class PairingClaimed(val claim: PairingClaim) : Event
        data class PairingClaimFailed(val message: String) : Event
        data class PairingOptionsReceived(
            val claim: PairingClaim,
            val options: RegistrationOptions
        ) : Event
        data class PairingOptionsFailed(val message: String) : Event
        data class PairingPasskeyCompleted(
            val claim: PairingClaim,
            val credential: RegistrationCredential
        ) : Event
        data class PairingPasskeyFailed(val message: String) : Event
        data class PairingCompleted(val user: PasskeyUser) : Event
        data class PairingCompletionFailed(val message: String) : Event
        data object RetryRequested : Event
        data class UserUpdated(val user: PasskeyUser) : Event
        data object SessionCleared : Event
    }

    sealed interface Effect {
        data object CheckSupport : Effect
        data object RequestLoginOptions : Effect
        data class Authenticate(val options: AuthenticationOptions) : Effect
        data class VerifyLogin(val credential: AuthenticationCredential) : Effect
        data class RequestRegistrationOptions(val userId: String) : Effect
        data class CreateRegistrationPasskey(
            val userId: String,
            val options: RegistrationOptions
        ) : Effect
        data class SubmitRegistration(
            val userId: String,
            val credential: RegistrationCredential
        ) : Effect
        data class ClaimPairing(val code: String) : Effect
        data class RequestPairingOptions(val claim: PairingClaim) : Effect
        data class CreatePairingPasskey(
            val claim: PairingClaim,
            val options: RegistrationOptions
        ) : Effect
        data class SubmitPairing(
            val claim: PairingClaim,
            val credential: RegistrationCredential
        ) : Effect
    }

    data class Transition(
        val state: State,
        val effect: Effect? = null
    )

    data class Actors(
        val checkSupport: () -> Boolean,
        val requestLoginOptions: suspend () -> AuthenticationOptions,
        val authenticate: suspend (AuthenticationOptions) -> AuthenticationCredential,
        val verifyLogin: suspend (AuthenticationCredential) -> PasskeyUser,
        val requestRegistrationOptions: suspend (String) -> RegistrationOptions,
        val createPasskey: suspend (RegistrationOptions) -> RegistrationCredential,
        val submitRegistration: suspend (
            String,
            RegistrationCredential
        ) -> PasskeyUser,
        val claimPairing: suspend (String) -> PairingClaim,
        val requestPairingOptions: suspend (PairingClaim) -> RegistrationOptions,
        val submitPairing: suspend (
            PairingClaim,
            RegistrationCredential
        ) -> PasskeyUser
    )

    private val _state = MutableStateFlow(initialState)
    val state: StateFlow<State> = _state.asStateFlow()

    fun send(event: Event) {
        val resolvedEvent = if (event is Event.CreateRequested) {
            Event.CreateRequestedWithUserId(idGenerator())
        } else {
            event
        }
        val transition = transition(_state.value, resolvedEvent)
        _state.value = transition.state
        transition.effect?.let(::run)
    }

    private fun run(effect: Effect) {
        scope.launch {
            when (effect) {
                Effect.CheckSupport ->
                    send(Event.SupportChecked(actors.checkSupport()))
                Effect.RequestLoginOptions ->
                    runCatching {
                        send(
                            Event.LoginOptionsReceived(
                                actors.requestLoginOptions()
                            )
                        )
                    }.onFailure {
                        send(
                            Event.LoginOptionsFailed(
                                it.message ?: it.toString()
                            )
                        )
                    }
                is Effect.Authenticate ->
                    runCatching {
                        send(
                            Event.LoginAssertionCompleted(
                                actors.authenticate(effect.options)
                            )
                        )
                    }.onFailure { error ->
                        if (error is PasskeyCeremonyError.Cancelled) {
                            send(Event.LoginAssertionCancelled)
                        } else {
                            send(
                                Event.LoginAssertionFailed(
                                    error.message ?: error.toString()
                                )
                            )
                        }
                    }
                is Effect.VerifyLogin ->
                    runCatching {
                        send(
                            Event.LoginVerified(
                                actors.verifyLogin(effect.credential)
                            )
                        )
                    }.onFailure {
                        send(
                            Event.LoginVerificationFailed(
                                it.message ?: it.toString()
                            )
                        )
                    }
                is Effect.RequestRegistrationOptions ->
                    runCatching {
                        send(
                            Event.RegistrationOptionsReceived(
                                userId = effect.userId,
                                options = actors.requestRegistrationOptions(
                                    effect.userId
                                )
                            )
                        )
                    }.onFailure {
                        send(
                            Event.RegistrationOptionsFailed(
                                it.message ?: it.toString()
                            )
                        )
                    }
                is Effect.CreateRegistrationPasskey ->
                    runCatching {
                        send(
                            Event.RegistrationPasskeyCompleted(
                                userId = effect.userId,
                                credential = actors.createPasskey(effect.options)
                            )
                        )
                    }.onFailure {
                        send(
                            Event.RegistrationPasskeyFailed(
                                it.message ?: it.toString()
                            )
                        )
                    }
                is Effect.SubmitRegistration ->
                    runCatching {
                        send(
                            Event.RegistrationVerified(
                                actors.submitRegistration(
                                    effect.userId,
                                    effect.credential
                                )
                            )
                        )
                    }.onFailure {
                        send(
                            Event.RegistrationVerificationFailed(
                                it.message ?: it.toString()
                            )
                        )
                    }
                is Effect.ClaimPairing ->
                    runCatching {
                        send(
                            Event.PairingClaimed(
                                actors.claimPairing(effect.code)
                            )
                        )
                    }.onFailure {
                        send(
                            Event.PairingClaimFailed(
                                it.message ?: it.toString()
                            )
                        )
                    }
                is Effect.RequestPairingOptions ->
                    runCatching {
                        send(
                            Event.PairingOptionsReceived(
                                claim = effect.claim,
                                options = actors.requestPairingOptions(
                                    effect.claim
                                )
                            )
                        )
                    }.onFailure {
                        send(
                            Event.PairingOptionsFailed(
                                it.message ?: it.toString()
                            )
                        )
                    }
                is Effect.CreatePairingPasskey ->
                    runCatching {
                        send(
                            Event.PairingPasskeyCompleted(
                                claim = effect.claim,
                                credential = actors.createPasskey(effect.options)
                            )
                        )
                    }.onFailure {
                        send(
                            Event.PairingPasskeyFailed(
                                it.message ?: it.toString()
                            )
                        )
                    }
                is Effect.SubmitPairing ->
                    runCatching {
                        send(
                            Event.PairingCompleted(
                                actors.submitPairing(
                                    effect.claim,
                                    effect.credential
                                )
                            )
                        )
                    }.onFailure {
                        send(
                            Event.PairingCompletionFailed(
                                it.message ?: it.toString()
                            )
                        )
                    }
            }
        }
    }

    companion object {
        fun transition(from: State, on: Event): Transition =
            when (from) {
                is State.CheckingSupport -> when (on) {
                    Event.Appeared ->
                        Transition(from, Effect.CheckSupport)
                    is Event.LinkRequested ->
                        Transition(
                            State.CheckingSupport(pendingLinkCode = on.code)
                        )
                    is Event.SupportChecked ->
                        when {
                            !on.supported -> Transition(State.Unsupported)
                            from.pendingLinkCode != null -> {
                                val normalized = PairingCode(
                                    from.pendingLinkCode
                                ).normalized
                                if (normalized.isEmpty()) {
                                    Transition(
                                        State.LinkingDevice(
                                            LinkingDeviceState.EnteringCode(
                                                code = ""
                                            )
                                        )
                                    )
                                } else {
                                    Transition(
                                        State.LinkingDevice(
                                            LinkingDeviceState.Claiming(
                                                normalized
                                            )
                                        ),
                                        Effect.ClaimPairing(normalized)
                                    )
                                }
                            }
                            else -> Transition(State.Idle)
                        }
                    else -> Transition(from)
                }
                State.Unsupported -> Transition(from)
                State.Idle -> when (on) {
                    Event.ContinueRequested ->
                        Transition(
                            State.RequestingLoginOptions,
                            Effect.RequestLoginOptions
                        )
                    is Event.CreateRequestedWithUserId ->
                        Transition(
                            State.CreatingAccount(
                                CreatingAccountState.RequestingOptions(
                                    on.userId
                                )
                            ),
                            Effect.RequestRegistrationOptions(on.userId)
                        )
                    is Event.LinkRequested -> {
                        val normalized =
                            PairingCode(on.code.orEmpty()).normalized
                        if (normalized.isEmpty()) {
                            Transition(
                                State.LinkingDevice(
                                    LinkingDeviceState.EnteringCode(code = "")
                                )
                            )
                        } else {
                            Transition(
                                State.LinkingDevice(
                                    LinkingDeviceState.Claiming(normalized)
                                ),
                                Effect.ClaimPairing(normalized)
                            )
                        }
                    }
                    else -> Transition(from)
                }
                State.RequestingLoginOptions -> when (on) {
                    is Event.LoginOptionsReceived ->
                        Transition(
                            State.AwaitingLoginPasskey(on.options),
                            Effect.Authenticate(on.options)
                        )
                    is Event.LoginOptionsFailed ->
                        Transition(State.Failed(on.message))
                    else -> Transition(from)
                }
                is State.AwaitingLoginPasskey -> when (on) {
                    is Event.LoginAssertionCompleted ->
                        Transition(
                            State.VerifyingLogin(on.credential),
                            Effect.VerifyLogin(on.credential)
                        )
                    Event.LoginAssertionCancelled ->
                        Transition(State.ChoosingPath)
                    is Event.LoginAssertionFailed ->
                        Transition(State.Failed(on.message))
                    else -> Transition(from)
                }
                is State.VerifyingLogin -> when (on) {
                    is Event.LoginVerified ->
                        Transition(State.Authenticated(on.user))
                    is Event.LoginVerificationFailed ->
                        Transition(State.Failed(on.message))
                    else -> Transition(from)
                }
                State.ChoosingPath -> when (on) {
                    Event.ContinueRequested ->
                        Transition(
                            State.RequestingLoginOptions,
                            Effect.RequestLoginOptions
                        )
                    is Event.CreateRequestedWithUserId ->
                        Transition(
                            State.CreatingAccount(
                                CreatingAccountState.RequestingOptions(
                                    on.userId
                                )
                            ),
                            Effect.RequestRegistrationOptions(on.userId)
                        )
                    is Event.LinkRequested -> {
                        val normalized =
                            PairingCode(on.code.orEmpty()).normalized
                        if (normalized.isEmpty()) {
                            Transition(
                                State.LinkingDevice(
                                    LinkingDeviceState.EnteringCode(code = "")
                                )
                            )
                        } else {
                            Transition(
                                State.LinkingDevice(
                                    LinkingDeviceState.Claiming(normalized)
                                ),
                                Effect.ClaimPairing(normalized)
                            )
                        }
                    }
                    else -> Transition(from)
                }
                is State.CreatingAccount ->
                    when (val state = from.state) {
                        is CreatingAccountState.RequestingOptions -> when (on) {
                            is Event.RegistrationOptionsReceived ->
                                if (state.userId == on.userId) {
                                    Transition(
                                        State.CreatingAccount(
                                            CreatingAccountState.AwaitingPasskey(
                                                userId = state.userId,
                                                options = on.options
                                            )
                                        ),
                                        Effect.CreateRegistrationPasskey(
                                            userId = state.userId,
                                            options = on.options
                                        )
                                    )
                                } else {
                                    Transition(from)
                                }
                            is Event.RegistrationOptionsFailed ->
                                Transition(State.Failed(on.message))
                            else -> Transition(from)
                        }
                        is CreatingAccountState.AwaitingPasskey -> when (on) {
                            is Event.RegistrationPasskeyCompleted ->
                                if (state.userId == on.userId) {
                                    Transition(
                                        State.CreatingAccount(
                                            CreatingAccountState.Submitting(
                                                userId = state.userId,
                                                credential = on.credential
                                            )
                                        ),
                                        Effect.SubmitRegistration(
                                            userId = state.userId,
                                            credential = on.credential
                                        )
                                    )
                                } else {
                                    Transition(from)
                                }
                            is Event.RegistrationPasskeyFailed ->
                                Transition(State.Failed(on.message))
                            else -> Transition(from)
                        }
                        is CreatingAccountState.Submitting -> when (on) {
                            is Event.RegistrationVerified ->
                                Transition(State.Authenticated(on.user))
                            is Event.RegistrationVerificationFailed ->
                                Transition(State.Failed(on.message))
                            else -> Transition(from)
                        }
                    }
                is State.LinkingDevice ->
                    when (val state = from.state) {
                        is LinkingDeviceState.EnteringCode -> when (on) {
                            Event.LinkBackRequested ->
                                Transition(State.ChoosingPath)
                            is Event.CodeChanged ->
                                Transition(
                                    State.LinkingDevice(
                                        LinkingDeviceState.EnteringCode(
                                            on.code
                                        )
                                    )
                                )
                            Event.CodeSubmitted -> {
                                val normalized =
                                    PairingCode(state.code).normalized
                                if (normalized.isEmpty()) {
                                    Transition(from)
                                } else {
                                    Transition(
                                        State.LinkingDevice(
                                            LinkingDeviceState.Claiming(
                                                normalized
                                            )
                                        ),
                                        Effect.ClaimPairing(normalized)
                                    )
                                }
                            }
                            Event.ScanRequested ->
                                Transition(
                                    State.LinkingDevice(
                                        LinkingDeviceState.Scanning(state.code)
                                    )
                                )
                            else -> Transition(from)
                        }
                        is LinkingDeviceState.Scanning -> when (on) {
                            Event.LinkBackRequested ->
                                Transition(State.ChoosingPath)
                            Event.ScannerStarted ->
                                Transition(
                                    State.LinkingDevice(
                                        LinkingDeviceState.ReadingQrCode(
                                            state.code
                                        )
                                    )
                                )
                            Event.ScanCancelled ->
                                Transition(
                                    State.LinkingDevice(
                                        LinkingDeviceState.EnteringCode(
                                            state.code
                                        )
                                    )
                                )
                            is Event.ScannerFailed ->
                                Transition(
                                    State.LinkingDevice(
                                        LinkingDeviceState.ScannerFailed(
                                            code = state.code,
                                            message = on.message
                                        )
                                    )
                                )
                            else -> Transition(from)
                        }
                        is LinkingDeviceState.ReadingQrCode -> when (on) {
                            Event.LinkBackRequested ->
                                Transition(State.ChoosingPath)
                            Event.ScanCancelled ->
                                Transition(
                                    State.LinkingDevice(
                                        LinkingDeviceState.EnteringCode(
                                            state.code
                                        )
                                    )
                                )
                            is Event.ScannerFailed ->
                                Transition(
                                    State.LinkingDevice(
                                        LinkingDeviceState.ScannerFailed(
                                            code = state.code,
                                            message = on.message
                                        )
                                    )
                                )
                            is Event.QrCodeDetected -> {
                                val normalized =
                                    PairingCode(on.code).normalized
                                Transition(
                                    State.LinkingDevice(
                                        LinkingDeviceState.Claiming(normalized)
                                    ),
                                    Effect.ClaimPairing(normalized)
                                )
                            }
                            else -> Transition(from)
                        }
                        is LinkingDeviceState.ScannerFailed -> when (on) {
                            Event.LinkBackRequested ->
                                Transition(State.ChoosingPath)
                            Event.ScanRetryRequested ->
                                Transition(
                                    State.LinkingDevice(
                                        LinkingDeviceState.Scanning(state.code)
                                    )
                                )
                            Event.ScanCancelled ->
                                Transition(
                                    State.LinkingDevice(
                                        LinkingDeviceState.EnteringCode(
                                            state.code
                                        )
                                    )
                                )
                            else -> Transition(from)
                        }
                        is LinkingDeviceState.Claiming -> when (on) {
                            is Event.PairingClaimed ->
                                Transition(
                                    State.LinkingDevice(
                                        LinkingDeviceState.RequestingEnrollmentOptions(
                                            on.claim
                                        )
                                    ),
                                    Effect.RequestPairingOptions(on.claim)
                                )
                            is Event.PairingClaimFailed ->
                                Transition(State.Failed(on.message))
                            else -> Transition(from)
                        }
                        is LinkingDeviceState.RequestingEnrollmentOptions ->
                            when (on) {
                                is Event.PairingOptionsReceived ->
                                    if (state.claim == on.claim) {
                                        Transition(
                                            State.LinkingDevice(
                                                LinkingDeviceState.AwaitingEnrollmentPasskey(
                                                    claim = state.claim,
                                                    options = on.options
                                                )
                                            ),
                                            Effect.CreatePairingPasskey(
                                                claim = state.claim,
                                                options = on.options
                                            )
                                        )
                                    } else {
                                        Transition(from)
                                    }
                                is Event.PairingOptionsFailed ->
                                    Transition(State.Failed(on.message))
                                else -> Transition(from)
                            }
                        is LinkingDeviceState.AwaitingEnrollmentPasskey ->
                            when (on) {
                                is Event.PairingPasskeyCompleted ->
                                    if (state.claim == on.claim) {
                                        Transition(
                                            State.LinkingDevice(
                                                LinkingDeviceState.CompletingEnrollment(
                                                    claim = state.claim,
                                                    credential = on.credential
                                                )
                                            ),
                                            Effect.SubmitPairing(
                                                claim = state.claim,
                                                credential = on.credential
                                            )
                                        )
                                    } else {
                                        Transition(from)
                                    }
                                is Event.PairingPasskeyFailed ->
                                    Transition(State.Failed(on.message))
                                else -> Transition(from)
                            }
                        is LinkingDeviceState.CompletingEnrollment ->
                            when (on) {
                                is Event.PairingCompleted ->
                                    Transition(State.Authenticated(on.user))
                                is Event.PairingCompletionFailed ->
                                    Transition(State.Failed(on.message))
                                else -> Transition(from)
                            }
                    }
                is State.Authenticated -> when (on) {
                    is Event.UserUpdated ->
                        Transition(State.Authenticated(on.user))
                    Event.SessionCleared -> Transition(State.Idle)
                    else -> Transition(from)
                }
                is State.Failed -> when (on) {
                    Event.ContinueRequested ->
                        Transition(
                            State.RequestingLoginOptions,
                            Effect.RequestLoginOptions
                        )
                    is Event.CreateRequestedWithUserId ->
                        Transition(
                            State.CreatingAccount(
                                CreatingAccountState.RequestingOptions(
                                    on.userId
                                )
                            ),
                            Effect.RequestRegistrationOptions(on.userId)
                        )
                    Event.RetryRequested -> Transition(State.Idle)
                    else -> Transition(from)
                }
            }

        }
}

@JvmInline
value class PairingCode(val raw: String) {
    val normalized: String
        get() {
            var code = raw.trim()
            val uri = runCatching { URI(code) }.getOrNull()
            if (uri?.scheme != null) {
                val fragmentCode = uri.rawFragment
                    ?.split("&")
                    ?.firstOrNull { it.substringBefore("=") == "code" }
                    ?.substringAfter("=", "")
                    ?.let { URLDecoder.decode(it, "UTF-8") }
                if (fragmentCode != null) {
                    code = fragmentCode
                }
            }
            return code
                .trim()
                .lowercase()
                .split(Regex("\\s+"))
                .filter { it.isNotEmpty() }
                .joinToString(" ")
        }

    val identifier: String
        get() {
            val digest = MessageDigest.getInstance("SHA-256").digest(
                "agent-please-pairing-v1:$normalized".toByteArray(
                    Charsets.UTF_8
                )
            )
            return Base64.getUrlEncoder()
                .withoutPadding()
                .encodeToString(digest)
        }
}

sealed class PasskeyCeremonyError(message: String) : Exception(message) {
    data object Cancelled :
        PasskeyCeremonyError("The passkey request was cancelled or timed out.")
    data object InvalidCredential :
        PasskeyCeremonyError("The passkey response was invalid.")
    data class Failed(val reason: String) : PasskeyCeremonyError(reason)
}

fun liveAuthActors(
    transport: TransportActors,
    activityProvider: () -> Activity
): AuthMachine.Actors =
    AuthMachine.Actors(
        checkSupport = {
            runCatching {
                CredentialManager.create(activityProvider())
                true
            }.getOrDefault(false)
        },
        requestLoginOptions = {
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition = UserTransition.LoginOptionsRequested,
                        userId = "anonymous"
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.LoginOptionsIssued -> result.options
                else -> throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected login options response."
                )
            }
        },
        authenticate = { options ->
            val activity = activityProvider()
            val request = GetCredentialRequest(
                credentialOptions = listOf(
                    GetPublicKeyCredentialOption(
                        requestJson = Serializer.gson.toJson(options)
                    )
                )
            )
            val response = try {
                CredentialManager.create(activity)
                    .getCredential(activity, request)
            } catch (_: GetCredentialCancellationException) {
                throw PasskeyCeremonyError.Cancelled
            } catch (_: NoCredentialException) {
                throw PasskeyCeremonyError.Failed(
                    "No passkey is available on this device."
                )
            } catch (error: GetCredentialException) {
                throw PasskeyCeremonyError.Failed(
                    error.message ?: "The passkey request failed."
                )
            }
            val credential = response.credential as? PublicKeyCredential
                ?: throw PasskeyCeremonyError.InvalidCredential
            runCatching {
                Serializer.gson.fromJson(
                    credential.authenticationResponseJson,
                    AuthenticationCredential::class.java
                )
            }.getOrElse { throw PasskeyCeremonyError.InvalidCredential }
        },
        verifyLogin = { credential ->
            val userHandle = credential.response.userHandle
                ?: throw IllegalArgumentException(
                    "The passkey did not identify a user."
                )
            val userId = String(
                Base64.getUrlDecoder().decode(userHandle),
                Charsets.UTF_8
            )
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition = UserTransition.LoginSubmitted(credential),
                        userId = userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.LoginCompleted -> result.user
                else -> throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected login completion response."
                )
            }
        },
        requestRegistrationOptions = { userId ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition = UserTransition.RegistrationOptionsRequested,
                        userId = userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.RegistrationOptionsIssued ->
                    result.options
                else ->
                    throw AgentPleaseApiError(
                        statusCode = 200,
                        body = result.toString(),
                        message = "Unexpected registration options response."
                    )
            }
        },
        createPasskey = { options ->
            val activity = activityProvider()
            val request = CreatePublicKeyCredentialRequest(
                requestJson = Serializer.gson.toJson(options)
            )
            val response = try {
                CredentialManager.create(activity)
                    .createCredential(activity, request)
            } catch (_: CreateCredentialCancellationException) {
                throw PasskeyCeremonyError.Cancelled
            } catch (error: CreateCredentialException) {
                throw PasskeyCeremonyError.Failed(
                    error.message ?: "The passkey could not be created."
                )
            }
            val registration = response as? CreatePublicKeyCredentialResponse
                ?: throw PasskeyCeremonyError.InvalidCredential
            runCatching {
                Serializer.gson.fromJson(
                    registration.registrationResponseJson,
                    RegistrationCredential::class.java
                )
            }.getOrElse { throw PasskeyCeremonyError.InvalidCredential }
        },
        submitRegistration = { userId, credential ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition = UserTransition.RegistrationSubmitted(
                            credential
                        ),
                        userId = userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.RegistrationCompleted -> result.user
                else ->
                    throw AgentPleaseApiError(
                        statusCode = 200,
                        body = result.toString(),
                        message = "Unexpected registration completion response."
                    )
            }
        },
        claimPairing = { code ->
            val pairingId = PairingCode(code).identifier
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.Pairing(
                        transition = PairingTransition.Claim(code),
                        pairingId = pairingId
                    ),
                    transport
                )
            ) {
                is PairingTransitionResult.Claimed -> result.claim
            }
        },
        requestPairingOptions = { claim ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition =
                            UserTransition.PairingRegistrationOptionsRequested(
                                claim
                            ),
                        userId = claim.userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.PairingRegistrationOptionsIssued ->
                    result.options
                else ->
                    throw AgentPleaseApiError(
                        statusCode = 200,
                        body = result.toString(),
                        message =
                            "Unexpected pairing registration options response."
                    )
            }
        },
        submitPairing = { claim, credential ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition =
                            UserTransition.PairingRegistrationSubmitted(
                                claim = claim,
                                credential = credential
                            ),
                        userId = claim.userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.PairingCompleted -> result.user
                else ->
                    throw AgentPleaseApiError(
                        statusCode = 200,
                        body = result.toString(),
                        message = "Unexpected pairing completion response."
                    )
            }
        }
    )