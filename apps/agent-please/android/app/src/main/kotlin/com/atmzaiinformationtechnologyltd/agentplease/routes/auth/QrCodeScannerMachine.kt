package com.atmzaiinformationtechnologyltd.agentplease.routes.auth

import android.content.Context
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import kotlin.coroutines.resume
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine

class QrCodeScannerMachine(
    private val context: Context,
    private val lifecycleOwner: LifecycleOwner,
    private val requestPermission: () -> Unit,
    private val scope: CoroutineScope,
    initialState: State = State.Idle
) {
    sealed interface State {
        data object Idle : State
        data object RequestingPermission : State
        data object Starting : State
        data object Scanning : State
        data class Detected(val code: String) : State
        data class Failed(val message: String) : State
        data object Stopped : State
    }

    sealed interface Event {
        data object StartRequested : Event
        data class PermissionResolved(val granted: Boolean) : Event
        data object ScannerStarted : Event
        data class ScannerFailed(val message: String) : Event
        data class CodeDetected(val code: String) : Event
        data object StopRequested : Event
    }

    sealed interface Effect {
        data object RequestPermission : Effect
        data object Start : Effect
        data object Stop : Effect
    }

    data class Transition(
        val state: State,
        val effect: Effect? = null
    )

    private val _state = MutableStateFlow(initialState)
    val state: StateFlow<State> = _state.asStateFlow()

    private val scanner = BarcodeScanning.getClient(
        BarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
            .build()
    )
    private var cameraProvider: ProcessCameraProvider? = null
    private var previewView: PreviewView? = null

    fun attachPreview(view: PreviewView) {
        previewView = view
    }

    fun send(event: Event) {
        val transition = transition(_state.value, event)
        _state.value = transition.state
        transition.effect?.let(::run)
    }

    private fun run(effect: Effect) {
        when (effect) {
            Effect.RequestPermission -> requestPermission()
            Effect.Start -> scope.launch {
                try {
                    suspendCancellableCoroutine<Unit> { continuation ->
                        val providerFuture =
                            ProcessCameraProvider.getInstance(context)
                        providerFuture.addListener(
                            {
                                try {
                                    val provider = providerFuture.get()
                                    val preview = Preview.Builder()
                                        .build()
                                        .also {
                                            it.surfaceProvider =
                                                previewView?.surfaceProvider
                                        }
                                    val analysis = ImageAnalysis.Builder()
                                        .setBackpressureStrategy(
                                            ImageAnalysis
                                                .STRATEGY_KEEP_ONLY_LATEST
                                        )
                                        .build()
                                    analysis.setAnalyzer(
                                        ContextCompat.getMainExecutor(
                                            context
                                        )
                                    ) { imageProxy ->
                                        val image = InputImage.fromBitmap(
                                            imageProxy.toBitmap(),
                                            imageProxy.imageInfo
                                                .rotationDegrees
                                        )
                                        scanner.process(image)
                                            .addOnSuccessListener { barcodes ->
                                                barcodes
                                                    .firstNotNullOfOrNull {
                                                        it.rawValue
                                                    }
                                                    ?.let { code ->
                                                        send(
                                                            Event.CodeDetected(
                                                                code
                                                            )
                                                        )
                                                    }
                                            }
                                            .addOnFailureListener { error ->
                                                send(
                                                    Event.ScannerFailed(
                                                        error.message
                                                            ?: "The QR code could not be read."
                                                    )
                                                )
                                            }
                                            .addOnCompleteListener {
                                                imageProxy.close()
                                            }
                                    }
                                    provider.unbindAll()
                                    provider.bindToLifecycle(
                                        lifecycleOwner,
                                        CameraSelector.DEFAULT_BACK_CAMERA,
                                        preview,
                                        analysis
                                    )
                                    cameraProvider = provider
                                    continuation.resume(Unit)
                                } catch (error: Throwable) {
                                    continuation.resumeWith(
                                        Result.failure(error)
                                    )
                                }
                            },
                            ContextCompat.getMainExecutor(context)
                        )
                    }
                    send(Event.ScannerStarted)
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Throwable) {
                    send(
                        Event.ScannerFailed(
                            error.message ?: error.toString()
                        )
                    )
                }
            }
            Effect.Stop -> scope.launch {
                cameraProvider?.unbindAll()
                cameraProvider = null
            }
        }
    }

    companion object {
        fun transition(from: State, on: Event): Transition =
            when (from) {
                State.Idle, State.Stopped -> when (on) {
                    Event.StartRequested ->
                        Transition(
                            State.RequestingPermission,
                            Effect.RequestPermission
                        )
                    else -> Transition(from)
                }
                is State.Failed -> when (on) {
                    Event.StartRequested ->
                        Transition(
                            State.RequestingPermission,
                            Effect.RequestPermission
                        )
                    else -> Transition(from)
                }
                State.RequestingPermission -> when (on) {
                    is Event.PermissionResolved ->
                        if (on.granted) {
                            Transition(State.Starting, Effect.Start)
                        } else {
                            Transition(
                                State.Failed("Camera access was denied.")
                            )
                        }
                    Event.StopRequested -> Transition(State.Stopped)
                    else -> Transition(from)
                }
                State.Starting -> when (on) {
                    Event.ScannerStarted -> Transition(State.Scanning)
                    is Event.ScannerFailed ->
                        Transition(State.Failed(on.message))
                    Event.StopRequested ->
                        Transition(State.Stopped, Effect.Stop)
                    else -> Transition(from)
                }
                State.Scanning -> when (on) {
                    is Event.CodeDetected ->
                        Transition(
                            State.Detected(on.code),
                            Effect.Stop
                        )
                    Event.StopRequested ->
                        Transition(State.Stopped, Effect.Stop)
                    else -> Transition(from)
                }
                is State.Detected -> Transition(from)
            }
    }
}