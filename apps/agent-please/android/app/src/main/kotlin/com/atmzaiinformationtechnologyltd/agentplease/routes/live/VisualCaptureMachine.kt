package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Matrix
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.SystemClock
import android.view.WindowManager
import androidx.camera.core.CameraSelector
import com.atmzaiinformationtechnologyltd.agentplease.MainActivity
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.camera.view.PreviewView
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.graphics.createBitmap
import androidx.lifecycle.LifecycleOwner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

data class VisualFrame(
    val jpeg: ByteArray,
    val mimeType: String
)

enum class VisualSource {
    Screen,
    Camera
}

enum class CameraFacing {
    Front,
    Back;

    fun toggled(): CameraFacing =
        when (this) {
            Front -> Back
            Back -> Front
        }
}

class VisualCaptureMachine(
    private val actors: Actors,
    private val scope: CoroutineScope
) {
    sealed interface State {
        data object Idle : State
        data object RequestingScreenPermission : State
        data object RequestingCameraPermission : State
        data class Starting(
            val source: VisualSource,
            val cameraFacing: CameraFacing?
        ) : State
        data class Active(
            val source: VisualSource,
            val cameraFacing: CameraFacing?
        ) : State
        data class Failed(val message: String) : State
    }

    sealed interface Event {
        data object ScreenShareRequested : Event
        data object CameraShareRequested : Event
        data class ScreenPermissionResult(
            val granted: Boolean,
            val resultCode: Int = 0,
            val data: Intent? = null
        ) : Event
        data class CameraPermissionResult(val granted: Boolean) : Event
        data class FrameCaptured(
            val generation: Long,
            val source: VisualSource,
            val cameraFacing: CameraFacing?,
            val frame: VisualFrame
        ) : Event
        data class CaptureFailed(val message: String) : Event
        data object CaptureStopped : Event
        data object CameraSwitchRequested : Event
        data object VisualStopRequested : Event
        data object Backgrounded : Event
    }

    sealed interface Effect {
        data object RequestScreenPermission : Effect
        data object RequestCameraPermission : Effect
        data class StartScreenCapture(
            val resultCode: Int,
            val data: Intent?
        ) : Effect
        data class StartCameraCapture(val facing: CameraFacing) : Effect
        data class EmitVisualFrame(
            val generation: Long,
            val frame: VisualFrame
        ) : Effect
        data object StopCapture : Effect
    }

    data class Transition(
        val state: State,
        val effect: Effect?
    )

    data class Actors(
        val requestScreenCapturePermission: () -> Unit,
        val requestCameraPermission: () -> Unit,
        val startScreenCapture: suspend (
            resultCode: Int,
            data: Intent?,
            onFrame: (VisualFrame) -> Unit,
            onStopped: () -> Unit
        ) -> Unit,
        val startCameraCapture: suspend (
            facing: CameraFacing,
            onFrame: (VisualFrame) -> Unit,
            onPreviewChanged: (Preview?) -> Unit
        ) -> Unit,
        val stopCapture: () -> Unit
    )

    private val _state = MutableStateFlow<State>(State.Idle)
    val state: StateFlow<State> = _state.asStateFlow()

    private val _cameraPreview =
        MutableStateFlow<Preview?>(null)
    val cameraPreview: StateFlow<Preview?> =
        _cameraPreview.asStateFlow()

    private data class StampedVisualFrame(
        val generation: Long,
        val frame: VisualFrame
    )

    private val frameChannel =
        Channel<StampedVisualFrame>(Channel.CONFLATED)
    val frames = frameChannel.receiveAsFlow()
        .filter { stamped ->
            stamped.generation == captureGeneration &&
                _state.value is State.Active
        }
        .map { stamped ->
            stamped.frame
        }

    private var captureJob: Job? = null
    @Volatile
    private var captureGeneration = 0L

    fun send(event: Event) {
        if (event is Event.CaptureStopped) {
            captureJob?.cancel()
            captureGeneration += 1
        }
        val transition = transition(_state.value, event)
        _state.value = transition.state
        transition.effect?.let(::run)
    }

    fun attachCameraPreview(previewView: PreviewView) {
        _cameraPreview.value?.setSurfaceProvider(
            previewView.surfaceProvider
        )
    }

    fun dispose() {
        captureJob?.cancel()
        captureGeneration += 1
        _cameraPreview.value = null
        actors.stopCapture()
        frameChannel.close()
    }

    private fun run(effect: Effect) {
        when (effect) {
            Effect.RequestScreenPermission -> {
                captureJob?.cancel()
                captureGeneration += 1
                actors.stopCapture()
                _cameraPreview.value = null
                actors.requestScreenCapturePermission()
            }
            Effect.RequestCameraPermission -> {
                captureJob?.cancel()
                captureGeneration += 1
                actors.stopCapture()
                _cameraPreview.value = null
                actors.requestCameraPermission()
            }
            is Effect.StartScreenCapture -> {
                val previousCaptureJob = captureJob
                previousCaptureJob?.cancel()
                val generation = ++captureGeneration
                captureJob = scope.launch {
                    previousCaptureJob?.join()
                    try {
                        actors.startScreenCapture(
                            effect.resultCode,
                            effect.data,
                            { frame ->
                                if (generation == captureGeneration) {
                                    send(
                                        Event.FrameCaptured(
                                            generation,
                                            VisualSource.Screen,
                                            null,
                                            frame
                                        )
                                    )
                                }
                            },
                            {
                                scope.launch {
                                    if (generation == captureGeneration) {
                                        send(Event.CaptureStopped)
                                    }
                                }
                            }
                        )
                    } catch (cancellation: kotlinx.coroutines.CancellationException) {
                        throw cancellation
                    } catch (error: Throwable) {
                        if (generation == captureGeneration) {
                            actors.stopCapture()
                            _cameraPreview.value = null
                            send(
                                Event.CaptureFailed(
                                    error.message
                                        ?: "Screen sharing could not start."
                                )
                            )
                        }
                    }
                }
            }
            is Effect.StartCameraCapture -> {
                val previousCaptureJob = captureJob
                previousCaptureJob?.cancel()
                val generation = ++captureGeneration
                captureJob = scope.launch {
                    previousCaptureJob?.join()
                    try {
                        actors.startCameraCapture(
                            effect.facing,
                            { frame ->
                                if (generation == captureGeneration) {
                                    send(
                                        Event.FrameCaptured(
                                            generation,
                                            VisualSource.Camera,
                                            effect.facing,
                                            frame
                                        )
                                    )
                                }
                            },
                            { preview ->
                                _cameraPreview.value = preview
                            }
                        )
                    } catch (cancellation: kotlinx.coroutines.CancellationException) {
                        throw cancellation
                    } catch (error: Throwable) {
                        if (generation == captureGeneration) {
                            actors.stopCapture()
                            _cameraPreview.value = null
                            send(
                                Event.CaptureFailed(
                                    error.message
                                        ?: "Camera sharing could not start."
                                )
                            )
                        }
                    }
                }
            }
            is Effect.EmitVisualFrame -> {
                if (effect.generation == captureGeneration) {
                    frameChannel.trySend(
                        StampedVisualFrame(
                            effect.generation,
                            effect.frame
                        )
                    )
                }
            }
            Effect.StopCapture -> {
                captureJob?.cancel()
                captureGeneration += 1
                _cameraPreview.value = null
                actors.stopCapture()
            }
        }
    }

    companion object {
        fun transition(
            from: State,
            on: Event
        ): Transition =
            when (on) {
                Event.ScreenShareRequested ->
                    Transition(
                        State.RequestingScreenPermission,
                        Effect.RequestScreenPermission
                    )
                Event.CameraShareRequested ->
                    Transition(
                        State.RequestingCameraPermission,
                        Effect.RequestCameraPermission
                    )
                is Event.ScreenPermissionResult ->
                    if (on.granted && on.data != null) {
                        Transition(
                            State.Starting(
                                VisualSource.Screen,
                                null
                            ),
                            Effect.StartScreenCapture(
                                on.resultCode,
                                on.data
                            )
                        )
                    } else {
                        Transition(
                            State.Failed(
                                "Screen sharing permission was denied."
                            ),
                            null
                        )
                    }
                is Event.CameraPermissionResult ->
                    if (on.granted) {
                        Transition(
                            State.Starting(
                                VisualSource.Camera,
                                CameraFacing.Back
                            ),
                            Effect.StartCameraCapture(
                                CameraFacing.Back
                            )
                        )
                    } else {
                        Transition(
                            State.Failed(
                                "Camera permission was denied."
                            ),
                            null
                        )
                    }
                is Event.FrameCaptured ->
                    when (from) {
                        is State.Starting ->
                            if (
                                from.source == on.source &&
                                from.cameraFacing == on.cameraFacing
                            ) {
                                Transition(
                                    State.Active(
                                        on.source,
                                        on.cameraFacing
                                    ),
                                    Effect.EmitVisualFrame(
                                        on.generation,
                                        on.frame
                                    )
                                )
                            } else {
                                Transition(from, null)
                            }
                        is State.Active ->
                            if (from.source == on.source) {
                                Transition(
                                    from,
                                    Effect.EmitVisualFrame(
                                        on.generation,
                                        on.frame
                                    )
                                )
                            } else {
                                Transition(from, null)
                            }
                        else -> Transition(from, null)
                    }
                is Event.CaptureFailed ->
                    Transition(State.Failed(on.message), null)
                Event.CaptureStopped ->
                    when (from) {
                        is State.Failed -> Transition(from, null)
                        else -> Transition(State.Idle, null)
                    }
                Event.CameraSwitchRequested ->
                    when (from) {
                        is State.Active ->
                            if (from.source == VisualSource.Camera) {
                                val nextFacing =
                                    (from.cameraFacing
                                        ?: CameraFacing.Back).toggled()
                                Transition(
                                    State.Starting(
                                        VisualSource.Camera,
                                        nextFacing
                                    ),
                                    Effect.StartCameraCapture(nextFacing)
                                )
                            } else {
                                Transition(from, null)
                            }
                        else -> Transition(from, null)
                    }
                Event.VisualStopRequested ->
                    when (from) {
                        State.Idle -> Transition(from, null)
                        else -> Transition(
                            State.Idle,
                            Effect.StopCapture
                        )
                    }
                Event.Backgrounded ->
                    when (from) {
                        is State.Active ->
                            if (from.source == VisualSource.Camera) {
                                Transition(
                                    State.Idle,
                                    Effect.StopCapture
                                )
                            } else {
                                Transition(from, null)
                            }
                        is State.Starting ->
                            if (from.source == VisualSource.Camera) {
                                Transition(
                                    State.Idle,
                                    Effect.StopCapture
                                )
                            } else {
                                Transition(from, null)
                            }
                        else -> Transition(from, null)
                    }
            }
    }
}

