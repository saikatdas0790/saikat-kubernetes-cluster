package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ConversationHistoryMachineTest {
    private fun conversation(
        id: String,
        updatedAt: Long,
        text: String
    ) = ConversationRecord(
        id = id,
        userId = "user-id",
        provider = "vertex-gemini",
        createdAt = 1,
        updatedAt = updatedAt,
        messages = listOf(
            ConversationMessage(
                role = "user",
                text = text
            )
        )
    )

    @Test
    fun appearedLoadsConversationsFromTheActor() = runTest {
        val conversations =
            listOf(
                conversation("newer", 2, "Newer"),
                conversation("older", 1, "Older")
            )
        val machine = ConversationHistoryMachine(
            userId = "user-id",
            actors = ConversationHistoryMachine.Actors(
                list = { conversations },
                delete = {}
            ),
            scope = this
        )

        machine.send(ConversationHistoryMachine.Event.Appeared)
        advanceUntilIdle()

        val state = machine.state.value
        assertTrue(state is ConversationHistoryMachine.State.Ready)
        assertEquals(
            listOf("newer", "older"),
            (state as ConversationHistoryMachine.State.Ready)
                .conversations.map { it.id }
        )
    }

    @Test
    fun deleteRemovesTheConversation() = runTest {
        val conversation = conversation("conversation", 1, "Hello")
        var deleted = ""
        val machine = ConversationHistoryMachine(
            userId = "user-id",
            initialState = ConversationHistoryMachine.State.Ready(
                listOf(conversation)
            ),
            actors = ConversationHistoryMachine.Actors(
                list = { listOf(conversation) },
                delete = { deleted = it }
            ),
            scope = this
        )

        machine.send(
            ConversationHistoryMachine.Event.DeleteRequested(
                "conversation"
            )
        )
        advanceUntilIdle()

        assertEquals("conversation", deleted)
        assertEquals(
            emptyList<ConversationRecord>(),
            (machine.state.value
                as ConversationHistoryMachine.State.Ready)
                .conversations
        )
    }

    @Test
    fun contextTextKeepsTheMostRecentTwentyMessages() {
        val messages =
            (0 until 25).map {
                ConversationMessage(
                    role =
                        if (it % 2 == 0) "user" else "assistant",
                    text = "Message $it"
                )
            }
        val record =
            ConversationRecord(
                id = "conversation",
                userId = "user-id",
                provider = "vertex-gemini",
                createdAt = 1,
                updatedAt = 2,
                messages = messages
            )

        assertTrue(record.contextText.contains("Message 5"))
        assertTrue(!record.contextText.contains("Message 4"))
        assertTrue(record.contextText.contains("Message 24"))
        assertTrue(record.contextText.length <= 12_000)
    }
}