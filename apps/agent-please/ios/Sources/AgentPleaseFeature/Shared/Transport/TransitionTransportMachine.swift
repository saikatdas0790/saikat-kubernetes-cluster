import Foundation
import OpenAPIRuntime
import OpenAPIURLSession

public typealias PasskeyUser = AuthMachine.User
public typealias RegistrationOptions = AuthMachine.RegistrationOptions
public typealias AuthenticationOptions = AuthMachine.AuthenticationOptions
public typealias PasskeyRegistrationCredential = AuthMachine.RegistrationCredential
public typealias PasskeyAuthenticationCredential = AuthMachine.AuthenticationCredential
public typealias PairingClaim = AuthMachine.PairingClaim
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
    case sessionRead
    case sessionEnded
    case accountProfileUpdate(name: String, displayName: String)
    case accountDelete
    case liveSessionRequested(
        LiveConversationMachine.SessionRequest,
        sdpOffer: String?
    )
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
    case sessionRead(AuthMachine.User)
    case sessionEnded
    case accountProfileUpdated(AuthMachine.User)
    case accountDeleted
    case liveSessionCreated(LiveConversationMachine.Session)
    case liveSessionFailed(LiveConversationMachine.TransportFailure)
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

public nonisolated struct TransitionTransportMachine: TransitionTransport {
    enum State: Sendable {
        case idle
        case sendingUser(UserTransition)
        case sendingPairing
        case userSucceeded(UserTransitionResult)
        case pairingSucceeded(PairingTransitionResult)
        case failed(any Error)
    }

    enum Event: Sendable {
        case userRequested(UserTransition, userID: String)
        case pairingRequested(PairingTransition, pairingID: String)
        case userResponded(Operations.postUserTransition.Output)
        case pairingResponded(Operations.postPairingTransition.Output)
        case requestFailed(any Error)
    }

    enum Effect: Sendable {
        case sendUser(Operations.postUserTransition.Input)
        case sendPairing(Operations.postPairingTransition.Input)
    }

    struct Transition: Sendable {
        let state: State
        var effect: Effect? = nil
    }

    static func transition(
        from state: State,
        on event: Event
    ) -> Transition {
        do {
            switch (state, event) {
            case let (.idle, .userRequested(request, userID)):
                return Transition(
                    state: .sendingUser(request),
                    effect: .sendUser(.init(
                        path: .init(userId: userID),
                        body: .json(try userRequest(for: request))
                    ))
                )
            case let (.idle, .pairingRequested(.claim(code), pairingID)):
                return Transition(
                    state: .sendingPairing,
                    effect: .sendPairing(.init(
                        path: .init(pairingId: pairingID),
                        body: .json(.pairing_period_claim(.init(
                            _type: .pairing_period_claim,
                            payload: .init(code: code)
                        )))
                    ))
                )
            case let (.sendingUser(request), .userResponded(.ok(response))):
                return Transition(state: .userSucceeded(
                    try userResult(from: response.body.json, request: request)
                ))
            case let (.sendingPairing, .pairingResponded(.ok(response))):
                switch try response.body.json {
                case let .pairing_period_claimed(value):
                    return Transition(state: .pairingSucceeded(.claimed(.init(
                        userID: value.payload.userId,
                        pairingID: value.payload.pairingId,
                        claimID: value.payload.claimId,
                        claimSecret: value.payload.claimSecret,
                        expiresAt: value.payload.expiresAt
                    ))))
                }
            case let (.sendingUser, .userResponded(.default(statusCode, response))):
                return Transition(state: .failed(
                    apiError(statusCode: statusCode, body: try? response.body.json)
                ))
            case let (.sendingPairing, .pairingResponded(.default(statusCode, response))):
                return Transition(state: .failed(
                    apiError(statusCode: statusCode, body: try? response.body.json)
                ))
            case let (.sendingUser, .requestFailed(error)),
                 let (.sendingPairing, .requestFailed(error)):
                return Transition(state: .failed(error))
            default:
                return Transition(state: state)
            }
        } catch {
            return Transition(state: .failed(error))
        }
    }

    private let client: Client

    public init(
        baseURL: URL? = nil,
        session: URLSession = .shared
    ) {
        let resolvedBaseURL: URL
        #if DEBUG
        if let baseURL {
            resolvedBaseURL = baseURL
        } else if let value = ProcessInfo.processInfo.environment[
            "AGENT_PLEASE_API_BASE_URL"
        ],
            let environmentURL = URL(string: value)
        {
            resolvedBaseURL = environmentURL
        } else {
            resolvedBaseURL = URL(string: "https://api.agentp.lease")!
        }
        #else
        resolvedBaseURL = baseURL
            ?? URL(string: "https://api.agentp.lease")!
        #endif
        client = Client(
            serverURL: resolvedBaseURL,
            transport: URLSessionTransport(
                configuration: .init(session: session)
            )
        )
    }

    public func perform(
        _ transition: UserTransition,
        userID: String
    ) async throws -> UserTransitionResult {
        switch await run(.userRequested(transition, userID: userID)) {
        case let .userSucceeded(result): return result
        case let .failed(error): throw error
        default: preconditionFailure("User request did not reach a user terminal state.")
        }
    }

    public func perform(
        _ transition: PairingTransition,
        pairingID: String
    ) async throws -> PairingTransitionResult {
        switch await run(.pairingRequested(transition, pairingID: pairingID)) {
        case let .pairingSucceeded(result): return result
        case let .failed(error): throw error
        default: preconditionFailure("Pairing request did not reach a pairing terminal state.")
        }
    }

    private func run(_ request: Event) async -> State {
        var step = Self.transition(from: .idle, on: request)
        while let effect = step.effect {
            let completion: Event
            do {
                switch effect {
                case let .sendUser(input):
                    completion = .userResponded(try await client.postUserTransition(input))
                case let .sendPairing(input):
                    completion = .pairingResponded(try await client.postPairingTransition(input))
                }
            } catch {
                completion = .requestFailed(error)
            }
            step = Self.transition(from: step.state, on: completion)
        }
        return step.state
    }

    private static func userRequest(
        for transition: UserTransition
    ) throws -> Components.Schemas.UserTransitionRequest {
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
        case .sessionRead:
            .session_period_read(
                Components.Schemas.SessionReadRequest(
                    _type: .session_period_read,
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
        case let .accountProfileUpdate(name, displayName):
            .account_period_profile_period_update(
                Components.Schemas.AccountProfileUpdateRequest(
                    _type: .account_period_profile_period_update,
                    payload: .init(
                        name: name,
                        displayName: displayName
                    )
                )
            )
        case .accountDelete:
            .account_period_delete(
                Components.Schemas.AccountDeleteRequest(
                    _type: .account_period_delete,
                    payload: .init()
                )
            )
        case let .liveSessionRequested(request, sdpOffer):
            .live_period_session_period_requested(
                Components.Schemas.LiveSessionRequestedRequest(
                    _type: .live_period_session_period_requested,
                    payload: .init(
                        sdpOffer: sdpOffer,
                        excludedProviders: try request.excludedProviders.map {
                            provider in
                            guard let generated =
                                Components.Schemas.LiveProvider(
                                    rawValue: provider.rawValue
                                )
                            else {
                                throw AgentPleaseAPIError(
                                    statusCode: nil,
                                    body: provider.rawValue,
                                    message: "Unknown live provider: \(provider.rawValue)."
                                )
                            }
                            return generated
                        },
                        context: request.context,
                        requiresVideo: request.requiresVideo
                    )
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

    private static func userResult(
        from response: Components.Schemas.UserTransitionResponse,
        request: UserTransition
    ) throws -> UserTransitionResult {
        switch response {
        case let .registration_period_options_period_issued(value):
            .registrationOptions(registrationOptions(from: value.payload.options))
        case let .registration_period_completed(value):
            .registrationCompleted(user(from: value.payload.user))
        case let .login_period_options_period_issued(value):
            .loginOptions(.init(
                challenge: value.payload.options.challenge,
                relyingPartyIdentifier: value.payload.options.rpId ?? "agentp.lease",
                allowedCredentialIDs: value.payload.options.allowCredentials?.map(\.id) ?? []
            ))
        case let .login_period_completed(value):
            .loginCompleted(user(from: value.payload.user))
        case let .session_period_read(value):
            .sessionRead(user(from: value.payload.user))
        case .session_period_ended:
            .sessionEnded
        case let .account_period_profile_period_updated(value):
            .accountProfileUpdated(user(from: value.payload.user))
        case .account_period_deleted:
            .accountDeleted
        case let .live_period_session_period_created(value):
            .liveSessionCreated(try liveSession(from: value.payload, request: request))
        case let .live_period_session_period_failed(value):
            .liveSessionFailed(.init(
                code: value.payload.error.code,
                message: value.payload.error.message,
                retryable: value.payload.error.retryable
            ))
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
        case .thinking_period_session_period_created,
             .thinking_period_session_period_failed:
            throw AgentPleaseAPIError(
                statusCode: 200,
                body: nil,
                message: "Thinking sessions are not supported by this client yet."
            )
        case .vision_period_session_period_created,
             .vision_period_session_period_failed:
            throw AgentPleaseAPIError(
                statusCode: 200,
                body: nil,
                message: "Vision sessions are not supported by this client yet."
            )
        case .decision_period_created,
             .decision_period_failed:
            throw AgentPleaseAPIError(
                statusCode: 200,
                body: nil,
                message: "Decision requests are not supported by this client yet."
            )
        }
    }

    private static func apiError(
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

    private static func liveSession(
        from response: Components.Schemas.LiveSessionResponse,
        request: UserTransition
    ) throws -> LiveConversationMachine.Session {
        guard let provider = LiveConversationMachine.Provider(
            rawValue: response.provider.rawValue
        ) else {
            throw AgentPleaseAPIError(
                statusCode: 200,
                body: response.provider.rawValue,
                message: "The server selected an unknown live provider: \(response.provider.rawValue)."
            )
        }
        let transport: LiveConversationMachine.Transport
        switch response.transport {
        case let .relay_period_websocket(value):
            guard let url = URL(string: value.url) else {
                throw AgentPleaseAPIError(
                    statusCode: 200,
                    body: value.url,
                    message: "The live relay URL is invalid."
                )
            }
            transport = .relayWebSocket(url)
        case let .aws_period_websocket(value):
            transport = .awsWebSocket(
                region: value.region,
                modelID: value.modelId,
                credentials: LiveConversationMachine.AWSCredentials(
                    accessKeyID: value.credentials.accessKeyId,
                    secretAccessKey: value.credentials.secretAccessKey,
                    sessionToken: value.credentials.sessionToken,
                    expiresAt: value.credentials.expiresAt
                ),
                systemInstructions: value.systemInstructions
            )
        case let .webrtc(value):
            transport = .webRTC(sdpAnswer: value.sdpAnswer)
        }
        let excludedProviders = if case let .liveSessionRequested(sessionRequest, _) = request {
            sessionRequest.excludedProviders
        } else {
            [LiveConversationMachine.Provider]()
        }
        return LiveConversationMachine.Session(
            id: response.sessionId,
            provider: provider,
            transport: transport,
            excludedProviders: excludedProviders
        )
    }

    private static func registrationOptions(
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

    private static func user(
        from user: Components.Schemas.PasskeyUser
    ) -> AuthMachine.User {
        AuthMachine.User(
            id: user.id,
            name: user.name,
            displayName: user.displayName
        )
    }

    private static func generated(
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

    private static func generated(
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