internal fun visualCaptureActors(
    context: Context,
    lifecycleOwner: LifecycleOwner,
    requestScreenCapturePermission: () -> Unit,
    requestCameraPermission: () -> Unit
): VisualCaptureMachine.Actors {
    val applicationContext = context.applicationContext
    val cameraController =
        CameraCaptureController(
            applicationContext,
            lifecycleOwner
        )
    val screenController =
        ScreenCaptureController(
            applicationContext
        )
    return VisualCaptureMachine.Actors(
        requestScreenCapturePermission =
            requestScreenCapturePermission,
        requestCameraPermission = requestCameraPermission,
        startScreenCapture = {
                resultCode,
                data,
                onFrame,
                onStopped ->
            screenController.start(
                resultCode,
                data,
                onFrame,
                onStopped
            )
        },
        startCameraCapture = {
                facing,
                onFrame,
                onPreviewChanged ->
            cameraController.start(
                facing,
                onFrame,
                onPreviewChanged
            )
        },
        stopCapture = {
            screenController.stop()
            cameraController.stop()
        }
    )
}

private class CameraCaptureController(
    private val context: Context,
    private val lifecycleOwner: LifecycleOwner
) {
    private var cameraProvider: ProcessCameraProvider? = null
    private var analysisExecutor: ExecutorService? = null
    private var lastFrameAt = 0L

    suspend fun start(
        facing: CameraFacing,
        onFrame: (VisualFrame) -> Unit,
        onPreviewChanged: (Preview?) -> Unit
    ) {
        stop()
        lastFrameAt = 0L
        val provider =
            ProcessCameraProvider.awaitInstance(context)
        currentCoroutineContext().ensureActive()
        cameraProvider = provider
        val previewUseCase =
            Preview.Builder().build()
        onPreviewChanged(previewUseCase)

        val analysisUseCase =
            ImageAnalysis.Builder()
                .setBackpressureStrategy(
                    ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST
                )
                .setOutputImageFormat(
                    ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888
                )
                .build()
        val executor = Executors.newSingleThreadExecutor()
        analysisExecutor = executor
        analysisUseCase.setAnalyzer(executor) { image ->
            try {
                val now = SystemClock.elapsedRealtime()
                if (now - lastFrameAt < 1_000L) {
                    return@setAnalyzer
                }
                lastFrameAt = now
                val sourceBitmap = image.toBitmap()
                val rotationDegrees =
                    image.imageInfo.rotationDegrees
                val rotatedBitmap =
                    if (rotationDegrees == 0) {
                        sourceBitmap
                    } else {
                        val matrix = Matrix().apply {
                            postRotate(rotationDegrees.toFloat())
                        }
                        Bitmap.createBitmap(
                            sourceBitmap,
                            0,
                            0,
                            sourceBitmap.width,
                            sourceBitmap.height,
                            matrix,
                            true
                        )
                    }
                val output = ByteArrayOutputStream()
                rotatedBitmap.compress(
                    Bitmap.CompressFormat.JPEG,
                    80,
                    output
                )
                if (rotatedBitmap !== sourceBitmap) {
                    rotatedBitmap.recycle()
                }
                sourceBitmap.recycle()
                onFrame(
                    VisualFrame(
                        output.toByteArray(),
                        "image/jpeg"
                    )
                )
            } catch (_: Throwable) {
            } finally {
                image.close()
            }
        }

        val cameraSelector =
            when (facing) {
                CameraFacing.Front ->
                    CameraSelector.DEFAULT_FRONT_CAMERA
                CameraFacing.Back ->
                    CameraSelector.DEFAULT_BACK_CAMERA
            }
        provider.unbindAll()
        provider.bindToLifecycle(
            lifecycleOwner,
            cameraSelector,
            previewUseCase,
            analysisUseCase
        )
    }

    fun stop() {
        cameraProvider?.unbindAll()
        cameraProvider = null
        analysisExecutor?.shutdown()
        analysisExecutor = null
    }
}

