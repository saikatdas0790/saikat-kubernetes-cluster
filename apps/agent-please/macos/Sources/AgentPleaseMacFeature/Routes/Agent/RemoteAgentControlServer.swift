import Foundation
import Network

@MainActor
@Observable
public final class RemoteAgentControlServer {
    public enum State: Equatable {
        case stopped
        case starting(port: UInt16)
        case running(port: UInt16, connectionIDs: Set<UUID>)
        case failed(port: UInt16, message: String)
    }

    public enum Event {
        case startRequested(port: UInt16)
        case stopRequested
        case listenerReady(port: UInt16)
        case listenerFailed(port: UInt16, message: String)
        case connectionOpened(UUID, NWConnection)
        case connectionReady(UUID)
        case connectionClosed(UUID)
        case commandReceived(UUID, RemoteAgentCommand)
        case snapshotUpdated(RemoteAgentTaskSnapshot)
        case encodingFailed(String)
    }

    public enum Effect {
        case startListener(port: UInt16)
        case stopListener
        case acceptConnection(UUID, NWConnection)
        case closeConnection(UUID)
        case sendCurrentSnapshot(UUID)
        case sendEvent(UUID, RemoteAgentEvent)
        case broadcastEvent(RemoteAgentEvent)
        case executeCommand(RemoteAgentCommand)
    }

    public struct Transition {
        public let state: State
        public let effect: Effect?

        public init(state: State, effect: Effect? = nil) {
            self.state = state
            self.effect = effect
        }
    }

    public static let defaultPort: UInt16 = 47632

    public private(set) var state: State = .stopped

    private let machine: DesktopAgentMachine
    private var listener: NWListener?
    private var connections: [UUID: NWConnection] = [:]
    private var receiveBuffers: [UUID: Data] = [:]
    private var snapshotTask: Task<Void, Never>?
    private var lastSnapshot: RemoteAgentTaskSnapshot?

    public init(machine: DesktopAgentMachine) {
        self.machine = machine
    }

