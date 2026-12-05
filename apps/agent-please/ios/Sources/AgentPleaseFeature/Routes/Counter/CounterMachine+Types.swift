import Foundation

extension CounterMachine {
    public nonisolated struct Snapshot: Hashable, Sendable {
        public let user: AuthMachine.User
        public let counter: Int

        public init(user: AuthMachine.User, counter: Int) {
            self.user = user
            self.counter = counter
        }
    }
}