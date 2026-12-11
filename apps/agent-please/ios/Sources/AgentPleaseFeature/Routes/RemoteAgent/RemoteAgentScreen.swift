import SwiftUI

public struct RemoteAgentScreen: View {
    @State private var machine: RemoteAgentClientMachine
    @State private var webRTC: RemoteAgentWebRTCMachine
    @State private var host = "127.0.0.1"
    @State private var port = String(RemoteAgentWebRTCMachine.clientPort)
    @State private var goal = ""

    public init(
        machine: RemoteAgentClientMachine,
        signalingConfiguration:
            RemoteAgentSignalingMachine.Configuration? = nil
    ) {
        _machine = State(initialValue: machine)
        _webRTC = State(
            initialValue: RemoteAgentWebRTCMachine(
                signalingConfiguration: signalingConfiguration
            )
        )
    }

    public var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                AgentPHero(
                    headline: "Desktop agent",
                    imageSize: 110
                )

                RemoteAgentWebRTCComponent(webRTC: webRTC)
                connectionCard
                taskCard
                stateContent
            }
            .frame(maxWidth: 480)
            .padding(20)
            .frame(maxWidth: .infinity)
        }
        .background { BrandTheme.pageBackground.ignoresSafeArea() }
        .navigationTitle("Desktop agent")
        .onChange(of: machine.state) { _, state in
            if case let .connected(host, port, _) = state {
                self.host = host
                self.port = String(port)
            }
        }
        .onChange(of: webRTC.state) { _, state in
            if case .connected = state {
                machine.send(
                    .connectRequested(
                        host: "127.0.0.1",
                        port: RemoteAgentWebRTCMachine.clientPort
                    )
                )
            }
        }
    }

    private var connectionCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Desktop connection")
                .font(.headline)
            TextField("Desktop address", text: $host)
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                .keyboardType(.URL)
                #endif
                .textFieldStyle(.roundedBorder)
            TextField("Port", text: $port)
                #if os(iOS)
                .keyboardType(.numberPad)
                #endif
                .textFieldStyle(.roundedBorder)
            Button(isConnected ? "Disconnect" : "Connect") {
                if isConnected {
                    machine.send(.disconnectRequested)
                } else {
                    machine.send(
                        .connectRequested(
                            host: host,
                            port: UInt16(port) ?? 47632
                        )
                    )
                }
            }
            .buttonStyle(BrandPrimaryButton())
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BrandTheme.cardBackground)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private var taskCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Task")
                .font(.headline)
            TextField(
                "What should the desktop do?",
                text: $goal,
                axis: .vertical
            )
            .lineLimit(3...6)
            .textFieldStyle(.roundedBorder)
            .disabled(!isConnected)

            HStack(spacing: 12) {
                Button("Run task") {
                    machine.send(
                        .startRequested(taskID: UUID(), goal: goal)
                    )
                }
                .buttonStyle(BrandPrimaryButton())
                .disabled(
                    !isConnected
                        || goal.trimmingCharacters(
                            in: .whitespacesAndNewlines
                        ).isEmpty
                )

                Button("Stop") {
                    machine.send(.stopRequested)
                }
                .buttonStyle(BrandSecondaryButton())
                .disabled(!canStop)
            }
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BrandTheme.cardBackground)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    @ViewBuilder
    private var stateContent: some View {
        switch machine.state {
        case .disconnected:
            statusMessage(
                "Not connected",
                "Connect to the desktop's direct control address."
            )
        case let .connecting(host, port):
            HStack {
                ProgressView()
                Text("Connecting to \(host):\(String(port))…")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        case let .connected(_, _, snapshot):
            snapshotView(snapshot)
        case let .failed(_, _, message):
            statusMessage("Connection failed", message)
        }
    }

    private func snapshotView(
        _ snapshot: RemoteAgentTaskSnapshot
    ) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(snapshot.state.rawValue.capitalized)
                .font(.headline)
            if let goal = snapshot.goal {
                Text(goal)
                    .foregroundStyle(BrandTheme.secondaryText)
            }
            if let provider = snapshot.provider {
                Text(provider)
                    .font(.caption)
                    .foregroundStyle(BrandTheme.secondaryText)
            }
            if let toolCount = snapshot.toolCount {
                Text(
                    "\(toolCount) tools · step \(snapshot.stepCount)"
                )
                .font(.caption)
                .foregroundStyle(BrandTheme.secondaryText)
            }
            if let message = snapshot.message {
                Text(message)
                    .font(.callout)
            }
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BrandTheme.cardBackground)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func statusMessage(
        _ title: String,
        _ message: String
    ) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.headline)
            Text(message)
                .foregroundStyle(BrandTheme.secondaryText)
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BrandTheme.cardBackground)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private var isConnected: Bool {
        if case .connected = machine.state {
            return true
        }
        return false
    }

    private var canStop: Bool {
        guard case let .connected(_, _, snapshot) = machine.state else {
            return false
        }
        return snapshot.state == .preparing
            || snapshot.state == .running
            || snapshot.state == .stopping
    }
}

#Preview("Disconnected") {
    RemoteAgentScreen(
        machine: RemoteAgentClientMachine(actors: .preview)
    )
}

#Preview("Connected") {
    RemoteAgentScreen(
        machine: RemoteAgentClientMachine(
            state: .connected(
                host: "127.0.0.1",
                port: 47632,
                snapshot: RemoteAgentTaskSnapshot(
                    taskID: UUID(),
                    goal: "Check the deployment",
                    state: .running,
                    provider: "google-gemini-neon",
                    toolCount: 12,
                    stepCount: 2
                )
            ),
            actors: .preview
        )
    )
}

#Preview("Completed") {
    RemoteAgentScreen(
        machine: RemoteAgentClientMachine(
            state: .connected(
                host: "127.0.0.1",
                port: 47632,
                snapshot: RemoteAgentTaskSnapshot(
                    taskID: UUID(),
                    goal: "Check the deployment",
                    state: .completed,
                    message: "The deployment is healthy."
                )
            ),
            actors: .preview
        )
    )
}