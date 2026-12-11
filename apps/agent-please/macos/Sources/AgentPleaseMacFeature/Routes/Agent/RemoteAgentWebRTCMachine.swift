import Foundation
import WebRTCTransport

@MainActor
@Observable
public final class RemoteAgentWebRTCMachine {
    public enum State: Equatable, Sendable {
        case idle
        case creatingOffer
        case awaitingAnswer(offer: String)
        case connecting
        case connected
        case failed(message: String)
    }

    public enum Event {
        case startRequested
        case answerReceived(String)
        case peerStateChanged(WebRTCPeerMachine.State)
        case peerDataReceived(Data)
        case pipeStateChanged(WebRTCPipeMachine.State)
        case pipeDataReceived(Data)
        case signalingStateChanged(RemoteAgentSignalingMachine.State)
        case signalingSignalReceived(RemoteAgentSignalingMachine.Signal)
        case stopRequested
    }

    public enum Effect: Equatable {
        case startPeer
        case acceptAnswer(String)
        case startPipe
        case stopPipe
        case sendToPeer(Data)
        case sendToPipe(Data)
        case closePeer
    }

    public struct Transition {
        public let state: State
        public let effect: Effect?

        public init(state: State, effect: Effect? = nil) {
            self.state = state
            self.effect = effect
        }
    }

    public private(set) var state: State = .idle
    public let signaling = RemoteAgentSignalingMachine()

    private let serverPort: UInt16
    private let signalingConfiguration:
        RemoteAgentSignalingMachine.Configuration?
    private let peer = WebRTCPeerMachine()
    private var pipe: WebRTCPipeMachine?
    private var sentOffer: String?
    private var controllerIDs: Set<String> = []

    public init(
        serverPort: UInt16 = RemoteAgentServerMachine.defaultPort,
        signalingConfiguration:
            RemoteAgentSignalingMachine.Configuration? = nil
    ) {
        self.serverPort = serverPort
        self.signalingConfiguration = signalingConfiguration
        peer.stateHandler = { [weak self] state in
            self?.send(.peerStateChanged(state))
        }
        peer.dataHandler = { [weak self] data in
            self?.send(.peerDataReceived(data))
        }
        signaling.stateHandler = { [weak self] state in
            self?.send(.signalingStateChanged(state))
        }
        signaling.signalHandler = { [weak self] signal in
            self?.send(.signalingSignalReceived(signal))
        }
    }

    public func start() {
        sentOffer = nil
        controllerIDs = []
        send(.startRequested)
    }

    public func acceptAnswer(_ answer: String) {
        send(.answerReceived(answer))
    }

    public func stop() {
        sentOffer = nil
        controllerIDs = []
        send(.stopRequested)
    }

    public func send(_ event: Event) {
        if case let .signalingStateChanged(
            .connected(_, devices)
        ) = event {
            let currentControllerIDs = Set(
                devices
                    .filter { $0.role == .controller }
                    .map(\.id)
            )
            if currentControllerIDs != controllerIDs {
                controllerIDs = currentControllerIDs
                sentOffer = nil
            }
        }
        let transition = Self.transition(from: state, on: event)
        state = transition.state
        run(transition.effect)
        sendPendingOffer()
    }

    private func sendPendingOffer() {
        guard case let .connected(_, devices) = signaling.state,
              devices.contains(where: { $0.role == .controller }),
              case let .awaitingAnswer(offer) = state,
              sentOffer != offer else {
            return
        }
        sentOffer = offer
        signaling.sendSignal(.offer(offer))
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        switch (state, event) {
        case (.idle, .startRequested),
             (.failed, .startRequested):
            return Transition(state: .creatingOffer, effect: .startPeer)

        case let (.creatingOffer, .peerStateChanged(.awaitingAnswer(offer))):
            return Transition(state: .awaitingAnswer(offer: offer))

        case let (.awaitingAnswer, .answerReceived(answer)),
             let (.awaitingAnswer, .signalingSignalReceived(.answer(answer))):
            return Transition(
                state: .connecting,
                effect: .acceptAnswer(answer)
            )

        case (.creatingOffer, .peerStateChanged(.connecting)),
             (.awaitingAnswer, .peerStateChanged(.connecting)),
             (.connecting, .peerStateChanged(.connecting)):
            return Transition(state: .connecting)

        case (.creatingOffer, .peerStateChanged(.connected)),
             (.awaitingAnswer, .peerStateChanged(.connected)),
             (.connecting, .peerStateChanged(.connected)):
            return Transition(state: .connected, effect: .startPipe)

        case let (_, .peerStateChanged(.failed(message))):
            return Transition(
                state: .failed(message: message),
                effect: .stopPipe
            )

        case let (.connected, .peerDataReceived(data)):
            return Transition(state: state, effect: .sendToPipe(data))

        case let (.connected, .pipeDataReceived(data)):
            return Transition(state: state, effect: .sendToPeer(data))

        case let (.connected, .pipeStateChanged(.failed(message))):
            return Transition(
                state: .failed(message: message),
                effect: .closePeer
            )

        case (_, .stopRequested):
            return Transition(state: .idle, effect: .closePeer)

        default:
            return Transition(state: state)
        }
    }

    private func run(_ effect: Effect?) {
        guard let effect else {
            return
        }
        switch effect {
        case .startPeer:
            peer.start(role: .offerer)
            if let signalingConfiguration {
                signaling.start(signalingConfiguration)
            }

        case .acceptAnswer(let answer):
            peer.send(.answerReceived(answer))

        case .startPipe:
            let pipe = WebRTCPipeMachine()
            self.pipe = pipe
            pipe.stateHandler = { [weak self] state in
                self?.send(.pipeStateChanged(state))
            }
            pipe.dataHandler = { [weak self] data in
                self?.send(.pipeDataReceived(data))
            }
            pipe.start(
                mode: .connector(
                    host: "127.0.0.1",
                    port: serverPort
                )
            )

        case .stopPipe:
            pipe?.stop()
            pipe = nil

        case .sendToPeer(let data):
            peer.send(.sendRequested(data))

        case .sendToPipe(let data):
            pipe?.send(data)

        case .closePeer:
            pipe?.stop()
            pipe = nil
            peer.stop()
            signaling.stop()
        }
    }
}
