import Foundation
import Observation

@MainActor
@Observable
public final class RealtimeMachine {
    public nonisolated enum State: Equatable, Sendable {
        case idle
        case connecting(attempt: Int)
        case live
        case retrying(attempt: Int, message: String)
        case stopped
    }

    public nonisolated enum Event: Sendable {
        case startRequested
        case stopRequested
        case connectionOpened
        case connectionClosed
        case connectionFailed(String)
        case counterReceived(counter: Int, version: Int)
        case retryElapsed
    }

    public nonisolated enum Effect: Equatable, Sendable {
        case connect(attempt: Int)
        case disconnect
        case scheduleRetry(attempt: Int)
        case publishCounter(counter: Int, version: Int)
        case publishConnection(isReconnect: Bool)
    }

    public nonisolated struct Transition: Equatable, Sendable {
        public let state: State
        public let effect: Effect?

        public init(state: State, effect: Effect? = nil) {
            self.state = state
            self.effect = effect
        }
    }

    public nonisolated enum ConnectionEvent: Equatable, Sendable {
        case opened
        case counterReceived(counter: Int, version: Int)
    }

    public nonisolated struct Connection: Sendable {
        public let events: AsyncThrowingStream<ConnectionEvent, Error>
        public let cancel: @Sendable () -> Void

        public init(
            events: AsyncThrowingStream<ConnectionEvent, Error>,
            cancel: @escaping @Sendable () -> Void
        ) {
            self.events = events
            self.cancel = cancel
        }
    }

    public nonisolated struct Actors: Sendable {
        public var connect: @MainActor () async throws -> Connection
        public var sleep: @MainActor (Int) async throws -> Void

        public init(
            connect: @escaping @MainActor () async throws -> Connection,
            sleep: @escaping @MainActor (Int) async throws -> Void
        ) {
            self.connect = connect
            self.sleep = sleep
        }
    }

    public private(set) var state: State
    public var onCounter: (@MainActor (Int, Int) -> Void)?
    public var onConnected: (@MainActor (Bool) -> Void)?

    private let actors: Actors
    private var connection: Connection?
    private var connectionTask: Task<Void, Never>?
    private var retryTask: Task<Void, Never>?

    public init(
        state: State = .idle,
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
        switch (state, event) {
        case (.idle, .startRequested),
             (.stopped, .startRequested):
            Transition(
                state: .connecting(attempt: 0),
                effect: .connect(attempt: 0)
            )
        case let (.connecting(attempt), .connectionOpened):
            Transition(
                state: .live,
                effect: .publishConnection(isReconnect: attempt > 0)
            )
        case let (.connecting(attempt), .connectionFailed(message)):
            Transition(
                state: .retrying(attempt: attempt + 1, message: message),
                effect: .scheduleRetry(attempt: attempt + 1)
            )
        case let (.connecting(attempt), .connectionClosed):
            Transition(
                state: .retrying(
                    attempt: attempt + 1,
                    message: "The realtime connection closed."
                ),
                effect: .scheduleRetry(attempt: attempt + 1)
            )
        case let (.live, .counterReceived(counter, version)):
            Transition(
                state: state,
                effect: .publishCounter(
                    counter: counter,
                    version: version
                )
            )
        case (.live, .connectionClosed):
            Transition(
                state: .retrying(
                    attempt: 1,
                    message: "The realtime connection closed."
                ),
                effect: .scheduleRetry(attempt: 1)
            )
        case let (.live, .connectionFailed(message)):
            Transition(
                state: .retrying(attempt: 1, message: message),
                effect: .scheduleRetry(attempt: 1)
            )
        case let (.retrying(attempt, _), .retryElapsed):
            Transition(
                state: .connecting(attempt: attempt),
                effect: .connect(attempt: attempt)
            )
        case (_, .stopRequested):
            Transition(state: .stopped, effect: .disconnect)
        default:
            Transition(state: state)
        }
    }

    private func run(_ effect: Effect) {
        switch effect {
        case .connect:
            retryTask?.cancel()
            connectionTask?.cancel()
            connectionTask = Task { [weak self] in
                guard let self else {
                    return
                }
                do {
                    let connection = try await actors.connect()
                    self.connection = connection
                    for try await event in connection.events {
                        switch event {
                        case .opened:
                            send(.connectionOpened)
                        case let .counterReceived(counter, version):
                            send(
                                .counterReceived(
                                    counter: counter,
                                    version: version
                                )
                            )
                        }
                    }
                    send(.connectionClosed)
                } catch {
                    if Task.isCancelled {
                        return
                    }
                    send(
                        .connectionFailed(
                            (error as? LocalizedError)?.errorDescription
                                ?? error.localizedDescription
                        )
                    )
                }
            }
        case .disconnect:
            retryTask?.cancel()
            connectionTask?.cancel()
            connectionTask = nil
            connection?.cancel()
            connection = nil
        case let .scheduleRetry(attempt):
            retryTask?.cancel()
            retryTask = Task { [weak self] in
                guard let self else {
                    return
                }
                do {
                    try await actors.sleep(attempt)
                    send(.retryElapsed)
                } catch {
                    return
                }
            }
        case let .publishCounter(counter, version):
            onCounter?(counter, version)
        case let .publishConnection(isReconnect):
            onConnected?(isReconnect)
        }
    }
}