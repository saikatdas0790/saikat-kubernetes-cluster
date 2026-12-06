import Foundation
import SwiftData

@Model
final class AcknowledgedCounterRecord {
    #Unique<AcknowledgedCounterRecord>([\.key])

    var key: String = "acknowledged"
    var userID: String = ""
    var userName: String = ""
    var userDisplayName: String = ""
    var counter: Int = 0
    var version: Int = 0
    var pendingIncrementCount: Int = 0
    var revision: Int = 0
    var realtimeVersion: Int = -1

    init(
        user: AuthMachine.User,
        counter: Int,
        version: Int,
        pendingIncrementCount: Int = 0
    ) {
        userID = user.id
        userName = user.name
        userDisplayName = user.displayName
        self.counter = counter
        self.version = version
        self.pendingIncrementCount = pendingIncrementCount
        revision = 1
    }
}

@Model
final class CounterIncrementOutboxRecord {
    #Unique<CounterIncrementOutboxRecord>([\.commandID])

    var commandID: UUID = UUID()
    var createdAt: Date = Date()
    var sequence: Int = 0

    init(commandID: UUID, createdAt: Date, sequence: Int) {
        self.commandID = commandID
        self.createdAt = createdAt
        self.sequence = sequence
    }
}

public nonisolated struct CounterIncrementCommand: Equatable, Sendable {
    public let commandID: UUID
    public let createdAt: Date

    public init(commandID: UUID, createdAt: Date) {
        self.commandID = commandID
        self.createdAt = createdAt
    }
}

public nonisolated enum CounterStoreError: Error, LocalizedError, Sendable {
    case missingAcknowledgedCounter
    case unavailable(String)

    public var errorDescription: String? {
        switch self {
        case .missingAcknowledgedCounter:
            "The counter has not been loaded yet."
        case let .unavailable(message):
            message
        }
    }
}

