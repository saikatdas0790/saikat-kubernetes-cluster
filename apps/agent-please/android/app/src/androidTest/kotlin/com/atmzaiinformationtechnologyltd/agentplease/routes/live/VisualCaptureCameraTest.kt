package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import android.Manifest
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.FrameLayout
import androidx.camera.view.PreviewView
import androidx.lifecycle.Observer
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.atmzaiinformationtechnologyltd.agentplease.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class VisualCaptureCameraTest {
    @Test
    fun cameraCaptureProducesAFrame() {
        val instrumentation =
            InstrumentationRegistry.getInstrumentation()
        instrumentation.uiAutomation.grantRuntimePermission(
            instrumentation.targetContext.packageName,
            Manifest.permission.CAMERA
        )
        val scenario =
            ActivityScenario.launch(
                MainActivity::class.java
            )
        val scope =
            CoroutineScope(
                SupervisorJob() + Dispatchers.Main.immediate
            )
        var machine: VisualCaptureMachine? = null
        scenario.onActivity { activity ->
            machine =
                VisualCaptureMachine(
                    actors =
                        visualCaptureActors(
                            context = activity,
                            lifecycleOwner = activity,
                            requestScreenCapturePermission = {},
                            requestCameraPermission = {}
                        ),
                    scope = scope
                )
        }

        try {
            val captureMachine =
                requireNotNull(machine)
            scenario.onActivity {
                captureMachine.send(
                    VisualCaptureMachine.Event
                        .CameraShareRequested
                )
                captureMachine.send(
                    VisualCaptureMachine.Event
                        .CameraPermissionResult(
                            granted = true
                        )
                )
            }
            val frame =
                runBlocking {
                    withTimeout(15_000) {
                        captureMachine.frames.first()
                    }
                }

            assertTrue(frame.jpeg.isNotEmpty())
            assertEquals("image/jpeg", frame.mimeType)

            var previewView: PreviewView? = null
            scenario.onActivity { activity ->
                val view =
                    PreviewView(activity).also {
                        activity.addContentView(
                            it,
                            FrameLayout.LayoutParams(
                                MATCH_PARENT,
                                MATCH_PARENT
                            )
                        )
                    }
                previewView = view
                captureMachine.attachCameraPreview(view)
            }
            assertTrue(
                "The rear camera preview did not stream",
                awaitStreaming(previewView)
            )

            scenario.onActivity {
                captureMachine.send(
                    VisualCaptureMachine.Event
                        .CameraSwitchRequested
                )
            }
            runBlocking {
                withTimeout(15_000) {
                    captureMachine.state.first { state ->
                        state is VisualCaptureMachine.State.Active &&
                            state.cameraFacing == CameraFacing.Front
                    }
                }
            }
            val frontFrame =
                runBlocking {
                    withTimeout(15_000) {
                        captureMachine.frames.first()
                    }
                }
            assertTrue(frontFrame.jpeg.isNotEmpty())

            scenario.onActivity { activity ->
                val oldPreview = previewView
                (oldPreview?.parent as? FrameLayout)
                    ?.removeView(oldPreview)
                val view =
                    PreviewView(activity).also {
                        activity.addContentView(
                            it,
                            FrameLayout.LayoutParams(
                                MATCH_PARENT,
                                MATCH_PARENT
                            )
                        )
                    }
                previewView = view
                captureMachine.attachCameraPreview(view)
            }
            assertTrue(
                "The front camera preview did not stream",
                awaitStreaming(previewView)
            )
        } finally {
            scenario.onActivity {
                machine?.dispose()
            }
            scope.cancel()
            scenario.close()
        }
    }

    private fun awaitStreaming(
        previewView: PreviewView?
    ): Boolean {
        val view = requireNotNull(previewView)
        val latch = CountDownLatch(1)
        val observer =
            Observer<PreviewView.StreamState> { state ->
                if (
                    state == PreviewView.StreamState.STREAMING
                ) {
                    latch.countDown()
                }
            }
        val instrumentation =
            InstrumentationRegistry.getInstrumentation()
        instrumentation.runOnMainSync {
            view.previewStreamState.observeForever(observer)
        }
        try {
            return latch.await(15, TimeUnit.SECONDS)
        } finally {
            instrumentation.runOnMainSync {
                view.previewStreamState.removeObserver(observer)
            }
        }
    }
}