import CoreGraphics
import CoreImage
import CoreMedia
import Foundation
import Observation
#if os(iOS) && !targetEnvironment(simulator)
@preconcurrency import ScreenCaptureKit
import UIKit
#endif

public enum ScreenCaptureSource: String, Equatable, Sendable {
    case fullDisplay
    case inApp
}

public struct CapturedVideoFrame: Equatable, Sendable {
    public let jpegData: Data
    public let timestamp: Date
    public let source: ScreenCaptureSource

    public init(
        jpegData: Data,
        timestamp: Date,
        source: ScreenCaptureSource
    ) {
        self.jpegData = jpegData
        self.timestamp = timestamp
        self.source = source
    }
}

@MainActor
@Observable
public final class ScreenCaptureMachine {
    public struct Configuration: Equatable, Sendable {
        public let maximumFramesPerSecond: Double

        public init(maximumFramesPerSecond: Double = 1) {
            self.maximumFramesPerSecond = maximumFramesPerSecond > 0
                ? maximumFramesPerSecond
                : 1
        }
    }

    public enum State: Equatable, Sendable {
        case idle
        case presentingPicker
        case capturing(ScreenCaptureSource)
        case stopping
        case failed(String)
    }

    public enum Event: Equatable, Sendable {
        case startRequested(ScreenCaptureSource)
        case fullDisplayRequested
        case inAppCaptureRequested
        case pickerCancelled
        case captureStarted(ScreenCaptureSource)
        case captureStopped
        case captureFailed(String)
        case stopRequested
        case applicationDidEnterBackground
        case applicationWillTerminate
    }

    public enum CaptureEvent: Equatable, Sendable {
        case pickerCancelled
        case captureStarted(ScreenCaptureSource)
        case captureStopped
        case captureFailed(String)
    }

    public enum Effect: Equatable, Sendable {
        case presentPicker(ScreenCaptureSource)
        case stopCapture
    }

    public struct Transition: Equatable, Sendable {
        public let state: State
        public let effect: Effect?

        public init(state: State, effect: Effect? = nil) {
            self.state = state
            self.effect = effect
        }
    }

    public struct Actors: Sendable {
        public var presentPicker: @MainActor (
            ScreenCaptureSource,
            @escaping @MainActor (CapturedVideoFrame) -> Void,
            @escaping @MainActor (CaptureEvent) -> Void
        ) async throws -> Void
        public var stopCapture: @MainActor () async -> Void

        public init(
            presentPicker: @escaping @MainActor (
                ScreenCaptureSource,
                @escaping @MainActor (CapturedVideoFrame) -> Void,
                @escaping @MainActor (CaptureEvent) -> Void
            ) async throws -> Void,
            stopCapture: @escaping @MainActor () async -> Void
        ) {
            self.presentPicker = presentPicker
            self.stopCapture = stopCapture
        }
    }

    struct FramePacer {
        private let minimumFrameInterval: TimeInterval
        private var lastEmissionTime: TimeInterval?

        init(maximumFramesPerSecond: Double) {
            minimumFrameInterval = 1 / maximumFramesPerSecond
        }

        mutating func shouldEmitFrame(at time: TimeInterval) -> Bool {
            guard let lastEmissionTime else {
                self.lastEmissionTime = time
                return true
            }
            guard time - lastEmissionTime >= minimumFrameInterval else {
                return false
            }
            self.lastEmissionTime = time
            return true
        }
    }

    public private(set) var state: State = .idle
    public private(set) var frames: AsyncStream<CapturedVideoFrame>

    private let actors: Actors
    private var frameContinuation: AsyncStream<CapturedVideoFrame>.Continuation
    private var captureTask: Task<Void, Never>?
    private var captureGeneration: UInt64 = 0

    public convenience init(configuration: Configuration = Configuration()) {
        self.init(
            state: .idle,
            configuration: configuration,
            actors: nil
        )
    }

    init(
        state: State = .idle,
        configuration: Configuration = Configuration(),
        actors: Actors?
    ) {
        let frameStream = Self.makeFrameStream()
        self.state = state
        self.frames = frameStream.stream
        self.frameContinuation = frameStream.continuation
        self.actors = actors ?? Self.liveActors(configuration: configuration)
    }

    isolated deinit {
        captureTask?.cancel()
        frameContinuation.finish()
    }

    public func send(_ event: Event) {
        let transition = Self.transition(from: state, on: event)
        state = transition.state
        guard let effect = transition.effect else {
            return
        }
        run(effect)
    }