@ModelActor
public actor CounterStore {
    public static func makeContainer(
        inMemory: Bool = false
    ) throws -> ModelContainer {
        let schema = Schema([
            AcknowledgedCounterRecord.self,
            CounterIncrementOutboxRecord.self
        ])
        let configuration = ModelConfiguration(
            isStoredInMemoryOnly: inMemory
        )
        return try ModelContainer(
            for: schema,
            configurations: [configuration]
        )
    }

    public static func live(
        containerFactory: () throws -> ModelContainer = {
            try makeContainer()
        }
    ) throws -> CounterStore {
        do {
            return CounterStore(
                modelContainer: try containerFactory()
            )
        } catch {
            throw CounterStoreError.unavailable(
                "The counter store could not be opened: \(error.localizedDescription)"
            )
        }
    }

    public func loadSnapshot() throws -> CounterMachine.Snapshot? {
        try acknowledgedRecord().map(snapshot(from:))
    }

    @discardableResult
    public func replaceAcknowledged(
        _ remote: CounterMachine.Snapshot,
        force: Bool = false
    ) throws -> CounterMachine.Snapshot {
        var result: CounterMachine.Snapshot?
        try modelContext.transaction {
            if let acknowledged = try acknowledgedRecord() {
                if force || remote.version >= acknowledged.version {
                    update(acknowledged, from: remote)
                    acknowledged.revision += 1
                }
                result = snapshot(from: acknowledged)
            } else {
                let pendingCount = try outboxRecords().count
                let acknowledged = AcknowledgedCounterRecord(
                    user: remote.user,
                    counter: remote.counter,
                    version: remote.version,
                    pendingIncrementCount: pendingCount
                )
                modelContext.insert(acknowledged)
                result = snapshot(from: acknowledged)
            }
        }
        guard let result else {
            throw CounterStoreError.missingAcknowledgedCounter
        }
        return result
    }

    public func enqueueIncrement(
        commandID: UUID,
        createdAt: Date = Date()
    ) throws -> CounterMachine.Snapshot {
        var result: CounterMachine.Snapshot?
        try modelContext.transaction {
            guard let acknowledged = try acknowledgedRecord() else {
                throw CounterStoreError.missingAcknowledgedCounter
            }
            acknowledged.pendingIncrementCount += 1
            acknowledged.revision += 1
            let sequence = try (outboxRecords().map(\.sequence).max() ?? -1) + 1
            modelContext.insert(
                CounterIncrementOutboxRecord(
                    commandID: commandID,
                    createdAt: createdAt,
                    sequence: sequence
                )
            )
            result = snapshot(from: acknowledged)
        }
        guard let result else {
            throw CounterStoreError.missingAcknowledgedCounter
        }
        return result
    }

    public func nextPendingCommand() throws -> CounterIncrementCommand? {
        var descriptor = FetchDescriptor<CounterIncrementOutboxRecord>(
            sortBy: [SortDescriptor(\.sequence)]
        )
        descriptor.fetchLimit = 1
        return try modelContext.fetch(descriptor).first.map {
            CounterIncrementCommand(
                commandID: $0.commandID,
                createdAt: $0.createdAt
            )
        }
    }

    public func pendingCommands() throws -> [CounterIncrementCommand] {
        let descriptor = FetchDescriptor<CounterIncrementOutboxRecord>(
            sortBy: [SortDescriptor(\.sequence)]
        )
        return try modelContext.fetch(descriptor).map {
            CounterIncrementCommand(
                commandID: $0.commandID,
                createdAt: $0.createdAt
            )
        }
    }

    @discardableResult
    public func acknowledge(
        commandID: UUID,
        remote: CounterMachine.Snapshot
    ) throws -> CounterMachine.Snapshot {
        try modelContext.transaction {
            guard let command = try outboxRecord(commandID: commandID) else {
                return
            }
            modelContext.delete(command)
            guard let acknowledged = try acknowledgedRecord() else {
                return
            }
            acknowledged.pendingIncrementCount = max(
                0,
                acknowledged.pendingIncrementCount - 1
            )
            if remote.version >= acknowledged.version {
                update(acknowledged, from: remote)
            }
            acknowledged.revision += 1
        }
        guard let acknowledged = try acknowledgedRecord() else {
            throw CounterStoreError.missingAcknowledgedCounter
        }
        return snapshot(from: acknowledged)
    }

    @discardableResult
    public func reject(
        commandID: UUID
    ) throws -> CounterMachine.Snapshot {
        try modelContext.transaction {
            guard let command = try outboxRecord(commandID: commandID) else {
                return
            }
            modelContext.delete(command)
            guard let acknowledged = try acknowledgedRecord() else {
                return
            }
            acknowledged.pendingIncrementCount = max(
                0,
                acknowledged.pendingIncrementCount - 1
            )
            acknowledged.revision += 1
        }
        guard let acknowledged = try acknowledgedRecord() else {
            throw CounterStoreError.missingAcknowledgedCounter
        }
        return snapshot(from: acknowledged)
    }

    @discardableResult
    public func applyRealtime(
        counter: Int,
        version: Int
    ) throws -> CounterMachine.Snapshot? {
        _ = try recordRealtimeVersion(version)
        return try loadSnapshot()
    }

    @discardableResult
    public func recordRealtimeVersion(
        _ version: Int
    ) throws -> Bool {
        guard let acknowledged = try acknowledgedRecord() else {
            return false
        }
        guard version > acknowledged.realtimeVersion else {
            return false
        }
        acknowledged.realtimeVersion = version
        try modelContext.save()
        return true
    }

    @discardableResult
    public func applyAuthoritativeSnapshotIfDrained(
        _ remote: CounterMachine.Snapshot
    ) throws -> CounterMachine.Snapshot {
        var result: CounterMachine.Snapshot?
        try modelContext.transaction {
            if let acknowledged = try acknowledgedRecord() {
                let hasPendingCommands = try !outboxRecords().isEmpty
                if !hasPendingCommands {
                    acknowledged.pendingIncrementCount = 0
                    update(acknowledged, from: remote)
                    acknowledged.revision += 1
                }
                result = snapshot(from: acknowledged)
            } else {
                let pendingCount = try outboxRecords().count
                let acknowledged = AcknowledgedCounterRecord(
                    user: remote.user,
                    counter: pendingCount == 0 ? remote.counter : 0,
                    version: pendingCount == 0 ? remote.version : 0,
                    pendingIncrementCount: pendingCount
                )
                modelContext.insert(acknowledged)
                result = snapshot(from: acknowledged)
            }
        }
        guard let result else {
            throw CounterStoreError.missingAcknowledgedCounter
        }
        return result
    }

    public func clear() throws {
        try modelContext.transaction {
            for record in try modelContext.fetch(
                FetchDescriptor<CounterIncrementOutboxRecord>()
            ) {
                modelContext.delete(record)
            }
            for record in try modelContext.fetch(
                FetchDescriptor<AcknowledgedCounterRecord>()
            ) {
                modelContext.delete(record)
            }
        }
    }

    private func acknowledgedRecord()
        throws -> AcknowledgedCounterRecord?
    {
        var descriptor = FetchDescriptor<AcknowledgedCounterRecord>()
        descriptor.fetchLimit = 1
        return try modelContext.fetch(descriptor).first
    }

    private func outboxRecord(commandID: UUID)
        throws -> CounterIncrementOutboxRecord?
    {
        var descriptor = FetchDescriptor<CounterIncrementOutboxRecord>(
            predicate: #Predicate { $0.commandID == commandID }
        )
        descriptor.fetchLimit = 1
        return try modelContext.fetch(descriptor).first
    }

    private func outboxRecords()
        throws -> [CounterIncrementOutboxRecord]
    {
        try modelContext.fetch(
            FetchDescriptor<CounterIncrementOutboxRecord>()
        )
    }

    private func update(
        _ record: AcknowledgedCounterRecord,
        from snapshot: CounterMachine.Snapshot
    ) {
        record.userID = snapshot.user.id
        record.userName = snapshot.user.name
        record.userDisplayName = snapshot.user.displayName
        record.counter = snapshot.counter
        record.version = snapshot.version
    }

    private func snapshot(
        from record: AcknowledgedCounterRecord
    ) -> CounterMachine.Snapshot {
        CounterMachine.Snapshot(
            user: AuthMachine.User(
                id: record.userID,
                name: record.userName,
                displayName: record.userDisplayName
            ),
            counter: record.counter,
            version: record.version,
            pendingIncrementCount: record.pendingIncrementCount,
            revision: record.revision
        )
    }
}