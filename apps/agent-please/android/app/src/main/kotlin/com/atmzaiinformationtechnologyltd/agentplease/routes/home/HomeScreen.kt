package com.atmzaiinformationtechnologyltd.agentplease.routes.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.BrandPrimaryButton
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.BrandSecondaryButton
import com.atmzaiinformationtechnologyltd.agentplease.components.organisms.AgentPHero
import com.atmzaiinformationtechnologyltd.agentplease.shared.theme.AgentPleaseTheme
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(
    state: HomeMachine.State,
    onEvent: (HomeMachine.Event) -> Unit,
    onLinkDevice: (String) -> Unit,
    onStartLiveConversation: () -> Unit,
    onOpenSettings: () -> Unit,
    modifier: Modifier = Modifier
) {
    Scaffold(
        modifier = modifier.fillMaxSize(),
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Agent Please") }
            )
        }
    ) { contentPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(contentPadding)
                .padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(18.dp)
        ) {
            Column(
                modifier = Modifier.widthIn(max = 480.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(18.dp)
            ) {
                AgentPHero(
                    headline = "Agent Please",
                    imageSize = 120.dp
                )
                when (state) {
                    is HomeMachine.State.SignedIn ->
                        HomeContent(
                            user = state.user,
                            onEvent = onEvent,
                            onLinkDevice = onLinkDevice,
                            onStartLiveConversation =
                                onStartLiveConversation,
                            onOpenSettings = onOpenSettings
                        )
                    is HomeMachine.State.SigningOut ->
                        CircularProgressIndicator()
                    is HomeMachine.State.Failed ->
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(16.dp)
                        ) {
                            HomeContent(
                                user = state.user,
                                onEvent = onEvent,
                                onLinkDevice = onLinkDevice,
                                onStartLiveConversation =
                                    onStartLiveConversation,
                                onOpenSettings = onOpenSettings
                            )
                            Text(
                                text = state.message,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(16.dp),
                                color = MaterialTheme.colorScheme.error,
                                textAlign = TextAlign.Center
                            )
                        }
                    HomeMachine.State.SignedOut ->
                        CircularProgressIndicator()
                }
            }
        }
    }
}

@Composable
private fun HomeContent(
    user: PasskeyUser,
    onEvent: (HomeMachine.Event) -> Unit,
    onLinkDevice: (String) -> Unit,
    onStartLiveConversation: () -> Unit,
    onOpenSettings: () -> Unit
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Text(
            text = "Welcome, ${user.displayName}",
            style = MaterialTheme.typography.headlineSmall,
            color = MaterialTheme.colorScheme.onBackground,
            textAlign = TextAlign.Center
        )
        Text(
            text = "Signed in with your passkey.",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        BrandPrimaryButton(
            text = "Start live conversation",
            onClick = onStartLiveConversation
        )
        BrandSecondaryButton(
            text = "Link a device",
            onClick = { onLinkDevice(user.id) }
        )
        BrandSecondaryButton(
            text = "Account settings",
            onClick = onOpenSettings
        )
        BrandSecondaryButton(
            text = "Sign out",
            onClick = { onEvent(HomeMachine.Event.SignOutRequested) }
        )
    }
}

private val previewUser = PasskeyUser(
    id = "preview-user",
    name = "user-preview-user",
    displayName = "Agent Please user"
)

@Preview(showBackground = true)
@Composable
private fun HomeScreenSignedInPreview() {
    AgentPleaseTheme {
        HomeScreen(
            state = HomeMachine.State.SignedIn(previewUser),
            onEvent = {},
            onLinkDevice = {},
            onStartLiveConversation = {},
            onOpenSettings = {}
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun HomeScreenFailedPreview() {
    AgentPleaseTheme {
        HomeScreen(
            state = HomeMachine.State.Failed(
                previewUser,
                "The session could not be ended."
            ),
            onEvent = {},
            onLinkDevice = {},
            onStartLiveConversation = {},
            onOpenSettings = {}
        )
    }
}