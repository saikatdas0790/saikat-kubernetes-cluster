#if os(iOS) || os(visionOS)
import AVFoundation
import Observation

@MainActor
@Observable
public final class QRCodeScannerMachine {
    public nonisolated enum State: Equatable, Sendable {
        case idle
        case requestingPermission
        case starting
        case scanning
        case detected(String)
        case failed(String)
        case stopped
    }

    public nonisolated enum Event: Sendable {
        case startRequested
        case permissionResolved(Bool)
        case scannerStarted
        case scannerFailed(String)
        case codeDetected(String)
        case stopRequested
    }

    public nonisolated enum Effect: Equatable, Sendable {
        case requestPermission
        case start
        case stop
    }

    public nonisolated struct Transition: Equatable, Sendable {
        public let state: State
        public let effect: Effect?

        public init(state: State, effect: Effect? = nil) {
            self.state = state
            self.effect = effect
        }
    }

    nonisolated struct Actors: Sendable {
        public var requestPermission: @MainActor () async -> Bool
        var start: @Sendable () async throws -> Void
        var stop: @Sendable () async -> Void

        public init(
            requestPermission: @escaping @MainActor () async -> Bool,
            start: @escaping @Sendable () async throws -> Void,
            stop: @escaping @Sendable () async -> Void
        ) {
            self.requestPermission = requestPermission
            self.start = start
            self.stop = stop
        }
    }

    public nonisolated enum ScannerError: Error, LocalizedError {
        case cameraUnavailable
        case cannotAddInput
        case cannotAddOutput
        case didNotStart

        public var errorDescription: String? {
            switch self {
            case .cameraUnavailable:
                "The camera is unavailable."
            case .cannotAddInput:
                "The camera could not be configured."
            case .cannotAddOutput:
                "The camera could not read QR codes."
            case .didNotStart:
                "The camera could not start."
            }
        }
    }

    public private(set) var state: State = .idle

    private let capture: ScannerCapture
    private let actors: Actors
    private let metadataDelegate: MetadataDelegate
    private var captureTask: Task<Void, Never>?

    public convenience init() {
        self.init(actors: nil)
    }

    init(actors: Actors?) {
        metadataDelegate = MetadataDelegate()
        capture = ScannerCapture(delegate: metadataDelegate)
        self.actors = actors ?? .live(capture: capture)
        metadataDelegate.onCode = { [weak self] code in
            self?.send(.codeDetected(code))
        }
    }

    func connectPreview(_ layer: AVCaptureVideoPreviewLayer) {
        capture.connectPreview(layer)
    }

    public func send(_ event: Event) {
        let transition = Self.transition(from: state, on: event)
        state = transition.state
        if let effect = transition.effect {
            run(effect)
        }
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        switch (state, event) {
        case (.idle, .startRequested), (.failed, .startRequested), (.stopped, .startRequested):
            Transition(state: .requestingPermission, effect: .requestPermission)
        case let (.requestingPermission, .permissionResolved(granted)):
            granted
                ? Transition(state: .starting, effect: .start)
                : Transition(
                    state: .failed("Camera access was denied.")
                )
        case (.starting, .scannerStarted):
            Transition(state: .scanning)
        case let (.starting, .scannerFailed(message)):
            Transition(state: .failed(message))
        case let (.scanning, .codeDetected(code)):
            Transition(state: .detected(code), effect: .stop)
        case (.requestingPermission, .stopRequested):
            Transition(state: .stopped)
        case (.starting, .stopRequested), (.scanning, .stopRequested):
            Transition(state: .stopped, effect: .stop)
        default:
            Transition(state: state)
        }
    }

    private func run(_ effect: Effect) {
        switch effect {
        case .requestPermission:
            Task { [weak self, actors] in
                let granted = await actors.requestPermission()
                self?.send(.permissionResolved(granted))
            }
        case .start:
            captureTask = Task { [weak self, actors, previousTask = captureTask] in
                await previousTask?.value
                guard self?.state == .starting else { return }
                do {
                    try await actors.start()
                    self?.send(.scannerStarted)
                } catch {
                    self?.send(
                        .scannerFailed(
                            (error as? LocalizedError)?.errorDescription
                                ?? error.localizedDescription
                        )
                    )
                }
            }
        case .stop:
            captureTask = Task { [actors, previousTask = captureTask] in
                await previousTask?.value
                await actors.stop()
            }
        }
    }
}

@MainActor
private final class MetadataDelegate: NSObject,
    AVCaptureMetadataOutputObjectsDelegate
{
    var onCode: (@MainActor (String) -> Void)?

    nonisolated func metadataOutput(
        _ output: AVCaptureMetadataOutput,
        didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        let code = metadataObjects
            .compactMap { $0 as? AVMetadataMachineReadableCodeObject }
            .first { $0.type == .qr }?
            .stringValue
        guard let code else { return }
        Task { @MainActor in
            onCode?(code)
        }
    }
}

private extension QRCodeScannerMachine.Actors {
    @MainActor
    static func live(capture: ScannerCapture) -> QRCodeScannerMachine.Actors {
        QRCodeScannerMachine.Actors(
            requestPermission: {
                switch AVCaptureDevice.authorizationStatus(for: .video) {
                case .authorized:
                    true
                case .notDetermined:
                    await withCheckedContinuation { continuation in
                        AVCaptureDevice.requestAccess(for: .video) { granted in
                            continuation.resume(returning: granted)
                        }
                    }
                default:
                    false
                }
            },
            start: { try await capture.start() },
            stop: { await capture.stop() }
        )
    }
}

private actor ScannerCapture {
    // ! The main actor only attaches the preview layer; this actor owns all capture-session mutations.
    nonisolated(unsafe) private let session = AVCaptureSession()
    private let output = AVCaptureMetadataOutput()
    private let delegate: MetadataDelegate

    init(delegate: MetadataDelegate) {
        self.delegate = delegate
    }

    @MainActor
    func connectPreview(_ layer: AVCaptureVideoPreviewLayer) {
        layer.session = session
    }

    func start() throws {
        try configure()
        session.startRunning()
        guard session.isRunning else {
            stop()
            throw QRCodeScannerMachine.ScannerError.didNotStart
        }
    }

    func stop() {
        session.stopRunning()
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        for input in session.inputs { session.removeInput(input) }
        for output in session.outputs { session.removeOutput(output) }
    }

    private func configure() throws {
        guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else {
            throw QRCodeScannerMachine.ScannerError.cameraUnavailable
        }
        let input = try AVCaptureDeviceInput(device: camera)

        session.beginConfiguration()
        defer { session.commitConfiguration() }

        guard session.canAddInput(input) else {
            throw QRCodeScannerMachine.ScannerError.cannotAddInput
        }
        session.addInput(input)
        guard session.canAddOutput(output) else {
            session.removeInput(input)
            throw QRCodeScannerMachine.ScannerError.cannotAddOutput
        }
        session.addOutput(output)
        output.setMetadataObjectsDelegate(delegate, queue: .main)
        output.metadataObjectTypes = [.qr]
    }
}
#endif
