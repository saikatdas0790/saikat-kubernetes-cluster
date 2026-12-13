package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.atmzaiinformationtechnologyltd.agentplease.shared.theme.AgentPleaseTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class VisualCaptureScreenTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun screenShareButtonRequestsScreenCapture() {
        var event: VisualCaptureMachine.Event? = null
        render(VisualCaptureMachine.State.Idle) {
            event = it
        }

        composeRule.onNodeWithText("Share screen")
            .performClick()

        assertEquals(
            VisualCaptureMachine.Event.ScreenShareRequested,
            event
        )
    }

    @Test
    fun cameraSwitchButtonRequestsTheOtherCamera() {
        var event: VisualCaptureMachine.Event? = null
        render(
            VisualCaptureMachine.State.Active(
                VisualSource.Camera,
                CameraFacing.Back
            )
        ) {
            event = it
        }

        composeRule.onNodeWithText("Use front camera")
            .performClick()

        assertEquals(
            VisualCaptureMachine.Event.CameraSwitchRequested,
            event
        )
    }

    @Test
    fun screenSharingShowsBackgroundNoteAndStop() {
        var event: VisualCaptureMachine.Event? = null
        render(
            VisualCaptureMachine.State.Active(
                VisualSource.Screen,
                null
            )
        ) {
            event = it
        }

        composeRule.onNodeWithText(
            "Screen sharing continues in the background."
        ).assertExists()
        composeRule.onNodeWithText("Stop screen sharing")
            .performClick()

        assertEquals(
            VisualCaptureMachine.Event.VisualStopRequested,
            event
        )
    }

    private fun render(
        visualState: VisualCaptureMachine.State,
        onVisualEvent: (VisualCaptureMachine.Event) -> Unit
    ) {
        composeRule.setContent {
            AgentPleaseTheme {
                androidx.compose.foundation.layout.Column {
                    VisualCapturePreview(
                        state = visualState,
                        cameraPreview = null,
                        onAttachCameraPreview = {}
                    )
                    VisualCaptureControls(
                        state = visualState,
                        onEvent = onVisualEvent
                    )
                }
            }
        }
    }
}