import Foundation
import Observation

@MainActor
@Observable
public final class RemoteAgentSignalingMachine {
    public enum Role: String, Codable, Equatable, Sendable {
        case desktop
        case controller
    }

    public struct Device: Codable, Equatable, Sendable, Identifiable {
        public let id: String
        public let role: Role
        public let name: String

        public init(id: String, role: Role, name: String) {
            self.id = id
            self.role = role
            self.name = name
        }
    }

    public struct Configuration: Equatable, Sendable {
        public let baseURL: URL
        public let userID: String
        public let role: Role
        public let deviceID: String
        public let deviceName: String
        public let authToken: String?

        public init(
            baseURL: URL,
            userID: String,
            role: Role,
            deviceID: String,
            deviceName: String,
            authToken: String?
        ) {
            self.baseURL = baseURL
            self.userID = userID
            self.role = role
            self.deviceID = deviceID
            self.deviceName = deviceName
            self.authToken = authToken
        }
    }

    public enum Signal: Equatable, Sendable {
        case offer(String)
        case answer(String)
        case ice(String)
    }

    public enum State: Equatable, Sendable {
        case idle
        case connecting(Configuration)
        case connected(Configuration, devices: [Device])
        case failed(String)
    }

    public enum Event: Equatable, Sendable {
        case startRequested(Configuration)
        case socketOpened
        case messageReceived(Data)
        case socketClosed(String?)
        case sendSignal(Signal)
        case stopRequested
    }

    public enum Effect: Equatable, Sendable {
        case open(Configuration)
        case send(Data)
        case deliverSignal(Signal)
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
    public var signalHandler: ((Signal) -> Void)?

    private var socket: SignalingSocketResource?

    public init() {}

    public func start(_ configuration: Configuration) {
        send(.startRequested(configuration))
    }

    public func sendSignal(_ signal: Signal) {
        send(.sendSignal(signal))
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

    public static func transition(
        from state: State,
        on event: Event
    ) -> Transition {
        switch (state, event) {
        case let (.idle, .startRequested(configuration)),
             let (.failed, .startRequested(configuration)):
            return Transition(
                state: .connecting(configuration),
                effect: .open(configuration)
            )

        case let (.connecting(configuration), .socketOpened):
            return Transition(
                state: .connected(configuration, devices: [])
            )

        case let (.connected(configuration, _), .messageReceived(data)):
            guard let message = try? JSONDecoder().decode(
                SignalingWireMessage.self,
                from: data
            ) else {
                return Transition(state: state)
            }
            switch message.type {
            case "presence":
                return Transition(
                    state: .connected(
                        configuration,
                        devices: message.devices ?? []
                    )
                )
            case "signal":
                guard let payload = message.payload else {
                    return Transition(state: state)
                }
                let signal: Signal?
                switch payload.kind {
                case "offer":
                    signal = payload.sdp.map(Signal.offer)
                case "answer":
                    signal = payload.sdp.map(Signal.answer)
                case "ice":
                    signal = payload.candidate.map(Signal.ice)
                default:
                    signal = nil
                }
                guard let signal else {
                    return Transition(state: state)
                }
                return Transition(
                    state: state,
                    effect: .deliverSignal(signal)
                )
            default:
                return Transition(state: state)
            }

        case let (.connecting, .socketClosed(message)):
            return Transition(
                state: .failed(
                    message ?? "The signaling connection closed."
                ),
                effect: .close
            )

        case let (.connected, .socketClosed(message)):
            return Transition(
                state: .failed(
                    message ?? "The signaling connection closed."
                ),
                effect: .close
            )

        case let (.connected, .sendSignal(signal)):
            let payload: [String: Any]
            switch signal {
            case let .offer(sdp):
                payload = ["kind": "offer", "sdp": sdp]
            case let .answer(sdp):
                payload = ["kind": "answer", "sdp": sdp]
            case let .ice(candidate):
                payload = ["kind": "ice", "candidate": candidate]
            }
            let message: [String: Any] = [
                "type": "signal",
                "payload": payload
            ]
            guard let data = try? JSONSerialization.data(
                withJSONObject: message
            ) else {
                return Transition(state: state)
            }
            return Transition(state: state, effect: .send(data))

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
        case let .open(configuration):
            socket?.close()
            guard var components = URLComponents(
                url: configuration.baseURL,
                resolvingAgainstBaseURL: false
            ) else {
                send(.socketClosed("The signaling URL is invalid."))
                return
            }
            components.scheme =
                configuration.baseURL.scheme?.lowercased() == "https"
                ? "wss"
                : "ws"
            components.path =
                "/user/\(configuration.userID)/signaling"
            components.queryItems = [
                URLQueryItem(name: "role", value: configuration.role.rawValue),
                URLQueryItem(name: "deviceId", value: configuration.deviceID),
                URLQueryItem(
                    name: "deviceName",
                    value: configuration.deviceName
                )
            ]
            guard let url = components.url else {
                send(.socketClosed("The signaling URL is invalid."))
                return
            }
            let resource = SignalingSocketResource(
                url: url,
                bearerToken: configuration.authToken,
                onOpen: { [weak self] in
                    Task { @MainActor [weak self] in
                        self?.send(.socketOpened)
                    }
                },
                onMessage: { [weak self] data in
                    Task { @MainActor [weak self] in
                        self?.send(.messageReceived(data))
                    }
                },
                onClose: { [weak self] message in
                    Task { @MainActor [weak self] in
                        self?.send(.socketClosed(message))
                    }
                }
            )
            socket = resource
            resource.start()

        case let .send(data):
            socket?.send(data)

        case let .deliverSignal(signal):
            signalHandler?(signal)

        case .close:
            socket?.close()
            socket = nil
        }
    }
}

private struct SignalingWirePayload: Decodable {
    let kind: String
    let sdp: String?
    let candidate: String?
}

private struct SignalingWireMessage: Decodable {
    let type: String
    let devices: [RemoteAgentSignalingMachine.Device]?
    let payload: SignalingWirePayload?
}

private final class SignalingSocketResource: @unchecked Sendable {
    private let session: URLSession
    private let task: URLSessionWebSocketTask
    private let delegate: SignalingSocketDelegate

