package com.atmzaiinformationtechnologyltd.agentplease.routes.settings

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import org.junit.Assert.assertEquals
import org.junit.Test

class AccountSettingsMachineTest {
    private val user = PasskeyUser(
        id = "user-id",
        name = "user-user-id",
        displayName = "Agent Please user"
    )

    @Test
    fun saveTrimsMetadataAndSignalsTheProvider() {
        val saving = AccountSettingsMachine.transition(
            from = AccountSettingsMachine.State.Editing(user, null),
            on = AccountSettingsMachine.Event.SaveRequested(
                accountName = "  Ada Lovelace  "
            )
        )
        assertEquals(
            AccountSettingsMachine.State.Saving(user),
            saving.state
        )
        assertEquals(
            AccountSettingsMachine.Effect.Update("Ada Lovelace"),
            saving.effect
        )

        val updatedUser = PasskeyUser(
            id = user.id,
            name = "Ada Lovelace",
            displayName = "Ada Lovelace"
        )
        val notifying = AccountSettingsMachine.transition(
            from = saving.state,
            on = AccountSettingsMachine.Event.UpdateCompleted(updatedUser)
        )
        assertEquals(
            AccountSettingsMachine.State.NotifyingProvider(updatedUser),
            notifying.state
        )
        assertEquals(
            AccountSettingsMachine.Effect.NotifyProvider(updatedUser),
            notifying.effect
        )

        val saved = AccountSettingsMachine.transition(
            from = notifying.state,
            on = AccountSettingsMachine.Event.ProviderNotified
        )
        assertEquals(
            AccountSettingsMachine.State.Saved(updatedUser),
            saved.state
        )
    }

    @Test
    fun invalidMetadataKeepsTheUserInTheEditor() {
        val transition = AccountSettingsMachine.transition(
            from = AccountSettingsMachine.State.Editing(user, null),
            on = AccountSettingsMachine.Event.SaveRequested(
                accountName = " "
            )
        )

        assertEquals(
            AccountSettingsMachine.State.Editing(
                user,
                "The account name must be between 1 and 200 characters."
            ),
            transition.state
        )
        assertEquals(null, transition.effect)
    }

    @Test
    fun accountDeletionRequiresConfirmationAndCompletes() {
        val confirming = AccountSettingsMachine.transition(
            from = AccountSettingsMachine.State.Editing(user, null),
            on = AccountSettingsMachine.Event.DeleteRequested
        )
        assertEquals(
            AccountSettingsMachine.State.ConfirmingDeletion(user),
            confirming.state
        )

        val deleting = AccountSettingsMachine.transition(
            from = confirming.state,
            on = AccountSettingsMachine.Event.DeleteConfirmed
        )
        assertEquals(
            AccountSettingsMachine.State.Deleting(user),
            deleting.state
        )
        assertEquals(
            AccountSettingsMachine.Effect.DeleteAccount,
            deleting.effect
        )

        val deleted = AccountSettingsMachine.transition(
            from = deleting.state,
            on = AccountSettingsMachine.Event.DeleteCompleted(
                localCleanupFailed = true
            )
        )
        assertEquals(
            AccountSettingsMachine.State.Deleted(
                user,
                localCleanupFailed = true
            ),
            deleted.state
        )
    }

    @Test
    fun updateFailureSurfacesTheServerError() {
        val transition = AccountSettingsMachine.transition(
            from = AccountSettingsMachine.State.Saving(user),
            on = AccountSettingsMachine.Event.UpdateFailed(
                "The account name is too long."
            )
        )

        assertEquals(
            AccountSettingsMachine.State.Editing(
                user,
                "The account name is too long."
            ),
            transition.state
        )
        assertEquals(null, transition.effect)
    }
}