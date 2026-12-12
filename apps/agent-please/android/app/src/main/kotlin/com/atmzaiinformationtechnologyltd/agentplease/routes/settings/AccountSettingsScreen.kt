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
    modifier: Modifier = Modifier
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
        modifier = modifier
    )
}

@Composable
fun AccountSettingsScreen(
    state: AccountSettingsMachine.State,
    onEvent: (AccountSettingsMachine.Event) -> Unit,
    onBack: () -> Unit,
    onUserUpdated: (PasskeyUser) -> Unit = {},
    modifier: Modifier = Modifier
) {
    val currentUser = when (state) {
        is AccountSettingsMachine.State.Editing -> state.user
        is AccountSettingsMachine.State.Saving -> state.user
        is AccountSettingsMachine.State.NotifyingProvider -> state.user
        is AccountSettingsMachine.State.Saved -> state.user
    }
    var name by remember { mutableStateOf(currentUser.name) }
    var displayName by remember { mutableStateOf(currentUser.displayName) }
    val isSaving =
        state is AccountSettingsMachine.State.Saving ||
            state is AccountSettingsMachine.State.NotifyingProvider

    LaunchedEffect(state) {
        if (state is AccountSettingsMachine.State.Saved) {
            name = state.user.name
            displayName = state.user.displayName
            onUserUpdated(state.user)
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
            text = "These values describe your account to passkey providers. " +
                "Saving also asks supported providers to update the sign-in " +
                "name for existing passkeys. This is account-wide and may not " +
                "change the provider's own passkey title.",
            style = MaterialTheme.typography.bodyMedium
        )
        OutlinedTextField(
            value = name,
            onValueChange = { name = it },
            label = { Text("Account name") },
            supportingText = {
                Text("user.name · a human-readable account identifier")
            },
            singleLine = true,
            enabled = !isSaving,
            modifier = Modifier.fillMaxWidth()
        )
        OutlinedTextField(
            value = displayName,
            onValueChange = { displayName = it },
            label = { Text("Display name") },
            supportingText = {
                Text("user.displayName · a friendly account name")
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
                        name = name,
                        displayName = displayName
                    )
                )
            },
            enabled = !isSaving,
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