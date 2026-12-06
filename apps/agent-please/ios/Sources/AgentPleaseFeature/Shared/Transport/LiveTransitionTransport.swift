import Foundation
import OpenAPIRuntime
import OpenAPIURLSession

public nonisolated final class LiveTransitionTransport: TransitionTransport, @unchecked Sendable {
    private let client: Client

    public init(
        baseURL: URL = URL(string: "https://api.agentp.lease")!,
        session: URLSession = .shared
    ) {
        client = Client(
            serverURL: baseURL,
            transport: URLSessionTransport(
                configuration: .init(session: session)
            )
        )
    }

    public func perform(
        _ transition: UserTransition,
        userID: String
    ) async throws -> UserTransitionResult {
        let response = try await sendUser(
            userRequest(for: transition),
            userID: userID
        )
        return userResult(from: response)
    }

    public func perform(
        _ transition: PairingTransition,
        pairingID: String
    ) async throws -> PairingTransitionResult {
        let response = try await sendPairing(
            pairingRequest(for: transition),
            pairingID: pairingID
        )
        switch response {
        case let .pairing_period_claimed(value):
            return .claimed(
                AuthMachine.PairingClaim(
                    userID: value.payload.userId,
                    pairingID: value.payload.pairingId,
                    claimID: value.payload.claimId,
                    claimSecret: value.payload.claimSecret,
                    expiresAt: value.payload.expiresAt
                )
            )
        }
    }

    private func sendUser(
        _ request: Components.Schemas.UserTransitionRequest,
        userID: String
    ) async throws -> Components.Schemas.UserTransitionResponse {
        let output = try await client.postUserTransition(
            Operations.postUserTransition.Input(
                path: .init(userId: userID),
                body: .json(request)
            )
        )
        switch output {
        case let .ok(response):
            return try response.body.json
        case let .default(statusCode, response):
            throw apiError(statusCode: statusCode, body: try? response.body.json)
        }
    }

    private func sendPairing(
        _ request: Components.Schemas.PairingTransitionRequest,
        pairingID: String
    ) async throws -> Components.Schemas.PairingTransitionResponse {
        let output = try await client.postPairingTransition(
            Operations.postPairingTransition.Input(
                path: .init(pairingId: pairingID),
                body: .json(request)
            )
        )
        switch output {
        case let .ok(response):
            return try response.body.json
        case let .default(statusCode, response):
            throw apiError(statusCode: statusCode, body: try? response.body.json)
        }
    }

    private func userRequest(
        for transition: UserTransition
    ) -> Components.Schemas.UserTransitionRequest {
        switch transition {
        case .registrationOptionsRequested:
            .registration_period_options_period_requested(
                Components.Schemas.RegistrationOptionsRequest(
                    _type: .registration_period_options_period_requested,
                    payload: .init()
                )
            )
        case let .registrationSubmitted(credential):
            .registration_period_submitted(
                Components.Schemas.RegistrationSubmittedRequest(
                    _type: .registration_period_submitted,
                    payload: .init(credential: generated(credential))
                )
            )
        case .loginOptionsRequested:
            .login_period_options_period_requested(
                Components.Schemas.LoginOptionsRequest(
                    _type: .login_period_options_period_requested,
                    payload: .init()
                )
            )
        case let .loginSubmitted(credential):
            .login_period_submitted(
                Components.Schemas.LoginSubmittedRequest(
                    _type: .login_period_submitted,
                    payload: .init(credential: generated(credential))
                )
            )
        case .counterRead:
            .counter_period_read(
                Components.Schemas.CounterReadRequest(
                    _type: .counter_period_read,
                    payload: .init()
                )
            )
        case let .counterIncrement(commandID):
            .counter_period_increment(
                Components.Schemas.CounterIncrementRequest(
                    _type: .counter_period_increment,
                    payload: .init(
                        commandId: commandID.uuidString.lowercased()
                    )
                )
            )
        case .realtimeTicketRequested:
            .realtime_period_ticket_period_requested(
                Components.Schemas.RealtimeTicketRequestedRequest(
                    _type: .realtime_period_ticket_period_requested,
                    payload: .init()
                )
            )
        case .sessionEnded:
            .session_period_ended(
                Components.Schemas.SessionEndedRequest(
                    _type: .session_period_ended,
                    payload: .init()
                )
            )
        case .pairingStarted:
            .pairing_period_started(
                Components.Schemas.PairingStartedRequest(
                    _type: .pairing_period_started,
                    payload: .init()
                )
            )
        case let .pairingStatus(pairingID):
            .pairing_period_status_period_requested(
                Components.Schemas.PairingStatusRequest(
                    _type: .pairing_period_status_period_requested,
                    payload: .init(pairingId: pairingID)
                )
            )
        case let .pairingCancelled(pairingID):
            .pairing_period_cancelled(
                Components.Schemas.PairingCancelledRequest(
                    _type: .pairing_period_cancelled,
                    payload: .init(pairingId: pairingID)
                )
            )
        case let .pairingRegistrationOptions(claim):
            .pairing_period_registration_period_options_period_requested(
                Components.Schemas.PairingRegistrationOptionsRequest(
                    _type: .pairing_period_registration_period_options_period_requested,
                    payload: .init(
                        pairingId: claim.pairingID,
                        claimId: claim.claimID,
                        claimSecret: claim.claimSecret
                    )
                )
            )
        case let .pairingRegistrationSubmitted(claim, credential):
            .pairing_period_registration_period_submitted(
                Components.Schemas.PairingRegistrationSubmittedRequest(
                    _type: .pairing_period_registration_period_submitted,
                    payload: .init(
                        credential: generated(credential),
                        pairingId: claim.pairingID,
                        claimId: claim.claimID,
                        claimSecret: claim.claimSecret
                    )
                )
            )
        }
    }

    private func pairingRequest(
        for transition: PairingTransition
    ) -> Components.Schemas.PairingTransitionRequest {
        switch transition {
        case let .claim(code):
            .pairing_period_claim(
                Components.Schemas.PairingClaimRequest(
                    _type: .pairing_period_claim,
                    payload: .init(code: code)
                )
            )
        }
    }

    private func userResult(
        from response: Components.Schemas.UserTransitionResponse
    ) -> UserTransitionResult {
        switch response {
        case let .registration_period_options_period_issued(value):
            .registrationOptions(registrationOptions(from: value.payload.options))
        case let .registration_period_completed(value):
            .registrationCompleted(user(from: value.payload.user))
        case let .login_period_options_period_issued(value):
            .loginOptions(authenticationOptions(from: value.payload.options))
        case let .login_period_completed(value):
            .loginCompleted(user(from: value.payload.user))
        case let .counter_period_read(value):
            .counterRead(
                CounterMachine.Snapshot(
                    user: user(from: value.payload.user),
                    counter: value.payload.counter,
                    version: value.payload.version
                )
            )
        case let .counter_period_incremented(value):
            .counterIncremented(
                CounterMachine.Snapshot(
                    user: user(from: value.payload.user),
                    counter: value.payload.counter,
                    version: value.payload.version
                )
            )
        case let .realtime_period_ticket_period_issued(value):
            .realtimeTicket(
                ticket: value.payload.ticket,
                userID: value.payload.userId,
                expiresAt: value.payload.expiresAt
            )
        case .session_period_ended:
            .sessionEnded
        case let .pairing_period_started(value):
            .pairingStarted(
                DeviceEnrollmentMachine.StartedPairing(
                    code: value.payload.code,
                    pairingID: value.payload.pairingId,
                    expiresAt: value.payload.expiresAt
                )
            )
        case let .pairing_period_status(value):
            .pairingStatus(
                DeviceEnrollmentMachine.Status(
                    rawValue: value.payload.status.rawValue
                ) ?? .failed
            )
        case let .pairing_period_cancelled(value):
            .pairingCancelled(
                DeviceEnrollmentMachine.Status(
                    rawValue: value.payload.status.rawValue
                ) ?? .failed
            )
        case let .pairing_period_registration_period_options_period_issued(value):
            .pairingRegistrationOptions(
                registrationOptions(from: value.payload.options)
            )
        case let .pairing_period_completed(value):
            .pairingCompleted(user(from: value.payload.user))
        }
    }

    private func apiError(
        statusCode: Int,
        body: Components.Schemas.ErrorResponse?
    ) -> AgentPleaseAPIError {
        let bodyString = body.flatMap { errorResponse in
            (try? JSONEncoder().encode(errorResponse)).flatMap {
                String(data: $0, encoding: .utf8)
            }
        }
        return AgentPleaseAPIError(
            statusCode: statusCode,
            body: bodyString,
            message: body?.payload.error.message
                ?? "Request returned HTTP \(statusCode)"
        )
    }

    private func registrationOptions(
        from options: Components.Schemas.RegistrationOptions
    ) -> AuthMachine.RegistrationOptions {
        AuthMachine.RegistrationOptions(
            challenge: options.challenge,
            relyingPartyIdentifier: options.rp.id ?? "agentp.lease",
            userID: options.user.id,
            userName: options.user.name,
            userDisplayName: options.user.displayName
        )
    }

    private func authenticationOptions(
        from options: Components.Schemas.AuthenticationOptions
    ) -> AuthMachine.AuthenticationOptions {
        AuthMachine.AuthenticationOptions(
            challenge: options.challenge,
            relyingPartyIdentifier: options.rpId ?? "agentp.lease",
            allowedCredentialIDs: options.allowCredentials?.map(\.id) ?? []
        )
    }

    private func user(
        from user: Components.Schemas.PasskeyUser
    ) -> AuthMachine.User {
        AuthMachine.User(
            id: user.id,
            name: user.name,
            displayName: user.displayName
        )
    }

    private func generated(
        _ credential: AuthMachine.RegistrationCredential
    ) -> Components.Schemas.RegistrationCredential {
        Components.Schemas.RegistrationCredential(
            id: credential.id,
            rawId: credential.rawId,
            response: .init(
                clientDataJSON: credential.response.clientDataJSON,
                attestationObject: credential.response.attestationObject,
                transports: credential.response.transports
            ),
            _type: .public_hyphen_key,
            authenticatorAttachment: credential.authenticatorAttachment
        )
    }

    private func generated(
        _ credential: AuthMachine.AuthenticationCredential
    ) -> Components.Schemas.AuthenticationCredential {
        Components.Schemas.AuthenticationCredential(
            id: credential.id,
            rawId: credential.rawId,
            response: .init(
                clientDataJSON: credential.response.clientDataJSON,
                authenticatorData: credential.response.authenticatorData,
                signature: credential.response.signature,
                userHandle: credential.response.userHandle
            ),
            _type: .public_hyphen_key,
            authenticatorAttachment: credential.authenticatorAttachment
        )
    }
}