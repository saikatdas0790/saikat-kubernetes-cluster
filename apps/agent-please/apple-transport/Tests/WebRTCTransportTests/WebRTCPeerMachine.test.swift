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
    func failedPeerCanRestart() {
        let restarted = WebRTCPeerMachine.transition(
            from: .failed(message: "Unavailable"),
            on: .start(role: .offerer)
        )

        #expect(restarted.state == .creatingOffer)
        #expect(restarted.effect == .createOffer)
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

    @Test
    func twoPeersConnectAndExchangeData() async throws {
        let offerer = WebRTCPeerMachine()
        let answerer = WebRTCPeerMachine()
        var receivedData: Data?
        answerer.dataHandler = { receivedData = $0 }
        offerer.start(role: .offerer)
        answerer.start(role: .answerer)
        defer {
            offerer.stop()
            answerer.stop()
        }

        var offer: String?
        for _ in 0..<600 {
            if case let .awaitingAnswer(value) = offerer.state {
                offer = value
                break
            }
            try await Task.sleep(for: .milliseconds(50))
        }
        guard let offer else {
            Issue.record("The offerer did not finish gathering its SDP offer.")
            return
        }

        answerer.send(.offerReceived(offer))
        var answer: String?
        for _ in 0..<600 {
            if case let .connecting(localSDP, _) = answerer.state {
                answer = localSDP
                break
            }
            try await Task.sleep(for: .milliseconds(50))
        }
        guard let answer else {
            Issue.record("The answerer did not finish gathering its SDP answer.")
            return
        }

        offerer.send(.answerReceived(answer))
        var connected = false
        for _ in 0..<600 {
            if case .connected = offerer.state,
               case .connected = answerer.state
            {
                connected = true
                break
            }
            try await Task.sleep(for: .milliseconds(50))
        }
        guard connected else {
            Issue.record(
                "The peers did not connect. Offerer: \(offerer.state); answerer: \(answerer.state)"
            )
            return
        }

        let payload = Data("ping".utf8)
        offerer.send(.sendRequested(payload))
        for _ in 0..<600 {
            if receivedData != nil {
                break
            }
            try await Task.sleep(for: .milliseconds(50))
        }
        #expect(receivedData == payload)
    }
}
