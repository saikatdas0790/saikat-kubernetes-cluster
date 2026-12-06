import Foundation
import SwiftData
import Testing
@testable import AgentPleaseFeature

private enum TestActorError: Error, Sendable {
    case unused
}

private enum StoreConstructionFailure: Error, Sendable {
    case failed
}

private actor StubTransitionTransport: TransitionTransport {
    private var incrementHandler:
        @Sendable (UUID) async throws -> UserTransitionResult = {
            _ in throw TestActorError.unused
        }
    private var readHandler:
        @Sendable () async throws -> UserTransitionResult = {
            throw TestActorError.unused
        }
    private(set) var incrementCommandIDs: [UUID] = []
    private(set) var operationOrder: [String] = []

    func setIncrementHandler(
        _ handler: @escaping @Sendable (UUID) async throws
            -> UserTransitionResult
    ) {
        incrementHandler = handler
    }

    func setReadHandler(
        _ handler: @escaping @Sendable () async throws
            -> UserTransitionResult
    ) {
        readHandler = handler
    }

    func perform(
        _ transition: UserTransition,
        userID: String
    ) async throws -> UserTransitionResult {
        switch transition {
        case let .counterIncrement(commandID):
            incrementCommandIDs.append(commandID)
            operationOrder.append("increment:\(commandID.uuidString)")
            return try await incrementHandler(commandID)
        case .counterRead:
            operationOrder.append("read")
            return try await readHandler()
        default:
            throw TestActorError.unused
        }
    }

    func perform(
        _ transition: PairingTransition,
        pairingID: String
    ) async throws -> PairingTransitionResult {
        throw TestActorError.unused
    }
}

@MainActor
private func waitForCounterState(
    _ machine: CounterMachine,
    timeout: Duration = .seconds(1),
    predicate: @escaping @MainActor (CounterMachine.State) -> Bool
) async throws {
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: timeout)
    while clock.now < deadline {
        if predicate(machine.state) {
            return
        }
        try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("Timed out waiting for counter state")
}

@MainActor
struct CounterPersistenceTests {
    private let user = AuthMachine.User(
        id: "user-id",
        name: "user-user-id",
        displayName: "Agent Please user"
    )

    private func makeStore() throws -> CounterStore {
        CounterStore(
            modelContainer: try CounterStore.makeContainer(inMemory: true)
        )
    }

    private func makeCommand() -> CounterIncrementCommand {
        CounterIncrementCommand(
            commandID: UUID(uuidString: "123E4567-E89B-42D3-A456-426614174000")!,
            createdAt: Date(timeIntervalSince1970: 0)
        )
    }

