import Foundation
import Observation

@MainActor
@Observable
public final class HomeMachine {
    public nonisolated enum State: Equatable, Sendable {
        case signedIn(PasskeyUser)
        case signingOut(PasskeyUser)
        case failed(PasskeyUser, String)
        case signedOut
    }

    public nonisolated enum Event: Sendable {
        case signOutRequested
        case signOutCompleted
        case signOutFailed(String)
        case userUpdated(PasskeyUser)
    }

    public nonisolated enum Effect: Equatable, Sendable {
        case endSession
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
        public var endSession: @MainActor () async throws -> Void

        public init(endSession: @escaping @MainActor () async throws -> Void) {
            self.endSession = endSession
        }
    }

    public private(set) var state: State

    private let actors: Actors
    private var signOutTask: Task<Void, Never>?

    public init(user: PasskeyUser, actors: Actors? = nil) {
        state = .signedIn(user)
        self.actors = actors ?? .live()
    }

    public init(state: State, actors: Actors? = nil) {
        self.state = state
        self.actors = actors ?? .live()
    }

    public func send(_ event: Event) {
        let transition = Self.transition(from: state, on: event)
        state = transition.state
        if let effect = transition.effect {
            run(effect)
        }
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        switch (state, event) {
        case let (.signedIn(user), .signOutRequested),
             let (.failed(user, _), .signOutRequested):
            Transition(state: .signingOut(user), effect: .endSession)
        case (.signingOut, .signOutCompleted):
            Transition(state: .signedOut)
        case let (.signingOut(user), .signOutFailed(message)):
            Transition(state: .failed(user, message))
        case let (.signedIn, .userUpdated(user)):
            Transition(state: .signedIn(user))
        case let (.failed(_, message), .userUpdated(user)):
            Transition(state: .failed(user, message))
        default:
            Transition(state: state)
        }
    }

    private func run(_ effect: Effect) {
        switch effect {
        case .endSession:
            signOutTask?.cancel()
            signOutTask = Task { [weak self] in
                guard let self else { return }
                do {
                    try await actors.endSession()
                    send(.signOutCompleted)
                } catch {
                    send(
                        .signOutFailed(
                            (error as? AgentPleaseAPIError)?.message
                                ?? error.localizedDescription
                        )
                    )
                }
            }
        }
    }
}

extension HomeMachine.Actors {
    @MainActor
    public static func live(
        transport: any TransitionTransport = TransitionTransportMachine()
    ) -> HomeMachine.Actors {
        HomeMachine.Actors {
            let result = try await transport.perform(
                .sessionEnded,
                userID: "anonymous"
            )
            guard case .sessionEnded = result else {
                throw AgentPleaseAPIError(
                    statusCode: 200,
                    body: String(describing: result),
                    message: "Unexpected session end response."
                )
            }
        }
    }
}