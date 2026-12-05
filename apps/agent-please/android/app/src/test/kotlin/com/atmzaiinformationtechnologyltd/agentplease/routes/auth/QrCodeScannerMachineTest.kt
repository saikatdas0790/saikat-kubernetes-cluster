package com.atmzaiinformationtechnologyltd.agentplease.routes.auth

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class QrCodeScannerMachineTest {
    @Test
    fun startRequestsCameraPermission() {
        val transition = QrCodeScannerMachine.transition(
            QrCodeScannerMachine.State.Idle,
            QrCodeScannerMachine.Event.StartRequested
        )

        assertEquals(
            QrCodeScannerMachine.State.RequestingPermission,
            transition.state
        )
        assertEquals(
            QrCodeScannerMachine.Effect.RequestPermission,
            transition.effect
        )
    }

    @Test
    fun grantedPermissionStartsTheCamera() {
        val transition = QrCodeScannerMachine.transition(
            QrCodeScannerMachine.State.RequestingPermission,
            QrCodeScannerMachine.Event.PermissionResolved(true)
        )

        assertEquals(
            QrCodeScannerMachine.State.Starting,
            transition.state
        )
        assertEquals(QrCodeScannerMachine.Effect.Start, transition.effect)
    }

    @Test
    fun deniedPermissionFails() {
        val transition = QrCodeScannerMachine.transition(
            QrCodeScannerMachine.State.RequestingPermission,
            QrCodeScannerMachine.Event.PermissionResolved(false)
        )

        assertEquals(
            QrCodeScannerMachine.State.Failed("Camera access was denied."),
            transition.state
        )
        assertNull(transition.effect)
    }

    @Test
    fun leavingDuringPermissionDoesNotStartTheCamera() {
        val stopped = QrCodeScannerMachine.transition(
            QrCodeScannerMachine.State.RequestingPermission,
            QrCodeScannerMachine.Event.StopRequested
        )
        assertEquals(QrCodeScannerMachine.State.Stopped, stopped.state)
        assertNull(stopped.effect)

        val latePermission = QrCodeScannerMachine.transition(
            stopped.state,
            QrCodeScannerMachine.Event.PermissionResolved(true)
        )
        assertEquals(QrCodeScannerMachine.State.Stopped, latePermission.state)
        assertNull(latePermission.effect)
    }

    @Test
    fun scannerStartedBeginsScanning() {
        val transition = QrCodeScannerMachine.transition(
            QrCodeScannerMachine.State.Starting,
            QrCodeScannerMachine.Event.ScannerStarted
        )

        assertEquals(
            QrCodeScannerMachine.State.Scanning,
            transition.state
        )
    }

    @Test
    fun detectedCodeStopsTheCamera() {
        val transition = QrCodeScannerMachine.transition(
            QrCodeScannerMachine.State.Scanning,
            QrCodeScannerMachine.Event.CodeDetected("alpha bravo")
        )

        assertEquals(
            QrCodeScannerMachine.State.Detected("alpha bravo"),
            transition.state
        )
        assertEquals(QrCodeScannerMachine.Effect.Stop, transition.effect)
    }

    @Test
    fun stoppingTheCameraIsAnExplicitState() {
        val transition = QrCodeScannerMachine.transition(
            QrCodeScannerMachine.State.Scanning,
            QrCodeScannerMachine.Event.StopRequested
        )

        assertEquals(QrCodeScannerMachine.State.Stopped, transition.state)
        assertEquals(QrCodeScannerMachine.Effect.Stop, transition.effect)
    }
}