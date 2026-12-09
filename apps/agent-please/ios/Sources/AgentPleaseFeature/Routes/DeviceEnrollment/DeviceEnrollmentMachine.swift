import Foundation
import Observation

@MainActor
@Observable
public final class DeviceEnrollmentMachine {
    public nonisolated enum State: Equatable, Sendable {
        case idle
        case starting
        case showing(StartedPairing)
        case cancelling(StartedPairing)
        case consumed
        case cancelled
        case expired
        case failed(String)
    }

    public nonisolated enum Event: Sendable {
        case startRequested
        case pairingStarted(StartedPairing)
        case pairingStartFailed(String)
        case statusReceived(PairingStatus)
        case statusFailed(String)
        case cancelRequested
        case cancelCompleted
        case cancelFailed(String)
        case dismissed
    }

    public nonisolated enum Effect: Equatable, Sendable {
        case start
        case poll(pairingID: String, delay: Duration?)
        case cancel(pairingID: String)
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
        public var startPairing: @MainActor (String) async throws -> DeviceEnrollmentMachine.StartedPairing
        public var pairingStatus: @MainActor (String, String) async throws -> DeviceEnrollmentMachine.Status
        public var cancelPairing: @MainActor (String, String) async throws -> DeviceEnrollmentMachine.Status

        public init(
            startPairing: @escaping @MainActor (String) async throws -> DeviceEnrollmentMachine.StartedPairing,
            pairingStatus: @escaping @MainActor (String, String) async throws -> DeviceEnrollmentMachine.Status,
            cancelPairing: @escaping @MainActor (String, String) async throws -> DeviceEnrollmentMachine.Status
        ) {
            self.startPairing = startPairing
            self.pairingStatus = pairingStatus
            self.cancelPairing = cancelPairing
        }
    }

    public let userID: String
    public let origin: URL
    public private(set) var state: State

    private let actors: Actors

    public init(
        userID: String,
        origin: URL = URL(string: "https://agentp.lease")!,
        state: State = .idle,
        actors: Actors? = nil
    ) {
        self.userID = userID
        self.origin = origin
        self.state = state
        self.actors = actors ?? .live()
    }

    public var pairingURL: URL? {
        guard case let .showing(pairing) = state else {
            return nil
        }
        var components = URLComponents(
            url: origin.appending(path: "link"),
            resolvingAgainstBaseURL: false
        )
        components?.fragment = "code=\(pairing.code)"
        return components?.url
    }

    public func send(_ event: Event) {
        let transition = Self.transition(from: state, on: event)
        state = transition.state
        if let effect = transition.effect {
            run(effect)
        }
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        return switch (state, event) {
        case (.idle, .startRequested),
             (.expired, .startRequested),
             (.failed, .startRequested):
            Transition(state: .starting, effect: .start)
        case let (.starting, .pairingStarted(pairing)):
            Transition(
                state: .showing(pairing),
                effect: .poll(pairingID: pairing.pairingID, delay: nil)
            )
        case let (.starting, .pairingStartFailed(message)):
            Transition(state: .failed(message))
        case let (.showing(pairing), .statusReceived(status)):
            switch status {
            case .pending, .claimed:
                Transition(
                    state: state,
                    effect: .poll(pairingID: pairing.pairingID, delay: .seconds(2))
                )
            case .consumed:
                Transition(state: .consumed)
            case .cancelled:
                Transition(state: .cancelled)
            case .expired, .failed:
                Transition(state: .expired)
            }
        case let (.showing, .statusFailed(message)):
            Transition(state: .failed(message))
        case let (.showing(pairing), .cancelRequested):
            Transition(
                state: .cancelling(pairing),
                effect: .cancel(pairingID: pairing.pairingID)
            )
        case (.cancelling, .cancelCompleted):
            Transition(state: .cancelled)
        case let (.cancelling, .cancelFailed(message)):
            Transition(state: .failed(message))
        case (.consumed, .dismissed),
             (.cancelled, .dismissed),
             (.expired, .dismissed),
             (.failed, .dismissed):
            Transition(state: .idle)
        default:
            Transition(state: state)
        }
    }

    private func run(_ effect: Effect) {
        Task { [weak self] in
            guard let self else { return }
            switch effect {
            case .start:
                do {
                    send(
                        .pairingStarted(
                            try await actors.startPairing(userID)
                        )
                    )
                } catch {
                    send(.pairingStartFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            case let .poll(pairingID, delay):
                if let delay {
                    try? await Task.sleep(for: delay)
                }
                guard !Task.isCancelled else { return }
                do {
                    send(
                        .statusReceived(
                            try await actors.pairingStatus(userID, pairingID)
                        )
                    )
                } catch {
                    send(.statusFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            case let .cancel(pairingID):
                do {
                    _ = try await actors.cancelPairing(userID, pairingID)
                    send(.cancelCompleted)
                } catch {
                    send(.cancelFailed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription))
                }
            }
        }
    }

}

extension DeviceEnrollmentMachine {
    public nonisolated struct StartedPairing: Hashable, Sendable {
        public let code: String
        public let pairingID: String
        public let expiresAt: Double

        public init(code: String, pairingID: String, expiresAt: Double) {
            self.code = code
            self.pairingID = pairingID
            self.expiresAt = expiresAt
        }
    }

    public nonisolated enum Status: String, Sendable {
        case pending
        case claimed
        case consumed
        case cancelled
        case expired
        case failed
    }
}

extension DeviceEnrollmentMachine.Actors {
    @MainActor
    public static func live(
        transport: any TransitionTransport = TransitionTransportMachine()
    ) -> DeviceEnrollmentMachine.Actors {
        DeviceEnrollmentMachine.Actors(
            startPairing: { userID in
                let result = try await transport.perform(
                    .pairingStarted,
                    userID: userID
                )
                guard case let .pairingStarted(pairing) = result else {
                    throw AgentPleaseAPIError(
                        statusCode: 200,
                        body: String(describing: result),
                        message: "Unexpected pairing start response."
                    )
                }
                return pairing
            },
            pairingStatus: { userID, pairingID in
                let result = try await transport.perform(
                    .pairingStatus(pairingID: pairingID),
                    userID: userID
                )
                guard case let .pairingStatus(status) = result else {
                    throw AgentPleaseAPIError(
                        statusCode: 200,
                        body: String(describing: result),
                        message: "Unexpected pairing status response."
                    )
                }
                return status
            },
            cancelPairing: { userID, pairingID in
                let result = try await transport.perform(
                    .pairingCancelled(pairingID: pairingID),
                    userID: userID
                )
                guard case let .pairingCancelled(status) = result else {
                    throw AgentPleaseAPIError(
                        statusCode: 200,
                        body: String(describing: result),
                        message: "Unexpected pairing cancellation response."
                    )
                }
                return status
            }
        )
    }
}