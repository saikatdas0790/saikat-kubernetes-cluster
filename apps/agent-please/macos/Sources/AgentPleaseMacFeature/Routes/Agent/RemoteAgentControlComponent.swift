import SwiftUI

struct RemoteAgentControlComponent: View {
    let server: RemoteAgentServerMachine
    @State private var port = String(RemoteAgentServerMachine.defaultPort)

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Direct remote control")
                .font(.headline)
            Text(
                "Starts a direct control listener for the iOS controller. WireGuard will supply the peer address in the next slice."
            )
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 12) {
                TextField("Port", text: $port)
                    .textFieldStyle(.roundedBorder)
                    .frame(width: 100)
                    .disabled(isRunning)
                Button(isRunning ? "Stop listener" : "Start listener") {
                    if isRunning {
                        server.stop()
                    } else {
                        server.start(
                            port: UInt16(port)
                                ?? RemoteAgentServerMachine.defaultPort
                        )
                    }
                }
                .buttonStyle(.bordered)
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

    private var isRunning: Bool {
        switch server.state {
        case .starting, .running:
            true
        case .stopped, .failed:
            false
        }
    }

    private var statusText: String {
        switch server.state {
        case .stopped:
            "Listener is off."
        case let .starting(port):
            "Starting on port \(port)…"
        case let .running(port, connectionIDs):
            "Listening on port \(port) · \(connectionIDs.count) connection\(connectionIDs.count == 1 ? "" : "s")"
        case let .failed(_, message):
            message
        }
    }

    private var statusColor: Color {
        if case .failed = server.state {
            return .red
        }
        return .secondary
    }
}

#Preview {
    RemoteAgentControlComponent(
        server: RemoteAgentServerMachine(
            machine: DesktopAgentMachine(actors: .preview)
        )
    )
    .padding()
    .frame(width: 600)
}