import Foundation
import Network

@MainActor
@Observable
public final class WebRTCPipeMachine {
    public enum Mode: Equatable, Sendable {
        case listener(port: UInt16)
        case connector(host: String, port: UInt16)
    }

    public enum State: Equatable, Sendable {
        case idle
        case listening(port: UInt16)
        case connecting
        case connected
        case failed(message: String)
    }

    public enum Event: Sendable {
        case start(Mode)
        case listenerReady(UInt16)
        case listenerFailed(String)
        case connectionOpened
        case connectionReady
        case connectionFailed(String)
        case connectionClosed
        case dataReceived(Data)
        case sendRequested(Data)
        case stopRequested
    }

    public enum Effect: Equatable, Sendable {
        case startListener(UInt16)
        case startConnector(host: String, port: UInt16)
        case acceptConnection
        case send(Data)
        case emitData(Data)
        case stopAll
    }

    public struct Transition: Equatable, Sendable {
        public let state: State
        public let effect: Effect?

        public init(state: State, effect: Effect? = nil) {
            self.state = state
            self.effect = effect
        }
    }

    public private(set) var state: State = .idle {
        didSet {
            stateHandler?(state)
        }
    }
    public var stateHandler: ((State) -> Void)?
    public var dataHandler: ((Data) -> Void)?

    private var listener: NWListener?
    private var connection: NWConnection?
    private var pendingConnection: NWConnection?

    public init() {}

    public func start(mode: Mode) {
        send(.start(mode))
    }

    public func send(_ data: Data) {
        send(.sendRequested(data))
    }

    public func stop() {
        send(.stopRequested)
    }

    public func send(_ event: Event) {
        let transition = Self.transition(from: state, on: event)
        state = transition.state
        run(transition.effect)
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        switch (state, event) {
        case let (.idle, .start(.listener(port))),
             let (.failed, .start(.listener(port))):
            return Transition(
                state: .listening(port: port),
                effect: .startListener(port)
            )

        case let (.idle, .start(.connector(host, port))),
             let (.failed, .start(.connector(host, port))):
            return Transition(
                state: .connecting,
                effect: .startConnector(host: host, port: port)
            )

        case let (.listening, .listenerReady(port)):
            return Transition(state: .listening(port: port))

        case let (.listening, .listenerFailed(message)),
             let (.connecting, .connectionFailed(message)):
            return Transition(
                state: .failed(message: message),
                effect: .stopAll
            )

        case (.listening, .connectionOpened):
            return Transition(
                state: .connecting,
                effect: .acceptConnection
            )

        case (.connecting, .connectionReady):
            return Transition(state: .connected)

        case (.connecting, .connectionClosed),
             (.connected, .connectionClosed):
            return Transition(
                state: .failed(
                    message: "The local transport connection closed."
                ),
                effect: .stopAll
            )

        case let (.connected, .dataReceived(data)):
            return Transition(state: state, effect: .emitData(data))

        case let (.connected, .sendRequested(data)):
            return Transition(state: state, effect: .send(data))

        case (_, .stopRequested):
            return Transition(state: .idle, effect: .stopAll)

        default:
            return Transition(state: state)
        }
    }

    private func run(_ effect: Effect?) {
        guard let effect else {
            return
        }
        switch effect {
        case let .startListener(port):
            let parameters = NWParameters.tcp
            parameters.allowLocalEndpointReuse = true
            parameters.acceptLocalOnly = true
            let listener: NWListener
            do {
                listener = try NWListener(
                    using: parameters,
                    on: NWEndpoint.Port(rawValue: port) ?? .any
                )
            } catch {
                send(.listenerFailed(error.localizedDescription))
                return
            }
            self.listener = listener
            listener.stateUpdateHandler = { [weak self] listenerState in
                Task { @MainActor [weak self] in
                    self?.handleListenerState(listenerState)
                }
            }
            listener.newConnectionHandler = { [weak self] connection in
                Task { @MainActor [weak self] in
                    self?.pendingConnection = connection
                    self?.send(.connectionOpened)
                }
            }
            listener.start(queue: .main)

        case let .startConnector(host, port):
            let connection = NWConnection(
                host: NWEndpoint.Host(host),
                port: NWEndpoint.Port(rawValue: port) ?? .any,
                using: .tcp
            )
            self.connection = connection
            start(connection)

        case .acceptConnection:
            guard let pendingConnection else {
                send(.connectionFailed("No local connection was available."))
                return
            }
            self.pendingConnection = nil
            self.connection = pendingConnection
            listener?.cancel()
            listener = nil
            start(pendingConnection)

        case .send(let data):
            connection?.send(
                content: data,
                completion: .contentProcessed { _ in }
            )

        case .emitData(let data):
            dataHandler?(data)

        case .stopAll:
            listener?.cancel()
            listener = nil
            connection?.cancel()
            connection = nil
            pendingConnection = nil
        }
    }

    private func start(_ connection: NWConnection) {
        connection.stateUpdateHandler = { [weak self] connectionState in
            Task { @MainActor [weak self] in
                self?.handleConnectionState(connectionState)
            }
        }
        connection.start(queue: .main)
        receive(on: connection)
    }

    private func handleListenerState(_ listenerState: NWListener.State) {
        switch listenerState {
        case .ready:
            send(.listenerReady(listener?.port?.rawValue ?? 0))
        case let .failed(error):
            send(.listenerFailed(error.localizedDescription))
        case .cancelled:
            break
        default:
            break
        }
    }

    private func handleConnectionState(_ connectionState: NWConnection.State) {
        switch connectionState {
        case .ready:
            send(.connectionReady)
        case let .failed(error):
            send(.connectionFailed(error.localizedDescription))
        case .cancelled:
            send(.connectionClosed)
        default:
            break
        }
    }

    private func receive(on connection: NWConnection) {
        connection.receive(
            minimumIncompleteLength: 1,
            maximumLength: 65_536
        ) { [weak self] data, _, isComplete, error in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }
                if let data, !data.isEmpty {
                    self.send(.dataReceived(data))
                }
                if let error {
                    self.send(.connectionFailed(error.localizedDescription))
                    return
                }
                if isComplete {
                    self.send(.connectionClosed)
                    return
                }
                self.receive(on: connection)
            }
        }
    }
}