    public static func transition(
        from state: State,
        on event: Event
    ) -> Transition {
        switch (state, event) {
        case let (.idle, .startRequested(source)),
             let (.failed, .startRequested(source)):
            Transition(
                state: .presentingPicker,
                effect: .presentPicker(source)
            )
        case (.idle, .fullDisplayRequested),
             (.failed, .fullDisplayRequested):
            Transition(
                state: .presentingPicker,
                effect: .presentPicker(.fullDisplay)
            )
        case (.idle, .inAppCaptureRequested),
             (.failed, .inAppCaptureRequested):
            Transition(
                state: .presentingPicker,
                effect: .presentPicker(.inApp)
            )
        case let (.presentingPicker, .captureStarted(source)):
            Transition(state: .capturing(source))
        case (.presentingPicker, .pickerCancelled):
            Transition(state: .idle, effect: .stopCapture)
        case (.presentingPicker, .captureStopped):
            Transition(state: .idle, effect: .stopCapture)
        case let (.presentingPicker, .captureFailed(message)):
            Transition(state: .failed(message), effect: .stopCapture)
        case (.presentingPicker, .stopRequested),
             (.presentingPicker, .applicationDidEnterBackground),
             (.presentingPicker, .applicationWillTerminate):
            Transition(state: .stopping, effect: .stopCapture)
        case (.capturing, .stopRequested),
             (.capturing, .applicationDidEnterBackground),
             (.capturing, .applicationWillTerminate):
            Transition(state: .stopping, effect: .stopCapture)
        case (.capturing, .captureStopped):
            Transition(state: .idle, effect: .stopCapture)
        case let (.capturing, .captureFailed(message)):
            Transition(state: .failed(message), effect: .stopCapture)
        case (.stopping, .captureStopped):
            Transition(state: .idle)
        case let (.stopping, .captureFailed(message)):
            Transition(state: .failed(message))
        case (.failed, .stopRequested):
            Transition(state: .idle, effect: .stopCapture)
        default:
            Transition(state: state)
        }
    }

    private static func makeFrameStream() -> (
        stream: AsyncStream<CapturedVideoFrame>,
        continuation: AsyncStream<CapturedVideoFrame>.Continuation
    ) {
        var continuation: AsyncStream<CapturedVideoFrame>.Continuation?
        let stream = AsyncStream<CapturedVideoFrame>(
            bufferingPolicy: .bufferingNewest(1)
        ) { streamContinuation in
            continuation = streamContinuation
        }
        return (stream, continuation!)
    }

    private func resetFrameStream() {
        frameContinuation.finish()
        let frameStream = Self.makeFrameStream()
        frames = frameStream.stream
        frameContinuation = frameStream.continuation
    }

    private func finishFrameStream() {
        frameContinuation.finish()
    }

    private func run(_ effect: Effect) {
        switch effect {
        case let .presentPicker(source):
            captureGeneration &+= 1
            let generation = captureGeneration
            captureTask = Task { [weak self, actors, previousTask = captureTask] in
                await previousTask?.value
                guard let self,
                      self.captureGeneration == generation,
                      self.state == .presentingPicker else {
                    return
                }
                self.resetFrameStream()
                do {
                    try await actors.presentPicker(
                        source,
                        { [weak self] frame in
                            self?.receiveFrame(frame, generation: generation)
                        },
                        { [weak self] event in
                            self?.receiveCaptureEvent(
                                event,
                                generation: generation
                            )
                        }
                    )
                } catch {
                    self.receiveCaptureEvent(
                        .captureFailed(
                            (error as? LocalizedError)?.errorDescription
                                ?? error.localizedDescription
                        ),
                        generation: generation
                    )
                }
            }
        case .stopCapture:
            captureGeneration &+= 1
            let generation = captureGeneration
            finishFrameStream()
            captureTask = Task { [weak self, actors, previousTask = captureTask] in
                await previousTask?.value
                await actors.stopCapture()
                guard let self,
                      self.captureGeneration == generation else {
                    return
                }
                if self.state == .stopping {
                    self.send(.captureStopped)
                }
            }
        }
    }

    private func receiveFrame(
        _ frame: CapturedVideoFrame,
        generation: UInt64
    ) {
        guard captureGeneration == generation,
              case let .capturing(source) = state,
              source == frame.source else {
            return
        }
        frameContinuation.yield(frame)
    }

    private func receiveCaptureEvent(
        _ event: CaptureEvent,
        generation: UInt64
    ) {
        guard captureGeneration == generation else {
            return
        }
        switch event {
        case .pickerCancelled:
            send(.pickerCancelled)
        case let .captureStarted(source):
            send(.captureStarted(source))
        case .captureStopped:
            send(.captureStopped)
        case let .captureFailed(message):
            send(.captureFailed(message))
        }
    }

