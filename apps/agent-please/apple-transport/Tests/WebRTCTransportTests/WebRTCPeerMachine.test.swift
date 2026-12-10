import Foundation
import Testing
@testable import WebRTCTransport

@MainActor
struct WebRTCPeerMachineTests {
    @Test
    func offerAndAnswerTransitionsReachAConnectedDataChannel() {
        let creating = WebRTCPeerMachine.transition(
            from: .idle,
            on: .start(role: .offerer)
        )
        #expect(creating.state == .creatingOffer)
        #expect(creating.effect == .createOffer)

        let awaitingAnswer = WebRTCPeerMachine.transition(
            from: creating.state,
            on: .localDescriptionGathered("offer")
        )
        #expect(awaitingAnswer.state == .awaitingAnswer(offer: "offer"))

        let connecting = WebRTCPeerMachine.transition(
            from: awaitingAnswer.state,
            on: .answerReceived("answer")
        )
        #expect(
            connecting.state == .connecting(
                localSDP: "offer",
                remoteSDP: "answer"
            )
        )
        #expect(connecting.effect == .acceptAnswer("answer"))

        let connected = WebRTCPeerMachine.transition(
            from: connecting.state,
            on: .dataChannelOpened
        )
        #expect(
            connected.state == .connected(
                localSDP: "offer",
                remoteSDP: "answer"
            )
        )
    }

    @Test
    func answererTransitionsReachAConnectedDataChannel() {
        let awaitingOffer = WebRTCPeerMachine.transition(
            from: .idle,
            on: .start(role: .answerer)
        )
        #expect(awaitingOffer.state == .awaitingOffer)
        #expect(awaitingOffer.effect == .prepareAnswerer)

        let creatingAnswer = WebRTCPeerMachine.transition(
            from: awaitingOffer.state,
            on: .offerReceived("offer")
        )
        #expect(creatingAnswer.state == .creatingAnswer(offer: "offer"))
        #expect(creatingAnswer.effect == .acceptOffer("offer"))

        let connecting = WebRTCPeerMachine.transition(
            from: creatingAnswer.state,
            on: .localDescriptionGathered("answer")
        )
        #expect(
            connecting.state == .connecting(
                localSDP: "answer",
                remoteSDP: "offer"
            )
        )

        let connected = WebRTCPeerMachine.transition(
            from: connecting.state,
            on: .dataChannelOpened
        )
        #expect(
            connected.state == .connected(
                localSDP: "answer",
                remoteSDP: "offer"
            )
        )
    }

    @Test
    func connectedDataChannelSendsAndDeliversMessages() {
        let connected = WebRTCPeerMachine.State.connected(
            localSDP: "local",
            remoteSDP: "remote"
        )
        let payload = Data("ping".utf8)

        let sending = WebRTCPeerMachine.transition(
            from: connected,
            on: .sendRequested(payload)
        )
        #expect(sending.effect == .send(payload))

        let receiving = WebRTCPeerMachine.transition(
            from: connected,
            on: .dataReceived(payload)
        )
        #expect(receiving.effect == .deliver(payload))
    }
}