    @Test func optimisticProjectionPersistsAcknowledgedStateAndOutbox() async throws {
        let container = try CounterStore.makeContainer(inMemory: true)
        let store = CounterStore(modelContainer: container)
        let seeded = try await store.replaceAcknowledged(
            CounterMachine.Snapshot(
                user: user,
                counter: 5,
                version: 5
            )
        )
        #expect(seeded.projectedCounter == 5)

        let command = makeCommand()
        let optimistic = try await store.enqueueIncrement(
            commandID: command.commandID,
            createdAt: command.createdAt
        )

        #expect(optimistic.counter == 5)
        #expect(optimistic.pendingIncrementCount == 1)
        #expect(optimistic.projectedCounter == 6)
        #expect(try await store.nextPendingCommand() == command)

        let reloadedStore = CounterStore(modelContainer: container)
        let reloaded = try await reloadedStore.loadSnapshot()
        #expect(reloaded == optimistic)
        #expect(
            try await reloadedStore.pendingCommands() == [command]
        )
    }

    @Test func authoritativeSnapshotCreatesTheInitialAcknowledgedRecord() async throws {
        let store = try makeStore()
        let remote = CounterMachine.Snapshot(
            user: user,
            counter: 5,
            version: 5
        )

        let result = try await store.applyAuthoritativeSnapshotIfDrained(
            remote
        )

        #expect(result.counter == 5)
        #expect(result.version == 5)
        #expect(result.pendingIncrementCount == 0)
        #expect(try await store.loadSnapshot() == result)
    }

    @Test func authoritativeSnapshotWithPendingOutboxDoesNotDoubleCount() async throws {
        let container = try CounterStore.makeContainer(inMemory: true)
        let context = ModelContext(container)
        context.insert(
            CounterIncrementOutboxRecord(
                commandID: makeCommand().commandID,
                createdAt: Date(timeIntervalSince1970: 0),
                sequence: 0
            )
        )
        try context.save()
        let store = CounterStore(modelContainer: container)

        let result = try await store.applyAuthoritativeSnapshotIfDrained(
            CounterMachine.Snapshot(
                user: user,
                counter: 6,
                version: 6
            )
        )

        #expect(result.counter == 0)
        #expect(result.version == 0)
        #expect(result.pendingIncrementCount == 1)
        #expect(result.projectedCounter == 1)
    }

    @Test func acknowledgementIsIdempotentForTheSameCommand() async throws {
        let store = try makeStore()
        _ = try await store.replaceAcknowledged(
            CounterMachine.Snapshot(
                user: user,
                counter: 5,
                version: 5
            )
        )
        let firstCommand = makeCommand()
        let secondCommand = CounterIncrementCommand(
            commandID: UUID(uuidString: "123E4567-E89B-42D3-A456-426614174001")!,
            createdAt: Date(timeIntervalSince1970: 1)
        )
        _ = try await store.enqueueIncrement(
            commandID: firstCommand.commandID,
            createdAt: firstCommand.createdAt
        )
        _ = try await store.enqueueIncrement(
            commandID: secondCommand.commandID,
            createdAt: secondCommand.createdAt
        )

        let remote = CounterMachine.Snapshot(
            user: user,
            counter: 6,
            version: 6
        )
        let firstAck = try await store.acknowledge(
            commandID: firstCommand.commandID,
            remote: remote
        )
        let repeatedAck = try await store.acknowledge(
            commandID: firstCommand.commandID,
            remote: remote
        )

        #expect(firstAck.pendingIncrementCount == 1)
        #expect(repeatedAck.pendingIncrementCount == 1)
        #expect(repeatedAck.counter == 6)
        #expect(
            try await store.pendingCommands().map(\.commandID)
                == [secondCommand.commandID]
        )
    }

    @Test func realtimeVersionsOnlyAdvanceWithoutChangingCounter() async throws {
        let store = try makeStore()
        _ = try await store.replaceAcknowledged(
            CounterMachine.Snapshot(
                user: user,
                counter: 10,
                version: 10
            )
        )

        #expect(try await store.recordRealtimeVersion(9))
        #expect(try await store.recordRealtimeVersion(9) == false)
        #expect(try await store.recordRealtimeVersion(8) == false)
        #expect(try await store.recordRealtimeVersion(11))

        let snapshot = try await store.loadSnapshot()
        #expect(snapshot?.counter == 10)
        #expect(snapshot?.version == 10)
    }

    @Test func rejectionReconciliationReplacesAcknowledgedState() async throws {
        let store = try makeStore()
        _ = try await store.replaceAcknowledged(
            CounterMachine.Snapshot(
                user: user,
                counter: 10,
                version: 10
            )
        )

        let replaced = try await store.replaceAcknowledged(
            CounterMachine.Snapshot(
                user: user,
                counter: 4,
                version: 4
            ),
            force: true
        )

        #expect(replaced.counter == 4)
        #expect(replaced.version == 4)
        #expect(try await store.loadSnapshot() == replaced)
    }

    @Test func authoritativeSnapshotWaitsForPendingDrain() async throws {
        let store = try makeStore()
        _ = try await store.replaceAcknowledged(
            CounterMachine.Snapshot(
                user: user,
                counter: 5,
                version: 5
            )
        )
        let command = makeCommand()
        _ = try await store.enqueueIncrement(
            commandID: command.commandID,
            createdAt: command.createdAt
        )

        let pending = try await store.applyAuthoritativeSnapshotIfDrained(
            CounterMachine.Snapshot(
                user: user,
                counter: 9,
                version: 9
            )
        )
        #expect(pending.counter == 5)
        #expect(pending.pendingIncrementCount == 1)

        _ = try await store.acknowledge(
            commandID: command.commandID,
            remote: CounterMachine.Snapshot(
                user: user,
                counter: 6,
                version: 6
            )
        )
        let applied = try await store.applyAuthoritativeSnapshotIfDrained(
            CounterMachine.Snapshot(
                user: user,
                counter: 9,
                version: 9
            )
        )
        #expect(applied.counter == 9)
        #expect(applied.pendingIncrementCount == 0)
    }

    @Test func retryableFailureRetainsTheOutboxEntry() async throws {
        let store = try makeStore()
        _ = try await store.replaceAcknowledged(
            CounterMachine.Snapshot(
                user: user,
                counter: 5,
                version: 5
            )
        )
        let command = makeCommand()
        _ = try await store.enqueueIncrement(
            commandID: command.commandID,
            createdAt: command.createdAt
        )
        let transport = StubTransitionTransport()
        await transport.setIncrementHandler { _ in
            throw URLError(.notConnectedToInternet)
        }
        let actors = CounterMachine.Actors.live(
            store: store,
            transport: transport
        )

        do {
            _ = try await actors.synchronize()
            Issue.record("Expected a retryable synchronization failure")
        } catch is CounterMachine.RetryableSyncError {
        }

        #expect(
            try await store.pendingCommands().map(\.commandID)
                == [command.commandID]
        )
        #expect(await transport.incrementCommandIDs == [command.commandID])
    }

    @Test func definitiveRejectionCompensatesAndReconciles() async throws {
        let store = try makeStore()
        _ = try await store.replaceAcknowledged(
            CounterMachine.Snapshot(
                user: user,
                counter: 5,
                version: 5
            )
        )
        let command = makeCommand()
        _ = try await store.enqueueIncrement(
            commandID: command.commandID,
            createdAt: command.createdAt
        )
        let serverMessage = "The session is invalid or has expired."
        let user = self.user
        let transport = StubTransitionTransport()
        await transport.setIncrementHandler { _ in
            throw AgentPleaseAPIError(
                statusCode: 401,
                body: nil,
                message: serverMessage
            )
        }
        await transport.setReadHandler {
            .counterRead(
                CounterMachine.Snapshot(
                    user: user,
                    counter: 9,
                    version: 9
                )
            )
        }
        let actors = CounterMachine.Actors.live(
            store: store,
            transport: transport
        )

        let result = try await actors.synchronize()
        guard case let .rejected(snapshot, message) = result else {
            Issue.record("Expected a definitive rejection")
            return
        }

        #expect(message == serverMessage)
        #expect(snapshot.counter == 9)
        #expect(snapshot.version == 9)
        #expect(snapshot.pendingIncrementCount == 0)
        #expect(try await store.pendingCommands().isEmpty)
        #expect(await transport.incrementCommandIDs == [command.commandID])

        let local = try await store.loadSnapshot()
        #expect(local?.counter == 9)
        #expect(local?.version == 9)
    }

    @Test func realtimeWhilePendingDoesNotDoubleCount() async throws {
        let store = try makeStore()
        _ = try await store.replaceAcknowledged(
            CounterMachine.Snapshot(
                user: user,
                counter: 5,
                version: 5
            )
        )
        let command = makeCommand()
        _ = try await store.enqueueIncrement(
            commandID: command.commandID,
            createdAt: command.createdAt
        )

        #expect(try await store.recordRealtimeVersion(6))
        let local = try await store.loadSnapshot()
        #expect(local?.counter == 5)
        #expect(local?.pendingIncrementCount == 1)
        #expect(local?.projectedCounter == 6)

        let user = self.user
        let transport = StubTransitionTransport()
        await transport.setIncrementHandler { _ in
            .counterIncremented(
                CounterMachine.Snapshot(
                    user: user,
                    counter: 6,
                    version: 6
                )
            )
        }
        await transport.setReadHandler {
            .counterRead(
                CounterMachine.Snapshot(
                    user: user,
                    counter: 6,
                    version: 6
                )
            )
        }
        let actors = CounterMachine.Actors.live(
            store: store,
            transport: transport
        )

        let result = try await actors.synchronize()
        guard case let .completed(snapshot) = result else {
            Issue.record("Expected synchronization to complete")
            return
        }

        #expect(snapshot.counter == 6)
        #expect(snapshot.pendingIncrementCount == 0)
        #expect(snapshot.projectedCounter == 6)
    }

    @Test func synchronizeDrainsOutboxInOrderWithStableIDs() async throws {
        let store = try makeStore()
        _ = try await store.replaceAcknowledged(
            CounterMachine.Snapshot(
                user: user,
                counter: 5,
                version: 5
            )
        )
        let firstCommand = makeCommand()
        let secondCommand = CounterIncrementCommand(
            commandID: UUID(uuidString: "123E4567-E89B-42D3-A456-426614174001")!,
            createdAt: Date(timeIntervalSince1970: 1)
        )
        _ = try await store.enqueueIncrement(
            commandID: firstCommand.commandID,
            createdAt: firstCommand.createdAt
        )
        _ = try await store.enqueueIncrement(
            commandID: secondCommand.commandID,
            createdAt: secondCommand.createdAt
        )
        let user = self.user
        let transport = StubTransitionTransport()
        await transport.setIncrementHandler { _ in
            .counterIncremented(
                CounterMachine.Snapshot(
                    user: user,
                    counter: 6,
                    version: 6
                )
            )
        }
        await transport.setReadHandler {
            .counterRead(
                CounterMachine.Snapshot(
                    user: user,
                    counter: 7,
                    version: 7
                )
            )
        }
        let actors = CounterMachine.Actors.live(
            store: store,
            transport: transport
        )

        let result = try await actors.synchronize()
        guard case let .completed(snapshot) = result else {
            Issue.record("Expected synchronization to complete")
            return
        }

        #expect(
            await transport.incrementCommandIDs
                == [firstCommand.commandID, secondCommand.commandID]
        )
        #expect(snapshot.counter == 7)
        #expect(snapshot.pendingIncrementCount == 0)
    }

    @Test func startAndReconnectWithPendingOutboxDrainsBeforeAuthoritativeRead() async throws {
        let store = try makeStore()
        _ = try await store.replaceAcknowledged(
            CounterMachine.Snapshot(
                user: user,
                counter: 5,
                version: 5
            )
        )
        let command = makeCommand()
        _ = try await store.enqueueIncrement(
            commandID: command.commandID,
            createdAt: command.createdAt
        )
        let user = self.user
        let transport = StubTransitionTransport()
        await transport.setIncrementHandler { _ in
            .counterIncremented(
                CounterMachine.Snapshot(
                    user: user,
                    counter: 6,
                    version: 6
                )
            )
        }
        await transport.setReadHandler {
            .counterRead(
                CounterMachine.Snapshot(
                    user: user,
                    counter: 9,
                    version: 9
                )
            )
        }
        let actors = CounterMachine.Actors.live(
            store: store,
            transport: transport
        )

        let result = try await actors.synchronize()
        guard case let .completed(snapshot) = result else {
            Issue.record("Expected synchronization to complete")
            return
        }

        #expect(
            await transport.operationOrder
                == [
                    "increment:\(command.commandID.uuidString)",
                    "read"
                ]
        )
        #expect(snapshot.counter == 9)
        #expect(snapshot.pendingIncrementCount == 0)
        #expect(try await store.loadSnapshot()?.counter == 9)
    }

    @Test func storeConstructionFailureThrowsInsteadOfUsingInMemory() {
        #expect(throws: CounterStoreError.self) {
            try CounterStore.live {
                throw StoreConstructionFailure.failed
            }
        }
    }

    @Test func storeConstructionFailureSurfacesAsLoadError() async throws {
        let message = "The counter store could not be opened: disk full"
        let actors = CounterMachine.Actors.live(
            storeFactory: {
                throw CounterStoreError.unavailable(message)
            }
        )
        let machine = CounterMachine(
            state: .loading,
            actors: actors
        )

        machine.send(.appeared)
        try await waitForCounterState(machine) { state in
            if case .loadFailed = state {
                return true
            }
            return false
        }

        #expect(machine.state == .loadFailed(message))
    }

    @Test func storeConstructionFailureDuringSyncSurfacesError() async throws {
        let message = "The counter store could not be opened: disk full"
        let snapshot = CounterMachine.Snapshot(
            user: user,
            counter: 5,
            version: 5
        )
        let actors = CounterMachine.Actors.live(
            storeFactory: {
                throw CounterStoreError.unavailable(message)
            }
        )
        let machine = CounterMachine(
            state: .ready(snapshot),
            actors: actors
        )

        machine.send(.syncRequested)
        try await waitForCounterState(machine) { state in
            if case .failed = state {
                return true
            }
            return false
        }

        #expect(machine.state == .failed(snapshot, message))
    }
}