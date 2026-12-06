package com.atmzaiinformationtechnologyltd.agentplease.shared.transport

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.AuthenticationCredential as GeneratedAuthenticationCredential
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.AuthenticationOptions as GeneratedAuthenticationOptions
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PasskeyUser as GeneratedPasskeyUser
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationCredential as GeneratedRegistrationCredential
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationOptions as GeneratedRegistrationOptions

typealias PasskeyUser = GeneratedPasskeyUser
typealias RegistrationOptions = GeneratedRegistrationOptions
typealias AuthenticationOptions = GeneratedAuthenticationOptions
typealias RegistrationCredential = GeneratedRegistrationCredential
typealias AuthenticationCredential = GeneratedAuthenticationCredential

data class PairingClaim(
    val userId: String,
    val pairingId: String,
    val claimId: String,
    val claimSecret: String,
    val expiresAt: Double
)

data class CounterSnapshot(
    val user: PasskeyUser,
    val counter: Int,
    val version: Int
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
    data object CounterRead : UserTransition
    data class CounterIncrement(val commandId: String) : UserTransition
    data object RealtimeTicketRequested : UserTransition
    data object SessionEnded : UserTransition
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
    data class CounterRead(
        val snapshot: CounterSnapshot
    ) : UserTransitionResult
    data class CounterIncremented(
        val snapshot: CounterSnapshot
    ) : UserTransitionResult
    data class RealtimeTicketIssued(
        val ticket: String,
        val userId: String,
        val expiresAt: Double
    ) : UserTransitionResult
    data object SessionEnded : UserTransitionResult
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