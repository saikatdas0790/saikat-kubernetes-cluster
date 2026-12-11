import Foundation
import Testing
@testable import AgentPleaseMacFeature

@MainActor
struct RemoteAgentSignalingMachineTests {
    private let configuration =
        RemoteAgentSignalingMachine.Configuration(
            baseURL: URL(string: "https://api.agentp.lease")!,
            userID: "user-id",
            role: .desktop,
            deviceID: "desktop-1",
            deviceName: "Test Mac",
            authToken: "token"
        )

    @Test
    func startConnectsAndReceivesPresence() {
        let starting =
            RemoteAgentSignalingMachine.transition(
                from: .idle,
                on: .startRequested(configuration)
            )
        #expect(starting.state == .connecting(configuration))
        #expect(starting.effect == .open(configuration))

        let connected =
            RemoteAgentSignalingMachine.transition(
                from: starting.state,
                on: .socketOpened
            )
        #expect(
            connected.state
                == .connected(configuration, devices: [])
        )

        let presence = Data(
            #"{"type":"presence","devices":[{"id":"controller-1","role":"controller","name":"iPhone"}]}"#.utf8
        )
        let updated =
            RemoteAgentSignalingMachine.transition(
                from: connected.state,
                on: .messageReceived(presence)
            )
        #expect(
            updated.state
                == .connected(
                    configuration,
                    devices: [
                        RemoteAgentSignalingMachine.Device(
                            id: "controller-1",
                            role: .controller,
                            name: "iPhone"
                        )
                    ]
                )
        )
    }

    @Test
    func signalMessagesBecomeEffects() {
        let data = Data(
            #"{"type":"signal","from":{"id":"desktop-1","role":"desktop","name":"Mac"},"payload":{"kind":"offer","sdp":"offer-sdp"}}"#.utf8
        )
        let transition =
            RemoteAgentSignalingMachine.transition(
                from: .connected(configuration, devices: []),
                on: .messageReceived(data)
            )

        #expect(transition.effect == .deliverSignal(.offer("offer-sdp")))
    }

    @Test
    func outgoingSignalsAreEncoded() throws {
        let transition =
            RemoteAgentSignalingMachine.transition(
                from: .connected(configuration, devices: []),
                on: .sendSignal(.answer("answer-sdp"))
            )
        guard case let .send(data) = transition.effect else {
            Issue.record("Expected a send effect")
            return
        }
        let json = try JSONSerialization.jsonObject(
            with: data
        ) as? [String: Any]
        let payload = json?["payload"] as? [String: Any]
        #expect(json?["type"] as? String == "signal")
        #expect(payload?["kind"] as? String == "answer")
        #expect(payload?["sdp"] as? String == "answer-sdp")
    }

    @Test
    func stopClosesTheSocket() {
        let transition =
            RemoteAgentSignalingMachine.transition(
                from: .connected(configuration, devices: []),
                on: .stopRequested
            )

        #expect(transition.state == .idle)
        #expect(transition.effect == .close)
    }
}