import AuthenticationServices
import CryptoKit
import Foundation
import Observation
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

@MainActor
@Observable
public final class AuthMachine {
    public nonisolated enum CreatingAccount: Equatable, Sendable {
        case requestingOptions(userID: String)
        case awaitingPasskey(userID: String, options: RegistrationOptions)
        case submitting(userID: String, credential: PasskeyRegistrationCredential)
    }

    public nonisolated enum LinkingDevice: Equatable, Sendable {
        case enteringCode(code: String)
        case scanning(code: String)
        case readingQRCode(code: String)
        case scannerFailed(code: String, message: String)
        case claiming(code: String)
        case requestingEnrollmentOptions(PairingClaim)
        case awaitingEnrollmentPasskey(PairingClaim, RegistrationOptions)
        case completingEnrollment(PairingClaim, PasskeyRegistrationCredential)
    }

    public nonisolated enum State: Equatable, Sendable {
        case checkingSupport
        case unsupported
        case idle
        case requestingLoginOptions
        case awaitingLoginPasskey(AuthenticationOptions)
        case verifyingLogin(PasskeyAuthenticationCredential)
        case choosingPath
        case creatingAccount(CreatingAccount)
        case linkingDevice(LinkingDevice)
        case authenticated(PasskeyUser)
        case failed(String)
    }

    public nonisolated enum Event: Sendable {
        case appeared
        case supportChecked(Bool)
        case continueRequested
        case createRequested
        case createRequestedWithID(String)
        case linkRequested(code: String?)
        case linkBackRequested
        case loginOptionsReceived(AuthenticationOptions)
        case loginOptionsFailed(String)
        case loginAssertionCompleted(PasskeyAuthenticationCredential)
        case loginAssertionCancelled
        case loginAssertionFailed(String)
        case loginVerified(PasskeyUser)
        case loginVerificationFailed(String)
        case registrationOptionsReceived(userID: String, options: RegistrationOptions)
        case registrationOptionsFailed(String)
        case registrationPasskeyCompleted(
            userID: String,
            credential: PasskeyRegistrationCredential
        )
        case registrationPasskeyFailed(String)
        case registrationVerified(PasskeyUser)
        case registrationVerificationFailed(String)
        case codeChanged(String)
        case codeSubmitted
        case scanRequested
        case scanRetryRequested
        case scannerStarted
        case scanCancelled
        case scannerFailed(String)
        case qrCodeDetected(String)
        case pairingClaimed(PairingClaim)
        case pairingClaimFailed(String)
        case pairingOptionsReceived(PairingClaim, RegistrationOptions)
        case pairingOptionsFailed(String)
        case pairingPasskeyCompleted(
            PairingClaim,
            PasskeyRegistrationCredential
        )
        case pairingPasskeyFailed(String)
        case pairingCompleted(PasskeyUser)
        case pairingCompletionFailed(String)
        case retryRequested
        case userUpdated(PasskeyUser)
        case sessionCleared
    }

    public nonisolated enum Effect: Equatable, Sendable {
        case checkSupport
        case requestLoginOptions
        case authenticate(AuthenticationOptions)
        case verifyLogin(PasskeyAuthenticationCredential)
        case requestRegistrationOptions(userID: String)
        case createRegistrationPasskey(userID: String, RegistrationOptions)
        case submitRegistration(userID: String, PasskeyRegistrationCredential)
        case claimPairing(code: String)
        case requestPairingOptions(PairingClaim)
        case createPairingPasskey(PairingClaim, RegistrationOptions)
        case submitPairing(PairingClaim, PasskeyRegistrationCredential)
    }

    public nonisolated struct Transition: Equatable, Sendable {
        public let state: State
        public let effect: Effect?

        public init(state: State, effect: Effect? = nil) {
            self.state = state
            self.effect = effect
        }
    }

