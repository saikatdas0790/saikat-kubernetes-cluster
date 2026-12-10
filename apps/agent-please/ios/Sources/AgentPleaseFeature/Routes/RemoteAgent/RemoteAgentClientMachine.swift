import Foundation
import Network
import Observation

@MainActor
public protocol RemoteAgentClientConnection: AnyObject {
    func send(_ command: RemoteAgentCommand) async throws
    func cancel()
}

@MainActor
@Observable
public final class RemoteAgentClientMachine {
    public enum State: Equatable, Sendable {
        case disconnected
        case connecting(host: String, port: UInt16)
        case connected(
            host: String,
            port: UInt16,
            snapshot: RemoteAgentTaskSnapshot
        )
        case failed(host: String, port: UInt16, message: String)
    }

    public enum Event: Equatable, Sendable {
        case connectRequested(host: String, port: UInt16)
        case connectionEstablished
        case eventReceived(RemoteAgentEvent)
        case connectionClosed(String?)
        case disconnectRequested
        case startRequested(taskID: UUID, goal: String)
        case stopRequested
        case pingRequested
        case failed(String)
    }

    public enum Effect: Equatable, Sendable {
        case open(host: String, port: UInt16)
        case send(RemoteAgentCommand)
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

    public struct Actors: Sendable {
        public var open: @MainActor (
            String,
            UInt16,
            @escaping @MainActor () -> Void,
            @escaping @MainActor (RemoteAgentEvent) -> Void,
            @escaping @MainActor (String?) -> Void
        ) -> any RemoteAgentClientConnection
        public var send: @MainActor (
            any RemoteAgentClientConnection,
            RemoteAgentCommand
        ) async throws -> Void

        public init(
            open: @escaping @MainActor (
                String,
                UInt16,
                @escaping @MainActor () -> Void,
                @escaping @MainActor (RemoteAgentEvent) -> Void,
                @escaping @MainActor (String?) -> Void
            ) -> any RemoteAgentClientConnection,
            send: @escaping @MainActor (
                any RemoteAgentClientConnection,
                RemoteAgentCommand
            ) async throws -> Void
        ) {
            self.open = open
            self.send = send
        }
    }

    public private(set) var state: State

    private let actors: Actors
    private var connection: (any RemoteAgentClientConnection)?
    private var effectTask: Task<Void, Never>?

    public init(
        state: State = .disconnected,
        actors: Actors
    ) {
        self.state = state
        self.actors = actors
    }

    public func send(_ event: Event) {
        let transition = Self.transition(from: state, on: event)
        state = transition.state
        run(transition.effect)
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        switch (state, event) {
        case let (.disconnected, .connectRequested(host, port)),
             let (.failed, .connectRequested(host, port)):
            let trimmedHost = host.trimmingCharacters(
                in: .whitespacesAndNewlines
            )
            guard !trimmedHost.isEmpty else {
                return Transition(
                    state: .failed(
                        host: host,
                        port: port,
                        message: "Enter the desktop address first."
                    )
                )
            }
            return Transition(
                state: .connecting(host: trimmedHost, port: port),
                effect: .open(host: trimmedHost, port: port)
            )

        case let (.connecting(host, port), .connectionEstablished):
            return Transition(
                state: .connected(
                    host: host,
                    port: port,
                    snapshot: .idle
                ),
                effect: .send(.subscribe)
            )

        case let (.connecting(host, port), .connectionClosed(message)):
            return Transition(
                state: .failed(
                    host: host,
                    port: port,
                    message: message ?? "The desktop could not be reached."
                )
            )

        case let (.connected(host, port, _), .eventReceived(event)):
            switch event {
            case let .snapshot(snapshot):
                return Transition(
                    state: .connected(
                        host: host,
                        port: port,
                        snapshot: snapshot
                    )
                )
            case let .error(message):
                return Transition(
                    state: .failed(host: host, port: port, message: message)
                )
            case .pong:
                return Transition(state: state)
            }

        case let (.connected(host, port, _), .connectionClosed(message)):
            return Transition(
                state: .failed(
                    host: host,
                    port: port,
                    message: message ?? "The desktop disconnected."
                )
            )

        case (.connecting, .disconnectRequested),
             (.connected, .disconnectRequested),
             (.failed, .disconnectRequested):
            return Transition(state: .disconnected, effect: .close)

        case let (.connected, .startRequested(taskID, goal)):
            let trimmedGoal = goal.trimmingCharacters(
                in: .whitespacesAndNewlines
            )
            guard !trimmedGoal.isEmpty else {
                return Transition(
                    state: .failed(
                        host: state.host,
                        port: state.port,
                        message: "Enter a task first."
                    )
                )
            }
            return Transition(
                state: state,
                effect: .send(
                    .start(taskID: taskID, goal: trimmedGoal)
                )
            )

        case (.connected, .stopRequested):
            return Transition(state: state, effect: .send(.stop))

        case (.connected, .pingRequested):
            return Transition(state: state, effect: .send(.ping))

        case let (.connected(host, port, _), .failed(message)):
            return Transition(
                state: .failed(host: host, port: port, message: message)
            )

        default:
            return Transition(state: state)
        }
    }

