import Foundation
import Testing
@testable import AgentPleaseFeature

@MainActor
struct CameraCaptureMachineTests {
    @Test func startRequestsCameraPermission() {
        let transition = CameraCaptureMachine.transition(
            from: .idle,
            on: .startRequested
        )

        #expect(transition.state == .requestingPermission)
        #expect(transition.effect == .requestPermission)
    }

    @Test func deniedPermissionFailsWithoutStartingCapture() {
        let transition = CameraCaptureMachine.transition(
            from: .requestingPermission,
            on: .permissionResolved(granted: false)
        )

        guard case let .failed(message) = transition.state else {
            Issue.record("Expected a failed camera state")
            return
        }
        #expect(message.contains("Camera access"))
        #expect(transition.effect == nil)
    }

    @Test func grantedPermissionStartsCapture() {
        let transition = CameraCaptureMachine.transition(
            from: .requestingPermission,
            on: .permissionResolved(granted: true)
        )

        #expect(transition.state == .starting)
        #expect(transition.effect == .startCapture)
    }

    @Test func captureStartedEntersCapturing() {
        let transition = CameraCaptureMachine.transition(
            from: .starting,
            on: .captureStarted
        )

        #expect(transition.state == .capturing)
        #expect(transition.effect == nil)
    }

    @Test func stopRequestedStopsCapture() {
        let stopping = CameraCaptureMachine.transition(
            from: .capturing,
            on: .stopRequested
        )

        #expect(stopping.state == .stopping)
        #expect(stopping.effect == .stopCapture)

        let stopped = CameraCaptureMachine.transition(
            from: stopping.state,
            on: .captureStopped
        )
        #expect(stopped.state == .idle)
        #expect(stopped.effect == nil)
    }

    @Test func backgroundStopsCameraCapture() {
        let transition = CameraCaptureMachine.transition(
            from: .capturing,
            on: .applicationDidEnterBackground
        )

        #expect(transition.state == .stopping)
        #expect(transition.effect == .stopCapture)
    }

    @Test func framePacerHonorsTheConfiguredRate() {
        var framePacer = CameraCaptureMachine.FramePacer(
            maximumFramesPerSecond: 1
        )

        let firstFrameEmitted = framePacer.shouldEmitFrame(at: 1)
        let earlyFrameEmitted = framePacer.shouldEmitFrame(at: 1.5)
        let nextFrameEmitted = framePacer.shouldEmitFrame(at: 2)

        #expect(firstFrameEmitted)
        #expect(!earlyFrameEmitted)
        #expect(nextFrameEmitted)
    }
}