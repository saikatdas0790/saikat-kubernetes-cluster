package com.atmzaiinformationtechnologyltd.agentplease.shared.transport

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.AuthenticationCredential as GeneratedAuthenticationCredential
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.AuthenticationOptions as GeneratedAuthenticationOptions
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveAwsCredentials as GeneratedLiveAwsCredentials
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveAwsWebSocketTransport as GeneratedLiveAwsWebSocketTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveProvider as GeneratedLiveProvider
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveRelayWebSocketTransport as GeneratedLiveRelayWebSocketTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveSessionRequest as GeneratedLiveSessionRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveSessionResponse as GeneratedLiveSessionResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveTransport as GeneratedLiveTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveWebRtcTransport as GeneratedLiveWebRtcTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PasskeyUser as GeneratedPasskeyUser
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationCredential as GeneratedRegistrationCredential
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationOptions as GeneratedRegistrationOptions

typealias PasskeyUser = GeneratedPasskeyUser
typealias RegistrationOptions = GeneratedRegistrationOptions
typealias AuthenticationOptions = GeneratedAuthenticationOptions
typealias RegistrationCredential = GeneratedRegistrationCredential
typealias AuthenticationCredential = GeneratedAuthenticationCredential
typealias LiveProvider = GeneratedLiveProvider
typealias LiveSessionRequest = GeneratedLiveSessionRequest
typealias LiveSessionResponse = GeneratedLiveSessionResponse
typealias LiveTransport = GeneratedLiveTransport
typealias LiveRelayWebSocketTransport = GeneratedLiveRelayWebSocketTransport
typealias LiveAwsWebSocketTransport = GeneratedLiveAwsWebSocketTransport
typealias LiveAwsCredentials = GeneratedLiveAwsCredentials
typealias LiveWebRtcTransport = GeneratedLiveWebRtcTransport

data class PairingClaim(
    val userId: String,
    val pairingId: String,
    val claimId: String,
    val claimSecret: String,
    val expiresAt: Double
)

data class StartedPairing(
    val code: String,
    val pairingId: String,
    val expiresAt: Double
)

enum class PairingStatus(val wireValue: String) {
    Pending("pending"),
    Claimed("claimed"),
    Consumed("consumed"),
    Cancelled("cancelled"),
    Expired("expired"),
    Failed("failed");

    companion object {
        fun fromWireValue(value: String): PairingStatus =
            entries.firstOrNull { it.wireValue == value } ?: Failed
    }
}

sealed interface UserTransition {
    data object RegistrationOptionsRequested : UserTransition
    data class RegistrationSubmitted(
        val credential: RegistrationCredential
    ) : UserTransition
    data object LoginOptionsRequested : UserTransition
    data class LoginSubmitted(
        val credential: AuthenticationCredential
    ) : UserTransition
    data object SessionRead : UserTransition
    data object SessionEnded : UserTransition
    data class AccountProfileUpdate(
        val name: String,
        val displayName: String
    ) : UserTransition
    data object AccountDelete : UserTransition
    data class LiveSessionRequested(
        val request: LiveSessionRequest
    ) : UserTransition
    data object PairingStarted : UserTransition
    data class PairingStatusRequested(val pairingId: String) : UserTransition
    data class PairingCancelled(val pairingId: String) : UserTransition
    data class PairingRegistrationOptionsRequested(
        val claim: PairingClaim
    ) : UserTransition
    data class PairingRegistrationSubmitted(
        val claim: PairingClaim,
        val credential: RegistrationCredential
    ) : UserTransition
}

sealed interface PairingTransition {
    data class Claim(val code: String) : PairingTransition
}

sealed interface UserTransitionResult {
    data class RegistrationOptionsIssued(
        val options: RegistrationOptions
    ) : UserTransitionResult
    data class RegistrationCompleted(
        val user: PasskeyUser
    ) : UserTransitionResult
    data class LoginOptionsIssued(
        val options: AuthenticationOptions
    ) : UserTransitionResult
    data class LoginCompleted(
        val user: PasskeyUser
    ) : UserTransitionResult
    data class SessionRead(
        val user: PasskeyUser
    ) : UserTransitionResult
    data object SessionEnded : UserTransitionResult
    data class AccountProfileUpdated(
        val user: PasskeyUser
    ) : UserTransitionResult
    data object AccountDeleted : UserTransitionResult
    data class LiveSessionCreated(
        val session: LiveSessionResponse
    ) : UserTransitionResult
    data class PairingStarted(
        val pairing: StartedPairing
    ) : UserTransitionResult
    data class PairingStatusReceived(
        val status: PairingStatus
    ) : UserTransitionResult
    data class PairingCancelledReceived(
        val status: PairingStatus
    ) : UserTransitionResult
    data class PairingRegistrationOptionsIssued(
        val options: RegistrationOptions
    ) : UserTransitionResult
    data class PairingCompleted(
        val user: PasskeyUser
    ) : UserTransitionResult
}

sealed interface PairingTransitionResult {
    data class Claimed(val claim: PairingClaim) : PairingTransitionResult
}

typealias TransportActors = TransitionTransportMachine.Actors

class AgentPleaseApiError(
    val statusCode: Int?,
    val body: String?,
    override val message: String
) : Exception(message)