    private func run(_ effect: Effect?) {
        guard let effect else {
            return
        }
        effectTask?.cancel()
        effectTask = Task { [weak self] in
            guard let self else { return }
            switch effect {
            case let .open(host, port):
                connection = actors.open(
                    host,
                    port,
                    { [weak self] in
                        self?.send(.connectionEstablished)
                    },
                    { [weak self] event in
                        self?.send(.eventReceived(event))
                    },
                    { [weak self] message in
                        self?.send(.connectionClosed(message))
                    }
                )
            case let .send(command):
                guard let connection else {
                    send(.failed("The desktop is not connected."))
                    return
                }
                do {
                    try await actors.send(connection, command)
                } catch {
                    send(.failed(error.localizedDescription))
                }
            case .close:
                connection?.cancel()
                connection = nil
            }
        }
    }
}

private extension RemoteAgentClientMachine.State {
    var host: String {
        switch self {
        case .disconnected:
            ""
        case let .connecting(host, _),
             let .connected(host, _, _),
             let .failed(host, _, _):
            host
        }
    }

    var port: UInt16 {
        switch self {
        case .disconnected:
            0
        case let .connecting(_, port),
             let .connected(_, port, _),
             let .failed(_, port, _):
            port
        }
    }
}

@MainActor
public final class NetworkRemoteAgentClientConnection:
    RemoteAgentClientConnection
{
    private let connection: NWConnection
    private var receiveBuffer = Data()
    private let onOpen: @MainActor () -> Void
    private let onEvent: @MainActor (RemoteAgentEvent) -> Void
    private let onClose: @MainActor (String?) -> Void
    private var opened = false

    public init(
        host: String,
        port: UInt16,
        onOpen: @escaping @MainActor () -> Void,
        onEvent: @escaping @MainActor (RemoteAgentEvent) -> Void,
        onClose: @escaping @MainActor (String?) -> Void
    ) {
        self.connection = NWConnection(
            host: NWEndpoint.Host(host),
            port: NWEndpoint.Port(rawValue: port) ?? 47632,
            using: .tcp
        )
        self.onOpen = onOpen
        self.onEvent = onEvent
        self.onClose = onClose
    }

    public func start() {
        connection.stateUpdateHandler = { [weak self] state in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }
                switch state {
                case .ready:
                    if !opened {
                        opened = true
                        onOpen()
                    }
                    receive()
                case let .failed(error):
                    onClose(error.localizedDescription)
                case .cancelled:
                    onClose(nil)
                default:
                    break
                }
            }
        }
        connection.start(queue: .main)
    }

    public func send(_ command: RemoteAgentCommand) async throws {
        let data = try RemoteAgentFrameCodec.encode(command)
        connection.send(
            content: data,
            completion: .contentProcessed { _ in }
        )
    }

    public func cancel() {
        connection.cancel()
    }

    private func receive() {
        connection.receive(
            minimumIncompleteLength: 1,
            maximumLength: 65_536
        ) { [weak self] data, _, isComplete, error in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }
                if let data, !data.isEmpty {
                    receiveBuffer.append(data)
                    do {
                        let events = try RemoteAgentFrameCodec.decode(
                            RemoteAgentEvent.self,
                            from: &receiveBuffer
                        )
                        for event in events {
                            onEvent(event)
                        }
                    } catch {
                        onEvent(
                            .error(
                                "The desktop event could not be decoded: \(error.localizedDescription)"
                            )
                        )
                    }
                }
                if isComplete || error != nil {
                    connection.cancel()
                    onClose(error?.localizedDescription)
                    return
                }
                receive()
            }
        }
    }
}

