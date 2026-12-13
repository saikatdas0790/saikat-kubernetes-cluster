import Foundation
import Testing
@testable import AgentPleaseFeature

@MainActor
private func waitForScreenCaptureState(
    _ machine: ScreenCaptureMachine,
    timeout: Duration = .seconds(1),
    predicate: @escaping @MainActor (ScreenCaptureMachine) -> Bool
) async throws {
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: timeout)
    while clock.now < deadline {
        if predicate(machine) {
            return
        }
        try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("Timed out waiting for screen capture state")
}

@MainActor
struct ScreenCaptureMachineTests {
    @Test func fullDisplayStartsTheSystemContentPicker() {
        let transition = ScreenCaptureMachine.transition(
            from: .idle,
            on: .startRequested(.fullDisplay)
        )

        #expect(transition.state == .presentingPicker)
        #expect(transition.effect == .presentPicker(.fullDisplay))
    }

    @Test func inAppCaptureStartsTheExplicitFallbackPicker() {
        let transition = ScreenCaptureMachine.transition(
            from: .idle,
            on: .startRequested(.inApp)
        )

        #expect(transition.state == .presentingPicker)
        #expect(transition.effect == .presentPicker(.inApp))
    }

    @Test func pickerCancellationReturnsToIdleAndCleansUp() {
        let transition = ScreenCaptureMachine.transition(
            from: .presentingPicker,
            on: .pickerCancelled
        )

        #expect(transition.state == .idle)
        #expect(transition.effect == .stopCapture)
    }

    @Test func startedCaptureKeepsTheSelectedSource() {
        let transition = ScreenCaptureMachine.transition(
            from: .presentingPicker,
            on: .captureStarted(.inApp)
        )

        #expect(transition.state == .capturing(.inApp))
        #expect(transition.effect == nil)
    }

    @Test func stopRequestedUsesTheStoppingState() {
        let transition = ScreenCaptureMachine.transition(
            from: .capturing(.fullDisplay),
            on: .stopRequested
        )

        #expect(transition.state == .stopping)
        #expect(transition.effect == .stopCapture)
        #expect(
            ScreenCaptureMachine.transition(
                from: transition.state,
                on: .captureStopped
            ).state == .idle
        )
    }

    @Test func streamErrorsEnterFailedAndCleanUp() {
        let transition = ScreenCaptureMachine.transition(
            from: .capturing(.fullDisplay),
            on: .captureFailed("The stream stopped."),
        )

        #expect(transition.state == .failed("The stream stopped."))
        #expect(transition.effect == .stopCapture)
    }

    @Test func applicationBackgroundKeepsCaptureRunning() {
        let transition = ScreenCaptureMachine.transition(
            from: .capturing(.fullDisplay),
            on: .applicationDidEnterBackground
        )

        #expect(transition.state == .capturing(.fullDisplay))
        #expect(transition.effect == nil)
    }

    @Test func lateCaptureEventsCannotRestartAStoppedCapture() {
        let stopping = ScreenCaptureMachine.transition(
            from: .capturing(.fullDisplay),
            on: .stopRequested
        )
        let lateStart = ScreenCaptureMachine.transition(
            from: stopping.state,
            on: .captureStarted(.fullDisplay)
        )

        #expect(lateStart.state == .stopping)
        #expect(lateStart.effect == nil)
    }

    @Test func framePacerHonorsTheConfiguredRate() {
        var framePacer = ScreenCaptureMachine.FramePacer(
            maximumFramesPerSecond: 2
        )

        let firstFrameEmitted = framePacer.shouldEmitFrame(at: 10)
        let earlyFrameEmitted = framePacer.shouldEmitFrame(at: 10.25)
        let nextFrameEmitted = framePacer.shouldEmitFrame(at: 10.5)
        let secondEarlyFrameEmitted = framePacer.shouldEmitFrame(at: 10.75)
        let finalFrameEmitted = framePacer.shouldEmitFrame(at: 11)

        #expect(firstFrameEmitted)
        #expect(!earlyFrameEmitted)
        #expect(nextFrameEmitted)
        #expect(!secondEarlyFrameEmitted)
        #expect(finalFrameEmitted)
    }

    @Test func actorFramesCarryTimestampAndSource() async throws {
        let actors = ScreenCaptureMachine.Actors(
            presentPicker: { source, frameHandler, eventHandler in
                eventHandler(.captureStarted(source))
                frameHandler(
                    CapturedVideoFrame(
                        jpegData: Data([0xFF, 0xD8, 0xFF]),
                        timestamp: Date(timeIntervalSince1970: 42.5),
                        source: source
                    )
                )
            },
            stopCapture: {}
        )
        let machine = ScreenCaptureMachine(
            state: .idle,
            actors: actors
        )

        machine.send(.startRequested(.inApp))
        try await waitForScreenCaptureState(machine) {
            $0.state == .capturing(.inApp)
        }

        var frameIterator = machine.frames.makeAsyncIterator()
        let frame = await frameIterator.next()
        #expect(frame?.timestamp == Date(timeIntervalSince1970: 42.5))
        #expect(frame?.source == .inApp)
        #expect(frame?.jpegData == Data([0xFF, 0xD8, 0xFF]))
    }

    @Test func frameStreamKeepsOnlyTheLatestBufferedFrame() async throws {
        let actors = ScreenCaptureMachine.Actors(
            presentPicker: { source, frameHandler, eventHandler in
                eventHandler(.captureStarted(source))
                for index in 0..<3 {
                    frameHandler(
                        CapturedVideoFrame(
                            jpegData: Data([UInt8(index)]),
                            timestamp: Date(
                                timeIntervalSince1970: TimeInterval(index)
                            ),
                            source: source
                        )
                    )
                }
            },
            stopCapture: {}
        )
        let machine = ScreenCaptureMachine(
            state: .idle,
            actors: actors
        )

        machine.send(.startRequested(.fullDisplay))
        try await waitForScreenCaptureState(machine) {
            $0.state == .capturing(.fullDisplay)
        }

        var frameIterator = machine.frames.makeAsyncIterator()
        let frame = await frameIterator.next()
        #expect(frame?.jpegData == Data([2]))
        #expect(
            frame?.timestamp == Date(timeIntervalSince1970: 2)
        )
    }

    @Test func stopDropsRetainedFramesAndRejectsLateActorFrames() async throws {
        var retainedFrameHandler: (@MainActor (
            CapturedVideoFrame
        ) -> Void)?
        let actors = ScreenCaptureMachine.Actors(
            presentPicker: { source, frameHandler, eventHandler in
                retainedFrameHandler = frameHandler
                eventHandler(.captureStarted(source))
            },
            stopCapture: {}
        )
        let machine = ScreenCaptureMachine(
            state: .idle,
            actors: actors
        )

        machine.send(.startRequested(.inApp))
        try await waitForScreenCaptureState(machine) {
            $0.state == .capturing(.inApp)
        }
        let frames = machine.frames
        machine.send(.stopRequested)
        try await waitForScreenCaptureState(machine) {
            $0.state == .idle
        }

        retainedFrameHandler?(
            CapturedVideoFrame(
                jpegData: Data([0xFF]),
                timestamp: Date(timeIntervalSince1970: 1),
                source: .inApp
            )
        )

        var frameIterator = frames.makeAsyncIterator()
        #expect(await frameIterator.next() == nil)
    }
}