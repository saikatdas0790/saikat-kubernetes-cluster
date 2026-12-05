package com.atmzaiinformationtechnologyltd.agentplease.routes.counter.deviceenrollment

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.graphics.createBitmap
import androidx.core.graphics.set
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.BrandPrimaryButton
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.BrandSecondaryButton
import com.atmzaiinformationtechnologyltd.agentplease.shared.theme.AgentPleaseTheme
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.StartedPairing
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DeviceEnrollmentRoute(
    userId: String,
    transportActors: TransportActors,
    onBack: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val machine = remember(userId, transportActors) {
        DeviceEnrollmentMachine(
            userId = userId,
            actors = liveDeviceEnrollmentActors(transportActors),
            scope = scope
        )
    }
    val state by machine.state.collectAsStateWithLifecycle()

    DeviceEnrollmentScreen(
        state = state,
        pairingUrl = machine.pairingUrl,
        onEvent = machine::send,
        onBack = onBack
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DeviceEnrollmentScreen(
    state: DeviceEnrollmentMachine.State,
    pairingUrl: String?,
    onEvent: (DeviceEnrollmentMachine.Event) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier
) {
    Scaffold(
        modifier = modifier.fillMaxSize(),
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Link a device") },
                navigationIcon = {
                    TextButton(onClick = onBack) {
                        Text("Back")
                    }
                }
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
                DeviceEnrollmentContent(
                    state = state,
                    pairingUrl = pairingUrl,
                    onEvent = onEvent
                )
            }
        }
    }
}

@Composable
private fun DeviceEnrollmentContent(
    state: DeviceEnrollmentMachine.State,
    pairingUrl: String?,
    onEvent: (DeviceEnrollmentMachine.Event) -> Unit
) {
    when (state) {
        DeviceEnrollmentMachine.State.Idle ->
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = "Create a short-lived code to add this account’s passkey to another device.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center
                )
                BrandPrimaryButton(
                    text = "Create pairing code",
                    onClick = {
                        onEvent(DeviceEnrollmentMachine.Event.StartRequested)
                    }
                )
            }
        DeviceEnrollmentMachine.State.Starting ->
            ProgressContent("Creating a pairing code…")
        is DeviceEnrollmentMachine.State.Showing ->
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                Text(
                    text = "Scan this code with the new device, or enter the pairing words.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center
                )
                if (pairingUrl != null) {
                    val qrCode = remember(pairingUrl) {
                        val size = 512
                        val matrix = QRCodeWriter().encode(
                            pairingUrl,
                            BarcodeFormat.QR_CODE,
                            size,
                            size,
                            mapOf(EncodeHintType.MARGIN to 1)
                        )
                        val bitmap = createBitmap(size, size)
                        for (x in 0 until size) {
                            for (y in 0 until size) {
                                bitmap[x, y] = if (matrix.get(x, y)) {
                                    android.graphics.Color.BLACK
                                } else {
                                    android.graphics.Color.WHITE
                                }
                            }
                        }
                        bitmap.asImageBitmap()
                    }
                    Image(
                        bitmap = qrCode,
                        contentDescription = "Device pairing QR code",
                        modifier = Modifier
                            .size(240.dp)
                            .fillMaxWidth()
                    )
                }
                Text(
                    text = state.pairing.code,
                    style = MaterialTheme.typography.titleMedium,
                    fontFamily = FontFamily.Monospace,
                    textAlign = TextAlign.Center
                )
                Text(
                    text = "Waiting for the new device…",
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                BrandSecondaryButton(
                    text = "Cancel pairing",
                    onClick = {
                        onEvent(DeviceEnrollmentMachine.Event.CancelRequested)
                    }
                )
            }
        is DeviceEnrollmentMachine.State.Cancelling ->
            ProgressContent("Cancelling the pairing code…")
        DeviceEnrollmentMachine.State.Consumed ->
            CompletionContent(
                title = "Device linked",
                message = "The new device can now use this account.",
                onEvent = onEvent
            )
        DeviceEnrollmentMachine.State.Cancelled ->
            CompletionContent(
                title = "Pairing cancelled",
                message = "The pairing code is no longer active.",
                onEvent = onEvent
            )
        DeviceEnrollmentMachine.State.Expired ->
            CompletionContent(
                title = "Pairing code expired",
                message = "Create a new code to link a device.",
                onEvent = onEvent
            )
        is DeviceEnrollmentMachine.State.Failed ->
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = state.message,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    color = MaterialTheme.colorScheme.error,
                    textAlign = TextAlign.Center
                )
                BrandPrimaryButton(
                    text = "Try again",
                    onClick = {
                        onEvent(DeviceEnrollmentMachine.Event.StartRequested)
                    }
                )
                BrandSecondaryButton(
                    text = "Dismiss",
                    onClick = {
                        onEvent(DeviceEnrollmentMachine.Event.Dismissed)
                    }
                )
            }
    }
}

@Composable
private fun CompletionContent(
    title: String,
    message: String,
    onEvent: (DeviceEnrollmentMachine.Event) -> Unit
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleLarge
        )
        Text(
            text = message,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
        )
        BrandPrimaryButton(
            text = "Done",
            onClick = { onEvent(DeviceEnrollmentMachine.Event.Dismissed) }
        )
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
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

private val previewPairing = StartedPairing(
    code = "alpha bravo delta echo",
    pairingId = "pairing-id",
    expiresAt = 0.0
)

@Preview(showBackground = true)
@Composable
private fun DeviceEnrollmentScreenIdlePreview() {
    AgentPleaseTheme {
        DeviceEnrollmentScreen(
            state = DeviceEnrollmentMachine.State.Idle,
            pairingUrl = null,
            onEvent = {},
            onBack = {}
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun DeviceEnrollmentScreenShowingPreview() {
    AgentPleaseTheme {
        DeviceEnrollmentScreen(
            state = DeviceEnrollmentMachine.State.Showing(previewPairing),
            pairingUrl = "https://agentp.lease/link#code=alpha%20bravo",
            onEvent = {},
            onBack = {}
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun DeviceEnrollmentScreenLinkedPreview() {
    AgentPleaseTheme {
        DeviceEnrollmentScreen(
            state = DeviceEnrollmentMachine.State.Consumed,
            pairingUrl = null,
            onEvent = {},
            onBack = {}
        )
    }
}