import Foundation
import Observation
#if os(iOS)
@preconcurrency import AVFoundation
import CoreImage
import CoreMedia
import CoreVideo
import UIKit
#endif

public struct CameraFrame: Equatable, Sendable {
    public let jpegData: Data
    public let timestamp: Date

    public init(jpegData: Data, timestamp: Date) {
        self.jpegData = jpegData
        self.timestamp = timestamp
    }
}

@MainActor
@Observable
public final class CameraCaptureMachine {
    public struct Configuration: Equatable, Sendable {
        public let maximumFramesPerSecond: Double

        public init(maximumFramesPerSecond: Double = 1) {
            self.maximumFramesPerSecond = maximumFramesPerSecond > 0
                ? maximumFramesPerSecond
                : 1
        }
    }

    public enum CameraFacing: Equatable, Sendable {
        case front
        case back

        var toggled: CameraFacing {
            switch self {
            case .front:
                .back
            case .back:
                .front
            }
        }
    }

    public enum State: Equatable, Sendable {
        case idle
        case requestingPermission
        case starting(CameraFacing)
        case capturing(CameraFacing)
        case stopping
        case failed(String, CameraFacing?)
    }

    public enum Event: Equatable, Sendable {
        case startRequested
        case permissionResolved(granted: Bool)
        case captureStarted
        case captureStopped
        case captureFailed(String)
        case switchCameraRequested
        case stopRequested
        case applicationDidEnterBackground
    }

    public enum Effect: Equatable, Sendable {
        case requestPermission
        case startCapture(CameraFacing)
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
        public var requestPermission: @MainActor () async -> Bool
        public var startCapture: @MainActor (
            CameraFacing,
            @escaping @MainActor (CameraFrame) -> Void
        ) async throws -> Void
        public var stopCapture: @MainActor () async -> Void

        public init(
            requestPermission: @escaping @MainActor () async -> Bool,
            startCapture: @escaping @MainActor (
                CameraFacing,
                @escaping @MainActor (CameraFrame) -> Void
            ) async throws -> Void,
            stopCapture: @escaping @MainActor () async -> Void
        ) {
            self.requestPermission = requestPermission
            self.startCapture = startCapture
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
    public private(set) var frames: AsyncStream<CameraFrame>

    private let actors: Actors
    private var frameContinuation: AsyncStream<CameraFrame>.Continuation
    private var captureTask: Task<Void, Never>?
    private var captureGeneration: UInt64 = 0
    #if os(iOS)
    private let resource: CameraCaptureResource?
    public var previewSession: AVCaptureSession? {
        resource?.session
    }
    #endif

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
        if let actors {
            self.actors = actors
            #if os(iOS)
            self.resource = nil
            #endif
        } else {
            #if os(iOS)
            let resource = CameraCaptureResource(
                configuration: configuration
            )
            self.resource = resource
            self.actors = Self.liveActors(resource: resource)
            #else
            self.actors = Self.unavailableActors()
            #endif
        }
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
        case (.idle, .startRequested),
             (.failed(_, _), .startRequested):
            Transition(
                state: .requestingPermission,
                effect: .requestPermission
            )
        case (.requestingPermission, .permissionResolved(granted: true)):
            Transition(
                state: .starting(.back),
                effect: .startCapture(.back)
            )
        case (.requestingPermission, .permissionResolved(granted: false)):
            Transition(
                state: .failed(
                    "Camera access is needed to share live camera context.",
                    nil
                )
            )
        case let (.starting(facing), .captureStarted):
            Transition(state: .capturing(facing))
        case let (.starting(facing), .captureFailed(message)):
            Transition(
                state: .failed(message, facing),
                effect: .stopCapture
            )
        case (.starting, .stopRequested),
             (.capturing, .stopRequested),
             (.starting, .applicationDidEnterBackground),
             (.capturing, .applicationDidEnterBackground):
            Transition(state: .stopping, effect: .stopCapture)
        case let (.capturing(facing), .switchCameraRequested):
            Transition(
                state: .starting(facing.toggled),
                effect: .startCapture(facing.toggled)
            )
        case (.stopping, .captureStopped):
            Transition(state: .idle)
        case let (.stopping, .captureFailed(message)):
            Transition(state: .failed(message, nil))
        case (.failed(_, _), .stopRequested):
            Transition(state: .idle, effect: .stopCapture)
        default:
            Transition(state: state)
        }
    }

