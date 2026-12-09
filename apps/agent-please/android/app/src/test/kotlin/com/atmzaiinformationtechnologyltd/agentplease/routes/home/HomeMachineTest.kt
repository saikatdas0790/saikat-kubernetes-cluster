package com.atmzaiinformationtechnologyltd.agentplease.routes.home

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import org.junit.Assert.assertEquals
import org.junit.Test

class HomeMachineTest {
    private val user = PasskeyUser(
        id = "user-id",
        name = "user-user-id",
        displayName = "Agent Please user"
    )

    @Test
    fun signOutEndsAtSignedOut() {
        val signingOut = HomeMachine.transition(
            from = HomeMachine.State.SignedIn(user),
            on = HomeMachine.Event.SignOutRequested
        )
        assertEquals(HomeMachine.State.SigningOut(user), signingOut.state)
        assertEquals(HomeMachine.Effect.EndSession, signingOut.effect)

        val signedOut = HomeMachine.transition(
            from = signingOut.state,
            on = HomeMachine.Event.SignOutCompleted
        )
        assertEquals(HomeMachine.State.SignedOut, signedOut.state)
        assertEquals(null, signedOut.effect)
    }

    @Test
    fun signOutFailureKeepsTheUserSignedIn() {
        val transition = HomeMachine.transition(
            from = HomeMachine.State.SigningOut(user),
            on = HomeMachine.Event.SignOutFailed("The network is unavailable.")
        )

        assertEquals(
            HomeMachine.State.Failed(user, "The network is unavailable."),
            transition.state
        )
        assertEquals(null, transition.effect)
    }
}