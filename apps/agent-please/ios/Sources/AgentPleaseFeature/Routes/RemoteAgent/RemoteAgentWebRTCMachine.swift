import Foundation
import WebRTCTransport

@MainActor
@Observable
public final class RemoteAgentWebRTCMachine {
    public static let clientPort: UInt16 = 47633

    public enum State: Equatable, Sendable {
        case idle
        case awaitingOffer
        case connecting(answer: String?)
        case connected
        case failed(message: String)
    }

    public enum Event {
        case startRequested
        case offerReceived(String)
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
        case acceptOffer(String)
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

    private let signalingConfiguration:
        RemoteAgentSignalingMachine.Configuration?
    private let peer = WebRTCPeerMachine()
    private var pipe: WebRTCPipeMachine?
    private var sentAnswer: String?
    private var desktopIDs: Set<String> = []

    public init(
        signalingConfiguration:
            RemoteAgentSignalingMachine.Configuration? = nil
    ) {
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
        sentAnswer = nil
        desktopIDs = []
        send(.startRequested)
    }

    public func acceptOffer(_ offer: String) {
        send(.offerReceived(offer))
    }

    public func stop() {
        sentAnswer = nil
        desktopIDs = []
        send(.stopRequested)
    }

    public func send(_ event: Event) {
        if case let .signalingStateChanged(
            .connected(_, devices)
        ) = event {
            let currentDesktopIDs = Set(
                devices
                    .filter { $0.role == .desktop }
                    .map(\.id)
            )
            if currentDesktopIDs != desktopIDs {
                desktopIDs = currentDesktopIDs
                sentAnswer = nil
            }
        }
        let transition = Self.transition(from: state, on: event)
        state = transition.state
        run(transition.effect)
        sendPendingAnswer()
    }

    private func sendPendingAnswer() {
        guard case let .connected(_, devices) = signaling.state,
              devices.contains(where: { $0.role == .desktop }),
              case let .connecting(answer) = state,
              let answer,
              sentAnswer != answer else {
            return
        }
        sentAnswer = answer
        signaling.sendSignal(.answer(answer))
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        switch (state, event) {
        case (.idle, .startRequested),
             (.failed, .startRequested):
            return Transition(state: .awaitingOffer, effect: .startPeer)

        case let (.awaitingOffer, .offerReceived(offer)),
             let (.awaitingOffer, .signalingSignalReceived(.offer(offer))):
            return Transition(
                state: .connecting(answer: nil),
                effect: .acceptOffer(offer)
            )

        case let (.awaitingOffer, .peerStateChanged(.connecting(localSDP, _))),
             let (.connecting, .peerStateChanged(.connecting(localSDP, _))):
            return Transition(state: .connecting(answer: localSDP))

        case (.awaitingOffer, .peerStateChanged(.connected)),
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
            peer.start(role: .answerer)
            if let signalingConfiguration {
                signaling.start(signalingConfiguration)
            }

        case .acceptOffer(let offer):
            peer.send(.offerReceived(offer))

        case .startPipe:
            let pipe = WebRTCPipeMachine()
            self.pipe = pipe
            pipe.stateHandler = { [weak self] state in
                self?.send(.pipeStateChanged(state))
            }
            pipe.dataHandler = { [weak self] data in
                self?.send(.pipeDataReceived(data))
            }
            pipe.start(mode: .listener(port: Self.clientPort))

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