    public nonisolated struct Actors: Sendable {
        public var checkSupport: @MainActor () -> Bool
        public var requestLoginOptions: @MainActor () async throws -> AuthMachine.AuthenticationOptions
        public var authenticate: @MainActor (AuthMachine.AuthenticationOptions) async throws -> AuthMachine.AuthenticationCredential
        public var verifyLogin: @MainActor (AuthMachine.AuthenticationCredential) async throws -> AuthMachine.User
        public var requestRegistrationOptions: @MainActor (String) async throws -> AuthMachine.RegistrationOptions
        public var createPasskey: @MainActor (AuthMachine.RegistrationOptions) async throws -> AuthMachine.RegistrationCredential
        public var submitRegistration: @MainActor (String, AuthMachine.RegistrationCredential) async throws -> AuthMachine.User
        public var claimPairing: @MainActor (String) async throws -> AuthMachine.PairingClaim
        public var requestPairingOptions: @MainActor (AuthMachine.PairingClaim) async throws -> AuthMachine.RegistrationOptions
        public var submitPairing: @MainActor (AuthMachine.PairingClaim, AuthMachine.RegistrationCredential) async throws -> AuthMachine.User

        public init(
            checkSupport: @escaping @MainActor () -> Bool,
            requestLoginOptions: @escaping @MainActor () async throws -> AuthMachine.AuthenticationOptions,
            authenticate: @escaping @MainActor (AuthMachine.AuthenticationOptions) async throws -> AuthMachine.AuthenticationCredential,
            verifyLogin: @escaping @MainActor (AuthMachine.AuthenticationCredential) async throws -> AuthMachine.User,
            requestRegistrationOptions: @escaping @MainActor (String) async throws -> AuthMachine.RegistrationOptions,
            createPasskey: @escaping @MainActor (AuthMachine.RegistrationOptions) async throws -> AuthMachine.RegistrationCredential,
            submitRegistration: @escaping @MainActor (String, AuthMachine.RegistrationCredential) async throws -> AuthMachine.User,
            claimPairing: @escaping @MainActor (String) async throws -> AuthMachine.PairingClaim,
            requestPairingOptions: @escaping @MainActor (AuthMachine.PairingClaim) async throws -> AuthMachine.RegistrationOptions,
            submitPairing: @escaping @MainActor (AuthMachine.PairingClaim, AuthMachine.RegistrationCredential) async throws -> AuthMachine.User
        ) {
            self.checkSupport = checkSupport
            self.requestLoginOptions = requestLoginOptions
            self.authenticate = authenticate
            self.verifyLogin = verifyLogin
            self.requestRegistrationOptions = requestRegistrationOptions
            self.createPasskey = createPasskey
            self.submitRegistration = submitRegistration
            self.claimPairing = claimPairing
            self.requestPairingOptions = requestPairingOptions
            self.submitPairing = submitPairing
        }
    }

    public private(set) var state: State

    private let actors: Actors
    private let idGenerator: () -> String

    public init(
        state: State = .checkingSupport,
        actors: Actors? = nil,
        idGenerator: @escaping () -> String = {
            UUID().uuidString.lowercased()
        }
    ) {
        self.state = state
        self.actors = actors ?? .live()
        self.idGenerator = idGenerator
    }

