package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import android.content.Intent
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class VisualCaptureMachineTest {
    @Test
    fun screenPermissionGrantedStartsScreenCapture() {
        val data = Intent()
        val transition =
            VisualCaptureMachine.transition(
                VisualCaptureMachine.State.RequestingScreenPermission,
                VisualCaptureMachine.Event.ScreenPermissionResult(
                    granted = true,
                    resultCode = 7,
                    data = data
                )
            )

        assertEquals(
            VisualCaptureMachine.State.Starting(
                VisualSource.Screen,
                null
            ),
            transition.state
        )
        assertEquals(
            VisualCaptureMachine.Effect.StartScreenCapture(
                7,
                data
            ),
            transition.effect
        )
    }

    @Test
    fun deniedScreenPermissionReportsFailure() {
        val transition =
            VisualCaptureMachine.transition(
                VisualCaptureMachine.State.RequestingScreenPermission,
                VisualCaptureMachine.Event.ScreenPermissionResult(
                    granted = false
                )
            )

        val failed =
            transition.state
                as VisualCaptureMachine.State.Failed
        assertTrue(failed.message.contains("denied"))
        assertNull(transition.effect)
    }

    @Test
    fun cameraPermissionGrantedStartsBackCamera() {
        val transition =
            VisualCaptureMachine.transition(
                VisualCaptureMachine.State.RequestingCameraPermission,
                VisualCaptureMachine.Event.CameraPermissionResult(
                    granted = true
                )
            )

        assertEquals(
            VisualCaptureMachine.State.Starting(
                VisualSource.Camera,
                CameraFacing.Back
            ),
            transition.state
        )
        assertEquals(
            VisualCaptureMachine.Effect.StartCameraCapture(
                CameraFacing.Back
            ),
            transition.effect
        )
    }

    @Test
    fun cameraSwitchUsesTheNextFacing() {
        val starting =
            VisualCaptureMachine.transition(
                VisualCaptureMachine.State.Active(
                    VisualSource.Camera,
                    CameraFacing.Back
                ),
                VisualCaptureMachine.Event.CameraSwitchRequested
            )

        assertEquals(
            VisualCaptureMachine.State.Starting(
                VisualSource.Camera,
                CameraFacing.Front
            ),
            starting.state
        )
        assertEquals(
            VisualCaptureMachine.Effect.StartCameraCapture(
                CameraFacing.Front
            ),
            starting.effect
        )

        val frame =
            VisualFrame(
                byteArrayOf(1, 2, 3),
                "image/jpeg"
            )
        val active =
            VisualCaptureMachine.transition(
                starting.state,
                VisualCaptureMachine.Event.FrameCaptured(
                    generation = 0,
                    source = VisualSource.Camera,
                    cameraFacing = CameraFacing.Front,
                    frame = frame
                )
            )

        assertEquals(
            VisualCaptureMachine.State.Active(
                VisualSource.Camera,
                CameraFacing.Front
            ),
            active.state
        )
        assertEquals(
            VisualCaptureMachine.Effect.EmitVisualFrame(
                0,
                frame
            ),
            active.effect
        )
    }

    @Test
    fun cameraSwitchWaitsForTheFirstFrame() {
        val starting =
            VisualCaptureMachine.State.Starting(
                VisualSource.Camera,
                CameraFacing.Back
            )
        val transition =
            VisualCaptureMachine.transition(
                starting,
                VisualCaptureMachine.Event.CameraSwitchRequested
            )

        assertEquals(starting, transition.state)
        assertNull(transition.effect)

        val frame =
            VisualFrame(
                byteArrayOf(1, 2, 3),
                "image/jpeg"
            )
        val active =
            VisualCaptureMachine.transition(
                starting,
                VisualCaptureMachine.Event.FrameCaptured(
                    generation = 0,
                    source = VisualSource.Camera,
                    cameraFacing = CameraFacing.Back,
                    frame = frame
                )
            )
        assertEquals(
            VisualCaptureMachine.State.Active(
                VisualSource.Camera,
                CameraFacing.Back
            ),
            active.state
        )
        assertEquals(
            VisualCaptureMachine.Effect.EmitVisualFrame(
                0,
                frame
            ),
            active.effect
        )
    }

    @Test
    fun backgroundingStopsOnlyTheCamera() {
        val camera =
            VisualCaptureMachine.transition(
                VisualCaptureMachine.State.Active(
                    VisualSource.Camera,
                    CameraFacing.Back
                ),
                VisualCaptureMachine.Event.Backgrounded
            )
        assertEquals(
            VisualCaptureMachine.State.Idle,
            camera.state
        )
        assertEquals(
            VisualCaptureMachine.Effect.StopCapture,
            camera.effect
        )

        val screen =
            VisualCaptureMachine.transition(
                VisualCaptureMachine.State.Active(
                    VisualSource.Screen,
                    null
                ),
                VisualCaptureMachine.Event.Backgrounded
            )
        assertEquals(
            VisualCaptureMachine.State.Active(
                VisualSource.Screen,
                null
            ),
            screen.state
        )
        assertNull(screen.effect)

        val startingCamera =
            VisualCaptureMachine.transition(
                VisualCaptureMachine.State.Starting(
                    VisualSource.Camera,
                    CameraFacing.Back
                ),
                VisualCaptureMachine.Event.Backgrounded
            )
        assertEquals(
            VisualCaptureMachine.State.Idle,
            startingCamera.state
        )
        assertEquals(
            VisualCaptureMachine.Effect.StopCapture,
            startingCamera.effect
        )
    }

    @Test
    fun framesFromAStoppedCaptureAreDropped() = runTest {
        var onFrame: ((VisualFrame) -> Unit)? = null
        val machine =
            VisualCaptureMachine(
                actors =
                    VisualCaptureMachine.Actors(
                        requestScreenCapturePermission = {},
                        requestCameraPermission = {},
                        startScreenCapture = {
                                _,
                                _,
                                frameCallback,
                                _ ->
                            onFrame = frameCallback
                        },
                        startCameraCapture = { _, _, _ -> },
                        stopCapture = {}
                    ),
                scope = this
            )
        val receivedFrames = mutableListOf<VisualFrame>()
        val collection =
            backgroundScope.launch {
                machine.frames.collect {
                    receivedFrames.add(it)
                }
            }
        machine.send(
            VisualCaptureMachine.Event.ScreenShareRequested
        )
        machine.send(
            VisualCaptureMachine.Event.ScreenPermissionResult(
                granted = true,
                resultCode = 1,
                data = Intent()
            )
        )
        advanceUntilIdle()
        onFrame?.invoke(
            VisualFrame(
                byteArrayOf(4, 5, 6),
                "image/jpeg"
            )
        )
        advanceUntilIdle()
        assertTrue(
            machine.state.value
                is VisualCaptureMachine.State.Active
        )
        receivedFrames.clear()

        machine.send(
            VisualCaptureMachine.Event.VisualStopRequested
        )
        advanceUntilIdle()
        onFrame?.invoke(
            VisualFrame(
                byteArrayOf(7, 8, 9),
                "image/jpeg"
            )
        )
        advanceUntilIdle()

        assertTrue(receivedFrames.isEmpty())
        collection.cancel()
        machine.dispose()
    }

    @Test
    fun screenFramesAreDeliveredToTheFrameFlow() = runTest {
        var onFrame: ((VisualFrame) -> Unit)? = null
        val machine =
            VisualCaptureMachine(
                actors =
                    VisualCaptureMachine.Actors(
                        requestScreenCapturePermission = {},
                        requestCameraPermission = {},
                        startScreenCapture = {
                                _,
                                _,
                                frameCallback,
                                _ ->
                            onFrame = frameCallback
                        },
                        startCameraCapture = { _, _, _ -> },
                        stopCapture = {}
                    ),
                scope = this
            )
        val frameDeferred =
            async {
                machine.frames.first()
            }

        machine.send(
            VisualCaptureMachine.Event.ScreenShareRequested
        )
        assertEquals(
            VisualCaptureMachine.State.RequestingScreenPermission,
            machine.state.value
        )
        machine.send(
            VisualCaptureMachine.Event.ScreenPermissionResult(
                granted = true,
                resultCode = 1,
                data = Intent()
            )
        )
        assertEquals(
            VisualCaptureMachine.State.Starting(
                VisualSource.Screen,
                null
            ),
            machine.state.value
        )
        advanceUntilIdle()
        assertTrue(onFrame != null)
        assertEquals(
            VisualCaptureMachine.State.Starting(
                VisualSource.Screen,
                null
            ),
            machine.state.value
        )
        val frame =
            VisualFrame(
                byteArrayOf(1, 2, 3),
                "image/jpeg"
            )
        onFrame?.invoke(frame)
        advanceUntilIdle()

        assertEquals(
            VisualCaptureMachine.State.Active(
                VisualSource.Screen,
                null
            ),
            machine.state.value
        )
        assertEquals(frame, frameDeferred.await())
        machine.dispose()
    }
}