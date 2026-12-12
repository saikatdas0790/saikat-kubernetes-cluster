import Foundation
import Testing
@testable import AgentPleaseFeature

@MainActor
struct ConversationHistoryMachineTests {
    private func conversation(
        id: String,
        updatedAt: Date,
        text: String
    ) -> SavedConversation {
        SavedConversation(
            id: id,
            userID: "user-id",
            provider: .vertexGemini,
            createdAt: Date(timeIntervalSince1970: 1),
            updatedAt: updatedAt,
            messages: [
                LiveConversationMachine.Transcript(
                    role: .user,
                    text: text
                )
            ]
        )
    }

    @Test func appearedLoadsRecentConversationsNewestFirst() async throws {
        let older = conversation(
            id: "older",
            updatedAt: Date(timeIntervalSince1970: 1),
            text: "Older"
        )
        let newer = conversation(
            id: "newer",
            updatedAt: Date(timeIntervalSince1970: 2),
            text: "Newer"
        )
        let machine = ConversationHistoryMachine(
            userID: "user-id",
            actors: ConversationHistoryMachine.Actors(
                list: { [newer, older] },
                delete: { _ in }
            )
        )

        machine.send(.appeared)
        try await waitForHistoryState(machine) {
            if case .ready = $0.state {
                return true
            }
            return false
        }

        guard case let .ready(conversations) = machine.state else {
            Issue.record("Expected loaded conversations")
            return
        }
        #expect(conversations.map(\.id) == ["newer", "older"])
    }

    @Test func deleteRemovesTheConversationFromTheList() async throws {
        let conversation = conversation(
            id: "conversation",
            updatedAt: Date(timeIntervalSince1970: 1),
            text: "Hello"
        )
        let machine = ConversationHistoryMachine(
            userID: "user-id",
            actors: ConversationHistoryMachine.Actors(
                list: { [conversation] },
                delete: { _ in }
            )
        )
        machine.send(.appeared)
        try await waitForHistoryState(machine) {
            if case .ready = $0.state {
                return true
            }
            return false
        }

        machine.send(.deleteRequested("conversation"))
        try await waitForHistoryState(machine) {
            if case let .ready(conversations) = $0.state {
                return conversations.isEmpty
            }
            return false
        }
    }

    @Test func contextTextKeepsTheMostRecentTwentyMessages() {
        let messages = (0..<25).map {
            LiveConversationMachine.Transcript(
                role: $0.isMultiple(of: 2) ? .user : .assistant,
                text: "Message \($0)"
            )
        }
        let conversation = SavedConversation(
            id: "conversation",
            userID: "user-id",
            provider: .vertexGemini,
            createdAt: Date(timeIntervalSince1970: 1),
            updatedAt: Date(timeIntervalSince1970: 2),
            messages: messages
        )

        #expect(conversation.contextText.contains("Message 5"))
        #expect(!conversation.contextText.contains("Message 4"))
        #expect(conversation.contextText.contains("Message 24"))
        #expect(conversation.contextText.count <= 12_000)
    }
}

@MainActor
private func waitForHistoryState(
    _ machine: ConversationHistoryMachine,
    timeout: Duration = .seconds(1),
    predicate: @escaping @MainActor (
        ConversationHistoryMachine
    ) -> Bool
) async throws {
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: timeout)
    while clock.now < deadline {
        if predicate(machine) {
            return
        }
        try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("Timed out waiting for conversation history state")
}