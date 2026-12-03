import Foundation
import Observation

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
                    send(.loginOptionsFailed(errorMessage(error)))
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
                    send(.loginAssertionFailed(errorMessage(error)))
                }
            case let .verifyLogin(credential):
                do {
                    send(
                        .loginVerified(
                            try await actors.verifyLogin(credential)
                        )
                    )
                } catch {
                    send(.loginVerificationFailed(errorMessage(error)))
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
                    send(.registrationOptionsFailed(errorMessage(error)))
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
                    send(.registrationPasskeyFailed(errorMessage(error)))
                }
            case let .submitRegistration(userID, credential):
                do {
                    send(
                        .registrationVerified(
                            try await actors.submitRegistration(userID, credential)
                        )
                    )
                } catch {
                    send(.registrationVerificationFailed(errorMessage(error)))
                }
            case let .claimPairing(code):
                do {
                    send(.pairingClaimed(try await actors.claimPairing(code)))
                } catch {
                    send(.pairingClaimFailed(errorMessage(error)))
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
                    send(.pairingOptionsFailed(errorMessage(error)))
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
                    send(.pairingPasskeyFailed(errorMessage(error)))
                }
            case let .submitPairing(claim, credential):
                do {
                    send(
                        .pairingCompleted(
                            try await actors.submitPairing(claim, credential)
                        )
                    )
                } catch {
                    send(.pairingCompletionFailed(errorMessage(error)))
                }
            }
        }
    }

    private func errorMessage(_ error: Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}