private class ScreenCaptureController(
    private val context: Context
) {
    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var handlerThread: HandlerThread? = null
    private var projectionCallback: MediaProjection.Callback? = null
    private var lastFrameAt = 0L
    private var stopped = false

    suspend fun start(
        resultCode: Int,
        data: Intent?,
        onFrame: (VisualFrame) -> Unit,
        onStopped: () -> Unit
    ) {
        stop()
        stopped = false
        ScreenCaptureService.running.value = false
        ContextCompat.startForegroundService(
            context,
            Intent(
                context,
                ScreenCaptureService::class.java
            )
        )
        ScreenCaptureService.running.first { it }
        currentCoroutineContext().ensureActive()
        val projectionManager =
            context.getSystemService(
                MediaProjectionManager::class.java
            )
        val projection =
            requireNotNull(
                projectionManager.getMediaProjection(
                    resultCode,
                    requireNotNull(data) {
                        "MediaProjection permission data is missing."
                    }
                )
            ) {
                "MediaProjection could not be created."
            }
        mediaProjection = projection

        val windowManager =
            context.getSystemService(
                WindowManager::class.java
            )
        val sourceWidth: Int
        val sourceHeight: Int
        if (Build.VERSION.SDK_INT >=
            Build.VERSION_CODES.R
        ) {
            val bounds =
                windowManager.maximumWindowMetrics.bounds
            sourceWidth = bounds.width()
            sourceHeight = bounds.height()
        } else {
            val displayMetrics =
                context.resources.displayMetrics
            sourceWidth = displayMetrics.widthPixels
            sourceHeight = displayMetrics.heightPixels
        }
        val scale =
            maxOf(
                sourceWidth,
                sourceHeight
            ) / 1_280f
        val width =
            if (scale > 1f) {
                (sourceWidth / scale).toInt().coerceAtLeast(2)
            } else {
                sourceWidth
            }
        val height =
            if (scale > 1f) {
                (sourceHeight / scale).toInt().coerceAtLeast(2)
            } else {
                sourceHeight
            }

        val thread =
            HandlerThread(
                "AgentPlease.ScreenCapture"
            ).also {
                it.start()
                handlerThread = it
            }
        val handler = Handler(thread.looper)
        val reader =
            ImageReader.newInstance(
                width,
                height,
                PixelFormat.RGBA_8888,
                2
            )
        imageReader = reader
        val callback =
            object : MediaProjection.Callback() {
                override fun onStop() {
                    if (!stopped) {
                        stopped = true
                        cleanup()
                        mediaProjection = null
                        onStopped()
                    }
                }
            }
        projectionCallback = callback
        projection.registerCallback(callback, handler)
        reader.setOnImageAvailableListener(
            { imageReader ->
                val image = imageReader.acquireLatestImage()
                    ?: return@setOnImageAvailableListener
                try {
                    val now =
                        SystemClock.elapsedRealtime()
                    if (now - lastFrameAt >= 1_000L) {
                        lastFrameAt = now
                        imageToJpeg(
                            image,
                            width,
                            height
                        )?.let { jpeg ->
                            onFrame(
                                VisualFrame(
                                    jpeg,
                                    "image/jpeg"
                                )
                            )
                        }
                    }
                } catch (_: Throwable) {
                } finally {
                    image.close()
                }
            },
            handler
        )
        val virtualDisplayFlags =
            if (Build.VERSION.SDK_INT >=
                Build.VERSION_CODES.TIRAMISU
            ) {
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR
            } else {
                0
            }
        virtualDisplay =
            projection.createVirtualDisplay(
                "AgentPleaseScreen",
                width,
                height,
                context.resources.configuration.densityDpi,
                virtualDisplayFlags,
                reader.surface,
                null,
                handler
            )
    }

    fun stop() {
        if (stopped) {
            return
        }
        stopped = true
        cleanup()
        mediaProjection?.stop()
        mediaProjection = null
        ScreenCaptureService.stop(context)
    }

    private fun cleanup() {
        virtualDisplay?.release()
        virtualDisplay = null
        imageReader?.close()
        imageReader = null
        projectionCallback?.let { callback ->
            mediaProjection?.unregisterCallback(callback)
        }
        projectionCallback = null
        handlerThread?.quitSafely()
        handlerThread = null
        ScreenCaptureService.stop(context)
    }

    private fun imageToJpeg(
        image: Image,
        width: Int,
        height: Int
    ): ByteArray? {
        val plane = image.planes.firstOrNull() ?: return null
        val pixelStride = plane.pixelStride
        if (pixelStride == 0 ||
            plane.rowStride < pixelStride * width
        ) {
            return null
        }
        val rowPadding =
            plane.rowStride - pixelStride * width
        val bitmap =
            createBitmap(
                width + rowPadding / pixelStride,
                height,
                Bitmap.Config.ARGB_8888
            )
        bitmap.copyPixelsFromBuffer(plane.buffer)
        val croppedBitmap =
            if (bitmap.width != width) {
                Bitmap.createBitmap(
                    bitmap,
                    0,
                    0,
                    width,
                    height
                )
            } else {
                bitmap
            }
        val output = ByteArrayOutputStream()
        croppedBitmap.compress(
            Bitmap.CompressFormat.JPEG,
            80,
            output
        )
        if (croppedBitmap !== bitmap) {
            croppedBitmap.recycle()
        }
        bitmap.recycle()
        return output.toByteArray()
    }
}

