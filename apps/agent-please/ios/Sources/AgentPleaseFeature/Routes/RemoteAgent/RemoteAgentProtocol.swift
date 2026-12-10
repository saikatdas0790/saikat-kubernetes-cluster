import Foundation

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