import SwiftUI

public struct LiveConversationScreen: View {
    private let machine: LiveConversationMachine
    private let startOnAppear: Bool
    private let onDismiss: @MainActor () -> Void

    @State private var draft = ""

    public init(
        machine: LiveConversationMachine,
        startOnAppear: Bool = false,
        onDismiss: @escaping @MainActor () -> Void = {}
    ) {
        self.machine = machine
        self.startOnAppear = startOnAppear
        self.onDismiss = onDismiss
    }

    public var body: some View {
        VStack(spacing: 20) {
            VStack(spacing: 12) {
                AgentPFace(
                    isSpeaking: isSpeaking,
                    size: 128
                )
                Text("Live conversation")
                    .font(
                        .system(
                            .largeTitle,
                            design: .rounded,
                            weight: .bold
                        )
                    )
                    .multilineTextAlignment(.center)
                    .foregroundStyle(BrandTheme.primaryText)
                    .accessibilityAddTraits(.isHeader)
            }

            statusSection
            transcriptSection
            controls
        }
        .frame(maxWidth: 560)
        .padding(20)
        .frame(
            maxWidth: .infinity,
            maxHeight: .infinity,
            alignment: .top
        )
        .background { BrandTheme.pageBackground.ignoresSafeArea() }
        .navigationTitle("Live conversation")
        .task {
            if startOnAppear, machine.state == .idle {
                machine.send(.startRequested)
            }
        }
    }

    @ViewBuilder
    private var statusSection: some View {
        VStack(spacing: 8) {
            Text(statusText)
                .font(.title3)
                .multilineTextAlignment(.center)
                .foregroundStyle(BrandTheme.primaryText)

            if case let .failed(failure, _) = machine.state {
                Text(failure.message)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(BrandTheme.errorText)
                    .padding()
                    .frame(maxWidth: .infinity)
                    .background(BrandTheme.errorBackground)
                    .clipShape(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                    )
            }

            if case let .reconnecting(reconnection, _) = machine.state {
                Text(reconnection.reason)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(BrandTheme.secondaryText)
            }
        }
        .frame(maxWidth: .infinity)
        .padding()
        .background(BrandTheme.cardBackground)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    @ViewBuilder
    private var transcriptSection: some View {
        let transcripts = activeTranscripts
        if transcripts.isEmpty {
            Spacer(minLength: 0)
        } else {
            VStack(alignment: .leading, spacing: 12) {
                Text("Conversation")
                    .font(.headline)
                    .foregroundStyle(BrandTheme.primaryText)

                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 12) {
                            ForEach(transcripts) { transcript in
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(roleLabel(transcript.role))
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(
                                            BrandTheme.secondaryText
                                        )
                                    Text(transcript.text)
                                        .foregroundStyle(
                                            BrandTheme.primaryText
                                        )
                                        .frame(
                                            maxWidth: .infinity,
                                            alignment: .leading
                                        )
                                }
                                .padding(12)
                                .background(BrandTheme.pageBackground)
                                .clipShape(
                                    RoundedRectangle(
                                        cornerRadius: 12,
                                        style: .continuous
                                    )
                                )
                                .id(transcript.id)
                            }
                        }
                    }
                    .onChange(of: transcripts.last?.id) { _, id in
                        guard let id else {
                            return
                        }
                        proxy.scrollTo(id, anchor: .bottom)
                    }
                    .onChange(of: transcripts.last?.text) { _, _ in
                        guard let id = transcripts.last?.id else {
                            return
                        }
                        proxy.scrollTo(id, anchor: .bottom)
                    }
                }
            }
            .frame(
                maxWidth: .infinity,
                maxHeight: .infinity,
                alignment: .topLeading
            )
            .padding()
            .background(BrandTheme.cardBackground)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
    }

    @ViewBuilder
    private var controls: some View {
        VStack(spacing: 12) {
            switch machine.state {
            case .idle:
                Button("Start conversation") {
                    machine.send(.startRequested)
                }
                .buttonStyle(BrandPrimaryButton())

            case .requestingPermission, .creatingSession, .connecting, .reconnecting:
                ProgressView()
                    .controlSize(.large)

            case .listening, .thinking, .speaking:
                HStack(spacing: 10) {
                    TextField("Message Agent P", text: $draft)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit(sendDraft)

                    Button("Send", action: sendDraft)
                        .buttonStyle(.borderedProminent)
                        .disabled(
                            draft.trimmingCharacters(
                                in: .whitespacesAndNewlines
                            ).isEmpty
                        )
                }

                if case .speaking = machine.state {
                    Button("Interrupt") {
                        machine.send(.interruptRequested)
                    }
                    .buttonStyle(BrandSecondaryButton())
                }

                Button("End conversation", role: .destructive) {
                    machine.send(.endRequested)
                }
                .buttonStyle(BrandSecondaryButton())

            case .failed:
                Button("Start again") {
                    machine.send(.startRequested)
                }
                .buttonStyle(BrandPrimaryButton())

                Button("Done") {
                    machine.send(.dismissed)
                    onDismiss()
                }
                .buttonStyle(BrandSecondaryButton())

            case .ended:
                Button("Start again") {
                    machine.send(.startRequested)
                }
                .buttonStyle(BrandPrimaryButton())

                Button("Done") {
                    onDismiss()
                }
                .buttonStyle(BrandSecondaryButton())
            }
        }
    }

    private var statusText: String {
        switch machine.state {
        case .idle:
            "Ready when you are."
        case .requestingPermission:
            "Waiting for microphone access…"
        case .creatingSession:
            "Starting your conversation…"
        case .connecting:
            "Connecting…"
        case .listening:
            "Listening"
        case .thinking:
            "Agent P is thinking…"
        case .speaking:
            "Agent P is speaking"
        case .reconnecting:
            "Switching to another provider…"
        case let .failed(failure, _):
            failure.message
        case let .ended(reason, _):
            reason
        }
    }

    private var isSpeaking: Bool {
        if case .speaking = machine.state {
            return true
        }
        return false
    }

    private var activeTranscripts: [LiveConversationMachine.Transcript] {
        switch machine.state {
        case let .connecting(session),
             let .listening(session),
             let .thinking(session),
             let .speaking(session):
            session.transcripts
        case let .reconnecting(_, session):
            session?.transcripts ?? []
        case let .failed(_, session):
            session?.transcripts ?? []
        case let .ended(_, session):
            session?.transcripts ?? []
        default:
            []
        }
    }

    private func roleLabel(
        _ role: LiveConversationMachine.TranscriptRole
    ) -> String {
        switch role {
        case .user:
            "You"
        case .assistant:
            "Agent P"
        case .system:
            "System"
        }
    }

    private func sendDraft() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
            return
        }
        machine.send(.textSubmitted(text))
        draft = ""
    }
}

