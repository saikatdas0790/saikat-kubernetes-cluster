import Foundation
import WebRTC

@MainActor
@Observable
public final class WebRTCPeerMachine {
    public enum Role: Equatable, Sendable {
        case offerer
        case answerer
    }

    public enum State: Equatable, Sendable {
        case idle
        case creatingOffer
        case awaitingOffer
        case awaitingAnswer(offer: String)
        case creatingAnswer(offer: String)
        case connecting(localSDP: String, remoteSDP: String)
        case connected(localSDP: String, remoteSDP: String)
        case failed(message: String)
    }

    public enum Event: Sendable {
        case start(role: Role)
        case offerReceived(String)
        case answerReceived(String)
        case localDescriptionGathered(String)
        case dataChannelOpened
        case dataChannelClosed
        case dataReceived(Data)
        case sendRequested(Data)
        case failed(String)
        case stopRequested
    }

    public enum Effect: Equatable, Sendable {
        case createOffer
        case prepareAnswerer
        case acceptOffer(String)
        case acceptAnswer(String)
        case send(Data)
        case deliver(Data)
        case close
    }

    public struct Transition: Equatable, Sendable {
        public let state: State
        public let effect: Effect?

        public init(state: State, effect: Effect? = nil) {
            self.state = state
            self.effect = effect
        }
    }

    public private(set) var state: State = .idle
    public var stateHandler: ((State) -> Void)?
    public var dataHandler: ((Data) -> Void)?

    private let iceServers: [String]
    private var resource: WebRTCPeerResource?

    public init(iceServers: [String] = ["stun:stun.l.google.com:19302"]) {
        self.iceServers = iceServers
    }

    public func start(role: Role) {
        send(.start(role: role))
    }

    public func stop() {
        send(.stopRequested)
    }

    public func send(_ event: Event) {
        let transition = Self.transition(from: state, on: event)
        state = transition.state
        stateHandler?(state)
        run(transition.effect)
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        switch (state, event) {
        case (.idle, .start(.offerer)),
             (.failed, .start(.offerer)):
            return Transition(state: .creatingOffer, effect: .createOffer)

        case (.idle, .start(.answerer)),
             (.failed, .start(.answerer)):
            return Transition(state: .awaitingOffer, effect: .prepareAnswerer)

        case (.creatingOffer, .localDescriptionGathered(let offer)):
            return Transition(state: .awaitingAnswer(offer: offer))

        case let (.awaitingAnswer(offer), .answerReceived(answer)):
            return Transition(
                state: .connecting(localSDP: offer, remoteSDP: answer),
                effect: .acceptAnswer(answer)
            )

        case (.awaitingOffer, .offerReceived(let offer)):
            return Transition(
                state: .creatingAnswer(offer: offer),
                effect: .acceptOffer(offer)
            )

        case let (.creatingAnswer(offer), .localDescriptionGathered(answer)):
            return Transition(
                state: .connecting(localSDP: answer, remoteSDP: offer)
            )

        case let (.connecting(localSDP, remoteSDP), .dataChannelOpened):
            return Transition(
                state: .connected(localSDP: localSDP, remoteSDP: remoteSDP)
            )

        case (.connected, .dataReceived(let data)):
            return Transition(state: state, effect: .deliver(data))

        case (.connected, .sendRequested(let data)):
            return Transition(state: state, effect: .send(data))

        case (.connected, .dataChannelClosed):
            return Transition(state: .idle, effect: .close)

        case (_, .failed(let message)):
            return Transition(state: .failed(message: message), effect: .close)

        case (_, .stopRequested):
            return Transition(state: .idle, effect: .close)

        default:
            return Transition(state: state)
        }
    }

