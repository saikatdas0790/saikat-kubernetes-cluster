package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.CounterSnapshot
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CounterSynchronizationMachineTest {
    private val user = PasskeyUser(
        id = "user-id",
        name = "user-user-id",
        displayName = "Agent Please user"
    )

    @Test
    fun networkFailureRetainsTheOutboxEntry() = runTest {
        val outbox = mutableListOf(
            CounterOutboxEntry(
                commandId = "command-id",
                userId = user.id,
                attempts = 0
            )
        )
        val synchronizer = CounterSynchronizationMachine(
            userId = user.id,
            actors = CounterSynchronizationMachine.Actors(
                readOutbox = { outbox.toList() },
                incrementCounter = {
                    throw AgentPleaseApiError(
                        statusCode = null,
                        body = null,
                        message = "offline"
                    )
                },
                acknowledge = { _, _ -> },
                readCounter = {
                    error("The outbox must be drained first.")
                },
                applySnapshot = { _ -> },
                recordRetry = { commandId ->
                    val index = outbox.indexOfFirst {
                        it.commandId == commandId
                    }
                    if (index >= 0) {
                        outbox[index] = outbox[index].copy(
                            attempts = outbox[index].attempts + 1
                        )
                    }
                }
            )
        )

        val outcome = synchronizer.synchronize()

        assertTrue(
            outcome is CounterSynchronizationMachine.Outcome.Failed
        )
        val failed =
            outcome as CounterSynchronizationMachine.Outcome.Failed
        assertEquals(null, failed.statusCode)
        assertEquals(listOf("command-id"), outbox.map { it.commandId })
        assertEquals(1, outbox.single().attempts)
    }

    @Test
    fun serverFailureRetainsTheOutboxEntryForRetry() = runTest {
        val outbox = mutableListOf(
            CounterOutboxEntry(
                commandId = "command-id",
                userId = user.id,
                attempts = 0
            )
        )
        val synchronizer = CounterSynchronizationMachine(
            userId = user.id,
            actors = CounterSynchronizationMachine.Actors(
                readOutbox = { outbox.toList() },
                incrementCounter = {
                    throw AgentPleaseApiError(
                        statusCode = 503,
                        body = null,
                        message = "The counter is unavailable."
                    )
                },
                acknowledge = { _, _ -> },
                readCounter = {
                    error("The outbox must be drained first.")
                },
                applySnapshot = { _ -> },
                recordRetry = { commandId ->
                    val index = outbox.indexOfFirst {
                        it.commandId == commandId
                    }
                    if (index >= 0) {
                        outbox[index] = outbox[index].copy(
                            attempts = outbox[index].attempts + 1
                        )
                    }
                }
            )
        )

        val outcome = synchronizer.synchronize()

        assertTrue(
            outcome is CounterSynchronizationMachine.Outcome.Failed
        )
        val failed =
            outcome as CounterSynchronizationMachine.Outcome.Failed
        assertEquals(503, failed.statusCode)
        assertEquals(1, failed.attempt)
        assertEquals(listOf("command-id"), outbox.map { it.commandId })
        assertEquals(1, outbox.single().attempts)
    }

    @Test
    fun acknowledgedIncrementIsAppliedOnceAndOutboxIsCleared() = runTest {
        val outbox = mutableListOf(
            CounterOutboxEntry(
                commandId = "command-id",
                userId = user.id,
                attempts = 0
            )
        )
        var incrementCalls = 0
        var acknowledgedSnapshot: CounterSnapshot? = null
        val synchronizer = CounterSynchronizationMachine(
            userId = user.id,
            actors = CounterSynchronizationMachine.Actors(
                readOutbox = { outbox.toList() },
                incrementCounter = {
                    incrementCalls += 1
                    CounterSnapshot(
                        user = user,
                        counter = 43,
                        version = 43
                    )
                },
                acknowledge = { commandId, snapshot ->
                    outbox.removeAll { it.commandId == commandId }
                    acknowledgedSnapshot = snapshot
                },
                readCounter = {
                    CounterSnapshot(
                        user = user,
                        counter = 43,
                        version = 43
                    )
                },
                applySnapshot = { snapshot ->
                    acknowledgedSnapshot = snapshot
                },
                recordRetry = { _ -> }
            )
        )

        val first = synchronizer.synchronize()
        val second = synchronizer.synchronize()

        assertEquals(
            CounterSynchronizationMachine.Outcome.Completed,
            first
        )
        assertEquals(
            CounterSynchronizationMachine.Outcome.Completed,
            second
        )
        assertEquals(1, incrementCalls)
        assertEquals(43, acknowledgedSnapshot?.counter)
        assertTrue(outbox.isEmpty())
    }

    @Test
    fun entriesAddedDuringDrainAreSentBeforeTheFinalRead() = runTest {
        val outbox = mutableListOf(
            CounterOutboxEntry(
                commandId = "command-1",
                userId = user.id,
                attempts = 0
            )
        )
        val calls = mutableListOf<String>()
        var serverCounter = 42
        val synchronizer = CounterSynchronizationMachine(
            userId = user.id,
            actors = CounterSynchronizationMachine.Actors(
                readOutbox = { outbox.toList() },
                incrementCounter = { commandId ->
                    calls += "increment:$commandId"
                    serverCounter += 1
                    if (commandId == "command-1") {
                        outbox += CounterOutboxEntry(
                            commandId = "command-2",
                            userId = user.id,
                            attempts = 0
                        )
                    }
                    CounterSnapshot(
                        user = user,
                        counter = serverCounter,
                        version = serverCounter
                    )
                },
                acknowledge = { commandId, _ ->
                    outbox.removeAll { it.commandId == commandId }
                },
                readCounter = {
                    calls += "read"
                    CounterSnapshot(
                        user = user,
                        counter = serverCounter,
                        version = serverCounter
                    )
                },
                applySnapshot = { _ -> },
                recordRetry = { _ -> }
            )
        )

        val outcome = synchronizer.synchronize()

        assertEquals(
            CounterSynchronizationMachine.Outcome.Completed,
            outcome
        )
        assertEquals(
            listOf(
                "increment:command-1",
                "increment:command-2",
                "read"
            ),
            calls
        )
        assertEquals(44, serverCounter)
        assertTrue(outbox.isEmpty())
    }

    @Test
    fun retryReusesTheSameCommandIdentifier() = runTest {
        val outbox = mutableListOf(
            CounterOutboxEntry(
                commandId = "stable-command-id",
                userId = user.id,
                attempts = 0
            )
        )
        val attemptedCommandIds = mutableListOf<String>()
        var shouldFail = true
        val synchronizer = CounterSynchronizationMachine(
            userId = user.id,
            actors = CounterSynchronizationMachine.Actors(
                readOutbox = { outbox.toList() },
                incrementCounter = { commandId ->
                    attemptedCommandIds += commandId
                    if (shouldFail) {
                        shouldFail = false
                        throw AgentPleaseApiError(
                            statusCode = null,
                            body = null,
                            message = "offline"
                        )
                    }
                    CounterSnapshot(
                        user = user,
                        counter = 43,
                        version = 43
                    )
                },
                acknowledge = { commandId, _ ->
                    outbox.removeAll { it.commandId == commandId }
                },
                readCounter = {
                    CounterSnapshot(
                        user = user,
                        counter = 43,
                        version = 43
                    )
                },
                applySnapshot = { _ -> },
                recordRetry = { commandId ->
                    val index = outbox.indexOfFirst {
                        it.commandId == commandId
                    }
                    if (index >= 0) {
                        outbox[index] = outbox[index].copy(
                            attempts = outbox[index].attempts + 1
                        )
                    }
                }
            )
        )

        synchronizer.synchronize()
        synchronizer.synchronize()

        assertEquals(
            listOf("stable-command-id", "stable-command-id"),
            attemptedCommandIds
        )
        assertTrue(outbox.isEmpty())
    }

    @Test
    fun readFailuresEscalateTheirRetryAttempt() = runTest {
        val outbox = mutableListOf<CounterOutboxEntry>()
        val synchronizer = CounterSynchronizationMachine(
            userId = user.id,
            actors = CounterSynchronizationMachine.Actors(
                readOutbox = { outbox.toList() },
                incrementCounter = {
                    error("The outbox must be empty before reading.")
                },
                acknowledge = { _, _ -> },
                readCounter = {
                    throw AgentPleaseApiError(
                        statusCode = 503,
                        body = null,
                        message = "The counter is unavailable."
                    )
                },
                applySnapshot = { _ -> },
                recordRetry = { _ -> }
            )
        )

        val first = synchronizer.synchronize()
        val second = synchronizer.synchronize()

        assertEquals(
            CounterSynchronizationMachine.Outcome.Failed(
                commandId = "",
                attempt = 1,
                statusCode = 503,
                message = "The counter is unavailable."
            ),
            first
        )
        assertEquals(
            CounterSynchronizationMachine.Outcome.Failed(
                commandId = "",
                attempt = 2,
                statusCode = 503,
                message = "The counter is unavailable."
            ),
            second
        )
    }

    @Test
    fun startTransitionsToReadingTheOutbox() {
        val transition = CounterSynchronizationMachine.transition(
            CounterSynchronizationMachine.State.Idle,
            CounterSynchronizationMachine.Event.Start(readAttempt = 0)
        )

        assertEquals(
            CounterSynchronizationMachine.State.ReadingOutbox(
                readAttempt = 0
            ),
            transition.state
        )
        assertEquals(
            CounterSynchronizationMachine.Effect.ReadOutbox,
            transition.effect
        )
    }
}