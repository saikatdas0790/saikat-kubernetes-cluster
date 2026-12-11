import SwiftUI

public struct DesktopAgentScreen: View {
    @State private var machine: DesktopAgentMachine
    @State private var remoteAgentServer: RemoteAgentServerMachine
    @State private var remoteAgentWebRTC: RemoteAgentWebRTCMachine
    @State private var goal = ""

    public init(
        machine: DesktopAgentMachine,
        userID: String? = nil
    ) {
        _machine = State(initialValue: machine)
        _remoteAgentServer = State(
            initialValue: RemoteAgentServerMachine(machine: machine)
        )
        if let userID {
            let configuration =
                RemoteAgentSignalingMachine.Configuration(
                    baseURL:
                        DesktopAuthConfiguration.live().apiBaseURL,
                    userID: userID,
                    role: .desktop,
                    deviceID: UUID().uuidString,
                    deviceName: String(
                        ProcessInfo.processInfo.hostName.prefix(64)
                    ),
                    authToken: (try? DesktopKeychainStore().read())?.token
                )
            _remoteAgentWebRTC = State(
                initialValue: RemoteAgentWebRTCMachine(
                    signalingConfiguration: configuration
                )
            )
        } else {
            _remoteAgentWebRTC = State(
                initialValue: RemoteAgentWebRTCMachine()
            )
        }
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Desktop agent")
                    .font(.largeTitle)
                    .bold()
                Text("Run a task on this Mac with your connected tools.")
                    .foregroundStyle(.secondary)
            }

            TextEditor(text: $goal)
                .font(.body)
                .frame(minHeight: 110)
                .padding(8)
                .background(.background)
                .clipShape(RoundedRectangle(cornerRadius: 10))
                .overlay {
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(.separator)
                }
                .disabled(isBusy)

            HStack(spacing: 12) {
                Button("Run task") {
                    machine.send(
                        .startRequested(taskID: UUID(), goal: goal)
                    )
                }
                .buttonStyle(.borderedProminent)
                .disabled(!canStart)

                Button("Stop") {
                    machine.send(.stopRequested)
                }
                .buttonStyle(.bordered)
                .disabled(!canStop)

                if isBusy {
                    ProgressView()
                        .controlSize(.small)
                }
            }

            stateContent
            RemoteAgentControlComponent(server: remoteAgentServer)
            RemoteAgentWebRTCComponent(
                server: remoteAgentServer,
                webRTC: remoteAgentWebRTC
            )
            Spacer()
        }
        .padding(28)
        .frame(maxWidth: 760, maxHeight: .infinity, alignment: .topLeading)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .navigationTitle("Agent")
    }

    private var canStart: Bool {
        !goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !isBusy
    }

    private var isBusy: Bool {
        switch machine.state {
        case .preparing, .running, .stopping:
            true
        default:
            false
        }
    }

    private var canStop: Bool {
        switch machine.state {
        case .preparing, .running:
            true
        default:
            false
        }
    }

    @ViewBuilder
    private var stateContent: some View {
        switch machine.state {
        case .idle:
            ContentUnavailableView(
                "No active task",
                systemImage: "sparkles",
                description: Text("Describe what you want the agent to do.")
            )
        case let .preparing(task):
            statusView(
                title: "Preparing",
                message: task.goal,
                systemImage: "gear"
            )
        case let .running(task, session, tools):
            statusView(
                title: "Running with \(session.provider.rawValue)",
                message: "\(tools.count) tools available · \(task.goal)",
                systemImage: "bolt"
            )
        case .stopping:
            statusView(
                title: "Stopping",
                message: "Ending the task and its tool processes.",
                systemImage: "stop.circle"
            )
        case let .stopped(task):
            statusView(
                title: "Stopped",
                message: task.goal,
                systemImage: "stop.circle"
            )
        case let .completed(_, summary):
            statusView(
                title: "Completed",
                message: summary,
                systemImage: "checkmark.circle"
            )
        case let .failed(_, message):
            statusView(
                title: "Failed",
                message: message,
                systemImage: "exclamationmark.triangle"
            )
        }
    }

    private func statusView(
        title: String,
        message: String,
        systemImage: String
    ) -> some View {
        Label {
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.headline)
                Text(message)
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
            }
        } icon: {
            Image(systemName: systemImage)
                .foregroundStyle(.tint)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .background(.quaternary.opacity(0.35))
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }
}

extension DesktopAgentMachine.Actors {
    public static var preview: DesktopAgentMachine.Actors {
        let session = AgentProviderSession(
            provider: .amazonErgo,
            transport: .aws(
                region: "us-east-1",
                modelId: "us.amazon.ergo-1.0",
                accessKeyId: "preview",
                secretAccessKey: "preview",
                sessionToken: "preview",
                expiresAt: Date()
            )
        )
        return DesktopAgentMachine.Actors(
            prepare: {
                (
                    session,
                    [
                        AgentTool(
                            name: "chrome_devtools_navigate_page",
                            description: "Navigate the browser",
                            inputSchema: .object([:])
                        )
                    ]
                )
            },
            nextTurn: { session, _, _ in
                (session, .message("The preview task completed."))
            },
            callTool: { call in
                AgentToolResult(
                    callID: call.id,
                    name: call.name,
                    content: [.text("Preview tool result")],
                    isError: false
                )
            },
            stop: {}
        )
    }
}

#Preview("Idle") {
    DesktopAgentScreen(
        machine: DesktopAgentMachine(actors: .preview)
    )
}

#Preview("Running") {
    let task = AgentTask(
        id: UUID(),
        goal: "Check the latest deployment",
        messages: [.user("Check the latest deployment")]
    )
    let session = AgentProviderSession(
        provider: .googleGeminiNeon,
        transport: .google(
            projectId: "preview",
            location: "us",
            modelId: "gemini-4-neon",
            accessToken: "preview",
            expiresAt: Date()
        )
    )
    DesktopAgentScreen(
        machine: DesktopAgentMachine(
            state: .running(task, session, []),
            actors: .preview
        )
    )
}

#Preview("Completed") {
    let task = AgentTask(
        id: UUID(),
        goal: "Check the latest deployment",
        messages: [.user("Check the latest deployment")]
    )
    DesktopAgentScreen(
        machine: DesktopAgentMachine(
            state: .completed(
                task,
                "The deployment is healthy and serving traffic."
            ),
            actors: .preview
        )
    )
}