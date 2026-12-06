package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RealtimeMachineTest {
    @Test
    fun startRequestsAConnection() {
        val transition = RealtimeMachine.transition(
            RealtimeMachine.State.Idle,
            RealtimeMachine.Event.StartRequested
        )

        assertEquals(
            RealtimeMachine.State.Connecting(attempt = 0),
            transition.state
        )
        assertEquals(
            RealtimeMachine.Effect.Connect(attempt = 0),
            transition.effect
        )
    }

    @Test
    fun openedConnectionIsLive() {
        val transition = RealtimeMachine.transition(
            RealtimeMachine.State.Connecting(attempt = 0),
            RealtimeMachine.Event.ConnectionOpened
        )

        assertEquals(RealtimeMachine.State.Live, transition.state)
        assertNull(transition.effect)
    }

    @Test
    fun failedConnectionSchedulesRetry() {
        val transition = RealtimeMachine.transition(
            RealtimeMachine.State.Connecting(attempt = 0),
            RealtimeMachine.Event.ConnectionFailed("offline")
        )

        assertEquals(
            RealtimeMachine.State.Retrying(attempt = 1, message = "offline"),
            transition.state
        )
        assertEquals(
            RealtimeMachine.Effect.ScheduleRetry(attempt = 1),
            transition.effect
        )
    }

    @Test
    fun liveCounterPublishesVersionWithoutChangingState() {
        val transition = RealtimeMachine.transition(
            RealtimeMachine.State.Live,
            RealtimeMachine.Event.CounterReceived(
                counter = 43,
                version = 43
            )
        )

        assertEquals(RealtimeMachine.State.Live, transition.state)
        assertEquals(
            RealtimeMachine.Effect.PublishCounter(
                counter = 43,
                version = 43
            ),
            transition.effect
        )
    }

    @Test
    fun reconnectTriggersCatchUp() {
        val transition = RealtimeMachine.transition(
            RealtimeMachine.State.Connecting(attempt = 2),
            RealtimeMachine.Event.ConnectionOpened
        )

        assertEquals(RealtimeMachine.State.Live, transition.state)
        assertEquals(
            RealtimeMachine.Effect.NotifyCatchUp,
            transition.effect
        )
    }

    @Test
    fun liveDisconnectSchedulesRetry() {
        val transition = RealtimeMachine.transition(
            RealtimeMachine.State.Live,
            RealtimeMachine.Event.ConnectionClosed
        )

        assertEquals(
            RealtimeMachine.State.Retrying(
                attempt = 1,
                message = "The realtime connection closed."
            ),
            transition.state
        )
        assertEquals(
            RealtimeMachine.Effect.ScheduleRetry(1),
            transition.effect
        )
    }

    @Test
    fun retryElapsedReconnects() {
        val transition = RealtimeMachine.transition(
            RealtimeMachine.State.Retrying(attempt = 2, message = "offline"),
            RealtimeMachine.Event.RetryElapsed
        )

        assertEquals(
            RealtimeMachine.State.Connecting(attempt = 2),
            transition.state
        )
        assertEquals(
            RealtimeMachine.Effect.Connect(attempt = 2),
            transition.effect
        )
    }

    @Test
    fun stopRequestedDisconnectsFromAnyState() {
        val transition = RealtimeMachine.transition(
            RealtimeMachine.State.Live,
            RealtimeMachine.Event.StopRequested
        )

        assertEquals(RealtimeMachine.State.Stopped, transition.state)
        assertEquals(RealtimeMachine.Effect.Disconnect, transition.effect)
    }
}