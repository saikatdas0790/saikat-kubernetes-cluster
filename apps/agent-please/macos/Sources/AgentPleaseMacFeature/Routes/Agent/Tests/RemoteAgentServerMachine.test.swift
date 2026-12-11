import Foundation
import Network
import Testing
import WebRTCTransport
@testable import AgentPleaseMacFeature

@MainActor
private final class RemoteAgentEventCollector {
    var events: [RemoteAgentEvent] = []
    var buffer = Data()
    var isReady = false

    func append(_ data: Data) throws {
        buffer.append(data)
        events.append(
            contentsOf: try RemoteAgentFrameCodec.decode(
                RemoteAgentEvent.self,
                from: &buffer
            )
        )
    }

    func receive(from connection: NWConnection) {
        connection.receive(
            minimumIncompleteLength: 1,
            maximumLength: 65_536
        ) { [weak self] data, _, isComplete, _ in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }
                if let data, !data.isEmpty {
                    try? append(data)
                }
                if !isComplete {
                    receive(from: connection)
                }
            }
        }
    }
}

@MainActor
private func waitForRemoteCondition(
    timeout: Duration = .seconds(2),
    predicate: @MainActor () -> Bool
) async throws {
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: timeout)
    while clock.now < deadline {
        if predicate() {
            return
        }
        try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("Timed out waiting for remote condition")
}

@MainActor
struct RemoteAgentServerMachineTests {
    @Test
    func directServerAcceptsAConnectionAndAnswersCommands() async throws {
        let machine = DesktopAgentMachine(actors: .preview)
        let server = RemoteAgentServerMachine(machine: machine)
        server.start(port: 0)
        defer {
            server.stop()
        }
        try await waitForRemoteCondition {
            if case .running = server.state {
                return true
            }
            return false
        }
        guard case let .running(port, _) = server.state else {
            Issue.record("The server did not start")
            return
        }

        let collector = RemoteAgentEventCollector()
        let connection = NWConnection(
            host: "127.0.0.1",
            port: NWEndpoint.Port(rawValue: port) ?? 47632,
            using: .tcp
        )
        defer {
            connection.cancel()
        }
        connection.stateUpdateHandler = { state in
            Task { @MainActor in
                if case .ready = state {
                    collector.isReady = true
                    collector.receive(from: connection)
                }
            }
        }
        connection.start(queue: .main)

        try await waitForRemoteCondition {
            collector.isReady
        }
        try await waitForRemoteCondition {
            collector.events.contains { event in
                if case .snapshot = event {
                    return true
                }
                return false
            }
        }

        let ping = try RemoteAgentFrameCodec.encode(
            RemoteAgentCommand.ping
        )
        connection.send(
            content: ping,
            completion: .contentProcessed { _ in }
        )
        try await waitForRemoteCondition {
            collector.events.contains(.pong)
        }
    }

    @Test
    func serverTransitionsStartTheListener() {
        let transition = RemoteAgentServerMachine.transition(
            from: .stopped,
            on: .startRequested(port: 47632)
        )

        #expect(transition.state == .starting(port: 47632))
        guard case let .startListener(port) = transition.effect else {
            Issue.record("Expected a listener-start effect")
            return
        }
        #expect(port == 47632)
    }

    @Test
    func serverTransitionsTrackConnectionLifecycle() {
        let identifier = UUID()
        let connection = NWConnection(
            host: "127.0.0.1",
            port: 47632,
            using: .tcp
        )
        defer {
            connection.cancel()
        }
        let opened = RemoteAgentServerMachine.transition(
            from: .running(port: 47632, connectionIDs: []),
            on: .connectionOpened(identifier, connection)
        )
        #expect(
            opened.state == .running(
                port: 47632,
                connectionIDs: [identifier]
            )
        )
        guard case .acceptConnection = opened.effect else {
            Issue.record("Expected an accept-connection effect")
            return
        }

