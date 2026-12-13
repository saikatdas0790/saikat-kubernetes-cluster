package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import android.app.Activity
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import kotlinx.coroutines.cancel

class ScreenCaptureTestActivity : ComponentActivity() {
    lateinit var machine: VisualCaptureMachine

    private val scope =
        kotlinx.coroutines.CoroutineScope(
            kotlinx.coroutines.SupervisorJob() +
                kotlinx.coroutines.Dispatchers.Main.immediate
        )
    private val mediaProjectionManager by lazy {
        getSystemService(MediaProjectionManager::class.java)
    }
    private val permissionLauncher =
        registerForActivityResult(
            ActivityResultContracts.StartActivityForResult()
        ) { result ->
            if (::machine.isInitialized) {
                machine.send(
                    VisualCaptureMachine.Event
                        .ScreenPermissionResult(
                            granted =
                                result.resultCode == Activity.RESULT_OK &&
                                result.data != null,
                            resultCode = result.resultCode,
                            data = result.data
                        )
                )
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        machine =
            VisualCaptureMachine(
                actors =
                    visualCaptureActors(
                        context = this,
                        lifecycleOwner = this,
                        requestScreenCapturePermission = {
                            permissionLauncher.launch(
                                mediaProjectionManager
                                    .createScreenCaptureIntent()
                            )
                        },
                        requestCameraPermission = {}
                    ),
                scope = scope
            )
    }

    override fun onDestroy() {
        if (::machine.isInitialized) {
            machine.dispose()
        }
        scope.cancel()
        super.onDestroy()
    }
}