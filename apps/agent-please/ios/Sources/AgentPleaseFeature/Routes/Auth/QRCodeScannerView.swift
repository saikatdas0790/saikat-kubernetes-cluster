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
        CameraPreviewView(machine: machine)
            .background(.black)
            .overlay {
                switch machine.state {
                case .idle, .requestingPermission, .starting:
                    ProgressView("Starting camera…")
                        .tint(.white)
                        .foregroundStyle(.white)
                default:
                    EmptyView()
                }
            }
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
    let machine: QRCodeScannerMachine

    func makeUIView(context: Context) -> PreviewView {
        let view = PreviewView()
        machine.connectPreview(view.previewLayer)
        view.previewLayer.videoGravity = .resizeAspectFill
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