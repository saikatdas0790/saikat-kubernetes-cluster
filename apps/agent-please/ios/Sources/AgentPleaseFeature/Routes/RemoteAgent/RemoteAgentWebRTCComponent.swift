import SwiftUI

struct RemoteAgentWebRTCComponent: View {
    let webRTC: RemoteAgentWebRTCMachine

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("WebRTC transport")
                .font(.headline)
            Text(
                "Connect to the signed-in desktop on this account. The control channel stays direct between the devices."
            )
            .foregroundStyle(BrandTheme.secondaryText)
            .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 12) {
                Button("Connect desktop") {
                    webRTC.start()
                }
                .buttonStyle(BrandPrimaryButton())
                .disabled(isBusy)

                Button("Stop") {
                    webRTC.stop()
                }
                .buttonStyle(BrandSecondaryButton())
                .disabled(!isBusy)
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
        if case let .failed(message) = webRTC.signaling.state {
            return message
        }
        if case let .connected(_, devices) = webRTC.signaling.state,
           case .idle = webRTC.state {
            return "Signaling connected · \(devices.count) device\(devices.count == 1 ? "" : "s")."
        }
        return switch webRTC.state {
        case .idle:
            switch webRTC.signaling.state {
            case .idle:
                "WebRTC is off."
            case .connecting:
                "Connecting to signaling…"
            case .connected:
                "Signaling connected."
            case let .failed(message):
                message
            }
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
        if case .failed = webRTC.signaling.state {
            return .red
        }
        return BrandTheme.secondaryText
    }
}

#Preview {
    RemoteAgentWebRTCComponent(webRTC: RemoteAgentWebRTCMachine())
        .padding()
}
