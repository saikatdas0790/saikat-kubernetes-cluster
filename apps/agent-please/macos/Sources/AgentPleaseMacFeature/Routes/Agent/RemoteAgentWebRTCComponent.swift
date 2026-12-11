import SwiftUI

struct RemoteAgentWebRTCComponent: View {
    let server: RemoteAgentServerMachine
    let webRTC: RemoteAgentWebRTCMachine

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("WebRTC remote control")
                .font(.headline)
            Text(
                "Connect a signed-in iPhone or iPad on this account. The control channel stays direct between the devices."
            )
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 12) {
                Button("Connect controller") {
                    server.start()
                    webRTC.start()
                }
                .buttonStyle(.bordered)
                .disabled(isBusy)

                Button("Stop") {
                    webRTC.stop()
                }
                .buttonStyle(.bordered)
                .disabled(!isBusy)
            }

            Text(statusText)
                .font(.callout)
                .foregroundStyle(statusColor)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .background(.quaternary.opacity(0.35))
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    private var isBusy: Bool {
        switch webRTC.state {
        case .creatingOffer, .awaitingAnswer, .connecting, .connected:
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
        case .creatingOffer:
            "Creating the WebRTC offer…"
        case .awaitingAnswer:
            "Waiting for the mobile answer."
        case .connecting:
            "Connecting the WebRTC data channel…"
        case .connected:
            "WebRTC connected."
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
        return .secondary
    }
}

#Preview {
    let machine = DesktopAgentMachine(actors: .preview)
    return RemoteAgentWebRTCComponent(
        server: RemoteAgentServerMachine(machine: machine),
        webRTC: RemoteAgentWebRTCMachine()
    )
    .padding()
    .frame(width: 600)
}
