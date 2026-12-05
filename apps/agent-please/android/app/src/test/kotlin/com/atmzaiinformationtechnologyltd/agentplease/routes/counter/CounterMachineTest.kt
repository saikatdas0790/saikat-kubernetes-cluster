package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import com.atmzaiinformationtechnologyltd.agentplease.routes.counter.realtime.RealtimeMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.CounterSnapshot
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CounterMachineTest {
    private val snapshot = CounterSnapshot(
        user = PasskeyUser(
            id = "user-id",
            name = "user-user-id",
            displayName = "Agent Please user"
        ),
        counter = 42
    )

    @Test
    fun appearedLoadsTheCounter() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Loading,
            CounterMachine.Event.Appeared
        )

        assertEquals(CounterMachine.State.Loading, transition.state)
        assertEquals(CounterMachine.Effect.ReadCounter, transition.effect)
    }

    @Test
    fun counterLoadedStartsRealtime() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Loading,
            CounterMachine.Event.CounterLoaded(snapshot)
        )

        assertEquals(
            CounterMachine.State.Ready(snapshot),
            transition.state
        )
        assertEquals(CounterMachine.Effect.StartRealtime, transition.effect)
    }

    @Test
    fun incrementMovesThroughTheBusyState() {
        val incrementing = CounterMachine.transition(
            CounterMachine.State.Ready(snapshot),
            CounterMachine.Event.IncrementRequested
        )
        assertEquals(
            CounterMachine.State.Incrementing(snapshot),
            incrementing.state
        )
        assertEquals(
            CounterMachine.Effect.IncrementCounter,
            incrementing.effect
        )

        val updated = snapshot.copy(counter = 43)
        val ready = CounterMachine.transition(
            incrementing.state,
            CounterMachine.Event.IncrementCompleted(updated)
        )
        assertEquals(CounterMachine.State.Ready(updated), ready.state)
        assertNull(ready.effect)
    }

    @Test
    fun failedIncrementKeepsThePreviousSnapshot() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Incrementing(snapshot),
            CounterMachine.Event.IncrementFailed("The counter failed.")
        )

        assertEquals(
            CounterMachine.State.Failed(
                snapshot,
                "The counter failed."
            ),
            transition.state
        )
    }

    @Test
    fun signOutEndsAtSignedOut() {
        val signingOut = CounterMachine.transition(
            CounterMachine.State.Ready(snapshot),
            CounterMachine.Event.SignOutRequested
        )
        assertEquals(
            CounterMachine.State.SigningOut(snapshot),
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
    fun realtimeCounterUpdatesTheReadySnapshot() {
        val transition = CounterMachine.transition(
            CounterMachine.State.Ready(snapshot),
            CounterMachine.Event.RealtimeCounterReceived(43)
        )

        assertEquals(
            CounterMachine.State.Ready(snapshot.copy(counter = 43)),
            transition.state
        )
        assertNull(transition.effect)
    }

    @Test
    fun loadFailureCanRetry() {
        val transition = CounterMachine.transition(
            CounterMachine.State.LoadFailed("The counter could not be loaded."),
            CounterMachine.Event.Appeared
        )

        assertEquals(CounterMachine.State.Loading, transition.state)
        assertEquals(CounterMachine.Effect.ReadCounter, transition.effect)
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun incrementRunsTheActors() = runTest {
        val updated = snapshot.copy(counter = 43)
        val realtime = RealtimeMachine(scope = this)
        val machine = CounterMachine(
            initialState = CounterMachine.State.Ready(snapshot),
            actors = CounterMachine.Actors(
                readCounter = { error("not used") },
                incrementCounter = { updated },
                endSession = { error("not used") }
            ),
            realtime = realtime,
            scope = this
        )

        machine.send(CounterMachine.Event.IncrementRequested)
        advanceUntilIdle()

        assertEquals(
            CounterMachine.State.Ready(updated),
            machine.state.value
        )
    }
}