    private func run(_ effect: Effect?) {
        guard let effect else {
            return
        }
        switch effect {
        case .createOffer:
            do {
                let resource = try WebRTCPeerResource(iceServers: iceServers)
                self.resource = resource
                configure(resource)
                let channelConfiguration = RTCDataChannelConfiguration()
                channelConfiguration.isOrdered = true
                resource.dataChannel = resource.peerConnection.dataChannel(
                    forLabel: "agent-please-control",
                    configuration: channelConfiguration
                )
                resource.dataChannel?.delegate = resource.delegate
                resource.createOffer()
            } catch {
                send(.failed(error.localizedDescription))
            }

        case .prepareAnswerer:
            do {
                let resource = try WebRTCPeerResource(iceServers: iceServers)
                self.resource = resource
                configure(resource)
            } catch {
                send(.failed(error.localizedDescription))
            }

        case .acceptOffer(let offer):
            resource?.acceptOffer(offer)

        case .acceptAnswer(let answer):
            resource?.acceptAnswer(answer)

        case .send(let data):
            resource?.send(data)

        case .deliver(let data):
            dataHandler?(data)

        case .close:
            resource?.close()
            resource = nil
        }
    }

    private func configure(_ resource: WebRTCPeerResource) {
        resource.delegate.eventHandler = { [weak self] event in
            Task { @MainActor [weak self] in
                self?.send(event)
            }
        }
        resource.delegate.dataChannelHandler = { [weak self, weak resource] reference in
            Task { @MainActor [weak self, weak resource] in
                resource?.dataChannel = reference.value
                self?.send(.dataChannelOpened)
            }
        }
    }
}

private struct WebRTCDataChannelReference: @unchecked Sendable {
    let value: RTCDataChannel
}

private final class WebRTCPeerDelegate: NSObject,
    RTCPeerConnectionDelegate,
    RTCDataChannelDelegate,
    @unchecked Sendable
{
    var eventHandler: (@Sendable (WebRTCPeerMachine.Event) -> Void)?
    var dataChannelHandler: (@Sendable (WebRTCDataChannelReference) -> Void)?

    func peerConnection(
        _ peerConnection: RTCPeerConnection,
        didChange stateChanged: RTCSignalingState
    ) {}

    func peerConnection(
        _ peerConnection: RTCPeerConnection,
        didAdd stream: RTCMediaStream
    ) {}

    func peerConnection(
        _ peerConnection: RTCPeerConnection,
        didRemove stream: RTCMediaStream
    ) {}

    func peerConnectionShouldNegotiate(
        _ peerConnection: RTCPeerConnection
    ) {}

    func peerConnection(
        _ peerConnection: RTCPeerConnection,
        didChange newState: RTCIceConnectionState
    ) {}

    func peerConnection(
        _ peerConnection: RTCPeerConnection,
        didChange newState: RTCIceGatheringState
    ) {
        guard newState == .complete,
              let localDescription = peerConnection.localDescription?.sdp
        else {
            return
        }
        eventHandler?(.localDescriptionGathered(localDescription))
    }

    func peerConnection(
        _ peerConnection: RTCPeerConnection,
        didGenerate candidate: RTCIceCandidate
    ) {}

    func peerConnection(
        _ peerConnection: RTCPeerConnection,
        didRemove candidates: [RTCIceCandidate]
    ) {}

    func peerConnection(
        _ peerConnection: RTCPeerConnection,
        didOpen dataChannel: RTCDataChannel
    ) {
        dataChannel.delegate = self
        dataChannelHandler?(WebRTCDataChannelReference(value: dataChannel))
    }

    func peerConnection(
        _ peerConnection: RTCPeerConnection,
        didChange newState: RTCPeerConnectionState
    ) {
        switch newState {
        case .failed, .disconnected:
            eventHandler?(.failed("The WebRTC peer connection was lost."))
        case .closed:
            eventHandler?(.dataChannelClosed)
        default:
            break
        }
    }

    func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
        switch dataChannel.readyState {
        case .open:
            eventHandler?(.dataChannelOpened)
        case .closed:
            eventHandler?(.dataChannelClosed)
        default:
            break
        }
    }

    func dataChannel(
        _ dataChannel: RTCDataChannel,
        didReceiveMessageWith buffer: RTCDataBuffer
    ) {
        eventHandler?(.dataReceived(buffer.data))
    }
}

