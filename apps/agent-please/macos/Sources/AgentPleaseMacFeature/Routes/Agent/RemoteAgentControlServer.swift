import Foundation
import Network

@MainActor
@Observable
public final class RemoteAgentControlServer {
    public enum State: Equatable, Sendable {
        case stopped
        case starting(UInt16)
        case running(port: UInt16, connectionCount: Int)
        case failed(String)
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
        stop()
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
            state = .failed(error.localizedDescription)
            return
        }
        self.listener = listener
        state = .starting(port)
        listener.stateUpdateHandler = { [weak self] listenerState in
            Task { @MainActor [weak self] in
                self?.handleListenerState(listenerState, port: port)
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            Task { @MainActor [weak self] in
                self?.accept(connection)
            }
        }
        listener.start(queue: .main)
        snapshotTask = Task { @MainActor [weak self] in
            while let self, !Task.isCancelled {
                let snapshot = RemoteAgentTaskSnapshot(state: machine.state)
                if snapshot != lastSnapshot {
                    lastSnapshot = snapshot
                    broadcast(.snapshot(snapshot))
                }
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
    }

    public func stop() {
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
        state = .stopped
    }

    private func handleListenerState(
        _ listenerState: NWListener.State,
        port: UInt16
    ) {
        switch listenerState {
        case .ready:
            state = .running(
                port: listener?.port?.rawValue ?? port,
                connectionCount: connections.count
            )
        case let .failed(error):
            state = .failed(error.localizedDescription)
        case .cancelled:
            state = .stopped
        default:
            break
        }
    }

    private func accept(_ connection: NWConnection) {
        let identifier = UUID()
        connections[identifier] = connection
        receiveBuffers[identifier] = Data()
        connection.stateUpdateHandler = { [weak self] connectionState in
            Task { @MainActor [weak self] in
                self?.handleConnectionState(
                    identifier,
                    connection,
                    connectionState
                )
            }
        }
        connection.start(queue: .main)
        receive(identifier, connection)
        state = .running(
            port: listener?.port?.rawValue ?? Self.defaultPort,
            connectionCount: connections.count
        )
    }

    private func handleConnectionState(
        _ identifier: UUID,
        _ connection: NWConnection,
        _ connectionState: NWConnection.State
    ) {
        switch connectionState {
        case .ready:
            send(RemoteAgentEvent.snapshot(
                lastSnapshot ?? RemoteAgentTaskSnapshot(state: machine.state)
            ), to: identifier)
        case .failed, .cancelled:
            connection.cancel()
            connections.removeValue(forKey: identifier)
            receiveBuffers.removeValue(forKey: identifier)
            if case let .running(port, _) = state {
                state = .running(
                    port: port,
                    connectionCount: connections.count
                )
            }
        default:
            break
        }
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
                        send(
                            .error(
                                "The command could not be decoded: \(error.localizedDescription)"
                            ),
                            to: identifier
                        )
                        return
                    }
                    for command in commands {
                        handle(command, from: identifier)
                    }
                }
                if isComplete || error != nil {
                    connection.cancel()
                    connections.removeValue(forKey: identifier)
                    receiveBuffers.removeValue(forKey: identifier)
                    if case let .running(port, _) = state {
                        state = .running(
                            port: port,
                            connectionCount: connections.count
                        )
                    }
                    return
                }
                receive(identifier, connection)
            }
        }
    }

    private func handle(
        _ command: RemoteAgentCommand,
        from identifier: UUID
    ) {
        switch command {
        case .subscribe:
            send(
                .snapshot(
                    lastSnapshot
                        ?? RemoteAgentTaskSnapshot(state: machine.state)
                ),
                to: identifier
            )
        case let .start(taskID, goal):
            machine.send(.startRequested(taskID: taskID, goal: goal))
        case .stop:
            machine.send(.stopRequested)
        case .ping:
            send(.pong, to: identifier)
        }
    }

    private func broadcast(_ event: RemoteAgentEvent) {
        for identifier in connections.keys {
            send(event, to: identifier)
        }
    }

    private func send(_ event: RemoteAgentEvent, to identifier: UUID) {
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
            state = .failed(
                "The event could not be encoded: \(error.localizedDescription)"
            )
        }
    }
}