    public func start(
        port: UInt16 = RemoteAgentControlServer.defaultPort
    ) {
        send(.startRequested(port: port))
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
        case let (.stopped, .startRequested(port)),
             let (.failed, .startRequested(port)):
            return Transition(
                state: .starting(port: port),
                effect: .startListener(port: port)
            )

        case let (.starting, .listenerReady(actualPort)):
            return Transition(
                state: .running(
                    port: actualPort,
                    connectionIDs: []
                )
            )

        case let (.starting(port), .listenerFailed(_, message)):
            return Transition(
                state: .failed(port: port, message: message),
                effect: .stopListener
            )

        case let (.running, .listenerFailed(port, message)):
            return Transition(
                state: .failed(port: port, message: message),
                effect: .stopListener
            )

        case let (.running(port, connectionIDs), .connectionOpened(identifier, connection)):
            guard !connectionIDs.contains(identifier) else {
                return Transition(state: state)
            }
            return Transition(
                state: .running(
                    port: port,
                    connectionIDs: connectionIDs.union([identifier])
                ),
                effect: .acceptConnection(identifier, connection)
            )

        case let (.running, .connectionReady(identifier)):
            return Transition(
                state: state,
                effect: .sendCurrentSnapshot(identifier)
            )

        case let (.running(port, connectionIDs), .connectionClosed(identifier)):
            return Transition(
                state: .running(
                    port: port,
                    connectionIDs: connectionIDs.subtracting([identifier])
                ),
                effect: .closeConnection(identifier)
            )

        case let (.running, .commandReceived(identifier, command)):
            switch command {
            case .subscribe:
                return Transition(
                    state: state,
                    effect: .sendCurrentSnapshot(identifier)
                )
            case .ping:
                return Transition(
                    state: state,
                    effect: .sendEvent(identifier, .pong)
                )
            case .start, .stop:
                return Transition(
                    state: state,
                    effect: .executeCommand(command)
                )
            }

        case let (.running, .snapshotUpdated(snapshot)):
            return Transition(
                state: state,
                effect: .broadcastEvent(.snapshot(snapshot))
            )

        case let (.running(port, _), .encodingFailed(message)):
            return Transition(
                state: .failed(port: port, message: message),
                effect: .stopListener
            )

        case (.starting, .stopRequested),
             (.running, .stopRequested),
             (.failed, .stopRequested):
            return Transition(state: .stopped, effect: .stopListener)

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
            clearResources()
            let parameters = NWParameters.tcp
            parameters.allowLocalEndpointReuse = true
            parameters.acceptLocalOnly = false
            let listener: NWListener
            do {
                listener = try NWListener(
                    using: parameters,
                    on: NWEndpoint.Port(rawValue: port) ?? .any
                )
            } catch {
                send(.listenerFailed(port: port, message: error.localizedDescription))
                return
            }
            self.listener = listener
            listener.stateUpdateHandler = { [weak self] listenerState in
                Task { @MainActor [weak self] in
                    guard let self else {
                        return
                    }
                    switch listenerState {
                    case .ready:
                        send(
                            .listenerReady(
                                port: listener.port?.rawValue ?? port
                            )
                        )
                    case let .failed(error):
                        send(
                            .listenerFailed(
                                port: port,
                                message: error.localizedDescription
                            )
                        )
                    case .cancelled:
                        send(.stopRequested)
                    default:
                        break
                    }
                }
            }
            listener.newConnectionHandler = { [weak self] connection in
                Task { @MainActor [weak self] in
                    self?.send(.connectionOpened(UUID(), connection))
                }
            }
            listener.start(queue: .main)
            snapshotTask = Task { @MainActor [weak self] in
                while let self, !Task.isCancelled {
                    let snapshot = RemoteAgentTaskSnapshot(
                        state: machine.state
                    )
                    if snapshot != lastSnapshot {
                        lastSnapshot = snapshot
                        send(.snapshotUpdated(snapshot))
                    }
                    try? await Task.sleep(for: .milliseconds(100))
                }
            }

        case .stopListener:
            clearResources()

        case let .acceptConnection(identifier, connection):
            connections[identifier] = connection
            receiveBuffers[identifier] = Data()
            connection.stateUpdateHandler = { [weak self] connectionState in
                Task { @MainActor [weak self] in
                    guard let self else {
                        return
                    }
                    switch connectionState {
                    case .ready:
                        send(.connectionReady(identifier))
                    case .failed, .cancelled:
                        send(.connectionClosed(identifier))
                    default:
                        break
                    }
                }
            }
            connection.start(queue: .main)
            receive(identifier, connection)

        case let .closeConnection(identifier):
            connections[identifier]?.cancel()
            connections.removeValue(forKey: identifier)
            receiveBuffers.removeValue(forKey: identifier)

        case let .sendCurrentSnapshot(identifier):
            sendRemoteEvent(
                .snapshot(
                    lastSnapshot
                        ?? RemoteAgentTaskSnapshot(state: machine.state)
                ),
                to: identifier
            )

        case let .sendEvent(identifier, event):
            sendRemoteEvent(event, to: identifier)

        case let .broadcastEvent(event):
            for identifier in connections.keys {
                sendRemoteEvent(event, to: identifier)
            }

        case let .executeCommand(command):
            switch command {
            case let .start(taskID, goal):
                machine.send(.startRequested(taskID: taskID, goal: goal))
            case .stop:
                machine.send(.stopRequested)
            case .subscribe, .ping:
                break
            }
        }
    }

    private func clearResources() {
        snapshotTask?.cancel()
        snapshotTask = nil
        lastSnapshot = nil
        listener?.cancel()
        listener = nil
        for connection in connections.values {
            connection.cancel()
        }
        connections.removeAll()
        receiveBuffers.removeAll()
    }

    private func receive(_ identifier: UUID, _ connection: NWConnection) {
        connection.receive(
            minimumIncompleteLength: 1,
            maximumLength: 65_536
        ) { [weak self] data, _, isComplete, error in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }
                if let data, !data.isEmpty {
                    receiveBuffers[identifier, default: Data()].append(data)
                    let commands: [RemoteAgentCommand]
                    do {
                        commands = try RemoteAgentFrameCodec.decode(
                            RemoteAgentCommand.self,
                            from: &receiveBuffers[identifier, default: Data()]
                        )
                    } catch {
                        sendRemoteEvent(
                            .error(
                                "The command could not be decoded: \(error.localizedDescription)"
                            ),
                            to: identifier
                        )
                        return
                    }
                    for command in commands {
                        send(.commandReceived(identifier, command))
                    }
                }
                if isComplete || error != nil {
                    send(.connectionClosed(identifier))
                    return
                }
                receive(identifier, connection)
            }
        }
    }

    private func sendRemoteEvent(
        _ event: RemoteAgentEvent,
        to identifier: UUID
    ) {
        guard let connection = connections[identifier] else {
            return
        }
        do {
            let data = try RemoteAgentFrameCodec.encode(event)
            connection.send(
                content: data,
                completion: .contentProcessed { _ in }
            )
        } catch {
            send(
                .encodingFailed(
                    "The event could not be encoded: \(error.localizedDescription)"
                )
            )
        }
    }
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

    @MainActor
    public init(state: DesktopAgentMachine.State) {
        switch state {
        case .idle:
            self = .idle
        case let .preparing(task):
            self.init(
                taskID: task.id,
                goal: task.goal,
                state: .preparing,
                stepCount: task.stepCount
            )
        case let .running(task, session, tools):
            self.init(
                taskID: task.id,
                goal: task.goal,
                state: .running,
                provider: session.provider.rawValue,
                toolCount: tools.count,
                stepCount: task.stepCount
            )
        case let .stopping(task):
            self.init(
                taskID: task.id,
                goal: task.goal,
                state: .stopping,
                stepCount: task.stepCount
            )
        case let .stopped(task):
            self.init(
                taskID: task.id,
                goal: task.goal,
                state: .stopped,
                stepCount: task.stepCount
            )
        case let .completed(task, summary):
            self.init(
                taskID: task.id,
                goal: task.goal,
                state: .completed,
                message: summary,
                stepCount: task.stepCount
            )
        case let .failed(task, message):
            self.init(
                taskID: task?.id,
                goal: task?.goal,
                state: .failed,
                message: message,
                stepCount: task?.stepCount ?? 0
            )
        }
    }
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