package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.CounterSnapshot
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CounterReconciliationTest {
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

    @Test
    fun definitiveRejectionReplacesAcknowledgedState() = runTest {
        val projectionState = MutableStateFlow(
            projection.copy(pendingIncrements = 1)
        )
        val machineScope = CoroutineScope(
            SupervisorJob() + StandardTestDispatcher(testScheduler)
        )
        val machine = CounterMachine(
            userId = user.id,
            initialState = CounterMachine.State.Loading,
            actors = CounterMachine.Actors(
                observeProjection = { projectionState },
                currentProjection = { projectionState.value },
                enqueueIncrement = { _, _ -> },
                synchronize = {
                    CounterSynchronizationMachine.Outcome.Completed
                },
                readCounter = {
                    CounterSnapshot(
                        user = user,
                        counter = 43,
                        version = 43
                    )
                },
                reconcileRejection = { _, snapshot ->
                    projectionState.value = projection.copy(
                        acknowledgedCounter = snapshot?.counter ?: 42,
                        version = snapshot?.version ?: 42,
                        pendingIncrements = 0
                    )
                },
                endSession = {}
            ),
            realtime = RealtimeMachine(scope = backgroundScope),
            scope = machineScope
        )

        machine.send(CounterMachine.Event.Appeared)
        advanceUntilIdle()
        machine.send(
            CounterMachine.Event.SynchronizationFinished(
                CounterSynchronizationMachine.Outcome.Failed(
                    commandId = "command-id",
                    attempt = 1,
                    statusCode = 400,
                    message = "The counter was rejected."
                )
            )
        )
        advanceUntilIdle()

        val state = machine.state.value
        assertTrue(state is CounterMachine.State.Failed)
        val local = (state as CounterMachine.State.Failed).projection
        assertEquals(43, local.acknowledgedCounter)
        assertEquals(43, local.version)
        assertEquals(0, local.pendingIncrements)
        machineScope.cancel()
    }

    @Test
    fun rejectionStillCompensatesWhenAuthoritativeReadFails() = runTest {
        val projectionState = MutableStateFlow(
            projection.copy(pendingIncrements = 1)
        )
        val machineScope = CoroutineScope(
            SupervisorJob() + StandardTestDispatcher(testScheduler)
        )
        val machine = CounterMachine(
            userId = user.id,
            initialState = CounterMachine.State.Loading,
            actors = CounterMachine.Actors(
                observeProjection = { projectionState },
                currentProjection = { projectionState.value },
                enqueueIncrement = { _, _ -> },
                synchronize = {
                    CounterSynchronizationMachine.Outcome.Completed
                },
                readCounter = {
                    throw AgentPleaseApiError(
                        statusCode = null,
                        body = null,
                        message = "offline"
                    )
                },
                reconcileRejection = { _, snapshot ->
                    projectionState.value = projection.copy(
                        acknowledgedCounter = snapshot?.counter ?: 42,
                        version = snapshot?.version ?: 42,
                        pendingIncrements = 0
                    )
                },
                endSession = {}
            ),
            realtime = RealtimeMachine(scope = backgroundScope),
            scope = machineScope
        )

        machine.send(CounterMachine.Event.Appeared)
        advanceUntilIdle()
        machine.send(
            CounterMachine.Event.SynchronizationFinished(
                CounterSynchronizationMachine.Outcome.Failed(
                    commandId = "command-id",
                    attempt = 1,
                    statusCode = 400,
                    message = "The counter was rejected."
                )
            )
        )
        advanceUntilIdle()

        val state = machine.state.value
        assertTrue(state is CounterMachine.State.Failed)
        val local = (state as CounterMachine.State.Failed).projection
        assertEquals(42, local.acknowledgedCounter)
        assertEquals(0, local.pendingIncrements)
        machineScope.cancel()
    }
}