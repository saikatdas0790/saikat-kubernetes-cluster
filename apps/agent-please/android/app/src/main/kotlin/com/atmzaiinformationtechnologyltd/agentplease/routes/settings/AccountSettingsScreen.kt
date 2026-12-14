package com.atmzaiinformationtechnologyltd.agentplease.routes.settings

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.atmzaiinformationtechnologyltd.agentplease.R
import com.atmzaiinformationtechnologyltd.agentplease.shared.theme.AgentPleaseTheme
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors

@Composable
fun AccountSettingsRoute(
    user: PasskeyUser,
    transportActors: TransportActors,
    onBack: () -> Unit,
    onUserUpdated: (PasskeyUser) -> Unit,
    modifier: Modifier = Modifier,
    onAccountDeleted: () -> Unit = {}
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val machine = remember(user.id, transportActors) {
        AccountSettingsMachine(
            user = user,
            actors = liveAccountSettingsActors(
                context = context,
                transport = transportActors,
                userId = user.id
            ),
            scope = scope
        )
    }
    val state by machine.state.collectAsStateWithLifecycle()
    AccountSettingsScreen(
        state = state,
        onEvent = machine::send,
        onBack = onBack,
        onUserUpdated = onUserUpdated,
        onAccountDeleted = onAccountDeleted,
        modifier = modifier
    )
}