private final class WebRTCPeerResource: @unchecked Sendable {
    let factory: RTCPeerConnectionFactory
    let peerConnection: RTCPeerConnection
    let delegate: WebRTCPeerDelegate
    var dataChannel: RTCDataChannel?

    init(iceServers: [String]) throws {
        factory = RTCPeerConnectionFactory()
        delegate = WebRTCPeerDelegate()
        let configuration = RTCConfiguration()
        configuration.sdpSemantics = .unifiedPlan
        configuration.continualGatheringPolicy = .gatherOnce
        configuration.iceServers = iceServers.isEmpty
            ? []
            : [RTCIceServer(urlStrings: iceServers)]
        let constraints = RTCMediaConstraints(
            mandatoryConstraints: nil,
            optionalConstraints: nil
        )
        guard let peerConnection = factory.peerConnection(
            with: configuration,
            constraints: constraints,
            delegate: delegate
        ) else {
            throw WebRTCPeerError.peerConnectionUnavailable
        }
        self.peerConnection = peerConnection
    }

    func createOffer() {
        let constraints = RTCMediaConstraints(
            mandatoryConstraints: nil,
            optionalConstraints: nil
        )
        peerConnection.offer(for: constraints) { [weak self] description, error in
            guard let self else {
                return
            }
            if let error {
                self.delegate.eventHandler?(
                    .failed(error.localizedDescription)
                )
                return
            }
            guard let description else {
                self.delegate.eventHandler?(
                    .failed("WebRTC did not create an offer.")
                )
                return
            }
            let offer = RTCSessionDescription(
                type: .offer,
                sdp: description.sdp
            )
            self.peerConnection.setLocalDescription(offer) { [weak self] error in
                guard let self, let error else {
                    return
                }
                self.delegate.eventHandler?(
                    .failed(error.localizedDescription)
                )
            }
        }
    }

    func acceptOffer(_ offer: String) {
        let description = RTCSessionDescription(type: .offer, sdp: offer)
        peerConnection.setRemoteDescription(description) { [weak self] error in
            if let error {
                self?.delegate.eventHandler?(
                    .failed(error.localizedDescription)
                )
                return
            }
            self?.createAnswer()
        }
    }

    func acceptAnswer(_ answer: String) {
        let description = RTCSessionDescription(type: .answer, sdp: answer)
        peerConnection.setRemoteDescription(description) { [weak self] error in
            if let error {
                self?.delegate.eventHandler?(
                    .failed(error.localizedDescription)
                )
            }
        }
    }

    func send(_ data: Data) {
        guard let dataChannel, dataChannel.readyState == .open else {
            delegate.eventHandler?(.failed("The WebRTC data channel is not open."))
            return
        }
        let buffer = RTCDataBuffer(data: data, isBinary: true)
        if !dataChannel.sendData(buffer) {
            delegate.eventHandler?(
                .failed("The WebRTC data channel could not send the message.")
            )
        }
    }

    func close() {
        dataChannel?.close()
        dataChannel = nil
        peerConnection.close()
    }

    private func createAnswer() {
        let constraints = RTCMediaConstraints(
            mandatoryConstraints: nil,
            optionalConstraints: nil
        )
        peerConnection.answer(for: constraints) { [weak self] description, error in
            guard let self else {
                return
            }
            if let error {
                self.delegate.eventHandler?(
                    .failed(error.localizedDescription)
                )
                return
            }
            guard let description else {
                self.delegate.eventHandler?(
                    .failed("WebRTC did not create an answer.")
                )
                return
            }
            let answer = RTCSessionDescription(
                type: .answer,
                sdp: description.sdp
            )
            self.peerConnection.setLocalDescription(answer) { [weak self] error in
                guard let self, let error else {
                    return
                }
                self.delegate.eventHandler?(
                    .failed(error.localizedDescription)
                )
            }
        }
    }
}

private enum WebRTCPeerError: LocalizedError {
    case peerConnectionUnavailable

    var errorDescription: String? {
        "WebRTC could not create a peer connection."
    }
}