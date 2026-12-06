import Foundation
import Testing
@testable import AgentPleaseFeature

@MainActor
private func waitUntil(
    _ predicate: @MainActor () -> Bool
) async throws {
    for _ in 0..<100 {
        if predicate() {
            return
        }
        try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("Timed out waiting for realtime state")
}

@MainActor
struct RealtimeMachineTests {
    @Test func startsConnecting() {
        let transition = RealtimeMachine.transition(
            from: .idle,
            on: .startRequested
        )

        #expect(transition.state == .connecting(attempt: 0))
        #expect(transition.effect == .connect(attempt: 0))
    }

    @Test func opensLive() {
        let transition = RealtimeMachine.transition(
            from: .connecting(attempt: 0),
            on: .connectionOpened
        )

        #expect(transition.state == .live)
        #expect(transition.effect == .publishConnection(isReconnect: false))
    }

    @Test func reconnectingPublishesCatchUp() {
        let transition = RealtimeMachine.transition(
            from: .connecting(attempt: 2),
            on: .connectionOpened
        )

        #expect(transition.state == .live)
        #expect(transition.effect == .publishConnection(isReconnect: true))
    }

    @Test func publishesCountersWhileLive() {
        let transition = RealtimeMachine.transition(
            from: .live,
            on: .counterReceived(counter: 7, version: 7)
        )

        #expect(transition.state == .live)
        #expect(
            transition.effect
                == .publishCounter(counter: 7, version: 7)
        )
    }

    @Test func retriesAfterAClose() {
        let transition = RealtimeMachine.transition(
            from: .live,
            on: .connectionClosed
        )

        #expect(
            transition.state == .retrying(
                attempt: 1,
                message: "The realtime connection closed."
            )
        )
        #expect(transition.effect == .scheduleRetry(attempt: 1))
    }

    @Test func retriesWithTheNextAttempt() {
        let transition = RealtimeMachine.transition(
            from: .connecting(attempt: 0),
            on: .connectionFailed("The network is unavailable.")
        )

        #expect(
            transition.state == .retrying(
                attempt: 1,
                message: "The network is unavailable."
            )
        )
        #expect(transition.effect == .scheduleRetry(attempt: 1))
    }

    @Test func retryElapsedReconnects() {
        let transition = RealtimeMachine.transition(
            from: .retrying(attempt: 2, message: "offline"),
            on: .retryElapsed
        )

        #expect(transition.state == .connecting(attempt: 2))
        #expect(transition.effect == .connect(attempt: 2))
    }

    @Test func stopDisconnects() {
        let transition = RealtimeMachine.transition(
            from: .live,
            on: .stopRequested
        )

        #expect(transition.state == .stopped)
        #expect(transition.effect == .disconnect)
    }

    @Test func buildsTheRealtimeWebSocketURL() {
        let url = realtimeWebSocketURL(
            baseURL: URL(string: "https://api.agentp.lease")!,
            userID: "user-id",
            ticket: "ticket-value"
        )

        #expect(
            url?.absoluteString
                == "https://api.agentp.lease/user/user-id/ws?ticket=ticket-value"
        )
    }

    @Test func parsesCounterMessages() {
        #expect(
            RealtimeConnection.parse(
                .string(
                    "{\"type\":\"counter.snapshot\",\"payload\":{\"counter\":3,\"version\":3}}"
                )
            ) == .counterReceived(counter: 3, version: 3)
        )
        #expect(
            RealtimeConnection.parse(
                .string(
                    "{\"type\":\"counter.updated\",\"payload\":{\"counter\":4,\"version\":4}}"
                )
            ) == .counterReceived(counter: 4, version: 4)
        )
        #expect(
            RealtimeConnection.parse(
                .string(
                    "{\"type\":\"other\",\"payload\":{\"counter\":4,\"version\":4}}"
                )
            ) == nil
        )
        #expect(
            RealtimeConnection.parse(
                .string(
                    "{\"type\":\"counter.updated\",\"payload\":{\"counter\":-1,\"version\":4}}"
                )
            ) == nil
        )
        #expect(
            RealtimeConnection.parse(
                .string(
                    "{\"type\":\"counter.updated\",\"payload\":{\"counter\":4}}"
                )
            ) == nil
        )
        #expect(RealtimeConnection.parse(.string("not json")) == nil)
    }

    @Test func connectsAndPublishesCounters() async throws {
        let (events, continuation) =
            AsyncThrowingStream<RealtimeMachine.ConnectionEvent, Error>
            .makeStream()
        let connection = RealtimeMachine.Connection(
            events: events,
            cancel: { continuation.finish() }
        )
        let machine = RealtimeMachine(
            actors: RealtimeMachine.Actors(
                connect: {
                    continuation.yield(.opened)
                    continuation.yield(
                        .counterReceived(counter: 9, version: 9)
                    )
                    return connection
                },
                sleep: { _ in }
            )
        )
        var received: [(counter: Int, version: Int)] = []
        machine.onCounter = { counter, version in
            received.append((counter: counter, version: version))
        }

        machine.send(.startRequested)
        try await waitUntil {
            machine.state == .live
                && received.count == 1
                && received[0].counter == 9
                && received[0].version == 9
        }

        machine.send(.stopRequested)
        #expect(machine.state == .stopped)
        continuation.finish()
    }
}