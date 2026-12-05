package com.atmzaiinformationtechnologyltd.agentplease.routes.auth

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle

@Composable
fun QrCodeScannerComponent(
    onReady: () -> Unit,
    onCode: (String) -> Unit,
    onError: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    if (LocalInspectionMode.current) {
        Box(
            modifier = modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.surfaceVariant),
            contentAlignment = Alignment.Center
        ) {
            Text("Camera preview")
        }
        return
    }

    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val launcherReference = remember {
        mutableStateOf<ActivityResultLauncher<String>?>(null)
    }
    val machine = remember {
        QrCodeScannerMachine(
            context = context.applicationContext,
            lifecycleOwner = lifecycleOwner,
            requestPermission = {
                launcherReference.value?.launch(
                    Manifest.permission.CAMERA
                )
            },
            scope = scope
        )
    }
    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        machine.send(
            QrCodeScannerMachine.Event.PermissionResolved(granted)
        )
    }

    SideEffect {
        launcherReference.value = permissionLauncher
    }

    val state by machine.state.collectAsStateWithLifecycle()

    LaunchedEffect(machine) {
        machine.send(QrCodeScannerMachine.Event.StartRequested)
    }

    LaunchedEffect(state) {
        when (val current = state) {
            QrCodeScannerMachine.State.Scanning -> onReady()
            is QrCodeScannerMachine.State.Detected -> onCode(current.code)
            is QrCodeScannerMachine.State.Failed -> onError(current.message)
            else -> Unit
        }
    }

    DisposableEffect(machine) {
        onDispose {
            machine.send(QrCodeScannerMachine.Event.StopRequested)
        }
    }

    AndroidView(
        factory = { viewContext ->
            PreviewView(viewContext).also(machine::attachPreview)
        },
        modifier = modifier.fillMaxSize()
    )
}

@Preview(showBackground = true)
@Composable
private fun QrCodeScannerComponentPreview() {
    QrCodeScannerComponent(
        onReady = {},
        onCode = {},
        onError = {}
    )
}