internal class ScreenCaptureService : Service() {
    override fun onCreate() {
        super.onCreate()
        val manager =
            getSystemService(NotificationManager::class.java)
        val channel =
            NotificationChannel(
                NOTIFICATION_CHANNEL_ID,
                "Screen sharing",
                NotificationManager.IMPORTANCE_LOW
            )
        manager.createNotificationChannel(channel)
        val intent =
            Intent(
                this,
                MainActivity::class.java
            )
        val pendingIntent =
            PendingIntent.getActivity(
                this,
                0,
                intent,
                PendingIntent.FLAG_IMMUTABLE
            )
        val notification =
            NotificationCompat.Builder(
                this,
                NOTIFICATION_CHANNEL_ID
            )
                .setContentTitle("Agent P is sharing your screen")
                .setContentText(
                    "Screen sharing continues while you use other apps."
                )
                .setSmallIcon(
                    android.R.drawable.ic_menu_camera
                )
                .setContentIntent(pendingIntent)
                .setOngoing(true)
                .build()
        ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            notification,
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
        )
    }

    override fun onStartCommand(
        intent: Intent?,
        flags: Int,
        startId: Int
    ): Int {
        running.value = true
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        running.value = false
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val NOTIFICATION_CHANNEL_ID =
            "agent_please_screen_capture"
        private const val NOTIFICATION_ID = 4102

        val running = MutableStateFlow(false)

        fun stop(context: Context) {
            context.stopService(
                Intent(
                    context,
                    ScreenCaptureService::class.java
                )
            )
        }
    }
}