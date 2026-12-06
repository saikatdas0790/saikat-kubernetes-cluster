import Foundation

public typealias PasskeyUser = AuthMachine.User
public typealias RegistrationOptions = AuthMachine.RegistrationOptions
public typealias AuthenticationOptions = AuthMachine.AuthenticationOptions
public typealias PasskeyRegistrationCredential = AuthMachine.RegistrationCredential
public typealias PasskeyAuthenticationCredential = AuthMachine.AuthenticationCredential
public typealias PairingClaim = AuthMachine.PairingClaim
public typealias CounterSnapshot = CounterMachine.Snapshot
public typealias StartedPairing = DeviceEnrollmentMachine.StartedPairing
public typealias PairingStatus = DeviceEnrollmentMachine.Status
public typealias Base64URL = AuthMachine.Base64URL
public typealias PairingCode = AuthMachine.PairingCode

public nonisolated struct AgentPleaseAPIError: Error, LocalizedError, Sendable {
    public let statusCode: Int?
    public let body: String?
    public let message: String

    public init(statusCode: Int?, body: String?, message: String) {
        self.statusCode = statusCode
        self.body = body
        self.message = message
    }

    public var errorDescription: String? { message }
}

public nonisolated enum UserTransition: Sendable {
    case registrationOptionsRequested
    case registrationSubmitted(AuthMachine.RegistrationCredential)
    case loginOptionsRequested
    case loginSubmitted(AuthMachine.AuthenticationCredential)
    case counterRead
    case counterIncrement(commandID: UUID)
    case realtimeTicketRequested
    case sessionEnded
    case pairingStarted
    case pairingStatus(pairingID: String)
    case pairingCancelled(pairingID: String)
    case pairingRegistrationOptions(AuthMachine.PairingClaim)
    case pairingRegistrationSubmitted(
        AuthMachine.PairingClaim,
        AuthMachine.RegistrationCredential
    )
}

public nonisolated enum PairingTransition: Sendable {
    case claim(code: String)
}

public nonisolated enum UserTransitionResult: Sendable {
    case registrationOptions(AuthMachine.RegistrationOptions)
    case registrationCompleted(AuthMachine.User)
    case loginOptions(AuthMachine.AuthenticationOptions)
    case loginCompleted(AuthMachine.User)
    case counterRead(CounterMachine.Snapshot)
    case counterIncremented(CounterMachine.Snapshot)
    case realtimeTicket(ticket: String, userID: String, expiresAt: Double)
    case sessionEnded
    case pairingStarted(DeviceEnrollmentMachine.StartedPairing)
    case pairingStatus(DeviceEnrollmentMachine.Status)
    case pairingCancelled(DeviceEnrollmentMachine.Status)
    case pairingRegistrationOptions(AuthMachine.RegistrationOptions)
    case pairingCompleted(AuthMachine.User)
}

public nonisolated enum PairingTransitionResult: Sendable {
    case claimed(AuthMachine.PairingClaim)
}

public nonisolated protocol TransitionTransport: Sendable {
    func perform(
        _ transition: UserTransition,
        userID: String
    ) async throws -> UserTransitionResult

    func perform(
        _ transition: PairingTransition,
        pairingID: String
    ) async throws -> PairingTransitionResult
}

func unexpectedResult(
    _ operation: String,
    _ result: Any
) -> AgentPleaseAPIError {
    AgentPleaseAPIError(
        statusCode: 200,
        body: String(describing: result),
        message: "Unexpected \(operation) response."
    )
}