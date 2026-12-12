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
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.BrandPrimaryButton
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.BrandSecondaryButton
import com.atmzaiinformationtechnologyltd.agentplease.components.organisms.AgentPHero
import com.atmzaiinformationtechnologyltd.agentplease.routes.live.ConversationHistoryMachine
import com.atmzaiinformationtechnologyltd.agentplease.routes.live.ConversationRecord
import com.atmzaiinformationtechnologyltd.agentplease.routes.live.liveConversationHistoryActors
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
    onOpenHistory: (String) -> Unit = {},
    onOpenConversation: (String, ConversationRecord) -> Unit = { _, _ -> },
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
                            onOpenSettings = onOpenSettings,
                            onOpenHistory = onOpenHistory,
                            onOpenConversation =
                                onOpenConversation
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
                                onOpenSettings = onOpenSettings,
                                onOpenHistory = onOpenHistory,
                                onOpenConversation =
                                    onOpenConversation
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
    onOpenSettings: () -> Unit,
    onOpenHistory: (String) -> Unit,
    onOpenConversation: (String, ConversationRecord) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val historyMachine = remember(user.id, scope) {
        ConversationHistoryMachine(
            userId = user.id,
            actors = liveConversationHistoryActors(
                context = context,
                userId = user.id
            ),
            scope = scope
        )
    }
    val historyState by historyMachine.state
        .collectAsStateWithLifecycle()

    LaunchedEffect(historyMachine) {
        historyMachine.send(
            ConversationHistoryMachine.Event.Appeared
        )
    }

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
        Column(
            modifier = Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.Start,
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                text = "Recent conversations",
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground
            )
            when (val state = historyState) {
                ConversationHistoryMachine.State.Loading ->
                    CircularProgressIndicator()
                is ConversationHistoryMachine.State.Failed ->
                    Text(
                        text = state.message,
                        color =
                            MaterialTheme.colorScheme.error,
                        style =
                            MaterialTheme.typography.bodySmall
                    )
                is ConversationHistoryMachine.State.Ready ->
                    if (state.conversations.isEmpty()) {
                        Text(
                            text =
                                "Your saved conversations will " +
                                    "appear here.",
                            color = MaterialTheme
                                .colorScheme
                                .onSurfaceVariant,
                            style =
                                MaterialTheme.typography.bodySmall
                        )
                    } else {
                        for (conversation in
                            state.conversations.take(3)
                        ) {
                            TextButton(
                                onClick = {
                                    onOpenConversation(
                                        user.id,
                                        conversation
                                    )
                                },
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    text = conversation.title,
                                    modifier =
                                        Modifier.fillMaxWidth(),
                                    color = MaterialTheme
                                        .colorScheme
                                        .onBackground
                                )
                            }
                        }
                    }
            }
            BrandSecondaryButton(
                text = "See all conversations",
                onClick = { onOpenHistory(user.id) }
            )
        }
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