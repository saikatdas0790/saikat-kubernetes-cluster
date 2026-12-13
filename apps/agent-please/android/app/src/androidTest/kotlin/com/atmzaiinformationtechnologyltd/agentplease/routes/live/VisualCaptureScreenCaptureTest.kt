package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiSelector
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class VisualCaptureScreenCaptureTest {
    @Test
    fun screenCaptureProducesAFrame() {
        val instrumentation =
            InstrumentationRegistry.getInstrumentation()
        val scenario =
            ActivityScenario.launch(
                ScreenCaptureTestActivity::class.java
            )
        var testActivity: ScreenCaptureTestActivity? = null
        scenario.onActivity {
            testActivity = it
            it.machine.send(
                VisualCaptureMachine.Event
                    .ScreenShareRequested
            )
        }

        val device =
            androidx.test.uiautomator.UiDevice.getInstance(
                instrumentation
            )
        val modeSpinner =
            device.findObject(
                UiSelector().resourceId(
                    "com.android.systemui:id/screen_share_mode_options"
                )
            )
        if (modeSpinner.waitForExists(5_000)) {
            modeSpinner.click()
            val entireScreen =
                device.findObject(
                    UiSelector().textMatches(
                        "(?i).*entire screen.*"
                    )
                )
            assertTrue(
                "Entire-screen sharing option was not shown",
                entireScreen.waitForExists(5_000)
            )
            entireScreen.click()
        }
        val shareButton =
            device.findObject(
                UiSelector().resourceId(
                    "android:id/button1"
                )
            )
        assertTrue(
            "MediaProjection permission dialog was not shown",
            shareButton.waitForExists(5_000)
        )
        shareButton.click()

        val frame =
            runBlocking {
                withTimeout(20_000) {
                    requireNotNull(testActivity)
                        .machine.frames.first()
                }
            }
        assertTrue(frame.jpeg.isNotEmpty())
        assertEquals("image/jpeg", frame.mimeType)

        scenario.onActivity {
            it.machine.send(
                VisualCaptureMachine.Event.Backgrounded
            )
        }
        device.pressHome()
        val backgroundFrame =
            runBlocking {
                withTimeout(15_000) {
                    requireNotNull(testActivity)
                        .machine.frames.first()
                }
            }
        assertTrue(backgroundFrame.jpeg.isNotEmpty())

        scenario.onActivity {
            it.machine.send(
                VisualCaptureMachine.Event
                    .VisualStopRequested
            )
        }
        scenario.close()
    }
}