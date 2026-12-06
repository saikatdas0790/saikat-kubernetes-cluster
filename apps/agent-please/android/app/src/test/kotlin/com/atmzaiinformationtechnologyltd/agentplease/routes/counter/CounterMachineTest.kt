package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.CounterSnapshot
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CounterMachineTest {
    private val user = PasskeyUser(
        id = "user-id",
        name = "user-user-id",
        displayName = "Agent Please user"
    )
    private val projection = CounterProjection(
        user = user,
        acknowledgedCounter = 42,
        version = 42,
        pendingIncrements = 0
    )
    private val snapshot = CounterSnapshot(
        user = user,
        counter = 42,
        version = 42
    )

    @Test
    fun appearedStartsLocalObservationAndCatchUp() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Loading,
            CounterMachine.Event.Appeared
        )

        assertEquals(CounterMachine.State.Loading, transition.state)
        assertEquals(CounterMachine.Effect.Start, transition.effect)
    }

    @Test
    fun localProjectionOpensTheReadyState() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Loading,
            CounterMachine.Event.LocalProjectionChanged(projection)
        )

        assertEquals(
            CounterMachine.State.Ready(projection),
            transition.state
        )
        assertEquals(CounterMachine.Effect.Synchronize, transition.effect)
    }

    @Test
    fun startWithLocalProjectionWaitsForTheLocalFlow() {
        val startCompleted = CounterMachine.transition(
            CounterMachine.State.Loading,
            CounterMachine.Event.StartCompleted(
                hasLocalProjection = true
            )
        )

        assertEquals(CounterMachine.State.Loading, startCompleted.state)
        assertNull(startCompleted.effect)

        val ready = CounterMachine.transition(
            startCompleted.state,
            CounterMachine.Event.LocalProjectionChanged(projection)
        )
        assertEquals(CounterMachine.State.Ready(projection), ready.state)
        assertEquals(CounterMachine.Effect.Synchronize, ready.effect)
    }

    @Test
    fun startWithoutLocalProjectionStartsSynchronization() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Loading,
            CounterMachine.Event.StartCompleted(
                hasLocalProjection = false
            )
        )

        assertEquals(CounterMachine.State.Loading, transition.state)
        assertEquals(CounterMachine.Effect.Synchronize, transition.effect)
    }

    @Test
    fun failedInitialSynchronizationShowsLoadFailureAndRetries() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Loading,
            CounterMachine.Event.SynchronizationFinished(
                CounterSynchronizationMachine.Outcome.Failed(
                    commandId = "",
                    attempt = 1,
                    statusCode = null,
                    message = "offline"
                )
            )
        )

        assertEquals(
            CounterMachine.State.LoadFailed("offline"),
            transition.state
        )
        assertEquals(
            CounterMachine.Effect.ScheduleRetry(1),
            transition.effect
        )
    }

    @Test
    fun incrementPersistsBeforeSynchronizing() {
        val enqueued = CounterMachine.transition(
            CounterMachine.State.Ready(projection),
            CounterMachine.Event.IncrementRequested
        )

        assertEquals(
            CounterMachine.State.Ready(projection),
            enqueued.state
        )
        assertEquals(
            CounterMachine.Effect.EnqueueIncrement,
            enqueued.effect
        )

        val synchronizing = CounterMachine.transition(
            enqueued.state,
            CounterMachine.Event.IncrementEnqueued
        )
        assertEquals(
            CounterMachine.Effect.Synchronize,
            synchronizing.effect
        )
    }

    @Test
    fun optimisticProjectionAddsPendingIncrements() {
        val optimistic = projection.copy(
            acknowledgedCounter = 42,
            version = 42,
            pendingIncrements = 1
        )
        val transition = CounterMachine.transition(
            CounterMachine.State.Ready(projection),
            CounterMachine.Event.LocalProjectionChanged(optimistic)
        )

        assertEquals(
            CounterMachine.State.Ready(optimistic),
            transition.state
        )
        assertEquals(43, optimistic.counter)
        assertNull(transition.effect)
    }

    @Test
    fun networkFailureRetainsStateAndSchedulesRetry() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Ready(projection),
            CounterMachine.Event.SynchronizationFinished(
                CounterSynchronizationMachine.Outcome.Failed(
                    commandId = "command-id",
                    attempt = 1,
                    statusCode = null,
                    message = "offline"
                )
            )
        )

        assertEquals(
            CounterMachine.State.Ready(projection),
            transition.state
        )
        assertEquals(
            CounterMachine.Effect.ScheduleRetry(1),
            transition.effect
        )
    }

    @Test
    fun serverFailureRetainsStateAndSchedulesRetry() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Ready(projection),
            CounterMachine.Event.SynchronizationFinished(
                CounterSynchronizationMachine.Outcome.Failed(
                    commandId = "command-id",
                    attempt = 2,
                    statusCode = 503,
                    message = "The counter is unavailable."
                )
            )
        )

        assertEquals(
            CounterMachine.State.Ready(projection),
            transition.state
        )
        assertEquals(
            CounterMachine.Effect.ScheduleRetry(2),
            transition.effect
        )
    }

    @Test
    fun unexpectedSuccessStatusKeepsTheOutboxForRetry() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Ready(projection),
            CounterMachine.Event.SynchronizationFinished(
                CounterSynchronizationMachine.Outcome.Failed(
                    commandId = "command-id",
                    attempt = 1,
                    statusCode = 200,
                    message = "Unexpected counter increment response."
                )
            )
        )

        assertEquals(
            CounterMachine.State.Ready(projection),
            transition.state
        )
        assertEquals(
            CounterMachine.Effect.ScheduleRetry(1),
            transition.effect
        )
    }

    @Test
    fun definitiveRejectionSurfacesTheServerErrorAndReconciles() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Ready(projection),
            CounterMachine.Event.SynchronizationFinished(
                CounterSynchronizationMachine.Outcome.Failed(
                    commandId = "command-id",
                    attempt = 1,
                    statusCode = 401,
                    message = "The session is invalid or has expired."
                )
            )
        )

        assertEquals(
            CounterMachine.State.Failed(
                projection,
                "The session is invalid or has expired."
            ),
            transition.state
        )
        assertEquals(
            CounterMachine.Effect.ReconcileRejected(
                "command-id",
                "The session is invalid or has expired."
            ),
            transition.effect
        )
    }

    @Test
    fun reconciledRejectionKeepsTheProjectionAndServerError() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Failed(
                projection,
                "The session is invalid or has expired."
            ),
            CounterMachine.Event.RejectionReconciled(
                "The session is invalid or has expired."
            )
        )

        assertEquals(
            CounterMachine.State.Failed(
                projection,
                "The session is invalid or has expired."
            ),
            transition.state
        )
        assertNull(transition.effect)
    }

    @Test
    fun reconciledProjectionKeepsTheServerErrorVisible() {
        val reconciled = projection.copy(
            acknowledgedCounter = 43,
            version = 43,
            pendingIncrements = 0
        )
        val transition = CounterMachine.transition(
            CounterMachine.State.Failed(
                projection,
                "The session is invalid or has expired."
            ),
            CounterMachine.Event.LocalProjectionChanged(reconciled)
        )

        assertEquals(
            CounterMachine.State.Failed(
                reconciled,
                "The session is invalid or has expired."
            ),
            transition.state
        )
        assertNull(transition.effect)
    }

    @Test
    fun newerRealtimeVersionTriggersSynchronizationOnly() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Ready(projection),
            CounterMachine.Event.RealtimeVersionReceived(43)
        )

        assertEquals(
            CounterMachine.State.Ready(projection),
            transition.state
        )
        assertEquals(
            CounterMachine.Effect.Synchronize,
            transition.effect
        )
    }

    @Test
    fun staleRealtimeVersionDoesNotTriggerSynchronization() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Ready(projection),
            CounterMachine.Event.RealtimeVersionReceived(42)
        )

        assertEquals(
            CounterMachine.State.Ready(projection),
            transition.state
        )
        assertNull(transition.effect)
    }

    @Test
    fun reconnectRequestsSynchronizationDirectly() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Ready(projection),
            CounterMachine.Event.RealtimeCatchUpRequested
        )

        assertEquals(
            CounterMachine.State.Ready(projection),
            transition.state
        )
        assertEquals(CounterMachine.Effect.Synchronize, transition.effect)
    }

    @Test
    fun signOutEndsAtSignedOut() {
        val signingOut = CounterMachine.transition(
            CounterMachine.State.Ready(projection),
            CounterMachine.Event.SignOutRequested
        )
        assertEquals(
            CounterMachine.State.SigningOut(projection),
            signingOut.state
        )
        assertEquals(CounterMachine.Effect.EndSession, signingOut.effect)

        val signedOut = CounterMachine.transition(
            signingOut.state,
            CounterMachine.Event.SignOutCompleted
        )
        assertEquals(CounterMachine.State.SignedOut, signedOut.state)
        assertEquals(CounterMachine.Effect.StopRealtime, signedOut.effect)
    }

    @Test
    fun loadFailureCanRetry() {
        val transition = CounterMachine.transition(
            CounterMachine.State.LoadFailed(
                "The counter could not be loaded."
            ),
            CounterMachine.Event.Appeared
        )

        assertEquals(CounterMachine.State.Loading, transition.state)
        assertEquals(CounterMachine.Effect.Start, transition.effect)
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun incrementRendersTheOptimisticProjectionImmediately() = runTest {
        val projectionState = MutableStateFlow(projection)
        val enqueuedCommands = mutableListOf<Pair<String, String>>()
        val machineScope = CoroutineScope(
            SupervisorJob() + StandardTestDispatcher(testScheduler)
        )
        val realtime = RealtimeMachine(scope = backgroundScope)
        val machine = CounterMachine(
            userId = user.id,
            initialState = CounterMachine.State.Loading,
            actors = CounterMachine.Actors(
                observeProjection = { projectionState },
                currentProjection = { projectionState.value },
                enqueueIncrement = { userId, commandId ->
                    enqueuedCommands += userId to commandId
                    projectionState.value =
                        projection.copy(pendingIncrements = 1)
                },
                synchronize = {
                    CounterSynchronizationMachine.Outcome.Completed
                },
                readCounter = { snapshot },
                reconcileRejection = { _, _ -> },
                endSession = {}
            ),
            realtime = realtime,
            scope = machineScope,
            commandIdProvider = { "command-id" }
        )

        machine.send(CounterMachine.Event.Appeared)
        advanceUntilIdle()
        machine.send(CounterMachine.Event.IncrementRequested)
        advanceUntilIdle()

        assertEquals(
            listOf(user.id to "command-id"),
            enqueuedCommands
        )
        val state = machine.state.value
        assertTrue(state is CounterMachine.State.Ready)
        assertEquals(
            43,
            (state as CounterMachine.State.Ready).projection.counter
        )
        assertEquals(
            1,
            state.projection.pendingIncrements
        )
        machineScope.cancel()
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun realtimeWhileOutboxIsPendingDoesNotDoubleCount() = runTest {
        val projectionState = MutableStateFlow(projection)
        val outbox = mutableListOf<CounterOutboxEntry>()
        val machineScope = CoroutineScope(
            SupervisorJob() + StandardTestDispatcher(testScheduler)
        )
        var serverSnapshot = snapshot
        val synchronizer = CounterSynchronizationMachine(
            userId = user.id,
            actors = CounterSynchronizationMachine.Actors(
                readOutbox = { outbox.toList() },
                incrementCounter = { commandId ->
                    assertEquals("command-id", commandId)
                    serverSnapshot = snapshot.copy(
                        counter = 43,
                        version = 43
                    )
                    serverSnapshot
                },
                acknowledge = { commandId, remote ->
                    outbox.removeAll { it.commandId == commandId }
                    projectionState.value = projection.copy(
                        acknowledgedCounter = remote.counter,
                        version = remote.version,
                        pendingIncrements = 0
                    )
                },
                readCounter = { serverSnapshot },
                applySnapshot = { remote ->
                    projectionState.value = projection.copy(
                        acknowledgedCounter = remote.counter,
                        version = remote.version,
                        pendingIncrements = 0
                    )
                },
                recordRetry = { _ -> }
            )
        )
        val machine = CounterMachine(
            userId = user.id,
            initialState = CounterMachine.State.Loading,
            actors = CounterMachine.Actors(
                observeProjection = { projectionState },
                currentProjection = { projectionState.value },
                enqueueIncrement = { _, _ -> },
                synchronize = synchronizer::synchronize,
                readCounter = { serverSnapshot },
                reconcileRejection = { _, _ -> },
                endSession = {}
            ),
            realtime = RealtimeMachine(scope = backgroundScope),
            scope = machineScope,
            commandIdProvider = { "command-id" }
        )

        machine.send(CounterMachine.Event.Appeared)
        advanceUntilIdle()
        assertEquals(
            CounterMachine.State.Ready(projection),
            machine.state.value
        )

        outbox += CounterOutboxEntry(
            commandId = "command-id",
            userId = user.id,
            attempts = 0
        )
        projectionState.value = projection.copy(pendingIncrements = 1)
        advanceUntilIdle()
        val pending = machine.state.value
        assertTrue(pending is CounterMachine.State.Ready)
        assertEquals(
            43,
            (pending as CounterMachine.State.Ready).projection.counter
        )
        assertEquals(1, pending.projection.pendingIncrements)

        machine.send(CounterMachine.Event.RealtimeVersionReceived(43))
        advanceUntilIdle()

        val reconciled = machine.state.value
        assertTrue(reconciled is CounterMachine.State.Ready)
        val reconciledProjection =
            (reconciled as CounterMachine.State.Ready).projection
        assertEquals(43, reconciledProjection.counter)
        assertEquals(43, reconciledProjection.acknowledgedCounter)
        assertEquals(0, reconciledProjection.pendingIncrements)
        machineScope.cancel()
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun startWithPendingOutboxDrainsBeforeAuthoritativeRead() = runTest {
        val projectionState = MutableStateFlow(
            projection.copy(pendingIncrements = 1)
        )
        val outbox = mutableListOf(
            CounterOutboxEntry(
                commandId = "command-id",
                userId = user.id,
                attempts = 0
            )
        )
        val machineScope = CoroutineScope(
            SupervisorJob() + StandardTestDispatcher(testScheduler)
        )
        val serverSnapshot = snapshot.copy(
            counter = 43,
            version = 43
        )
        val calls = mutableListOf<String>()
        val synchronizer = CounterSynchronizationMachine(
            userId = user.id,
            actors = CounterSynchronizationMachine.Actors(
                readOutbox = { outbox.toList() },
                incrementCounter = { commandId ->
                    calls += "increment:$commandId"
                    serverSnapshot
                },
                acknowledge = { commandId, _ ->
                    outbox.removeAll { it.commandId == commandId }
                    projectionState.value = projection.copy(
                        acknowledgedCounter = 43,
                        version = 43,
                        pendingIncrements = 0
                    )
                },
                readCounter = {
                    calls += "read"
                    serverSnapshot
                },
                applySnapshot = { remote ->
                    projectionState.value = projection.copy(
                        acknowledgedCounter = remote.counter,
                        version = remote.version,
                        pendingIncrements = 0
                    )
                },
                recordRetry = { _ -> }
            )
        )
        val machine = CounterMachine(
            userId = user.id,
            initialState = CounterMachine.State.Loading,
            actors = CounterMachine.Actors(
                observeProjection = { projectionState },
                currentProjection = { projectionState.value },
                enqueueIncrement = { _, _ -> },
                synchronize = synchronizer::synchronize,
                readCounter = { serverSnapshot },
                reconcileRejection = { _, _ -> },
                endSession = {}
            ),
            realtime = RealtimeMachine(scope = backgroundScope),
            scope = machineScope
        )
        val observedCounters = mutableListOf<Int>()
        val stateObserver = machineScope.launch {
            machine.state.collect { state ->
                if (state is CounterMachine.State.Ready) {
                    observedCounters += state.projection.counter
                }
            }
        }

        machine.send(CounterMachine.Event.Appeared)
        advanceUntilIdle()

        assertEquals(
            listOf("increment:command-id", "read"),
            calls
        )
        val state = machine.state.value
        assertTrue(state is CounterMachine.State.Ready)
        val readyProjection =
            (state as CounterMachine.State.Ready).projection
        assertEquals(43, readyProjection.counter)
        assertEquals(43, readyProjection.acknowledgedCounter)
        assertEquals(0, readyProjection.pendingIncrements)
        assertTrue(observedCounters.isNotEmpty())
        assertTrue(observedCounters.all { it == 43 })
        stateObserver.cancel()
        machineScope.cancel()
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun reconnectWithPendingOutboxDrainsBeforeAuthoritativeRead() = runTest {
        val projectionState = MutableStateFlow(projection)
        val outbox = mutableListOf<CounterOutboxEntry>()
        val machineScope = CoroutineScope(
            SupervisorJob() + StandardTestDispatcher(testScheduler)
        )
        var serverSnapshot = snapshot
        val calls = mutableListOf<String>()
        val synchronizer = CounterSynchronizationMachine(
            userId = user.id,
            actors = CounterSynchronizationMachine.Actors(
                readOutbox = { outbox.toList() },
                incrementCounter = { commandId ->
                    calls += "increment:$commandId"
                    serverSnapshot
                },
                acknowledge = { commandId, _ ->
                    outbox.removeAll { it.commandId == commandId }
                    projectionState.value = projection.copy(
                        acknowledgedCounter = serverSnapshot.counter,
                        version = serverSnapshot.version,
                        pendingIncrements = 0
                    )
                },
                readCounter = {
                    calls += "read"
                    serverSnapshot
                },
                applySnapshot = { remote ->
                    projectionState.value = projection.copy(
                        acknowledgedCounter = remote.counter,
                        version = remote.version,
                        pendingIncrements = 0
                    )
                },
                recordRetry = { _ -> }
            )
        )
        val machine = CounterMachine(
            userId = user.id,
            initialState = CounterMachine.State.Loading,
            actors = CounterMachine.Actors(
                observeProjection = { projectionState },
                currentProjection = { projectionState.value },
                enqueueIncrement = { _, _ -> },
                synchronize = synchronizer::synchronize,
                readCounter = { serverSnapshot },
                reconcileRejection = { _, _ -> },
                endSession = {}
            ),
            realtime = RealtimeMachine(scope = backgroundScope),
            scope = machineScope
        )

        machine.send(CounterMachine.Event.Appeared)
        advanceUntilIdle()
        calls.clear()

        outbox += CounterOutboxEntry(
            commandId = "command-id",
            userId = user.id,
            attempts = 0
        )
        projectionState.value = projection.copy(pendingIncrements = 1)
        serverSnapshot = snapshot.copy(
            counter = 43,
            version = 43
        )
        val observedCounters = mutableListOf<Int>()
        val stateObserver = machineScope.launch {
            machine.state.collect { state ->
                if (state is CounterMachine.State.Ready) {
                    observedCounters += state.projection.counter
                }
            }
        }
        machine.send(CounterMachine.Event.RealtimeCatchUpRequested)
        advanceUntilIdle()

        assertEquals(
            listOf("increment:command-id", "read"),
            calls
        )
        val state = machine.state.value
        assertTrue(state is CounterMachine.State.Ready)
        val readyProjection =
            (state as CounterMachine.State.Ready).projection
        assertEquals(43, readyProjection.counter)
        assertEquals(43, readyProjection.acknowledgedCounter)
        assertEquals(0, readyProjection.pendingIncrements)
        assertTrue(observedCounters.isNotEmpty())
        assertTrue(observedCounters.all { it == 43 })
        stateObserver.cancel()
        machineScope.cancel()
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun syncRequestDuringSynchronizationRunsAnotherPass() = runTest {
        val machineScope = CoroutineScope(
            SupervisorJob() + StandardTestDispatcher(testScheduler)
        )
        val firstStarted = CompletableDeferred<Unit>()
        val releaseFirst = CompletableDeferred<Unit>()
        var synchronizeCalls = 0
        var activeSynchronizations = 0
        var maximumActiveSynchronizations = 0
        val machine = CounterMachine(
            userId = user.id,
            initialState = CounterMachine.State.Ready(projection),
            actors = CounterMachine.Actors(
                observeProjection = { flowOf(projection) },
                currentProjection = { projection },
                enqueueIncrement = { _, _ -> },
                synchronize = {
                    synchronizeCalls += 1
                    activeSynchronizations += 1
                    maximumActiveSynchronizations = maxOf(
                        maximumActiveSynchronizations,
                        activeSynchronizations
                    )
                    if (synchronizeCalls == 1) {
                        firstStarted.complete(Unit)
                        releaseFirst.await()
                    }
                    activeSynchronizations -= 1
                    CounterSynchronizationMachine.Outcome.Completed
                },
                readCounter = { snapshot },
                reconcileRejection = { _, _ -> },
                endSession = {}
            ),
            realtime = RealtimeMachine(scope = backgroundScope),
            scope = machineScope
        )

        machine.send(CounterMachine.Event.RetryElapsed)
        advanceUntilIdle()
        assertTrue(firstStarted.isCompleted)
        assertEquals(1, synchronizeCalls)

        machine.send(CounterMachine.Event.RetryElapsed)
        advanceUntilIdle()
        assertEquals(1, synchronizeCalls)

        releaseFirst.complete(Unit)
        advanceUntilIdle()
        assertEquals(2, synchronizeCalls)
        assertEquals(1, maximumActiveSynchronizations)
        machineScope.cancel()
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun localProjectionFlowIsTheOnlyUiCounterSource() = runTest {
        val machineScope = CoroutineScope(
            SupervisorJob() + StandardTestDispatcher(testScheduler)
        )
        val realtime = RealtimeMachine(scope = backgroundScope)
        val machine = CounterMachine(
            userId = user.id,
            initialState = CounterMachine.State.Loading,
            actors = CounterMachine.Actors(
                observeProjection = { flowOf(projection) },
                currentProjection = { projection },
                enqueueIncrement = { _, _ -> },
                synchronize = {
                    CounterSynchronizationMachine.Outcome.Completed
                },
                readCounter = { snapshot },
                reconcileRejection = { _, _ -> },
                endSession = {}
            ),
            realtime = realtime,
            scope = machineScope
        )

        machine.send(CounterMachine.Event.Appeared)
        advanceUntilIdle()

        assertEquals(
            CounterMachine.State.Ready(projection),
            machine.state.value
        )
        machineScope.cancel()
    }
}