private extension LiveConversationMachine {
    static func preview(
        state: LiveConversationMachine.State
    ) -> LiveConversationMachine {
        LiveConversationMachine(
            userID: "preview-user",
            state: state,
            actors: LiveConversationMachine.Actors()
        )
    }
}

private let previewSession = LiveConversationMachine.Session(
    id: "preview-session",
    provider: .vertexGemini,
    transport: .relayWebSocket(
        URL(string: "wss://preview.invalid/live")!
    ),
    transcripts: [
        LiveConversationMachine.Transcript(
            role: .user,
            text: "How is my day looking?"
        ),
        LiveConversationMachine.Transcript(
            role: .assistant,
            text: "You have a clear afternoon after two."
        ),
    ]
)

#Preview("Idle") {
    LiveConversationScreen(
        machine: .preview(state: .idle)
    )
}

#Preview("Connecting") {
    LiveConversationScreen(
        machine: .preview(state: .connecting(previewSession))
    )
}

#Preview("Listening") {
    LiveConversationScreen(
        machine: .preview(state: .listening(previewSession))
    )
}

#Preview("Speaking") {
    LiveConversationScreen(
        machine: .preview(
            state: .speaking(
                LiveConversationMachine.Session(
                    id: "preview-session",
                    provider: .amazonNovaSonic,
                    transport: .relayWebSocket(
                        URL(string: "wss://preview.invalid/live")!
                    ),
                    transcripts: previewSession.transcripts,
                    hasAssistantAudioStarted: true
                )
            )
        )
    )
}

#Preview("Reconnecting") {
    LiveConversationScreen(
        machine: .preview(
            state: .reconnecting(
                LiveConversationMachine.Reconnection(
                    request: LiveConversationMachine.SessionRequest(
                        excludedProviders: [.vertexGemini]
                    ),
                    failedProvider: .vertexGemini,
                    reason: "The provider is temporarily unavailable."
                ),
                previewSession
            )
        )
    )
}

#Preview("Failed") {
    LiveConversationScreen(
        machine: .preview(
            state: .failed(
                LiveConversationMachine.TransportFailure(
                    code: "rate_limit_exceeded",
                    message: "The live provider is busy. Please try again.",
                    retryable: true
                ),
                previewSession
            )
        )
    )
}

#Preview("Ended") {
    LiveConversationScreen(
        machine: .preview(
            state: .ended(
                reason: "Ended by you.",
                previewSession
            )
        )
    )
}