    private static func makeFrameStream() -> (
        stream: AsyncStream<CameraFrame>,
        continuation: AsyncStream<CameraFrame>.Continuation
    ) {
        var continuation: AsyncStream<CameraFrame>.Continuation?
        let stream = AsyncStream<CameraFrame>(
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
        case .requestPermission:
            captureTask?.cancel()
            captureTask = Task { [weak self, actors] in
                let granted = await actors.requestPermission()
                self?.send(.permissionResolved(granted: granted))
            }
        case let .startCapture(facing):
            captureGeneration &+= 1
            let generation = captureGeneration
            resetFrameStream()
            captureTask = Task { [weak self, actors, previousTask = captureTask] in
                await previousTask?.value
                guard let self,
                      self.captureGeneration == generation,
                      self.state == .starting(facing) else {
                    return
                }
                do {
                    try await actors.startCapture(facing) { [weak self] frame in
                        self?.receiveFrame(frame, generation: generation)
                    }
                    guard self.captureGeneration == generation else {
                        return
                    }
                    self.send(.captureStarted)
                } catch {
                    self.receiveCaptureFailure(
                        (error as? LocalizedError)?.errorDescription
                            ?? error.localizedDescription,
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
                      self.captureGeneration == generation,
                      self.state == .stopping else {
                    return
                }
                self.send(.captureStopped)
            }
        }
    }

    private func receiveFrame(
        _ frame: CameraFrame,
        generation: UInt64
    ) {
        guard captureGeneration == generation else {
            return
        }
        switch state {
        case .capturing:
            break
        default:
            return
        }
        frameContinuation.yield(frame)
    }

    private func receiveCaptureFailure(
        _ message: String,
        generation: UInt64
    ) {
        guard captureGeneration == generation else {
            return
        }
        send(.captureFailed(message))
    }

    #if os(iOS)
    private static func liveActors(
        resource: CameraCaptureResource
    ) -> Actors {
        Actors(
            requestPermission: {
                await resource.requestPermission()
            },
            startCapture: { facing, frameHandler in
                try await resource.start(
                    facing: facing,
                    frameHandler: frameHandler
                )
            },
            stopCapture: {
                resource.stop()
            }
        )
    }
    #else
    private static func unavailableActors() -> Actors {
        Actors(
            requestPermission: { false },
            startCapture: { _, _ in
                throw CameraCaptureUnavailableError()
            },
            stopCapture: {}
        )
    }
    #endif
}

private struct CameraCaptureUnavailableError: LocalizedError {
    var errorDescription: String? {
        "Camera capture is not available on this device."
    }
}

#if os(iOS)
private final class CameraCaptureResource: NSObject, @unchecked Sendable {
    let session = AVCaptureSession()

    private let sessionQueue = DispatchQueue(
        label: "AgentPlease.CameraCapture.session"
    )
    private let sampleQueue = DispatchQueue(
        label: "AgentPlease.CameraCapture.samples"
    )
    private let configuration: CameraCaptureMachine.Configuration
    private let handlerLock = NSLock()
    private var frameHandler: (@MainActor (CameraFrame) -> Void)?
    private var sampleOutput: CameraSampleOutput?
    private var configuredFacing: CameraCaptureMachine.CameraFacing?

    init(configuration: CameraCaptureMachine.Configuration) {
        self.configuration = configuration
        super.init()
    }

    func requestPermission() async -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            return true
        case .notDetermined:
            return await withCheckedContinuation { continuation in
                AVCaptureDevice.requestAccess(for: .video) { granted in
                    continuation.resume(returning: granted)
                }
            }
        default:
            return false
        }
    }

