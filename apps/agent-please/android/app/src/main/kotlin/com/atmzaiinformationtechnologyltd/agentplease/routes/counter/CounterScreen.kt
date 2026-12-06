package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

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
import androidx.compose.ui.text.font.FontWeight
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
fun CounterScreen(
    state: CounterMachine.State,
    realtimeState: RealtimeMachine.State,
    onEvent: (CounterMachine.Event) -> Unit,
    onLinkDevice: (String) -> Unit,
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
                    headline = "Your counter",
                    imageSize = 120.dp
                )
                CounterContent(
                    state = state,
                    realtimeState = realtimeState,
                    onEvent = onEvent,
                    onLinkDevice = onLinkDevice
                )
            }
        }
    }
}

@Composable
private fun CounterContent(
    state: CounterMachine.State,
    realtimeState: RealtimeMachine.State,
    onEvent: (CounterMachine.Event) -> Unit,
    onLinkDevice: (String) -> Unit
) {
    when (state) {
        CounterMachine.State.Loading ->
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                CircularProgressIndicator()
                Text(
                    text = "Loading your counter…",
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        is CounterMachine.State.Ready ->
            CounterProjectionContent(
                projection = state.projection,
                realtimeState = realtimeState,
                isBusy = false,
                onEvent = onEvent,
                onLinkDevice = onLinkDevice
            )
        is CounterMachine.State.SigningOut ->
            CounterProjectionContent(
                projection = state.projection,
                realtimeState = realtimeState,
                isBusy = true,
                onEvent = onEvent,
                onLinkDevice = onLinkDevice
            )
        is CounterMachine.State.Failed ->
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                CounterProjectionContent(
                    projection = state.projection,
                    realtimeState = realtimeState,
                    isBusy = false,
                    onEvent = onEvent,
                    onLinkDevice = onLinkDevice
                )
                ErrorText(state.message)
            }
        is CounterMachine.State.LoadFailed ->
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                ErrorText(state.message)
                BrandPrimaryButton(
                    text = "Try again",
                    onClick = { onEvent(CounterMachine.Event.Appeared) }
                )
            }
        CounterMachine.State.SignedOut ->
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                CircularProgressIndicator()
                Text("Signing out…")
            }
    }
}

@Composable
private fun CounterProjectionContent(
    projection: CounterProjection,
    realtimeState: RealtimeMachine.State,
    isBusy: Boolean,
    onEvent: (CounterMachine.Event) -> Unit,
    onLinkDevice: (String) -> Unit
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Text(
            text = projection.user.displayName,
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        val realtimeStatus = when (realtimeState) {
            RealtimeMachine.State.Live -> "Live"
            is RealtimeMachine.State.Connecting -> "Connecting…"
            is RealtimeMachine.State.Retrying -> "Reconnecting…"
            RealtimeMachine.State.Idle,
            RealtimeMachine.State.Stopped -> null
        }
        if (realtimeStatus != null) {
            Text(
                text = realtimeStatus,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        Text(
            text = projection.counter.toString(),
            style = MaterialTheme.typography.displayLarge,
            color = MaterialTheme.colorScheme.primary,
            fontWeight = FontWeight.Bold
        )
        if (projection.pendingIncrements > 0) {
            Text(
                text = "${projection.pendingIncrements} pending sync",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        if (isBusy) {
            CircularProgressIndicator()
        }
        BrandPrimaryButton(
            text = "Increment counter",
            onClick = { onEvent(CounterMachine.Event.IncrementRequested) },
            enabled = !isBusy
        )
        BrandSecondaryButton(
            text = "Link a device",
            onClick = { onLinkDevice(projection.user.id) },
            enabled = !isBusy
        )
        BrandSecondaryButton(
            text = "Sign out",
            onClick = { onEvent(CounterMachine.Event.SignOutRequested) },
            enabled = !isBusy
        )
    }
}

@Composable
private fun ErrorText(message: String) {
    Text(
        text = message,
        modifier = Modifier
            .fillMaxWidth()
            .padding(16.dp),
        color = MaterialTheme.colorScheme.error,
        textAlign = TextAlign.Center
    )
}

private val previewProjection = CounterProjection(
    user = PasskeyUser(
        id = "preview-user",
        name = "user-preview-user",
        displayName = "Agent Please user"
    ),
    acknowledgedCounter = 42,
    version = 42,
    pendingIncrements = 0
)

@Preview(showBackground = true)
@Composable
private fun CounterScreenReadyPreview() {
    AgentPleaseTheme {
        CounterScreen(
            state = CounterMachine.State.Ready(previewProjection),
            realtimeState = RealtimeMachine.State.Live,
            onEvent = {},
            onLinkDevice = {}
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun CounterScreenPendingPreview() {
    AgentPleaseTheme {
        CounterScreen(
            state = CounterMachine.State.Ready(
                previewProjection.copy(
                    acknowledgedCounter = 41,
                    version = 41,
                    pendingIncrements = 1
                )
            ),
            realtimeState = RealtimeMachine.State.Retrying(
                attempt = 1,
                message = "offline"
            ),
            onEvent = {},
            onLinkDevice = {}
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun CounterScreenLoadFailedPreview() {
    AgentPleaseTheme {
        CounterScreen(
            state = CounterMachine.State.LoadFailed(
                "The counter could not be loaded."
            ),
            realtimeState = RealtimeMachine.State.Idle,
            onEvent = {},
            onLinkDevice = {}
        )
    }
}