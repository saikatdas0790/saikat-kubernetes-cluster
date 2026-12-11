import Foundation
import Testing
import WebRTCTransport
@testable import AgentPleaseFeature

@MainActor
struct RemoteAgentWebRTCMachineTests {
    @Test
    func offerAndAnswerTransitionsReachConnectedTransport() {
        let starting = RemoteAgentWebRTCMachine.transition(
            from: .idle,
            on: .startRequested
        )
        #expect(starting.state == .awaitingOffer)
        #expect(starting.effect == .startPeer)

        let offered = RemoteAgentWebRTCMachine.transition(
            from: starting.state,
            on: .offerReceived("offer")
        )
        #expect(offered.state == .connecting(answer: nil))
        #expect(offered.effect == .acceptOffer("offer"))

        let answered = RemoteAgentWebRTCMachine.transition(
            from: offered.state,
            on: .peerStateChanged(
                .connecting(localSDP: "answer", remoteSDP: "offer")
            )
        )
        #expect(answered.state == .connecting(answer: "answer"))

        let peerConnected = WebRTCPeerMachine.State.connected(
            localSDP: "answer",
            remoteSDP: "offer"
        )
        let connected = RemoteAgentWebRTCMachine.transition(
            from: answered.state,
            on: .peerStateChanged(peerConnected)
        )
        #expect(connected.state == .connected)
        #expect(connected.effect == .startPipe)
    }

    @Test
    func connectedTransportStartsOnlyOnePipe() {
        let peerConnected = WebRTCPeerMachine.State.connected(
            localSDP: "answer",
            remoteSDP: "offer"
        )
        let transition = RemoteAgentWebRTCMachine.transition(
            from: .connected,
            on: .peerStateChanged(peerConnected)
        )

        #expect(transition.state == .connected)
        #expect(transition.effect == nil)
    }

    @Test
    func connectedTransportForwardsDataBothWays() {
        let payload = Data("hello".utf8)
        let fromPeer = RemoteAgentWebRTCMachine.transition(
            from: .connected,
            on: .peerDataReceived(payload)
        )
        #expect(fromPeer.effect == .sendToPipe(payload))

        let fromPipe = RemoteAgentWebRTCMachine.transition(
            from: .connected,
            on: .pipeDataReceived(payload)
        )
        #expect(fromPipe.effect == .sendToPeer(payload))
    }

    @Test
    func stopClosesTheTransport() {
        let transition = RemoteAgentWebRTCMachine.transition(
            from: .connected,
            on: .stopRequested
        )

        #expect(transition.state == .idle)
        #expect(transition.effect == .closePeer)
    }
}

@MainActor
struct RemoteAgentWebRTCSignalingTests {
    @Test
    func signalingOfferReachesThePeer() {
        let transition = RemoteAgentWebRTCMachine.transition(
            from: .awaitingOffer,
            on: .signalingSignalReceived(.offer("offer"))
        )

        #expect(transition.state == .connecting(answer: nil))
        #expect(transition.effect == .acceptOffer("offer"))
    }

    @Test
    func directOfferStillReachesThePeer() {
        let transition = RemoteAgentWebRTCMachine.transition(
            from: .awaitingOffer,
            on: .offerReceived("offer")
        )

        #expect(transition.state == .connecting(answer: nil))
        #expect(transition.effect == .acceptOffer("offer"))
    }
}