    func start(
        facing: CameraCaptureMachine.CameraFacing,
        frameHandler: @escaping @MainActor (CameraFrame) -> Void
    ) async throws {
        handlerLock.withLock {
            self.frameHandler = frameHandler
        }
        try await withCheckedThrowingContinuation {
            (continuation: CheckedContinuation<Void, Error>) in
            sessionQueue.async { [self] in
                do {
                    try configureIfNeeded(for: facing)
                    if !session.isRunning {
                        session.startRunning()
                    }
                    continuation.resume()
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    func stop() {
        handlerLock.withLock {
            frameHandler = nil
        }
        sessionQueue.async { [self] in
            if session.isRunning {
                session.stopRunning()
            }
        }
    }

    private func configureIfNeeded(
        for facing: CameraCaptureMachine.CameraFacing
    ) throws {
        guard configuredFacing != facing else {
            return
        }
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        for input in session.inputs {
            session.removeInput(input)
        }
        for output in session.outputs {
            session.removeOutput(output)
        }
        if session.canSetSessionPreset(.hd1280x720) {
            session.sessionPreset = .hd1280x720
        }
        let position: AVCaptureDevice.Position =
            facing == .front ? .front : .back
        let fallbackDevice =
            facing == .back
            ? AVCaptureDevice.default(for: .video)
            : nil
        guard let device = AVCaptureDevice.default(
            .builtInWideAngleCamera,
            for: .video,
            position: position
        ) ?? fallbackDevice else {
            throw CameraCaptureUnavailableError()
        }
        let input = try AVCaptureDeviceInput(device: device)
        guard session.canAddInput(input) else {
            throw CameraCaptureUnavailableError()
        }
        session.addInput(input)

        let output = AVCaptureVideoDataOutput()
        output.videoSettings = [
            kCVPixelBufferPixelFormatTypeKey as String:
                kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
        ]
        output.alwaysDiscardsLateVideoFrames = true
        let sampleOutput = CameraSampleOutput(
            maximumFramesPerSecond: configuration.maximumFramesPerSecond
        ) { [weak self] frame in
            self?.emitFrame(frame)
        }
        output.setSampleBufferDelegate(sampleOutput, queue: sampleQueue)
        guard session.canAddOutput(output) else {
            throw CameraCaptureUnavailableError()
        }
        session.addOutput(output)
        if let connection = output.connection(with: .video),
           connection.isVideoRotationAngleSupported(90)
        {
            connection.videoRotationAngle = 90
        }
        self.sampleOutput = sampleOutput
        configuredFacing = facing
    }

    private func emitFrame(_ frame: CameraFrame) {
        let frameHandler = handlerLock.withLock {
            self.frameHandler
        }
        guard let frameHandler else {
            return
        }
        Task { @MainActor in
            frameHandler(frame)
        }
    }
}

private final class CameraSampleOutput: NSObject,
    AVCaptureVideoDataOutputSampleBufferDelegate,
    @unchecked Sendable
{
    private let frameHandler: @MainActor (CameraFrame) -> Void
    private let imageContext = CIContext(
        options: [.cacheIntermediates: false]
    )
    private var framePacer: CameraCaptureMachine.FramePacer

    init(
        maximumFramesPerSecond: Double,
        frameHandler: @escaping @MainActor (CameraFrame) -> Void
    ) {
        self.frameHandler = frameHandler
        self.framePacer = CameraCaptureMachine.FramePacer(
            maximumFramesPerSecond: maximumFramesPerSecond
        )
        super.init()
    }

    nonisolated func captureOutput(
        _ output: AVCaptureOutput,
        didOutput sampleBuffer: CMSampleBuffer,
        from connection: AVCaptureConnection
    ) {
        let now = ProcessInfo.processInfo.systemUptime
        guard framePacer.shouldEmitFrame(at: now),
              let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer)
        else {
            return
        }
        let image = CIImage(cvPixelBuffer: pixelBuffer)
        guard let cgImage = imageContext.createCGImage(
            image,
            from: image.extent
        ) else {
            return
        }
        guard let jpegData = UIImage(cgImage: cgImage).jpegData(
            compressionQuality: 0.8
        ) else {
            return
        }
        let frame = CameraFrame(
            jpegData: jpegData,
            timestamp: Date()
        )
        Task { @MainActor [frameHandler] in
            frameHandler(frame)
        }
    }
}
#endif