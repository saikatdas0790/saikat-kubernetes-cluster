#if os(iOS) || os(visionOS)
import AVFoundation
import SwiftUI
import UIKit

struct QRCodeScannerView: View {
    let onReady: @MainActor () -> Void
    let onCode: @MainActor (String) -> Void
    let onError: @MainActor (String) -> Void

    @State private var machine = QRCodeScannerMachine()

    var body: some View {
        CameraPreviewView(session: machine.captureSession)
            .onAppear {
                machine.send(.startRequested)
            }
            .onDisappear {
                machine.send(.stopRequested)
            }
            .onChange(of: machine.state) { _, state in
                switch state {
                case .scanning:
                    onReady()
                case let .detected(code):
                    onCode(code)
                case let .failed(message):
                    onError(message)
                default:
                    break
                }
            }
    }
}

private struct CameraPreviewView: UIViewRepresentable {
    let session: AVCaptureSession

    func makeUIView(context: Context) -> PreviewView {
        let view = PreviewView()
        view.previewLayer.session = session
        return view
    }

    func updateUIView(_ uiView: PreviewView, context: Context) {}
}

private final class PreviewView: UIView {
    override class var layerClass: AnyClass {
        AVCaptureVideoPreviewLayer.self
    }

    var previewLayer: AVCaptureVideoPreviewLayer {
        layer as! AVCaptureVideoPreviewLayer
    }
}
#endif