        let closed = RemoteAgentServerMachine.transition(
            from: opened.state,
            on: .connectionClosed(identifier)
        )
        #expect(
            closed.state == .running(
                port: 47632,
                connectionIDs: []
            )
        )
        guard case .closeConnection = closed.effect else {
            Issue.record("Expected a close-connection effect")
            return
        }
    }

    @Test
    func serverTransitionsStopFromAnyActiveState() {
        let starting = RemoteAgentServerMachine.transition(
            from: .starting(port: 47632),
            on: .stopRequested
        )
        #expect(starting.state == .stopped)
        guard case .stopListener = starting.effect else {
            Issue.record("Expected a stop-listener effect")
            return
        }

        let failed = RemoteAgentServerMachine.transition(
            from: .failed(port: 47632, message: "Unavailable"),
            on: .stopRequested
        )
        #expect(failed.state == .stopped)
    }

    @Test
    func frameCodecRoundTripsMultipleCommandsAndKeepsPartialFrames() throws {
        let first = RemoteAgentCommand.subscribe
        let second = RemoteAgentCommand.start(
            taskID: UUID(),
            goal: "Check the deployment"
        )
        var encoded = try RemoteAgentFrameCodec.encode(first)
        encoded.append(try RemoteAgentFrameCodec.encode(second))
        let partial = encoded.prefix(encoded.count - 1)
        var buffer = Data(partial)

        let initial = try RemoteAgentFrameCodec.decode(
            RemoteAgentCommand.self,
            from: &buffer
        )
        #expect(initial == [first])

        buffer.append(encoded.suffix(1))
        let remaining = try RemoteAgentFrameCodec.decode(
            RemoteAgentCommand.self,
            from: &buffer
        )
        #expect(remaining == [second])
        #expect(buffer.isEmpty)
    }

    @Test
    func snapshotMapsDesktopAgentStates() {
        let task = AgentTask(
            id: UUID(),
            goal: "Check the deployment",
            messages: [.user("Check the deployment")],
            stepCount: 2
        )
        let session = AgentProviderSession(
            provider: .googleGeminiNeon,
            transport: .google(
                projectId: "project",
                location: "us",
                modelId: "gemini-4-neon",
                accessToken: "token",
                expiresAt: Date()
            )
        )
        let snapshot = RemoteAgentTaskSnapshot(
            state: .running(
                task,
                session,
                [
                    AgentTool(
                        name: "chrome_devtools_click",
                        description: "Click an element",
                        inputSchema: .object([:])
                    )
                ]
            )
        )

        #expect(snapshot.taskID == task.id)
        #expect(snapshot.goal == "Check the deployment")
        #expect(snapshot.state == .running)
        #expect(snapshot.provider == "google-gemini-neon")
        #expect(snapshot.toolCount == 1)
        #expect(snapshot.stepCount == 2)
    }

    @Test
    func snapshotMapsFailuresWithoutATask() {
        let snapshot = RemoteAgentTaskSnapshot(
            state: .failed(nil, "Enter a task first.")
        )

        #expect(snapshot.state == .failed)
        #expect(snapshot.message == "Enter a task first.")
        #expect(snapshot.taskID == nil)
    }

    @Test
    func connectedPeerDoesNotRestartThePipe() {
        let peerConnected = WebRTCPeerMachine.State.connected(
            localSDP: "local",
            remoteSDP: "remote"
        )
        let transition = RemoteAgentWebRTCMachine.transition(
            from: .connected,
            on: .peerStateChanged(peerConnected)
        )

        #expect(transition.state == .connected)
        #expect(transition.effect == nil)
    }

    @Test
    func webRTCServerDeliversSnapshotsAndAnswersCommands() async throws {
        let machine = DesktopAgentMachine(actors: .preview)
        let server = RemoteAgentServerMachine(machine: machine)
        server.start(port: 0)
        defer {
            server.stop()
        }
        try await waitForRemoteCondition {
            if case .running = server.state {
                return true
            }
            return false
        }
        guard case let .running(serverPort, _) = server.state else {
            Issue.record("The server did not start")
            return
        }

        let answerer = WebRTCPeerMachine()
        let webRTC = RemoteAgentWebRTCMachine(serverPort: serverPort)
        var receiveBuffer = Data()
        var events: [RemoteAgentEvent] = []
        answerer.dataHandler = { data in
            receiveBuffer.append(data)
            events.append(
                contentsOf: (try? RemoteAgentFrameCodec.decode(
                    RemoteAgentEvent.self,
                    from: &receiveBuffer
                )) ?? []
            )
        }
        answerer.start(role: .answerer)
        webRTC.start()
        defer {
            webRTC.stop()
            answerer.stop()
        }

        try await waitForRemoteCondition {
            if case .awaitingAnswer = webRTC.state {
                return true
            }
            return false
        }
        guard case let .awaitingAnswer(offer) = webRTC.state else {
            Issue.record("The WebRTC offer was not created")
            return
        }
        answerer.send(.offerReceived(offer))

        var answer: String?
        for _ in 0..<1000 {
            if case let .connecting(localSDP, _) = answerer.state {
                answer = localSDP
                break
            }
            try await Task.sleep(for: .milliseconds(10))
        }
        guard let answer else {
            Issue.record("The WebRTC answer was not created")
            return
        }
        webRTC.acceptAnswer(answer)

        try await waitForRemoteCondition(timeout: .seconds(10)) {
            webRTC.state == .connected
        }
        try await waitForRemoteCondition(timeout: .seconds(10)) {
            events.contains { event in
                if case .snapshot = event {
                    return true
                }
                return false
            }
        }

        let ping = try RemoteAgentFrameCodec.encode(
            RemoteAgentCommand.ping
        )
        answerer.send(.sendRequested(ping))
        try await waitForRemoteCondition(timeout: .seconds(10)) {
            events.contains(.pong)
        }
    }
}

@MainActor
struct RemoteAgentWebRTCSignalingTests {
    @Test
    func signalingAnswerReachesThePeer() {
        let transition = RemoteAgentWebRTCMachine.transition(
            from: .awaitingAnswer(offer: "offer"),
            on: .signalingSignalReceived(.answer("answer"))
        )

        #expect(transition.state == .connecting)
        #expect(transition.effect == .acceptAnswer("answer"))
    }

    @Test
    func directAnswerStillReachesThePeer() {
        let transition = RemoteAgentWebRTCMachine.transition(
            from: .awaitingAnswer(offer: "offer"),
            on: .answerReceived("answer")
        )

        #expect(transition.state == .connecting)
        #expect(transition.effect == .acceptAnswer("answer"))
    }
}