    private static func liveActors(
        configuration: Configuration
    ) -> Actors {
        #if os(iOS) && !targetEnvironment(simulator)
        let resource = ScreenCaptureResource(configuration: configuration)
        return Actors(
            presentPicker: { source, frameHandler, eventHandler in
                try await resource.present(
                    source: source,
                    frameHandler: frameHandler,
                    eventHandler: eventHandler
                )
            },
            stopCapture: {
                resource.stop()
            }
        )
        #else
        return Actors(
            presentPicker: { _, _, _ in
                throw ScreenCaptureUnavailableError()
            },
            stopCapture: {}
        )
        #endif
    }
}

private struct ScreenCaptureUnavailableError: LocalizedError {
    var errorDescription: String? {
        "Screen capture requires a physical device running iOS 27 or later."
    }
}

#if os(iOS) && !targetEnvironment(simulator)
@MainActor
private final class ScreenCaptureResource: NSObject,
    SCContentSharingPickerObserver,
    SCStreamDelegate
{
    private let picker = SCContentSharingPicker.shared
    private let maximumFramesPerSecond: Double
    private let sampleHandlerQueue = DispatchQueue(
        label: "AgentPlease.ScreenCapture.samples"
    )

    private var stream: SCStream?
    private var sampleOutput: ScreenCaptureSampleOutput?
    private var source: ScreenCaptureSource = .fullDisplay
    private var frameHandler: (@MainActor (CapturedVideoFrame) -> Void)?
    private var eventHandler: (@MainActor (ScreenCaptureMachine.CaptureEvent) -> Void)?
    private var captureGeneration: UInt64 = 0

    init(configuration: ScreenCaptureMachine.Configuration) {
        self.maximumFramesPerSecond = configuration.maximumFramesPerSecond
        super.init()
    }

    func present(
        source: ScreenCaptureSource,
        frameHandler: @escaping @MainActor (CapturedVideoFrame) -> Void,
        eventHandler: @escaping @MainActor (ScreenCaptureMachine.CaptureEvent) -> Void
    ) async throws {
        stop()

        guard picker.isAvailable else {
            throw ScreenCaptureUnavailableError()
        }

        self.source = source
        self.frameHandler = frameHandler
        self.eventHandler = eventHandler

        var pickerConfiguration = SCContentSharingPickerConfiguration()
        pickerConfiguration.showsMicrophoneControl = false
        pickerConfiguration.showsCameraControl = false
        picker.defaultConfiguration = pickerConfiguration
        picker.add(self)
        picker.isActive = true

        switch source {
        case .fullDisplay:
            picker.present()
        case .inApp:
            picker.presentForCurrentApplication()
        }
    }

    func stop() {
        captureGeneration &+= 1
        picker.remove(self)
        picker.isActive = false
        frameHandler = nil
        eventHandler = nil

        let streamToStop = stream
        stream = nil
        sampleOutput = nil

        guard let streamToStop else {
            return
        }
        Task { @MainActor in
            try? await streamToStop.stopCapture()
        }
    }

    nonisolated func contentSharingPicker(
        _ picker: SCContentSharingPicker,
        didUpdateWith filter: SCContentFilter,
        for stream: SCStream?
    ) {
        Task { @MainActor [weak self] in
            self?.startCapture(filter: filter)
        }
    }

    nonisolated func contentSharingPicker(
        _ picker: SCContentSharingPicker,
        didCancelFor stream: SCStream?
    ) {
        Task { @MainActor [weak self] in
            self?.eventHandler?(.pickerCancelled)
        }
    }

    nonisolated func contentSharingPickerStartDidFailWithError(
        _ error: Error
    ) {
        let message = error.localizedDescription
        Task { @MainActor [weak self] in
            self?.eventHandler?(.captureFailed(message))
        }
    }

    nonisolated func stream(
        _ stream: SCStream,
        didStopWithError error: Error
    ) {
        let message = error.localizedDescription
        let streamIdentifier = ObjectIdentifier(stream)
        Task { @MainActor [weak self] in
            guard let self,
                  let currentStream = self.stream,
                  ObjectIdentifier(currentStream) == streamIdentifier
            else {
                return
            }
            self.eventHandler?(.captureFailed(message))
        }
    }

    private func startCapture(filter: SCContentFilter) {
        captureGeneration &+= 1
        let generation = captureGeneration

        let streamConfiguration = SCStreamConfiguration()
        let contentScale = CGFloat(
            filter.pointPixelScale > 0 ? filter.pointPixelScale : 1
        )
        streamConfiguration.width = max(
            2,
            Int(filter.contentRect.width * contentScale)
        )
        streamConfiguration.height = max(
            2,
            Int(filter.contentRect.height * contentScale)
        )
        streamConfiguration.capturesAudio = false

        guard let frameHandler else {
            return
        }
        let captureStream = SCStream(
            filter: filter,
            configuration: streamConfiguration,
            delegate: self
        )
        let sampleOutput = ScreenCaptureSampleOutput(
            source: source,
            maximumFramesPerSecond: maximumFramesPerSecond
        ) { frame in
            frameHandler(frame)
        }

        stream = captureStream
        self.sampleOutput = sampleOutput

        do {
            try captureStream.addStreamOutput(
                sampleOutput,
                type: .screen,
                sampleHandlerQueue: sampleHandlerQueue
            )
        } catch {
            eventHandler?(
                .captureFailed(
                    (error as? LocalizedError)?.errorDescription
                        ?? error.localizedDescription
                )
            )
            return
        }

        Task { @MainActor [weak self] in
            do {
                try await captureStream.startCapture()
                guard let self,
                      self.captureGeneration == generation else {
                    try? await captureStream.stopCapture()
                    return
                }
                self.eventHandler?(.captureStarted(source))
            } catch {
                guard let self,
                      self.captureGeneration == generation else {
                    return
                }
                self.eventHandler?(
                    .captureFailed(
                        (error as? LocalizedError)?.errorDescription
                            ?? error.localizedDescription
                    )
                )
            }
        }
    }
}

