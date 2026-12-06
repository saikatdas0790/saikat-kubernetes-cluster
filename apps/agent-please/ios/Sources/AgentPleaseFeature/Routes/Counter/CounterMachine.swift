import Foundation
import Observation

@MainActor
@Observable
public final class CounterMachine {
    public nonisolated enum State: Equatable, Sendable {
        case loading
        case ready(CounterSnapshot)
        case syncing(CounterSnapshot, SyncProgress)
        case retrying(CounterSnapshot, attempt: Int, message: String)
        case signingOut(CounterSnapshot)
        case failed(CounterSnapshot, String)
        case loadFailed(String)
        case signedOut
    }

    public nonisolated enum Event: Sendable {
        case appeared
        case localProjectionLoaded(CounterSnapshot?)
        case localProjectionLoadFailed(String)
        case incrementRequested
        case incrementRequestedWithID(UUID)
        case incrementPersisted(CounterSnapshot)
        case incrementPersistFailed(String)
        case syncRequested
        case syncFinished(CounterSnapshot)
        case syncRejected(CounterSnapshot, String)
        case syncRetryableFailed(String)
        case retryElapsed
        case realtimeCounterReceived(counter: Int, version: Int)
        case signOutRequested
        case signOutCompleted
        case signOutFailed(String)
    }

    public nonisolated enum Effect: Equatable, Sendable {
        case loadLocalProjection
        case enqueueIncrement(commandID: UUID)
        case synchronize
        case recordRealtimeVersion(Int)
        case scheduleRetry(attempt: Int)
        case endSession
        case startRealtime
        case stopRealtime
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
        public var loadLocalSnapshot: @MainActor () async throws -> CounterMachine.Snapshot?
        public var enqueueIncrement: @MainActor (UUID) async throws -> CounterMachine.Snapshot
        public var synchronize: @MainActor () async throws -> CounterMachine.SyncResult
        public var recordRealtimeVersion: @MainActor (Int) async throws -> Bool
        public var sleep: @MainActor (Int) async throws -> Void
        public var endSession: @MainActor () async throws -> Void

        public init(
            loadLocalSnapshot: @escaping @MainActor () async throws -> CounterMachine.Snapshot?,
            enqueueIncrement: @escaping @MainActor (UUID) async throws -> CounterMachine.Snapshot,
            synchronize: @escaping @MainActor () async throws -> CounterMachine.SyncResult,
            recordRealtimeVersion: @escaping @MainActor (Int) async throws -> Bool,
            sleep: @escaping @MainActor (Int) async throws -> Void,
            endSession: @escaping @MainActor () async throws -> Void
        ) {
            self.loadLocalSnapshot = loadLocalSnapshot
            self.enqueueIncrement = enqueueIncrement
            self.synchronize = synchronize
            self.recordRealtimeVersion = recordRealtimeVersion
            self.sleep = sleep
            self.endSession = endSession
        }
    }

    public private(set) var state: State
    public let realtime: RealtimeMachine

    private let actors: Actors
    private let commandIDGenerator: () -> UUID
    private var syncTask: Task<Void, Never>?
    private var retryTask: Task<Void, Never>?

    public init(
        state: State = .loading,
        actors: Actors? = nil,
        realtime: RealtimeMachine? = nil,
        commandIDGenerator: @escaping () -> UUID = { UUID() }
    ) {
        self.state = state
        self.actors = actors ?? .live()
        self.realtime = realtime ?? RealtimeMachine()
        self.commandIDGenerator = commandIDGenerator
        self.realtime.onCounter = { [weak self] counter, version in
            self?.send(
                .realtimeCounterReceived(
                    counter: counter,
                    version: version
                )
            )
        }
        self.realtime.onConnected = { [weak self] isReconnect in
            if isReconnect {
                self?.send(.syncRequested)
            }
        }
    }

