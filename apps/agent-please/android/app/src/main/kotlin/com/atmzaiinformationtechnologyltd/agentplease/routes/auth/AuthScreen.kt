package com.atmzaiinformationtechnologyltd.agentplease.routes.auth

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.BrandPrimaryButton
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.BrandSecondaryButton
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.StatusIndicator
import com.atmzaiinformationtechnologyltd.agentplease.components.organisms.AgentPHero
import com.atmzaiinformationtechnologyltd.agentplease.shared.theme.AgentPleaseTheme

@Composable
fun AuthScreen(
    state: AuthMachine.State,
    onEvent: (AuthMachine.Event) -> Unit,
    modifier: Modifier = Modifier
) {
    BackHandler(enabled = state is AuthMachine.State.LinkingDevice) {
        onEvent(AuthMachine.Event.LinkBackRequested)
    }

    Scaffold(
        modifier = modifier.fillMaxSize(),
        containerColor = MaterialTheme.colorScheme.background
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
                    headline = "Continue with a passkey",
                    showsBrandName = true
                )
                Text(
                    text = "Use your fingerprint, face, screen lock, or security key. No password needed.",
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center
                )
                StatusIndicator(
                    text = when (state) {
                        is AuthMachine.State.CheckingSupport ->
                            "Checking passkey support…"
                        AuthMachine.State.Unsupported -> "Passkeys unavailable"
                        AuthMachine.State.Idle -> "Ready to continue"
                        AuthMachine.State.RequestingLoginOptions ->
                            "Preparing passkey…"
                        is AuthMachine.State.AwaitingLoginPasskey ->
                            "Waiting for your passkey…"
                        is AuthMachine.State.VerifyingLogin ->
                            "Verifying your passkey…"
                        AuthMachine.State.ChoosingPath -> "No passkey was used"
                        is AuthMachine.State.CreatingAccount ->
                            "Creating your account…"
                        is AuthMachine.State.LinkingDevice ->
                            "Linking this device…"
                        is AuthMachine.State.Authenticated -> "Signed in"
                        is AuthMachine.State.Failed -> "Something went wrong"
                    },
                    isError = state is AuthMachine.State.Failed ||
                        state is AuthMachine.State.Unsupported
                )
                AuthContent(state = state, onEvent = onEvent)
            }
        }
    }
}

@Composable
private fun AuthContent(
    state: AuthMachine.State,
    onEvent: (AuthMachine.Event) -> Unit
) {
    when (state) {
        is AuthMachine.State.CheckingSupport ->
            ProgressContent("Checking passkey support…")
        AuthMachine.State.Unsupported ->
            ErrorText(
                "This device does not support passkeys. Try a current Android phone or tablet."
            )
        AuthMachine.State.Idle ->
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                BrandPrimaryButton(
                    text = "Continue with passkey",
                    onClick = { onEvent(AuthMachine.Event.ContinueRequested) }
                )
                BrandSecondaryButton(
                    text = "Create a new account",
                    onClick = { onEvent(AuthMachine.Event.CreateRequested) }
                )
                BrandSecondaryButton(
                    text = "Link this device",
                    onClick = {
                        onEvent(AuthMachine.Event.LinkRequested(code = null))
                    }
                )
                Text(
                    text = "Create an account with a passkey, or link this device from an account that is already signed in.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center
                )
            }
        AuthMachine.State.RequestingLoginOptions,
        is AuthMachine.State.AwaitingLoginPasskey,
        is AuthMachine.State.VerifyingLogin ->
            ProgressContent("Working with your passkey…")
        AuthMachine.State.ChoosingPath ->
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    text = "No passkey was used. Create a new account, link this device, or try your passkey again.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center
                )
                BrandPrimaryButton(
                    text = "Create a new account",
                    onClick = { onEvent(AuthMachine.Event.CreateRequested) }
                )
                BrandSecondaryButton(
                    text = "Link this device",
                    onClick = {
                        onEvent(AuthMachine.Event.LinkRequested(code = null))
                    }
                )
                BrandSecondaryButton(
                    text = "Try passkey again",
                    onClick = { onEvent(AuthMachine.Event.ContinueRequested) }
                )
            }
        is AuthMachine.State.CreatingAccount ->
            ProgressContent(
                when (state.state) {
                    is AuthMachine.CreatingAccountState.RequestingOptions ->
                        "Preparing your account…"
                    is AuthMachine.CreatingAccountState.AwaitingPasskey ->
                        "Create your passkey…"
                    is AuthMachine.CreatingAccountState.Submitting ->
                        "Finishing your account…"
                }
            )
        is AuthMachine.State.LinkingDevice ->
            LinkingDeviceContent(
                state = state.state,
                onEvent = onEvent
            )
        is AuthMachine.State.Authenticated ->
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text(
                    text = "Welcome, ${state.user.displayName}",
                    style = MaterialTheme.typography.titleMedium
                )
                Text(
                    text = "You’re signed in.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        is AuthMachine.State.Failed ->
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                ErrorText(state.message)
                BrandPrimaryButton(
                    text = "Try again",
                    onClick = { onEvent(AuthMachine.Event.RetryRequested) }
                )
            }
    }
}

