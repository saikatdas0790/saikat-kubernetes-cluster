import Foundation

nonisolated enum RealtimeConnection {
    @MainActor
    static func open(
        url: URL,
        session: URLSession
    ) -> RealtimeMachine.Connection {
        let task = session.webSocketTask(with: url)
        let events = AsyncThrowingStream<
            RealtimeMachine.ConnectionEvent,
            Error
        > { continuation in
            task.resume()
            continuation.yield(.opened)
            Task {
                do {
                    while true {
                        let message = try await task.receive()
                        if let event = parse(message) {
                            continuation.yield(event)
                        }
                    }
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in
                task.cancel(with: .goingAway, reason: nil)
            }
        }
        return RealtimeMachine.Connection(
            events: events,
            cancel: { task.cancel(with: .goingAway, reason: nil) }
        )
    }

    static func parse(
        _ message: URLSessionWebSocketTask.Message
    ) -> RealtimeMachine.ConnectionEvent? {
        let data: Data
        switch message {
        case let .data(value):
            data = value
        case let .string(value):
            data = Data(value.utf8)
        @unknown default:
            return nil
        }
        guard
            let message = try? JSONDecoder().decode(
                RealtimeServerMessage.self,
                from: data
            )
        else {
            return nil
        }
        switch message.type {
        case "counter.snapshot", "counter.updated":
            guard
                message.payload.counter >= 0,
                message.payload.version >= 0
            else {
                return nil
            }
            return .counterReceived(
                counter: message.payload.counter,
                version: message.payload.version
            )
        default:
            return nil
        }
    }
}

private struct RealtimeServerMessage: Decodable {
    struct Payload: Decodable {
        let counter: Int
        let version: Int
    }

    let type: String
    let payload: Payload
}