    init(
        url: URL,
        bearerToken: String?,
        onOpen: @escaping @Sendable () -> Void,
        onMessage: @escaping @Sendable (Data) -> Void,
        onClose: @escaping @Sendable (String?) -> Void
    ) {
        var request = URLRequest(url: url)
        if let bearerToken {
            request.setValue(
                "Bearer \(bearerToken)",
                forHTTPHeaderField: "Authorization"
            )
        }
        let delegate = SignalingSocketDelegate(
            onOpen: onOpen,
            onMessage: onMessage,
            onClose: onClose
        )
        self.delegate = delegate
        session = URLSession(
            configuration: .default,
            delegate: delegate,
            delegateQueue: nil
        )
        task = session.webSocketTask(with: request)
    }

    func start() {
        task.resume()
        receive()
    }

    func send(_ data: Data) {
        task.send(.data(data)) { [weak self] error in
            if let error {
                self?.delegate.onClose(error.localizedDescription)
            }
        }
    }

    func close() {
        task.cancel(with: .normalClosure, reason: nil)
        session.finishTasksAndInvalidate()
    }

    private func receive() {
        task.receive { [weak self] result in
            switch result {
            case let .success(message):
                switch message {
                case let .string(text):
                    self?.delegate.onMessage(Data(text.utf8))
                case let .data(data):
                    self?.delegate.onMessage(data)
                @unknown default:
                    break
                }
                self?.receive()
            case let .failure(error):
                self?.delegate.onClose(error.localizedDescription)
            }
        }
    }
}

private final class SignalingSocketDelegate: NSObject,
    URLSessionWebSocketDelegate,
    @unchecked Sendable
{
    let onOpen: @Sendable () -> Void
    let onMessage: @Sendable (Data) -> Void
    let onClose: @Sendable (String?) -> Void

    init(
        onOpen: @escaping @Sendable () -> Void,
        onMessage: @escaping @Sendable (Data) -> Void,
        onClose: @escaping @Sendable (String?) -> Void
    ) {
        self.onOpen = onOpen
        self.onMessage = onMessage
        self.onClose = onClose
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didOpenWithProtocol protocol: String?
    ) {
        onOpen()
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
        reason: Data?
    ) {
        let message = reason.flatMap {
            String(data: $0, encoding: .utf8)
        }
        onClose(message)
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        didCompleteWithError error: Error?
    ) {
        if let error {
            onClose(error.localizedDescription)
        }
    }
}