@Composable
fun AccountSettingsScreen(
    state: AccountSettingsMachine.State,
    onEvent: (AccountSettingsMachine.Event) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    onUserUpdated: (PasskeyUser) -> Unit = {},
    onAccountDeleted: () -> Unit = {}
) {
    val currentUser = when (state) {
        is AccountSettingsMachine.State.Editing -> state.user
        is AccountSettingsMachine.State.Saving -> state.user
        is AccountSettingsMachine.State.NotifyingProvider -> state.user
        is AccountSettingsMachine.State.Saved -> state.user
        is AccountSettingsMachine.State.ConfirmingDeletion -> state.user
        is AccountSettingsMachine.State.Deleting -> state.user
        is AccountSettingsMachine.State.Deleted -> state.user
    }
    var accountName by remember { mutableStateOf(currentUser.name) }
    val uriHandler = LocalUriHandler.current
    val isSaving =
        state is AccountSettingsMachine.State.Saving ||
            state is AccountSettingsMachine.State.NotifyingProvider
    val isDeleting =
        state is AccountSettingsMachine.State.Deleting

    LaunchedEffect(state) {
        if (state is AccountSettingsMachine.State.Saved) {
            accountName = state.user.name
            onUserUpdated(state.user)
        }
        if (state is AccountSettingsMachine.State.Deleted) {
            onAccountDeleted()
        }
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text(
                text = "Settings",
                style = MaterialTheme.typography.headlineMedium,
                modifier = Modifier.weight(1f)
            )
            TextButton(onClick = onBack) {
                Text("Done")
            }
        }
        Image(
            painter = painterResource(R.drawable.agent_p_account_settings),
            contentDescription = null,
            modifier = Modifier
                .size(112.dp)
                .align(Alignment.CenterHorizontally)
        )
        Text(
            text = "WebAuthn account metadata",
            style = MaterialTheme.typography.titleMedium
        )
        Text(
            text = "This name is used as both the WebAuthn user.name and " +
                "displayName. It does not need to be unique. Saving also asks " +
                "supported providers to update the sign-in name for existing " +
                "passkeys; a provider may keep its own passkey title.",
            style = MaterialTheme.typography.bodyMedium
        )
        OutlinedTextField(
            value = accountName,
            onValueChange = { accountName = it },
            label = { Text("Account name") },
            supportingText = {
                Text("user.name + user.displayName · no uniqueness required")
            },
            singleLine = true,
            enabled = !isSaving,
            modifier = Modifier.fillMaxWidth()
        )
        if (
            state is AccountSettingsMachine.State.Editing &&
            state.errorMessage != null
        ) {
            Text(
                text = state.errorMessage,
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodyMedium
            )
        }
        if (state is AccountSettingsMachine.State.Saved) {
            Text(
                text = "Account details saved. Your passkey provider may " +
                    "apply the updated sign-in name where supported.",
                color = MaterialTheme.colorScheme.primary,
                style = MaterialTheme.typography.bodyMedium
            )
        }
        Button(
            onClick = {
                onEvent(
                    AccountSettingsMachine.Event.SaveRequested(
                        accountName = accountName
                    )
                )
            },
            enabled = !isSaving && !isDeleting,
            modifier = Modifier.fillMaxWidth()
        ) {
            if (isSaving) {
                CircularProgressIndicator(
                    modifier = Modifier.width(20.dp)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text("Saving…")
            } else {
                Text("Save account details")
            }
        }
        if (state is AccountSettingsMachine.State.Deleted) {
            Text(
                text = "Account deleted"
                    + if (state.localCleanupFailed) {
                        ". Local conversation history could not be removed."
                    } else {
                        "."
                    },
                color = MaterialTheme.colorScheme.primary,
                style = MaterialTheme.typography.bodyMedium
            )
        } else {
            Text(
                text = "Delete account",
                style = MaterialTheme.typography.titleMedium
            )
            Text(
                text = "Permanently delete your passkey account, " +
                    "sessions, device links, and server-side data. " +
                    "This cannot be undone.",
                style = MaterialTheme.typography.bodyMedium
            )
            if (state is AccountSettingsMachine.State.ConfirmingDeletion) {
                Text(
                    text = "Are you sure?",
                    style = MaterialTheme.typography.titleSmall
                )
                Button(
                    onClick = {
                        onEvent(
                            AccountSettingsMachine.Event.DeleteConfirmed
                        )
                    },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Yes, delete my account")
                }
                TextButton(
                    onClick = {
                        onEvent(
                            AccountSettingsMachine.Event.DeleteCancelled
                        )
                    },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Cancel")
                }
            } else {
                Button(
                    onClick = {
                        onEvent(
                            AccountSettingsMachine.Event.DeleteRequested
                        )
                    },
                    enabled = !isSaving && !isDeleting,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (isDeleting) {
                        CircularProgressIndicator(
                            modifier = Modifier.width(20.dp)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Deleting…")
                    } else {
                        Text("Delete account")
                    }
                }
            }
        }
        Text(
            text = "Privacy and legal",
            style = MaterialTheme.typography.titleMedium
        )
        TextButton(
            onClick = {
                uriHandler.openUri("https://agentp.lease/privacy")
            },
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Privacy policy")
        }
        TextButton(
            onClick = {
                uriHandler.openUri("https://agentp.lease/terms")
            },
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Terms of service")
        }
        TextButton(
            onClick = {
                uriHandler.openUri(
                    "https://agentp.lease/account-deletion"
                )
            },
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Account deletion instructions")
        }
        TextButton(
            onClick = {
                uriHandler.openUri("https://agentp.lease/support")
            },
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Support")
        }
    }
}

private val previewUser = PasskeyUser(
    id = "preview-user",
    name = "user-preview-user",
    displayName = "Agent Please user"
)

@Preview(showBackground = true)
@Composable
private fun AccountSettingsScreenEditingPreview() {
    AgentPleaseTheme {
        AccountSettingsScreen(
            state = AccountSettingsMachine.State.Editing(
                previewUser,
                null
            ),
            onEvent = {},
            onBack = {}
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun AccountSettingsScreenSavedPreview() {
    AgentPleaseTheme {
        AccountSettingsScreen(
            state = AccountSettingsMachine.State.Saved(previewUser),
            onEvent = {},
            onBack = {}
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun AccountSettingsScreenFailedPreview() {
    AgentPleaseTheme {
        AccountSettingsScreen(
            state = AccountSettingsMachine.State.Editing(
                previewUser,
                "The account could not be updated."
            ),
            onEvent = {},
            onBack = {}
        )
    }
}