extension RemoteAgentClientMachine.Actors {
    public static var live: RemoteAgentClientMachine.Actors {
        RemoteAgentClientMachine.Actors(
            open: { host, port, onOpen, onEvent, onClose in
                let connection = NetworkRemoteAgentClientConnection(
                    host: host,
                    port: port,
                    onOpen: onOpen,
                    onEvent: onEvent,
                    onClose: onClose
                )
                connection.start()
                return connection
            },
            send: { connection, command in
                try await connection.send(command)
            }
        )
    }

    public static var preview: RemoteAgentClientMachine.Actors {
        RemoteAgentClientMachine.Actors(
            open: { _, _, onOpen, _, _ in
                onOpen()
                return PreviewRemoteAgentConnection()
            },
            send: { _, _ in }
        )
    }
}

@MainActor
private final class PreviewRemoteAgentConnection:
    RemoteAgentClientConnection
{
    func send(_ command: RemoteAgentCommand) async throws {}
    func cancel() {}
}

public enum RemoteAgentCommand: Codable, Equatable, Sendable {
    case subscribe
    case start(taskID: UUID, goal: String)
    case stop
    case ping
}

public enum RemoteAgentEvent: Codable, Equatable, Sendable {
    case snapshot(RemoteAgentTaskSnapshot)
    case error(String)
    case pong
}

public enum RemoteAgentTaskState: String, Codable, Equatable, Sendable {
    case idle
    case preparing
    case running
    case stopping
    case stopped
    case completed
    case failed
}

public struct RemoteAgentTaskSnapshot: Codable, Equatable, Sendable {
    public let taskID: UUID?
    public let goal: String?
    public let state: RemoteAgentTaskState
    public let provider: String?
    public let toolCount: Int?
    public let message: String?
    public let stepCount: Int

    public init(
        taskID: UUID?,
        goal: String?,
        state: RemoteAgentTaskState,
        provider: String? = nil,
        toolCount: Int? = nil,
        message: String? = nil,
        stepCount: Int = 0
    ) {
        self.taskID = taskID
        self.goal = goal
        self.state = state
        self.provider = provider
        self.toolCount = toolCount
        self.message = message
        self.stepCount = stepCount
    }

    public static let idle = RemoteAgentTaskSnapshot(
        taskID: nil,
        goal: nil,
        state: .idle
    )
}

public enum RemoteAgentFrameCodec {
    public static func encode<Value: Encodable>(_ value: Value) throws -> Data {
        var data = try JSONEncoder().encode(value)
        data.append(0x0A)
        return data
    }

    public static func decode<Value: Decodable>(
        _ type: Value.Type,
        from buffer: inout Data
    ) throws -> [Value] {
        var values: [Value] = []
        while let newline = buffer.firstIndex(of: 0x0A) {
            let frame = buffer.prefix(upTo: newline)
            buffer.removeSubrange(...newline)
            guard !frame.isEmpty else {
                continue
            }
            values.append(try JSONDecoder().decode(type, from: Data(frame)))
        }
        return values
    }
}