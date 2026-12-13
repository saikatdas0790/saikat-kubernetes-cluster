package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import androidx.camera.core.Preview
import androidx.camera.view.PreviewView
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.tooling.preview.Preview as ComposePreview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.BrandSecondaryButton
import com.atmzaiinformationtechnologyltd.agentplease.shared.theme.AgentPleaseTheme

@Composable
fun VisualCapturePreview(
    state: VisualCaptureMachine.State,
    cameraPreview: Preview?,
    onAttachCameraPreview: (PreviewView) -> Unit,
    modifier: Modifier = Modifier
) {
    if (state !is VisualCaptureMachine.State.Active) return
    when (state.source) {
        VisualSource.Camera -> {
            if (cameraPreview != null) {
                AndroidView(
                    factory = { context ->
                        PreviewView(context).also {
                            onAttachCameraPreview(it)
                        }
                    },
                    update = onAttachCameraPreview,
                    modifier =
                        modifier
                            .fillMaxWidth()
                            .height(192.dp)
                            .clip(
                                RoundedCornerShape(12.dp)
                            )
                )
            }
        }
        VisualSource.Screen ->
            Text(
                text =
                    "Screen sharing continues in the background.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.primary,
                modifier = modifier.fillMaxWidth()
            )
    }
}

@Composable
fun VisualCaptureControls(
    state: VisualCaptureMachine.State,
    onEvent: (VisualCaptureMachine.Event) -> Unit,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .fillMaxWidth(),
        verticalArrangement =
            Arrangement.spacedBy(8.dp)
    ) {
        when (state) {
            VisualCaptureMachine.State.Idle,
            is VisualCaptureMachine.State.Failed -> {
                if (state is VisualCaptureMachine.State.Failed) {
                    Text(
                        text = state.message,
                        style =
                            MaterialTheme.typography.bodySmall,
                        color =
                            MaterialTheme.colorScheme.error
                    )
                }
                BrandSecondaryButton(
                    text = "Share screen",
                    onClick = {
                        onEvent(
                            VisualCaptureMachine.Event
                                .ScreenShareRequested
                        )
                    }
                )
                BrandSecondaryButton(
                    text = "Share camera",
                    onClick = {
                        onEvent(
                            VisualCaptureMachine.Event
                                .CameraShareRequested
                        )
                    }
                )
            }
            VisualCaptureMachine.State.RequestingScreenPermission,
            VisualCaptureMachine.State.RequestingCameraPermission,
            is VisualCaptureMachine.State.Starting -> {
                Row(
                    horizontalArrangement =
                        Arrangement.spacedBy(8.dp),
                    verticalAlignment =
                        Alignment.CenterVertically
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(20.dp)
                    )
                    Text(
                        text =
                            when (state) {
                                VisualCaptureMachine
                                    .State.RequestingScreenPermission ->
                                    "Allow screen sharing"
                                VisualCaptureMachine
                                    .State.RequestingCameraPermission ->
                                    "Allow camera access"
                                is VisualCaptureMachine.State.Starting ->
                                    if (
                                        state.source ==
                                        VisualSource.Screen
                                    ) {
                                        "Starting screen sharing"
                                    } else {
                                        "Starting camera"
                                    }
                            },
                        style =
                            MaterialTheme.typography.bodySmall
                    )
                }
                BrandSecondaryButton(
                    text = "Cancel",
                    onClick = {
                        onEvent(
                            VisualCaptureMachine.Event
                                .VisualStopRequested
                        )
                    }
                )
            }
            is VisualCaptureMachine.State.Active -> {
                if (state.source == VisualSource.Camera) {
                    BrandSecondaryButton(
                        text =
                            if (
                                state.cameraFacing ==
                                CameraFacing.Front
                            ) {
                                "Use rear camera"
                            } else {
                                "Use front camera"
                            },
                        onClick = {
                            onEvent(
                                VisualCaptureMachine.Event
                                    .CameraSwitchRequested
                            )
                        }
                    )
                    BrandSecondaryButton(
                        text = "Stop camera",
                        onClick = {
                            onEvent(
                                VisualCaptureMachine.Event
                                    .VisualStopRequested
                            )
                        }
                    )
                } else {
                    BrandSecondaryButton(
                        text = "Stop screen sharing",
                        onClick = {
                            onEvent(
                                VisualCaptureMachine.Event
                                    .VisualStopRequested
                            )
                        }
                    )
                }
            }
        }
    }
}

@ComposePreview(showBackground = true)
@Composable
private fun VisualCaptureControlsPreview() {
    AgentPleaseTheme {
        VisualCaptureControls(
            state = VisualCaptureMachine.State.Idle,
            onEvent = {}
        )
    }
}

@ComposePreview(showBackground = true)
@Composable
private fun VisualCapturePreviewPreview() {
    AgentPleaseTheme {
        VisualCapturePreview(
            state =
                VisualCaptureMachine.State.Active(
                    VisualSource.Screen,
                    null
                ),
            cameraPreview = null,
            onAttachCameraPreview = {}
        )
    }
}