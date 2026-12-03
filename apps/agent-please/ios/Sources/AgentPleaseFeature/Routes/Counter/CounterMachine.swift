import Foundation
import Observation

@MainActor
@Observable
public final class CounterMachine {
    public nonisolated enum State: Equatable, Sendable {
        case loading
        case ready(CounterSnapshot)
        case incrementing(CounterSnapshot)
        case signingOut(CounterSnapshot)
        case failed(CounterSnapshot, String)
        case loadFailed(String)
        case signedOut
    }

    public nonisolated enum Event: Sendable {
        case appeared
        case counterLoaded(CounterSnapshot)
        case counterLoadFailed(String)
        case incrementRequested
        case incrementCompleted(CounterSnapshot)
        case incrementFailed(String)
        case signOutRequested
        case signOutCompleted
        case signOutFailed(String)
    }

    public nonisolated enum Effect: Equatable, Sendable {
        case readCounter
        case incrementCounter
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
        public var readCounter: @MainActor () async throws -> CounterMachine.Snapshot
        public var incrementCounter: @MainActor () async throws -> CounterMachine.Snapshot
        public var endSession: @MainActor () async throws -> Void

        public init(
            readCounter: @escaping @MainActor () async throws -> CounterMachine.Snapshot,
            incrementCounter: @escaping @MainActor () async throws -> CounterMachine.Snapshot,
            endSession: @escaping @MainActor () async throws -> Void
        ) {
            self.readCounter = readCounter
            self.incrementCounter = incrementCounter
            self.endSession = endSession
        }
    }

    public private(set) var state: State

    private let actors: Actors

    public init(
        state: State = .loading,
        actors: Actors? = nil
    ) {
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
        return switch (state, event) {
        case (.loading, .appeared), (.loadFailed, .appeared):
            Transition(state: .loading, effect: .readCounter)
        case let (.loading, .counterLoaded(snapshot)):
            Transition(state: .ready(snapshot))
        case let (.loading, .counterLoadFailed(message)):
            Transition(state: .loadFailed(message))
        case (.ready, .incrementRequested),
             (.failed, .incrementRequested):
            incrementTransition(from: state)
        case let (.incrementing, .incrementCompleted(snapshot)):
            Transition(state: .ready(snapshot))
        case let (.incrementing(snapshot), .incrementFailed(message)):
            Transition(state: .failed(snapshot, message))
        case (.ready, .signOutRequested),
             (.failed, .signOutRequested):
            signOutTransition(from: state)
        case (.signingOut, .signOutCompleted):
            Transition(state: .signedOut)
        case let (.signingOut(snapshot), .signOutFailed(message)):
            Transition(state: .failed(snapshot, message))
        default:
            Transition(state: state)
        }
    }

    private static func incrementTransition(from state: State) -> Transition {
        guard let snapshot = snapshot(from: state) else {
            return Transition(state: state)
        }
        return Transition(
            state: .incrementing(snapshot),
            effect: .incrementCounter
        )
    }

    private static func signOutTransition(from state: State) -> Transition {
        guard let snapshot = snapshot(from: state) else {
            return Transition(state: state)
        }
        return Transition(
            state: .signingOut(snapshot),
            effect: .endSession
        )
    }

    private static func snapshot(from state: State) -> CounterSnapshot? {
        switch state {
        case let .ready(snapshot), let .failed(snapshot, _):
            snapshot
        default:
            nil
        }
    }

    private func run(_ effect: Effect) {
        Task { [weak self] in
            guard let self else { return }
            switch effect {
            case .readCounter:
                do {
                    send(.counterLoaded(try await actors.readCounter()))
                } catch {
                    send(.counterLoadFailed(errorMessage(error)))
                }
            case .incrementCounter:
                do {
                    send(.incrementCompleted(try await actors.incrementCounter()))
                } catch {
                    send(.incrementFailed(errorMessage(error)))
                }
            case .endSession:
                do {
                    try await actors.endSession()
                    send(.signOutCompleted)
                } catch {
                    send(.signOutFailed(errorMessage(error)))
                }
            }
        }
    }

    private func errorMessage(_ error: Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}