@Composable
private fun LinkingDeviceContent(
    state: AuthMachine.LinkingDeviceState,
    onEvent: (AuthMachine.Event) -> Unit
) {
    when (state) {
        is AuthMachine.LinkingDeviceState.EnteringCode ->
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                TextField(
                    value = state.code,
                    onValueChange = {
                        onEvent(AuthMachine.Event.CodeChanged(it))
                    },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Pairing words") },
                    singleLine = true
                )
                BrandPrimaryButton(
                    text = "Link this device",
                    onClick = { onEvent(AuthMachine.Event.CodeSubmitted) },
                    enabled = state.code.trim().isNotEmpty()
                )
                BrandSecondaryButton(
                    text = "Scan QR code",
                    onClick = { onEvent(AuthMachine.Event.ScanRequested) }
                )
            }
        is AuthMachine.LinkingDeviceState.Scanning,
        is AuthMachine.LinkingDeviceState.ReadingQrCode ->
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                QrCodeScannerComponent(
                    onReady = {
                        onEvent(AuthMachine.Event.ScannerStarted)
                    },
                    onCode = {
                        onEvent(AuthMachine.Event.QrCodeDetected(it))
                    },
                    onError = {
                        onEvent(AuthMachine.Event.ScannerFailed(it))
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .widthIn(max = 320.dp)
                )
                BrandSecondaryButton(
                    text = "Cancel scan",
                    onClick = { onEvent(AuthMachine.Event.ScanCancelled) }
                )
            }
        is AuthMachine.LinkingDeviceState.ScannerFailed ->
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                ErrorText(state.message)
                BrandPrimaryButton(
                    text = "Try camera again",
                    onClick = {
                        onEvent(AuthMachine.Event.ScanRetryRequested)
                    }
                )
                BrandSecondaryButton(
                    text = "Enter code instead",
                    onClick = { onEvent(AuthMachine.Event.ScanCancelled) }
                )
            }
        is AuthMachine.LinkingDeviceState.Claiming,
        is AuthMachine.LinkingDeviceState.RequestingEnrollmentOptions,
        is AuthMachine.LinkingDeviceState.AwaitingEnrollmentPasskey,
        is AuthMachine.LinkingDeviceState.CompletingEnrollment ->
            ProgressContent("Linking this device…")
    }
}

@Composable
private fun ProgressContent(message: String) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        CircularProgressIndicator()
        Text(
            text = message,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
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

@Preview(showBackground = true)
@Composable
private fun AuthScreenIdlePreview() {
    AgentPleaseTheme {
        AuthScreen(
            state = AuthMachine.State.Idle,
            onEvent = {}
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun AuthScreenChoosingPathPreview() {
    AgentPleaseTheme {
        AuthScreen(
            state = AuthMachine.State.ChoosingPath,
            onEvent = {}
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun AuthScreenLinkDevicePreview() {
    AgentPleaseTheme {
        AuthScreen(
            state = AuthMachine.State.LinkingDevice(
                AuthMachine.LinkingDeviceState.EnteringCode("alpha bravo")
            ),
            onEvent = {}
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun AuthScreenFailedPreview() {
    AgentPleaseTheme {
        AuthScreen(
            state = AuthMachine.State.Failed(
                "The passkey request failed."
            ),
            onEvent = {}
        )
    }
}