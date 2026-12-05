import Foundation

extension CounterMachine.Actors {
    @MainActor
    public static func live(
        transport: any TransitionTransport = LiveTransitionTransport()
    ) -> CounterMachine.Actors {
        CounterMachine.Actors(
            readCounter: {
                let result = try await transport.perform(
                    .counterRead,
                    userID: "anonymous"
                )
                guard case let .counterRead(snapshot) = result else {
                    throw unexpectedResult("counter read", result)
                }
                return snapshot
            },
            incrementCounter: {
                let result = try await transport.perform(
                    .counterIncrement,
                    userID: "anonymous"
                )
                guard case let .counterIncremented(snapshot) = result else {
                    throw unexpectedResult("counter increment", result)
                }
                return snapshot
            },
            endSession: {
                let result = try await transport.perform(
                    .sessionEnded,
                    userID: "anonymous"
                )
                guard case .sessionEnded = result else {
                    throw unexpectedResult("session end", result)
                }
            }
        )
    }
}