    public func send(_ event: Event) {
        let resolvedEvent: Event
        if case .createRequested = event {
            resolvedEvent = .createRequestedWithID(idGenerator())
        } else {
            resolvedEvent = event
        }
        let transition = Self.transition(from: state, on: resolvedEvent)
        state = transition.state
        if let effect = transition.effect {
            run(effect)
        }
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        return switch (state, event) {
        case (.checkingSupport, .appeared):
            Transition(state: .checkingSupport, effect: .checkSupport)
        case let (.checkingSupport, .supportChecked(isSupported)):
            Transition(state: isSupported ? .idle : .unsupported)
        case (.idle, .continueRequested),
             (.choosingPath, .continueRequested),
             (.failed, .continueRequested):
            Transition(state: .requestingLoginOptions, effect: .requestLoginOptions)
        case let (.idle, .createRequestedWithID(userID)),
             let (.choosingPath, .createRequestedWithID(userID)),
             let (.failed, .createRequestedWithID(userID)):
            Transition(
                state: .creatingAccount(.requestingOptions(userID: userID)),
                effect: .requestRegistrationOptions(userID: userID)
            )
        case let (.idle, .linkRequested(code)),
             let (.choosingPath, .linkRequested(code)):
            linkTransition(code: code)
        case (.requestingLoginOptions, .loginOptionsReceived(let options)):
            Transition(
                state: .awaitingLoginPasskey(options),
                effect: .authenticate(options)
            )
        case let (.requestingLoginOptions, .loginOptionsFailed(message)):
            Transition(state: .failed(message))
        case let (.awaitingLoginPasskey, .loginAssertionCompleted(credential)):
            Transition(
                state: .verifyingLogin(credential),
                effect: .verifyLogin(credential)
            )
        case (.awaitingLoginPasskey, .loginAssertionCancelled):
            Transition(state: .choosingPath)
        case let (.awaitingLoginPasskey, .loginAssertionFailed(message)):
            Transition(state: .failed(message))
        case let (.verifyingLogin, .loginVerified(user)):
            Transition(state: .authenticated(user))
        case let (.verifyingLogin, .loginVerificationFailed(message)):
            Transition(state: .failed(message))
        case let (.creatingAccount(.requestingOptions(userID)), .registrationOptionsReceived(receivedUserID, options))
            where userID == receivedUserID:
            Transition(
                state: .creatingAccount(
                    .awaitingPasskey(userID: userID, options: options)
                ),
                effect: .createRegistrationPasskey(userID: userID, options)
            )
        case (.creatingAccount(.requestingOptions), .registrationOptionsFailed(let message)):
            Transition(state: .failed(message))
        case let (.creatingAccount(.awaitingPasskey(userID, _)), .registrationPasskeyCompleted(receivedUserID, credential))
            where userID == receivedUserID:
            Transition(
                state: .creatingAccount(
                    .submitting(userID: userID, credential: credential)
                ),
                effect: .submitRegistration(userID: userID, credential)
            )
        case (.creatingAccount(.awaitingPasskey), .registrationPasskeyFailed(let message)):
            Transition(state: .failed(message))
        case (.creatingAccount(.submitting), .registrationVerified(let user)):
            Transition(state: .authenticated(user))
        case let (.creatingAccount(.submitting), .registrationVerificationFailed(message)):
            Transition(state: .failed(message))
        case (.linkingDevice(.enteringCode), .linkBackRequested),
             (.linkingDevice(.scanning), .linkBackRequested),
             (.linkingDevice(.readingQRCode), .linkBackRequested),
             (.linkingDevice(.scannerFailed), .linkBackRequested):
            Transition(state: .choosingPath)
        case let (.linkingDevice(.enteringCode), .codeChanged(code)):
            Transition(state: .linkingDevice(.enteringCode(code: code)))
        case let (.linkingDevice(.enteringCode(code)), .codeSubmitted):
            codeSubmittedTransition(state: state, code: code)
        case let (.linkingDevice(.enteringCode(code)), .scanRequested):
            Transition(state: .linkingDevice(.scanning(code: code)))
        case let (.linkingDevice(.scannerFailed(code, _)), .scanRetryRequested):
            Transition(state: .linkingDevice(.scanning(code: code)))
        case let (.linkingDevice(.scanning(code)), .scannerStarted):
            Transition(state: .linkingDevice(.readingQRCode(code: code)))
        case let (.linkingDevice(.scanning(code)), .scanCancelled),
             let (.linkingDevice(.readingQRCode(code)), .scanCancelled),
             let (.linkingDevice(.scannerFailed(code, _)), .scanCancelled):
            Transition(state: .linkingDevice(.enteringCode(code: code)))
        case let (.linkingDevice(.scanning(code)), .scannerFailed(message)),
             let (.linkingDevice(.readingQRCode(code)), .scannerFailed(message)):
            Transition(
                state: .linkingDevice(
                    .scannerFailed(code: code, message: message)
                )
            )
        case let (.linkingDevice(.readingQRCode), .qrCodeDetected(code)):
            qrCodeDetectedTransition(code: code)
        case let (.linkingDevice(.claiming), .pairingClaimed(claim)):
            Transition(
                state: .linkingDevice(.requestingEnrollmentOptions(claim)),
                effect: .requestPairingOptions(claim)
            )
        case let (.linkingDevice(.claiming), .pairingClaimFailed(message)):
            Transition(state: .failed(message))
        case let (.linkingDevice(.requestingEnrollmentOptions(claim)), .pairingOptionsReceived(receivedClaim, options))
            where claim == receivedClaim:
            Transition(
                state: .linkingDevice(
                    .awaitingEnrollmentPasskey(claim, options)
                ),
                effect: .createPairingPasskey(claim, options)
            )
        case let (.linkingDevice(.requestingEnrollmentOptions), .pairingOptionsFailed(message)):
            Transition(state: .failed(message))
        case let (.linkingDevice(.awaitingEnrollmentPasskey(claim, _)), .pairingPasskeyCompleted(receivedClaim, credential))
            where claim == receivedClaim:
            Transition(
                state: .linkingDevice(
                    .completingEnrollment(claim, credential)
                ),
                effect: .submitPairing(claim, credential)
            )
        case let (.linkingDevice(.awaitingEnrollmentPasskey), .pairingPasskeyFailed(message)):
            Transition(state: .failed(message))
        case let (.linkingDevice(.completingEnrollment), .pairingCompleted(user)):
            Transition(state: .authenticated(user))
        case let (.linkingDevice(.completingEnrollment), .pairingCompletionFailed(message)):
            Transition(state: .failed(message))
        case (.failed, .retryRequested):
            Transition(state: .idle)
        case let (.authenticated, .userUpdated(user)):
            Transition(state: .authenticated(user))
        case (.authenticated, .sessionCleared):
            Transition(state: .idle)
        default:
            Transition(state: state)
        }
    }

