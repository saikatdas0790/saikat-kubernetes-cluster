import Foundation
import Testing
@testable import WebRTCTransport

@MainActor
struct WebRTCPipeMachineTests {
    @Test
    func listenerStartsAndAcceptsAConnection() {
        let starting = WebRTCPipeMachine.transition(
            from: .idle,
            on: .start(.listener(port: 47633))
        )
        #expect(starting.state == .listening(port: 47633))
        #expect(starting.effect == .startListener(47633))

        let ready = WebRTCPipeMachine.transition(
            from: starting.state,
            on: .listenerReady(47633)
        )
        #expect(ready.state == .listening(port: 47633))

        let connecting = WebRTCPipeMachine.transition(
            from: ready.state,
            on: .connectionOpened
        )
        #expect(connecting.state == .connecting)
        #expect(connecting.effect == .acceptConnection)

        let connected = WebRTCPipeMachine.transition(
            from: connecting.state,
            on: .connectionReady
        )
        #expect(connected.state == .connected)
    }

    @Test
    func connectorStartsAndSendsDataOnlyWhenConnected() {
        let starting = WebRTCPipeMachine.transition(
            from: .idle,
            on: .start(.connector(host: "127.0.0.1", port: 47632))
        )
        #expect(starting.state == .connecting)
        #expect(
            starting.effect == .startConnector(
                host: "127.0.0.1",
                port: 47632
            )
        )

        let connected = WebRTCPipeMachine.transition(
            from: starting.state,
            on: .connectionReady
        )
        let payload = Data("hello".utf8)
        let sending = WebRTCPipeMachine.transition(
            from: connected.state,
            on: .sendRequested(payload)
        )
        #expect(sending.effect == .send(payload))

        let receiving = WebRTCPipeMachine.transition(
            from: connected.state,
            on: .dataReceived(payload)
        )
        #expect(receiving.effect == .emitData(payload))
    }

    @Test
    func stopAndFailureReturnToSafeStates() {
        let stopped = WebRTCPipeMachine.transition(
            from: .connected,
            on: .stopRequested
        )
        #expect(stopped.state == .idle)
        #expect(stopped.effect == .stopAll)

        let failed = WebRTCPipeMachine.transition(
            from: .connected,
            on: .connectionClosed
        )
        #expect(
            failed.state == .failed(
                message: "The local transport connection closed."
            )
        )
        #expect(failed.effect == .stopAll)

        let restarted = WebRTCPipeMachine.transition(
            from: failed.state,
            on: .start(.listener(port: 47633))
        )
        #expect(restarted.state == .listening(port: 47633))
    }
}
