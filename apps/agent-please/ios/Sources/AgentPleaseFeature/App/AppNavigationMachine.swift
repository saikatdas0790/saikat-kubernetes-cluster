import Foundation
import Observation

@MainActor
@Observable
public final class AppNavigationMachine {
    public nonisolated enum Destination: Hashable, Sendable {
        case liveConversation(userID: String)
        case liveConversationContinuation(
            userID: String,
            context: String
        )
        case conversationHistory(userID: String)
        case conversationDetail(
            userID: String,
            conversation: SavedConversation
        )
        case deviceEnrollment(userID: String)
        case accountSettings(userID: String)
        case remoteAgent
    }

    public nonisolated enum State: Equatable, Sendable {
        case inactive
        case active(path: [Destination])
    }

    public nonisolated enum Event: Sendable {
        case sessionStarted
        case sessionEnded
        case liveConversationRequested(userID: String)
        case liveConversationContinuationRequested(
            userID: String,
            context: String
        )
        case conversationHistoryRequested(userID: String)
        case conversationDetailRequested(
            userID: String,
            conversation: SavedConversation
        )
        case deviceEnrollmentRequested(userID: String)
        case accountSettingsRequested(userID: String)
        case remoteAgentRequested
        case backRequested
        case pathChanged([Destination])
    }

    public nonisolated struct Transition: Equatable, Sendable {
        public let state: State

        public init(state: State) {
            self.state = state
        }
    }

    public private(set) var state: State

    public init(state: State = .inactive) {
        self.state = state
    }

    public var path: [Destination] {
        if case let .active(path) = state {
            return path
        }
        return []
    }

    public func send(_ event: Event) {
        state = Self.transition(from: state, on: event).state
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        switch (state, event) {
        case (.inactive, .sessionStarted),
             (.active, .sessionStarted):
            Transition(state: .active(path: []))
        case (.active, .sessionEnded),
             (.inactive, .sessionEnded):
            Transition(state: .inactive)
        case let (.active(path), .liveConversationRequested(userID)):
            Transition(
                state: .active(
                    path: path + [.liveConversation(userID: userID)]
                )
            )
        case let (.active(path),
                  .liveConversationContinuationRequested(userID, context)):
            Transition(
                state: .active(
                    path: path + [
                        .liveConversationContinuation(
                            userID: userID,
                            context: context
                        )
                    ]
                )
            )
        case let (.active(path),
                  .conversationHistoryRequested(userID)):
            Transition(
                state: .active(
                    path: path + [
                        .conversationHistory(userID: userID)
                    ]
                )
            )
        case let (.active(path),
                  .conversationDetailRequested(userID, conversation)):
            Transition(
                state: .active(
                    path: path + [
                        .conversationDetail(
                            userID: userID,
                            conversation: conversation
                        )
                    ]
                )
            )
        case let (.active(path), .deviceEnrollmentRequested(userID)):
            Transition(
                state: .active(
                    path: path + [.deviceEnrollment(userID: userID)]
                )
            )
        case let (.active(path), .accountSettingsRequested(userID)):
            Transition(
                state: .active(
                    path: path + [.accountSettings(userID: userID)]
                )
            )
        case let (.active(path), .remoteAgentRequested):
            Transition(
                state: .active(
                    path: path + [.remoteAgent]
                )
            )
        case let (.active(path), .backRequested):
            Transition(state: .active(path: Array(path.dropLast())))
        case let (.active, .pathChanged(path)):
            Transition(state: .active(path: path))
        default:
            Transition(state: state)
        }
    }
}