    private static func codeSubmittedTransition(
        state: State,
        code: String
    ) -> Transition {
        let normalizedCode = PairingCode.normalize(code)
        guard !normalizedCode.isEmpty else {
            return Transition(state: state)
        }
        return Transition(
            state: .linkingDevice(.claiming(code: normalizedCode)),
            effect: .claimPairing(code: normalizedCode)
        )
    }

    private static func qrCodeDetectedTransition(code: String) -> Transition {
        let normalizedCode = PairingCode.normalize(code)
        return Transition(
            state: .linkingDevice(.claiming(code: normalizedCode)),
            effect: .claimPairing(code: normalizedCode)
        )
    }

    private static func linkTransition(code: String?) -> Transition {
        let normalizedCode = PairingCode.normalize(code ?? "")
        guard !normalizedCode.isEmpty else {
            return Transition(state: .linkingDevice(.enteringCode(code: "")))
        }
        return Transition(
            state: .linkingDevice(.claiming(code: normalizedCode)),
            effect: .claimPairing(code: normalizedCode)
        )
    }

    private func run(_ effect: Effect) {
        Task { [weak self] in
            guard let self else { return }
            switch effect {
            case .checkSupport:
                send(.supportChecked(actors.checkSupport()))
            case .requestLoginOptions:
                do {
                    send(
                        .loginOptionsReceived(
                            try await actors.requestLoginOptions()
                        )
                    )
                } catch {
                    send(.loginOptionsFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            case let .authenticate(options):
                do {
                    send(
                        .loginAssertionCompleted(
                            try await actors.authenticate(options)
                        )
                    )
                } catch PasskeyClientError.cancelled {
                    send(.loginAssertionCancelled)
                } catch {
                    send(.loginAssertionFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            case let .verifyLogin(credential):
                do {
                    send(
                        .loginVerified(
                            try await actors.verifyLogin(credential)
                        )
                    )
                } catch {
                    send(.loginVerificationFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            case let .requestRegistrationOptions(userID):
                do {
                    send(
                        .registrationOptionsReceived(
                            userID: userID,
                            options: try await actors.requestRegistrationOptions(userID)
                        )
                    )
                } catch {
                    send(.registrationOptionsFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            case let .createRegistrationPasskey(userID, options):
                do {
                    send(
                        .registrationPasskeyCompleted(
                            userID: userID,
                            credential: try await actors.createPasskey(options)
                        )
                    )
                } catch {
                    send(.registrationPasskeyFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            case let .submitRegistration(userID, credential):
                do {
                    send(
                        .registrationVerified(
                            try await actors.submitRegistration(userID, credential)
                        )
                    )
                } catch {
                    send(.registrationVerificationFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            case let .claimPairing(code):
                do {
                    send(.pairingClaimed(try await actors.claimPairing(code)))
                } catch {
                    send(.pairingClaimFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            case let .requestPairingOptions(claim):
                do {
                    send(
                        .pairingOptionsReceived(
                            claim,
                            try await actors.requestPairingOptions(claim)
                        )
                    )
                } catch {
                    send(.pairingOptionsFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            case let .createPairingPasskey(claim, options):
                do {
                    send(
                        .pairingPasskeyCompleted(
                            claim,
                            try await actors.createPasskey(options)
                        )
                    )
                } catch {
                    send(.pairingPasskeyFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            case let .submitPairing(claim, credential):
                do {
                    send(
                        .pairingCompleted(
                            try await actors.submitPairing(claim, credential)
                        )
                    )
                } catch {
                    send(.pairingCompletionFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            }
        }
    }

}

extension AuthMachine {
    public nonisolated struct User: Codable, Hashable, Sendable, Identifiable {
        public let id: String
        public let name: String
        public let displayName: String

        public init(id: String, name: String, displayName: String) {
            self.id = id
            self.name = name
            self.displayName = displayName
        }
    }

    public nonisolated struct RegistrationOptions: Hashable, Sendable {
        public let challenge: String
        public let relyingPartyIdentifier: String
        public let userID: String
        public let userName: String
        public let userDisplayName: String

        public init(
            challenge: String,
            relyingPartyIdentifier: String,
            userID: String,
            userName: String,
            userDisplayName: String
        ) {
            self.challenge = challenge
            self.relyingPartyIdentifier = relyingPartyIdentifier
            self.userID = userID
            self.userName = userName
            self.userDisplayName = userDisplayName
        }
    }

    public nonisolated struct AuthenticationOptions: Hashable, Sendable {
        public let challenge: String
        public let relyingPartyIdentifier: String
        public let allowedCredentialIDs: [String]

        public init(
            challenge: String,
            relyingPartyIdentifier: String,
            allowedCredentialIDs: [String]
        ) {
            self.challenge = challenge
            self.relyingPartyIdentifier = relyingPartyIdentifier
            self.allowedCredentialIDs = allowedCredentialIDs
        }
    }

    public nonisolated struct RegistrationCredential: Codable, Hashable, Sendable {
        public nonisolated struct Response: Codable, Hashable, Sendable {
            public let clientDataJSON: String
            public let attestationObject: String
            public let transports: [String]?

            public init(
                clientDataJSON: String,
                attestationObject: String,
                transports: [String]?
            ) {
                self.clientDataJSON = clientDataJSON
                self.attestationObject = attestationObject
                self.transports = transports
            }
        }

        public let id: String
        public let rawId: String
        public let response: Response
        public let type: String
        public let clientExtensionResults: [String: String]
        public let authenticatorAttachment: String?

        public init(
            id: String,
            rawId: String,
            response: Response,
            type: String = "public-key",
            clientExtensionResults: [String: String] = [:],
            authenticatorAttachment: String? = "platform"
        ) {
            self.id = id
            self.rawId = rawId
            self.response = response
            self.type = type
            self.clientExtensionResults = clientExtensionResults
            self.authenticatorAttachment = authenticatorAttachment
        }
    }

    public nonisolated struct AuthenticationCredential: Codable, Hashable, Sendable {
        public nonisolated struct Response: Codable, Hashable, Sendable {
            public let clientDataJSON: String
            public let authenticatorData: String
            public let signature: String
            public let userHandle: String?

            public init(
                clientDataJSON: String,
                authenticatorData: String,
                signature: String,
                userHandle: String?
            ) {
                self.clientDataJSON = clientDataJSON
                self.authenticatorData = authenticatorData
                self.signature = signature
                self.userHandle = userHandle
            }
        }

        public let id: String
        public let rawId: String
        public let response: Response
        public let type: String
        public let clientExtensionResults: [String: String]
        public let authenticatorAttachment: String?

        public init(
            id: String,
            rawId: String,
            response: Response,
            type: String = "public-key",
            clientExtensionResults: [String: String] = [:],
            authenticatorAttachment: String? = "platform"
        ) {
            self.id = id
            self.rawId = rawId
            self.response = response
            self.type = type
            self.clientExtensionResults = clientExtensionResults
            self.authenticatorAttachment = authenticatorAttachment
        }
    }

    public nonisolated struct PairingClaim: Hashable, Sendable {
        public let userID: String
        public let pairingID: String
        public let claimID: String
        public let claimSecret: String
        public let expiresAt: Double

        public init(
            userID: String,
            pairingID: String,
            claimID: String,
            claimSecret: String,
            expiresAt: Double
        ) {
            self.userID = userID
            self.pairingID = pairingID
            self.claimID = claimID
            self.claimSecret = claimSecret
            self.expiresAt = expiresAt
        }
    }

    public nonisolated enum Base64URL {
        public static func encode(_ data: Data) -> String {
            data.base64EncodedString()
                .replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
        }

        public static func decode(_ string: String) -> Data? {
            var base64 = string
                .replacingOccurrences(of: "-", with: "+")
                .replacingOccurrences(of: "_", with: "/")
            let remainder = base64.count % 4
            if remainder > 0 {
                base64 += String(repeating: "=", count: 4 - remainder)
            }
            return Data(base64Encoded: base64)
        }
    }

    public nonisolated enum PairingCode {
        public static func normalize(_ input: String) -> String {
            var code = input.trimmingCharacters(in: .whitespacesAndNewlines)
            if let components = URLComponents(string: code),
               components.scheme != nil,
               let fragment = components.fragment,
               let fragmentCode = URLComponents(
                   string: "?" + fragment
               )?.queryItems?.first(where: { $0.name == "code" })?.value {
                code = fragmentCode
            }
            return code
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .lowercased()
                .split(whereSeparator: \.isWhitespace)
                .joined(separator: " ")
        }

        public static func identifier(for input: String) -> String {
            let normalizedCode = normalize(input)
            let digest = SHA256.hash(
                data: Data("agent-please-pairing-v1:\(normalizedCode)".utf8)
            )
            return Base64URL.encode(Data(digest))
        }
    }
}

public nonisolated enum PasskeyClientError: Error, LocalizedError, Sendable {
    case cancelled
    case invalidOptions
    case invalidCredential
    case presentationUnavailable
    case failed(String)

    public var errorDescription: String? {
        switch self {
        case .cancelled:
            "The passkey request was cancelled or timed out."
        case .invalidOptions:
            "The passkey options were invalid."
        case .invalidCredential:
            "The passkey response was invalid."
        case .presentationUnavailable:
            "There is no active window to present the passkey request."
        case let .failed(message):
            message
        }
    }
}

@MainActor
public protocol PasskeyClient {
    var isSupported: Bool { get }

    func register(options: RegistrationOptions) async throws -> PasskeyRegistrationCredential
    func authenticate(
        options: AuthenticationOptions
    ) async throws -> PasskeyAuthenticationCredential
}

@MainActor
public final class LivePasskeyClient: PasskeyClient {
    private var authorizationController: ASAuthorizationController?
    private var authorizationDelegate: AuthorizationDelegate?

    public init() {}

    public var isSupported: Bool { true }

    public func register(
        options: RegistrationOptions
    ) async throws -> PasskeyRegistrationCredential {
        guard
            let challenge = Base64URL.decode(options.challenge),
            let userID = Base64URL.decode(options.userID)
        else {
            throw PasskeyClientError.invalidOptions
        }
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(
            relyingPartyIdentifier: options.relyingPartyIdentifier
        )
        let request = provider.createCredentialRegistrationRequest(
            challenge: challenge,
            name: options.userName,
            userID: userID
        )
        request.displayName = options.userDisplayName
        request.userVerificationPreference = .required

        return try await perform(request) { credential in
            guard
                let registration = credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration,
                let attestationObject = registration.rawAttestationObject
            else {
                throw PasskeyClientError.invalidCredential
            }
            let credentialID = Base64URL.encode(registration.credentialID)
            return PasskeyRegistrationCredential(
                id: credentialID,
                rawId: credentialID,
                response: .init(
                    clientDataJSON: Base64URL.encode(registration.rawClientDataJSON),
                    attestationObject: Base64URL.encode(attestationObject),
                    transports: ["internal"]
                )
            )
        }
    }

    public func authenticate(
        options: AuthenticationOptions
    ) async throws -> PasskeyAuthenticationCredential {
        guard let challenge = Base64URL.decode(options.challenge) else {
            throw PasskeyClientError.invalidOptions
        }
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(
            relyingPartyIdentifier: options.relyingPartyIdentifier
        )
        let request = provider.createCredentialAssertionRequest(challenge: challenge)
        request.allowedCredentials = options.allowedCredentialIDs.compactMap { credentialID in
            Base64URL.decode(credentialID).map {
                ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0)
            }
        }
        request.userVerificationPreference = .required

        return try await perform(request) { credential in
            guard let assertion = credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion else {
                throw PasskeyClientError.invalidCredential
            }
            let credentialID = Base64URL.encode(assertion.credentialID)
            return PasskeyAuthenticationCredential(
                id: credentialID,
                rawId: credentialID,
                response: .init(
                    clientDataJSON: Base64URL.encode(assertion.rawClientDataJSON),
                    authenticatorData: Base64URL.encode(assertion.rawAuthenticatorData),
                    signature: Base64URL.encode(assertion.signature),
                    userHandle: Base64URL.encode(assertion.userID)
                )
            )
        }
    }

    private func perform<Credential: Sendable>(
        _ request: ASAuthorizationRequest,
        transform: @escaping @MainActor (ASAuthorizationCredential) throws -> Credential
    ) async throws -> Credential {
        #if os(macOS)
        let anchor = NSApplication.shared.keyWindow
            ?? NSApplication.shared.windows.first
            ?? NSWindow()
        #else
        guard let anchor = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene })
            .filter({ $0.activationState == .foregroundActive })
            .compactMap(\.keyWindow)
            .first
        else {
            throw PasskeyClientError.presentationUnavailable
        }
        #endif
        return try await withCheckedThrowingContinuation { continuation in
            let delegate = AuthorizationDelegate(
                anchor: anchor,
                onSuccess: { credential in
                    do {
                        continuation.resume(returning: try transform(credential))
                    } catch {
                        continuation.resume(throwing: error)
                    }
                },
                onError: { error in
                    continuation.resume(throwing: error)
                },
                onFinish: { [weak self] in
                    self?.authorizationController = nil
                    self?.authorizationDelegate = nil
                }
            )
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = delegate
            controller.presentationContextProvider = delegate
            authorizationController = controller
            authorizationDelegate = delegate
            controller.performRequests()
        }
    }
}

@MainActor
private final class AuthorizationDelegate: NSObject,
    ASAuthorizationControllerDelegate,
    ASAuthorizationControllerPresentationContextProviding
{
    private let anchor: ASPresentationAnchor
    private let onSuccess: @MainActor (ASAuthorizationCredential) -> Void
    private let onError: @MainActor (Error) -> Void
    private let onFinish: @MainActor () -> Void

    init(
        anchor: ASPresentationAnchor,
        onSuccess: @escaping @MainActor (ASAuthorizationCredential) -> Void,
        onError: @escaping @MainActor (Error) -> Void,
        onFinish: @escaping @MainActor () -> Void
    ) {
        self.anchor = anchor
        self.onSuccess = onSuccess
        self.onError = onError
        self.onFinish = onFinish
    }

    func presentationAnchor(
        for controller: ASAuthorizationController
    ) -> ASPresentationAnchor {
        anchor
    }

    func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithAuthorization authorization: ASAuthorization
    ) {
        onSuccess(authorization.credential)
        onFinish()
    }

    func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithError error: Error
    ) {
        if let authorizationError = error as? ASAuthorizationError,
           authorizationError.code == .canceled {
            onError(PasskeyClientError.cancelled)
        } else {
            onError(error)
        }
        onFinish()
    }
}

extension AuthMachine.Actors {
    @MainActor
    public static func live(
        transport: any TransitionTransport = TransitionTransportMachine(),
        passkeyClient: any PasskeyClient = LivePasskeyClient()
    ) -> AuthMachine.Actors {
        AuthMachine.Actors(
            checkSupport: {
                passkeyClient.isSupported
            },
            requestLoginOptions: {
                let result = try await transport.perform(
                    .loginOptionsRequested,
                    userID: "anonymous"
                )
                guard case let .loginOptions(options) = result else {
                    throw AgentPleaseAPIError(
                        statusCode: 200,
                        body: String(describing: result),
                        message: "Unexpected login options response."
                    )
                }
                return options
            },
            authenticate: { options in
                try await passkeyClient.authenticate(options: options)
            },
            verifyLogin: { credential in
                guard
                    let userHandle = credential.response.userHandle,
                    let userData = AuthMachine.Base64URL.decode(userHandle),
                    let userID = String(data: userData, encoding: .utf8)
                else {
                    throw AgentPleaseAPIError(
                        statusCode: nil,
                        body: nil,
                        message: "The passkey did not identify a user."
                    )
                }
                let result = try await transport.perform(
                    .loginSubmitted(credential),
                    userID: userID
                )
                guard case let .loginCompleted(user) = result else {
                    throw AgentPleaseAPIError(
                        statusCode: 200,
                        body: String(describing: result),
                        message: "Unexpected login completion response."
                    )
                }
                return user
            },
            requestRegistrationOptions: { userID in
                let result = try await transport.perform(
                    .registrationOptionsRequested,
                    userID: userID
                )
                guard case let .registrationOptions(options) = result else {
                    throw AgentPleaseAPIError(
                        statusCode: 200,
                        body: String(describing: result),
                        message: "Unexpected registration options response."
                    )
                }
                return options
            },
            createPasskey: { options in
                try await passkeyClient.register(options: options)
            },
            submitRegistration: { userID, credential in
                let result = try await transport.perform(
                    .registrationSubmitted(credential),
                    userID: userID
                )
                guard case let .registrationCompleted(user) = result else {
                    throw AgentPleaseAPIError(
                        statusCode: 200,
                        body: String(describing: result),
                        message: "Unexpected registration completion response."
                    )
                }
                return user
            },
            claimPairing: { code in
                let pairingID = AuthMachine.PairingCode.identifier(for: code)
                let result = try await transport.perform(
                    .claim(code: code),
                    pairingID: pairingID
                )
                guard case let .claimed(claim) = result else {
                    throw AgentPleaseAPIError(
                        statusCode: 200,
                        body: String(describing: result),
                        message: "Unexpected pairing claim response."
                    )
                }
                return claim
            },
            requestPairingOptions: { claim in
                let result = try await transport.perform(
                    .pairingRegistrationOptions(claim),
                    userID: claim.userID
                )
                guard case let .pairingRegistrationOptions(options) = result else {
                    throw AgentPleaseAPIError(
                        statusCode: 200,
                        body: String(describing: result),
                        message: "Unexpected pairing registration options response."
                    )
                }
                return options
            },
            submitPairing: { claim, credential in
                let result = try await transport.perform(
                    .pairingRegistrationSubmitted(claim, credential),
                    userID: claim.userID
                )
                guard case let .pairingCompleted(user) = result else {
                    throw AgentPleaseAPIError(
                        statusCode: 200,
                        body: String(describing: result),
                        message: "Unexpected pairing completion response."
                    )
                }
                return user
            }
        )
    }
}