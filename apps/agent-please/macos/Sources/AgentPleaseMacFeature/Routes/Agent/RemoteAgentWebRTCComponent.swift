import SwiftUI

struct RemoteAgentWebRTCComponent: View {
    let server: RemoteAgentServerMachine
    let webRTC: RemoteAgentWebRTCMachine
    @State private var answer = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("WebRTC remote control")
                .font(.headline)
            Text(
                "Create an offer, send it to the mobile controller, then paste its answer here."
            )
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 12) {
                Button("Create offer") {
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

            if case let .awaitingAnswer(offer) = webRTC.state {
                Text("Offer")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                TextEditor(text: .constant(offer))
                    .font(.caption.monospaced())
                    .frame(height: 110)
                    .textSelection(.enabled)
                    .border(.separator)
            }

            if case .awaitingAnswer = webRTC.state {
                TextField("Paste the mobile answer", text: $answer, axis: .vertical)
                    .lineLimit(3...6)
                    .textFieldStyle(.roundedBorder)
                Button("Connect") {
                    webRTC.acceptAnswer(answer)
                }
                .buttonStyle(.borderedProminent)
                .disabled(
                    answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                )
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
        switch webRTC.state {
        case .idle:
            "WebRTC is off."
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
