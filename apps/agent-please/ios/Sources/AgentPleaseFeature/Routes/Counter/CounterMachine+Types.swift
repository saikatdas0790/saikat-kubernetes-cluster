import Foundation

extension CounterMachine {
    public nonisolated struct Snapshot: Hashable, Sendable {
        public let user: AuthMachine.User
        public let counter: Int
        public let version: Int
        public let pendingIncrementCount: Int
        public let revision: Int

        public var projectedCounter: Int {
            counter + pendingIncrementCount
        }

        public init(
            user: AuthMachine.User,
            counter: Int,
            version: Int = 0,
            pendingIncrementCount: Int = 0,
            revision: Int = 0
        ) {
            self.user = user
            self.counter = counter
            self.version = version
            self.pendingIncrementCount = pendingIncrementCount
            self.revision = revision
        }

        public static func == (lhs: Snapshot, rhs: Snapshot) -> Bool {
            lhs.user == rhs.user
                && lhs.counter == rhs.counter
                && lhs.version == rhs.version
                && lhs.pendingIncrementCount == rhs.pendingIncrementCount
        }

        public func hash(into hasher: inout Hasher) {
            hasher.combine(user)
            hasher.combine(counter)
            hasher.combine(version)
            hasher.combine(pendingIncrementCount)
        }
    }

    public nonisolated struct SyncProgress: Equatable, Sendable {
        public let attempt: Int
        public let isRequested: Bool
        public let rejectionMessage: String?

        public init(
            attempt: Int,
            isRequested: Bool = false,
            rejectionMessage: String? = nil
        ) {
            self.attempt = attempt
            self.isRequested = isRequested
            self.rejectionMessage = rejectionMessage
        }
    }

    public nonisolated enum SyncResult: Equatable, Sendable {
        case completed(Snapshot)
        case rejected(Snapshot, message: String)
    }

    public nonisolated struct RetryableSyncError: Error, LocalizedError, Sendable {
        public let message: String

        public init(message: String) {
            self.message = message
        }

        public var errorDescription: String? { message }
    }
}