private final class ScreenCaptureSampleOutput: NSObject, SCStreamOutput {
    private let source: ScreenCaptureSource
    private let frameHandler: @MainActor (
        CapturedVideoFrame
    ) -> Void
    private let imageContext = CIContext(
        options: [.cacheIntermediates: false]
    )
    private var framePacer: ScreenCaptureMachine.FramePacer

    init(
        source: ScreenCaptureSource,
        maximumFramesPerSecond: Double,
        frameHandler: @escaping @MainActor (
            CapturedVideoFrame
        ) -> Void
    ) {
        self.source = source
        self.frameHandler = frameHandler
        self.framePacer = ScreenCaptureMachine.FramePacer(
            maximumFramesPerSecond: maximumFramesPerSecond
        )
        super.init()
    }

    nonisolated func stream(
        _ stream: SCStream,
        didOutputSampleBuffer sampleBuffer: CMSampleBuffer,
        of type: SCStreamOutputType
    ) {
        guard type == .screen,
              isFrameComplete(sampleBuffer) else {
            return
        }

        let now = ProcessInfo.processInfo.systemUptime
        guard framePacer.shouldEmitFrame(at: now),
              let jpegData = jpegData(from: sampleBuffer) else {
            return
        }

        let timestamp = captureDate(
            from: sampleBuffer,
            systemUptime: now
        )
        let frame = CapturedVideoFrame(
            jpegData: jpegData,
            timestamp: timestamp,
            source: source
        )
        Task { @MainActor [frameHandler] in
            frameHandler(frame)
        }
    }

    private func isFrameComplete(_ sampleBuffer: CMSampleBuffer) -> Bool {
        guard let attachments = sampleAttachments(sampleBuffer),
              let rawStatus = attachments[.status] as? Int,
              let status = SCFrameStatus(rawValue: rawStatus) else {
            return true
        }
        return status == .complete || status == .started
    }

    private func captureDate(
        from sampleBuffer: CMSampleBuffer,
        systemUptime: TimeInterval
    ) -> Date {
        let presentationTime = CMSampleBufferGetPresentationTimeStamp(
            sampleBuffer
        )
        guard presentationTime.isValid,
              presentationTime.isNumeric,
              presentationTime.seconds.isFinite else {
            return Date()
        }
        return Date(
            timeIntervalSinceNow: presentationTime.seconds - systemUptime
        )
    }

    private func sampleAttachments(
        _ sampleBuffer: CMSampleBuffer
    ) -> [SCStreamFrameInfo: Any]?
    {
        guard let attachments = CMCopyDictionaryOfAttachments(
            allocator: kCFAllocatorDefault,
            target: sampleBuffer,
            attachmentMode: kCMAttachmentMode_ShouldPropagate
        ) as? [SCStreamFrameInfo: Any] else {
            return nil
        }
        return attachments
    }

    private func jpegData(
        from sampleBuffer: CMSampleBuffer
    ) -> Data? {
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            return nil
        }

        var image = CIImage(cvPixelBuffer: pixelBuffer)
        if let attachments = sampleAttachments(sampleBuffer),
           let rawOrientation = attachments[.videoOrientation] as? Int,
           let orientation = CGImagePropertyOrientation(
               rawValue: UInt32(rawOrientation)
           ) {
            image = image.oriented(
                forExifOrientation: Int32(orientation.rawValue)
            )
        }

        guard let cgImage = imageContext.createCGImage(
            image,
            from: image.extent
        ) else {
            return nil
        }
        return UIImage(cgImage: cgImage).jpegData(
            compressionQuality: 0.8
        )
    }
}
#endif