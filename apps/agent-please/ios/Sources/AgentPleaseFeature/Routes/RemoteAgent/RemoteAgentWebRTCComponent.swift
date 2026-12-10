import SwiftUI

struct RemoteAgentWebRTCComponent: View {
    let webRTC: RemoteAgentWebRTCMachine
    @State private var offer = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("WebRTC transport")
                .font(.headline)
            Text(
                "Paste the desktop offer, generate an answer, and send it back to the desktop."
            )
            .foregroundStyle(BrandTheme.secondaryText)
            .fixedSize(horizontal: false, vertical: true)

            TextField("Desktop offer", text: $offer, axis: .vertical)
                .lineLimit(3...6)
                .textFieldStyle(.roundedBorder)
                .disabled(isBusy)

            HStack(spacing: 12) {
                Button("Generate answer") {
                    webRTC.start()
                    webRTC.acceptOffer(offer)
                }
                .buttonStyle(BrandPrimaryButton())
                .disabled(
                    isBusy
                        || offer.trimmingCharacters(
                            in: .whitespacesAndNewlines
                        ).isEmpty
                )

                Button("Stop") {
                    webRTC.stop()
                }
                .buttonStyle(BrandSecondaryButton())
                .disabled(!isBusy)
            }

            if case let .connecting(answer) = webRTC.state {
                if let answer {
                    Text("Answer")
                        .font(.caption)
                        .foregroundStyle(BrandTheme.secondaryText)
                    TextEditor(text: .constant(answer))
                        .font(.caption.monospaced())
                        .frame(height: 110)
                        .textSelection(.enabled)
                        .border(BrandTheme.secondaryText.opacity(0.3))
                } else {
                    Text("Generating the answer…")
                        .foregroundStyle(BrandTheme.secondaryText)
                }
            }

            Text(statusText)
                .font(.callout)
                .foregroundStyle(statusColor)
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BrandTheme.cardBackground)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private var isBusy: Bool {
        switch webRTC.state {
        case .awaitingOffer, .connecting, .connected:
            true
        case .idle, .failed:
            false
        }
    }

    private var statusText: String {
        switch webRTC.state {
        case .idle:
            "WebRTC is off."
        case .awaitingOffer:
            "Waiting for the desktop offer."
        case .connecting:
            "Connecting the WebRTC data channel…"
        case .connected:
            "WebRTC connected. The controller will connect automatically."
        case let .failed(message):
            message
        }
    }

    private var statusColor: Color {
        if case .failed = webRTC.state {
            return .red
        }
        return BrandTheme.secondaryText
    }
}

#Preview {
    RemoteAgentWebRTCComponent(webRTC: RemoteAgentWebRTCMachine())
        .padding()
}
