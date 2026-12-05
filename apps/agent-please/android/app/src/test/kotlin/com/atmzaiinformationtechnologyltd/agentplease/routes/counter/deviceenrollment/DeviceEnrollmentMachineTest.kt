package com.atmzaiinformationtechnologyltd.agentplease.routes.counter.deviceenrollment

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PairingStatus
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.StartedPairing
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DeviceEnrollmentMachineTest {
    private val pairing = StartedPairing(
        code = "alpha bravo",
        pairingId = "pairing-id",
        expiresAt = 0.0
    )

    @Test
    fun startRequestedStartsPairing() {
        val transition = DeviceEnrollmentMachine.transition(
            DeviceEnrollmentMachine.State.Idle,
            DeviceEnrollmentMachine.Event.StartRequested
        )

        assertEquals(
            DeviceEnrollmentMachine.State.Starting,
            transition.state
        )
        assertEquals(DeviceEnrollmentMachine.Effect.Start, transition.effect)
    }

    @Test
    fun startedPairingShowsTheCodeAndPolls() {
        val transition = DeviceEnrollmentMachine.transition(
            DeviceEnrollmentMachine.State.Starting,
            DeviceEnrollmentMachine.Event.PairingStarted(pairing)
        )

        assertEquals(
            DeviceEnrollmentMachine.State.Showing(pairing),
            transition.state
        )
        assertEquals(
            DeviceEnrollmentMachine.Effect.Poll("pairing-id"),
            transition.effect
        )
    }

    @Test
    fun pendingStatusPollsAgainAfterADelay() {
        val transition = DeviceEnrollmentMachine.transition(
            DeviceEnrollmentMachine.State.Showing(pairing),
            DeviceEnrollmentMachine.Event.StatusReceived(
                PairingStatus.Pending
            )
        )

        assertEquals(
            DeviceEnrollmentMachine.State.Showing(pairing),
            transition.state
        )
        assertEquals(
            DeviceEnrollmentMachine.Effect.PollAfterDelay("pairing-id"),
            transition.effect
        )
    }

    @Test
    fun consumedStatusCompletesTheEnrollment() {
        val transition = DeviceEnrollmentMachine.transition(
            DeviceEnrollmentMachine.State.Showing(pairing),
            DeviceEnrollmentMachine.Event.StatusReceived(
                PairingStatus.Consumed
            )
        )

        assertEquals(
            DeviceEnrollmentMachine.State.Consumed,
            transition.state
        )
        assertNull(transition.effect)
    }

    @Test
    fun cancelledStatusCancelsTheEnrollment() {
        val transition = DeviceEnrollmentMachine.transition(
            DeviceEnrollmentMachine.State.Showing(pairing),
            DeviceEnrollmentMachine.Event.StatusReceived(
                PairingStatus.Cancelled
            )
        )

        assertEquals(
            DeviceEnrollmentMachine.State.Cancelled,
            transition.state
        )
    }

    @Test
    fun failedStatusExpiresTheEnrollment() {
        val transition = DeviceEnrollmentMachine.transition(
            DeviceEnrollmentMachine.State.Showing(pairing),
            DeviceEnrollmentMachine.Event.StatusReceived(
                PairingStatus.Failed
            )
        )

        assertEquals(
            DeviceEnrollmentMachine.State.Expired,
            transition.state
        )
    }

    @Test
    fun cancellingStopsThePollingLifecycle() {
        val transition = DeviceEnrollmentMachine.transition(
            DeviceEnrollmentMachine.State.Showing(pairing),
            DeviceEnrollmentMachine.Event.CancelRequested
        )

        assertEquals(
            DeviceEnrollmentMachine.State.Cancelling(pairing),
            transition.state
        )
        assertEquals(
            DeviceEnrollmentMachine.Effect.Cancel("pairing-id"),
            transition.effect
        )
    }

    @Test
    fun cancelCompletedEndsAtCancelled() {
        val transition = DeviceEnrollmentMachine.transition(
            DeviceEnrollmentMachine.State.Cancelling(pairing),
            DeviceEnrollmentMachine.Event.CancelCompleted
        )

        assertEquals(
            DeviceEnrollmentMachine.State.Cancelled,
            transition.state
        )
    }

    @Test
    fun dismissedReturnsToIdle() {
        val states = listOf(
            DeviceEnrollmentMachine.State.Consumed,
            DeviceEnrollmentMachine.State.Cancelled,
            DeviceEnrollmentMachine.State.Expired,
            DeviceEnrollmentMachine.State.Failed("failed")
        )

        for (state in states) {
            val transition = DeviceEnrollmentMachine.transition(
                state,
                DeviceEnrollmentMachine.Event.Dismissed
            )
            assertEquals(
                DeviceEnrollmentMachine.State.Idle,
                transition.state
            )
        }
    }
}