    public func send(_ event: Event) {
        let resolvedEvent: Event
        if case .incrementRequested = event {
            resolvedEvent = .incrementRequestedWithID(commandIDGenerator())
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
        switch (state, event) {
        case (.loading, .appeared),
             (.loadFailed, .appeared):
            return Transition(
                state: .loading,
                effect: .loadLocalProjection
            )
        case let (.loading, .localProjectionLoaded(snapshot?)):
            return Transition(
                state: .ready(snapshot),
                effect: .startRealtime
            )
        case (.loading, .localProjectionLoaded(nil)):
            return Transition(
                state: .loading,
                effect: .synchronize
            )
        case let (.loading, .localProjectionLoadFailed(message)):
            return Transition(state: .loadFailed(message))
        case let (.loading, .syncFinished(snapshot)):
            return Transition(
                state: .ready(snapshot),
                effect: .startRealtime
            )
        case let (.loading, .syncRejected(_, message)):
            return Transition(state: .loadFailed(message))
        case let (.loading, .syncRetryableFailed(message)):
            return Transition(state: .loadFailed(message))
        case let (.ready(snapshot), .incrementRequestedWithID(commandID)):
            return Transition(
                state: .ready(snapshot),
                effect: .enqueueIncrement(commandID: commandID)
            )
        case let (.failed(snapshot, message), .incrementRequestedWithID(commandID)):
            return Transition(
                state: .failed(snapshot, message),
                effect: .enqueueIncrement(commandID: commandID)
            )
        case let (.retrying(snapshot, attempt, message), .incrementRequestedWithID(commandID)):
            return Transition(
                state: .retrying(
                    snapshot,
                    attempt: attempt,
                    message: message
                ),
                effect: .enqueueIncrement(commandID: commandID)
            )
        case let (.syncing(snapshot, progress), .incrementRequestedWithID(commandID)):
            return Transition(
                state: .syncing(snapshot, progress),
                effect: .enqueueIncrement(commandID: commandID)
            )
        case let (state, .incrementPersisted(snapshot)):
            if let current = Self.snapshot(from: state),
               snapshot.revision < current.revision {
                return Transition(state: state)
            }
            switch state {
            case .ready, .failed, .retrying:
                return Transition(
                    state: .syncing(
                        snapshot,
                        SyncProgress(attempt: 0)
                    ),
                    effect: .synchronize
                )
            case let .syncing(_, progress):
                return Transition(
                    state: .syncing(snapshot, progress)
                )
            default:
                return Transition(state: state)
            }
        case let (state, .incrementPersistFailed(message)):
            if let snapshot = Self.snapshot(from: state) {
                return Transition(state: .failed(snapshot, message))
            }
            return Transition(state: state)
        case let (.ready(snapshot), .syncRequested):
            return Transition(
                state: .syncing(
                    snapshot,
                    SyncProgress(attempt: 0)
                ),
                effect: .synchronize
            )
        case let (.failed(snapshot, _), .syncRequested):
            return Transition(
                state: .syncing(
                    snapshot,
                    SyncProgress(attempt: 0)
                ),
                effect: .synchronize
            )
        case let (.retrying(snapshot, _, _), .syncRequested):
            return Transition(
                state: .syncing(
                    snapshot,
                    SyncProgress(attempt: 0)
                ),
                effect: .synchronize
            )
        case let (.syncing(snapshot, progress), .syncRequested):
            return Transition(
                state: .syncing(
                    snapshot,
                    SyncProgress(
                        attempt: progress.attempt,
                        isRequested: true,
                        rejectionMessage: progress.rejectionMessage
                    )
                )
            )
        case let (.syncing(_, progress), .syncFinished(snapshot)):
            let latest: CounterSnapshot
            if let current = Self.snapshot(from: state) {
                latest = snapshot.revision >= current.revision
                    ? snapshot
                    : current
            } else {
                latest = snapshot
            }
            if progress.isRequested || latest.pendingIncrementCount > 0 {
                return Transition(
                    state: .syncing(
                        latest,
                        SyncProgress(
                            attempt: 0,
                            rejectionMessage: progress.rejectionMessage
                        )
                    ),
                    effect: .synchronize
                )
            }
            if let message = progress.rejectionMessage {
                return Transition(state: .failed(latest, message))
            }
            return Transition(state: .ready(latest))
        case let (.syncing(_, progress), .syncRejected(snapshot, message)):
            let latest: CounterSnapshot
            if let current = Self.snapshot(from: state) {
                latest = snapshot.revision >= current.revision
                    ? snapshot
                    : current
            } else {
                latest = snapshot
            }
            if progress.isRequested || latest.pendingIncrementCount > 0 {
                return Transition(
                    state: .syncing(
                        latest,
                        SyncProgress(
                            attempt: 0,
                            rejectionMessage: message
                        )
                    ),
                    effect: .synchronize
                )
            }
            return Transition(state: .failed(latest, message))
        case let (.syncing(snapshot, progress), .syncRetryableFailed(message)):
            return Transition(
                state: .retrying(
                    snapshot,
                    attempt: progress.attempt + 1,
                    message: message
                ),
                effect: .scheduleRetry(attempt: progress.attempt + 1)
            )
        case let (.retrying(snapshot, attempt, _), .retryElapsed):
            return Transition(
                state: .syncing(
                    snapshot,
                    SyncProgress(attempt: attempt)
                ),
                effect: .synchronize
            )
        case let (state, .realtimeCounterReceived(_, version)):
            if Self.snapshot(from: state) != nil {
                return Transition(
                    state: state,
                    effect: .recordRealtimeVersion(version)
                )
            }
            return Transition(state: state)
        case (.ready, .signOutRequested),
             (.failed, .signOutRequested),
             (.retrying, .signOutRequested),
             (.syncing, .signOutRequested):
            guard let snapshot = Self.snapshot(from: state) else {
                return Transition(state: state)
            }
            return Transition(
                state: .signingOut(snapshot),
                effect: .endSession
            )
        case (.signingOut, .signOutCompleted):
            return Transition(state: .signedOut, effect: .stopRealtime)
        case let (.signingOut(snapshot), .signOutFailed(message)):
            return Transition(state: .failed(snapshot, message))
        default:
            return Transition(state: state)
        }
    }

    private static func snapshot(from state: State) -> CounterSnapshot? {
        switch state {
        case let .ready(snapshot),
             let .syncing(snapshot, _),
             let .retrying(snapshot, _, _),
             let .signingOut(snapshot),
             let .failed(snapshot, _):
            snapshot
        default:
            nil
        }
    }

    private func run(_ effect: Effect) {
        switch effect {
        case .loadLocalProjection:
            Task { [weak self] in
                guard let self else { return }
                do {
                    send(
                        .localProjectionLoaded(
                            try await actors.loadLocalSnapshot()
                        )
                    )
                } catch {
                    send(
                        .localProjectionLoadFailed(errorMessage(error))
                    )
                }
            }
        case let .enqueueIncrement(commandID):
            Task { [weak self] in
                guard let self else { return }
                do {
                    send(
                        .incrementPersisted(
                            try await actors.enqueueIncrement(commandID)
                        )
                    )
                } catch {
                    send(.incrementPersistFailed(errorMessage(error)))
                }
            }
        case .synchronize:
            retryTask?.cancel()
            syncTask?.cancel()
            syncTask = Task { [weak self] in
                guard let self else { return }
                do {
                    let result = try await actors.synchronize()
                    if Task.isCancelled {
                        return
                    }
                    switch result {
                    case let .completed(snapshot):
                        send(.syncFinished(snapshot))
                    case let .rejected(snapshot, message):
                        send(.syncRejected(snapshot, message))
                    }
                } catch {
                    if Task.isCancelled {
                        return
                    }
                    if let storeError = error as? CounterStoreError,
                       case let .unavailable(message) = storeError,
                       let snapshot = Self.snapshot(from: state) {
                        send(.syncRejected(snapshot, message))
                    } else {
                        send(
                            .syncRetryableFailed(errorMessage(error))
                        )
                    }
                }
            }
        case let .recordRealtimeVersion(version):
            Task { [weak self] in
                guard let self else { return }
                do {
                    if try await actors.recordRealtimeVersion(version) {
                        send(.syncRequested)
                    }
                } catch {
                    return
                }
            }
        case let .scheduleRetry(attempt):
            retryTask?.cancel()
            retryTask = Task { [weak self] in
                guard let self else { return }
                do {
                    try await actors.sleep(attempt)
                    send(.retryElapsed)
                } catch {
                    return
                }
            }
        case .endSession:
            Task { [weak self] in
                guard let self else { return }
                do {
                    try await actors.endSession()
                    send(.signOutCompleted)
                } catch {
                    send(.signOutFailed(errorMessage(error)))
                }
            }
        case .startRealtime:
            realtime.send(.startRequested)
            send(.syncRequested)
        case .stopRealtime:
            retryTask?.cancel()
            syncTask?.cancel()
            realtime.send(.stopRequested)
        }
    }

    private func errorMessage(_ error: Error) -> String {
        (error as? LocalizedError)?.errorDescription
            ?? error.localizedDescription
    }
}