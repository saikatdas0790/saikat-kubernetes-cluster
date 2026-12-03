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

    public nonisolated struct Actors: Sendable {
        public var requestPermission: @MainActor () async -> Bool
        public var start: @MainActor (
            AVCaptureSession,
            AVCaptureMetadataOutput
        ) async throws -> Void
        public var stop: @MainActor (AVCaptureSession) -> Void

        public init(
            requestPermission: @escaping @MainActor () async -> Bool,
            start: @escaping @MainActor (
                AVCaptureSession,
                AVCaptureMetadataOutput
            ) async throws -> Void,
            stop: @escaping @MainActor (AVCaptureSession) -> Void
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

        public var errorDescription: String? {
            switch self {
            case .cameraUnavailable:
                "The camera is unavailable."
            case .cannotAddInput:
                "The camera could not be configured."
            case .cannotAddOutput:
                "The camera could not read QR codes."
            }
        }
    }

    public let captureSession = AVCaptureSession()
    public let metadataOutput = AVCaptureMetadataOutput()
    public private(set) var state: State = .idle

    private let actors: Actors
    private let metadataDelegate: MetadataDelegate

    public init(actors: Actors? = nil) {
        self.actors = actors ?? .live()
        metadataDelegate = MetadataDelegate()
        metadataOutput.setMetadataObjectsDelegate(metadataDelegate, queue: .main)
        metadataDelegate.onCode = { [weak self] code in
            self?.send(.codeDetected(code))
        }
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
        case (.idle, .startRequested), (.failed, .startRequested):
            Transition(state: .requestingPermission, effect: .requestPermission)
        case (.stopped, .startRequested):
            Transition(state: .starting, effect: .start)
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
        case (.scanning, .stopRequested), (.detected, .stopRequested):
            Transition(state: .stopped, effect: .stop)
        default:
            Transition(state: state)
        }
    }

    private func run(_ effect: Effect) {
        Task { [weak self] in
            guard let self else { return }
            switch effect {
            case .requestPermission:
                send(.permissionResolved(await actors.requestPermission()))
            case .start:
                do {
                    try await actors.start(captureSession, metadataOutput)
                    send(.scannerStarted)
                } catch {
                    send(
                        .scannerFailed(
                            (error as? LocalizedError)?.errorDescription
                                ?? error.localizedDescription
                        )
                    )
                }
            case .stop:
                actors.stop(captureSession)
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

extension QRCodeScannerMachine.Actors {
    @MainActor
    static func live() -> QRCodeScannerMachine.Actors {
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
            start: { session, output in
                if session.inputs.isEmpty {
                    guard
                        let camera = AVCaptureDevice.default(
                            .builtInWideAngleCamera,
                            for: .video,
                            position: .back
                        ),
                        let input = try? AVCaptureDeviceInput(device: camera)
                    else {
                        throw QRCodeScannerMachine.ScannerError.cameraUnavailable
                    }

                    session.beginConfiguration()
                    defer { session.commitConfiguration() }

                    guard session.canAddInput(input) else {
                        throw QRCodeScannerMachine.ScannerError.cannotAddInput
                    }
                    session.addInput(input)

                    if !session.outputs.contains(where: { $0 === output }) {
                        guard session.canAddOutput(output) else {
                            throw QRCodeScannerMachine.ScannerError.cannotAddOutput
                        }
                        session.addOutput(output)
                        output.metadataObjectTypes = [.qr]
                    }
                }

                if !session.isRunning {
                    session.startRunning()
                }
            },
            stop: { session in
                session.stopRunning()
            }
        )
    }
}
#endif