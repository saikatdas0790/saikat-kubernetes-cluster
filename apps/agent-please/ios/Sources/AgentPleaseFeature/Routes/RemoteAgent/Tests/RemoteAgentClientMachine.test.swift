import Foundation
import Testing
@testable import AgentPleaseFeature

@MainActor
private final class TestRemoteAgentConnection:
    RemoteAgentClientConnection
{
    var commands: [RemoteAgentCommand] = []
    var cancelled = false

    func send(_ command: RemoteAgentCommand) async throws {
        commands.append(command)
    }

    func cancel() {
        cancelled = true
    }
}

private actor RemoteAgentConnectionProbe {
    var openCalls = 0
    var sentCommands: [RemoteAgentCommand] = []
    var cancelled = false

    func recordOpen() {
        openCalls += 1
    }

    func record(_ command: RemoteAgentCommand) {
        sentCommands.append(command)
    }

    func recordCancellation() {
        cancelled = true
    }
}

@MainActor
struct RemoteAgentClientMachineTests {
    private let connection = TestRemoteAgentConnection()

    private func actors(
        probe: RemoteAgentConnectionProbe? = nil
    ) -> RemoteAgentClientMachine.Actors {
        RemoteAgentClientMachine.Actors(
            open: { _, _, onOpen, _, _ in
                if let probe {
                    Task { await probe.recordOpen() }
                }
                onOpen()
                return connection
            },
            send: { [connection] _, command in
                connection.commands.append(command)
                if let probe {
                    await probe.record(command)
                }
            }
        )
    }

    @Test
    func connectTrimsTheHostAndOpensTheConnection() {
        let transition = RemoteAgentClientMachine.transition(
            from: .disconnected,
            on: .connectRequested(host: "  127.0.0.1  ", port: 47632)
        )

        #expect(
            transition.state == .connecting(
                host: "127.0.0.1",
                port: 47632
            )
        )
        #expect(
            transition.effect == .open(
                host: "127.0.0.1",
                port: 47632
            )
        )
    }

    @Test
    func establishedConnectionSubscribesForSnapshots() {
        let transition = RemoteAgentClientMachine.transition(
            from: .connecting(host: "127.0.0.1", port: 47632),
            on: .connectionEstablished
        )

        #expect(
            transition.state == .connected(
                host: "127.0.0.1",
                port: 47632,
                snapshot: .idle
            )
        )
        #expect(transition.effect == .send(.subscribe))
    }

    @Test
    func snapshotEventsUpdateTheConnectionState() {
        let snapshot = RemoteAgentTaskSnapshot(
            taskID: UUID(),
            goal: "Check the deployment",
            state: .running,
            provider: "google-gemini-neon",
            toolCount: 8,
            stepCount: 2
        )
        let transition = RemoteAgentClientMachine.transition(
            from: .connected(
                host: "127.0.0.1",
                port: 47632,
                snapshot: .idle
            ),
            on: .eventReceived(.snapshot(snapshot))
        )

        #expect(
            transition.state == .connected(
                host: "127.0.0.1",
                port: 47632,
                snapshot: snapshot
            )
        )
        #expect(transition.effect == nil)
    }

    @Test
    func startRequiresANonEmptyGoal() {
        let connected = RemoteAgentClientMachine.State.connected(
            host: "127.0.0.1",
            port: 47632,
            snapshot: .idle
        )
        let empty = RemoteAgentClientMachine.transition(
            from: connected,
            on: .startRequested(taskID: UUID(), goal: "   ")
        )
        #expect(
            empty.state == .failed(
                host: "127.0.0.1",
                port: 47632,
                message: "Enter a task first."
            )
        )

        let taskID = UUID()
        let start = RemoteAgentClientMachine.transition(
            from: connected,
            on: .startRequested(
                taskID: taskID,
                goal: "  Check the deployment  "
            )
        )
        #expect(
            start.effect == .send(
                .start(
                    taskID: taskID,
                    goal: "Check the deployment"
                )
            )
        )
    }

    @Test
    func stopSendsTheStopCommand() {
        let transition = RemoteAgentClientMachine.transition(
            from: .connected(
                host: "127.0.0.1",
                port: 47632,
                snapshot: .idle
            ),
            on: .stopRequested
        )

        #expect(transition.effect == .send(.stop))
    }

    @Test
    func disconnectClosesTheConnection() {
        let transition = RemoteAgentClientMachine.transition(
            from: .connected(
                host: "127.0.0.1",
                port: 47632,
                snapshot: .idle
            ),
            on: .disconnectRequested
        )

        #expect(transition.state == .disconnected)
        #expect(transition.effect == .close)
    }

    @Test
    func connectionLossReportsTheFailure() {
        let transition = RemoteAgentClientMachine.transition(
            from: .connected(
                host: "127.0.0.1",
                port: 47632,
                snapshot: .idle
            ),
            on: .connectionClosed("Network unreachable")
        )

        #expect(
            transition.state == .failed(
                host: "127.0.0.1",
                port: 47632,
                message: "Network unreachable"
            )
        )
    }

    @Test
    func liveEffectsUseTheInjectedConnection() async throws {
        let probe = RemoteAgentConnectionProbe()
        let machine = RemoteAgentClientMachine(
            actors: actors(probe: probe)
        )

        machine.send(
            .connectRequested(host: "127.0.0.1", port: 47632)
        )
        try await Task.sleep(for: .milliseconds(20))
        machine.send(
            .startRequested(
                taskID: UUID(),
                goal: "Check the deployment"
            )
        )
        try await Task.sleep(for: .milliseconds(20))
        machine.send(.stopRequested)
        try await Task.sleep(for: .milliseconds(20))

        #expect(await probe.openCalls == 1)
        #expect(await probe.sentCommands.contains(.subscribe))
        #expect(
            await probe.sentCommands.contains(.stop)
        )
    }

    @Test
    func frameCodecRoundTripsSnapshots() throws {
        let snapshot = RemoteAgentTaskSnapshot(
            taskID: UUID(),
            goal: "Check the deployment",
            state: .completed,
            message: "Done"
        )
        var buffer = try RemoteAgentFrameCodec.encode(
            RemoteAgentEvent.snapshot(snapshot)
        )
        let events = try RemoteAgentFrameCodec.decode(
            RemoteAgentEvent.self,
            from: &buffer
        )

        #expect(events == [.snapshot(snapshot)])
        #expect(buffer.isEmpty)
    }
}