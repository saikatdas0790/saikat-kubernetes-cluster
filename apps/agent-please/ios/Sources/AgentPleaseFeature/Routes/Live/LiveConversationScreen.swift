import SwiftUI
#if os(iOS)
import AVFoundation
import UIKit
#endif

public struct LiveConversationScreen: View {
    private let machine: LiveConversationMachine
    private let startOnAppear: Bool
    private let initialContext: String?
    private let onDismiss: @MainActor () -> Void

    @State private var draft = ""
    @State private var screenCaptureMachine = ScreenCaptureMachine()
    @State private var cameraMachine = CameraCaptureMachine()
    @Environment(\.scenePhase) private var scenePhase

    public init(
        machine: LiveConversationMachine,
        startOnAppear: Bool = false,
        initialContext: String? = nil,
        onDismiss: @escaping @MainActor () -> Void = {}
    ) {
        self.machine = machine
        self.startOnAppear = startOnAppear
        self.initialContext = initialContext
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

            if let initialContext,
               !initialContext.trimmingCharacters(
                   in: .whitespacesAndNewlines
               ).isEmpty {
                Text(
                    "Continuing from your earlier conversation. "
                    + "Agent P can use the recent transcript as context."
                )
                .font(.footnote)
                .multilineTextAlignment(.center)
                .foregroundStyle(BrandTheme.secondaryText)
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
        .task(id: screenCaptureMachine.state) {
            guard case .capturing = screenCaptureMachine.state else {
                return
            }
            for await frame in screenCaptureMachine.frames {
                guard !Task.isCancelled,
                      let session = machine.activeSession,
                      session.provider == .vertexGemini else {
                    continue
                }
                machine.send(
                    .videoFrameCaptured(
                        sessionID: session.id,
                        frame.jpegData,
                        mimeType: "image/jpeg"
                    )
                )
            }
        }
        .task(id: cameraMachine.state) {
            guard case .capturing = cameraMachine.state else {
                return
            }
            for await frame in cameraMachine.frames {
                guard !Task.isCancelled,
                      let session = machine.activeSession,
                      session.provider == .vertexGemini else {
                    continue
                }
                machine.send(
                    .videoFrameCaptured(
                        sessionID: session.id,
                        frame.jpegData,
                        mimeType: "image/jpeg"
                    )
                )
            }
        }
        .onChange(of: machine.state) { _, state in
            switch state {
            case .idle, .ended, .failed:
                screenCaptureMachine.send(.stopRequested)
                cameraMachine.send(.stopRequested)
            default:
                break
            }
        }
        .onChange(of: machine.activeSession?.provider) { _, provider in
            if provider != .vertexGemini {
                screenCaptureMachine.send(.stopRequested)
                cameraMachine.send(.stopRequested)
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background {
                cameraMachine.send(.applicationDidEnterBackground)
            }
        }
        .onDisappear {
            screenCaptureMachine.send(.stopRequested)
            cameraMachine.send(.stopRequested)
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

                HStack(spacing: 10) {
                    Button(
                        machine.isMicrophoneMuted
                            ? "Unmute microphone"
                            : "Mute microphone"
                    ) {
                        machine.send(.microphoneMuteToggled)
                    }
                    .buttonStyle(BrandSecondaryButton())

                    if case .speaking = machine.state {
                        Button("Interrupt") {
                            machine.send(.interruptRequested)
                        }
                        .buttonStyle(BrandSecondaryButton())
                    }
                }

                screenSharingControls

                #if os(iOS)
                cameraSharingControls
                #endif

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


    @ViewBuilder
    private var screenSharingControls: some View {
        if machine.activeSession?.provider == .vertexGemini {
            switch screenCaptureMachine.state {
            case .idle:
                Button("Share screen") {
                    cameraMachine.send(.stopRequested)
                    screenCaptureMachine.send(
                        .fullDisplayRequested
                    )
                }
                .buttonStyle(BrandSecondaryButton())
            case let .failed(message):
                VStack(spacing: 8) {
                    Text(message)
                        .font(.footnote)
                        .foregroundStyle(BrandTheme.errorText)
                        .multilineTextAlignment(.center)
                    Button("Retry screen sharing") {
                        cameraMachine.send(.stopRequested)
                        screenCaptureMachine.send(
                            .fullDisplayRequested
                        )
                    }
                    .buttonStyle(BrandSecondaryButton())
                }
            case .presentingPicker, .stopping:
                ProgressView()
                    .controlSize(.small)
            case .capturing:
                Button("Stop screen sharing") {
                    screenCaptureMachine.send(.stopRequested)
                }
                .buttonStyle(BrandSecondaryButton())
            }
        } else if machine.activeSession != nil {
            Text(
                "Screen sharing needs a Gemini Live session."
            )
            .font(.footnote)
            .foregroundStyle(BrandTheme.secondaryText)
        }
    }

    #if os(iOS)
    @ViewBuilder
    private var cameraSharingControls: some View {
        if machine.activeSession?.provider == .vertexGemini {
            switch cameraMachine.state {
            case .idle:
                Button("Share camera") {
                    screenCaptureMachine.send(.stopRequested)
                    cameraMachine.send(.startRequested)
                }
                .buttonStyle(BrandSecondaryButton())
            case let .failed(message):
                VStack(spacing: 8) {
                    Text(message)
                        .font(.footnote)
                        .foregroundStyle(BrandTheme.errorText)
                        .multilineTextAlignment(.center)
                    Button("Retry camera") {
                        screenCaptureMachine.send(.stopRequested)
                        cameraMachine.send(.startRequested)
                    }
                    .buttonStyle(BrandSecondaryButton())
                }
            case .requestingPermission, .starting, .stopping:
                ProgressView()
                    .controlSize(.small)
            case .capturing:
                VStack(spacing: 8) {
                    if let session = cameraMachine.previewSession {
                        CameraPreview(session: session)
                            .frame(height: 220)
                            .clipShape(
                                RoundedRectangle(
                                    cornerRadius: 12,
                                    style: .continuous
                                )
                            )
                    }
                    Button("Stop camera") {
                        cameraMachine.send(.stopRequested)
                    }
                    .buttonStyle(BrandSecondaryButton())
                }
            }
        } else if machine.activeSession != nil {
            Text(
                "Camera sharing needs a Gemini Live session."
            )
            .font(.footnote)
            .foregroundStyle(BrandTheme.secondaryText)
        }
    }
    #endif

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

public struct ConversationHistoryScreen: View {
    private let machine: ConversationHistoryMachine
    private let onOpenConversation: @MainActor (
        SavedConversation
    ) -> Void
    private let onDismiss: @MainActor () -> Void

    public init(
        machine: ConversationHistoryMachine,
        onOpenConversation: @escaping @MainActor (
            SavedConversation
        ) -> Void = { _ in },
        onDismiss: @escaping @MainActor () -> Void = {}
    ) {
        self.machine = machine
        self.onOpenConversation = onOpenConversation
        self.onDismiss = onDismiss
    }

    public var body: some View {
        Group {
            switch machine.state {
            case .loading:
                ProgressView("Loading conversations…")
            case let .failed(message):
                VStack(spacing: 16) {
                    Text(message)
                        .multilineTextAlignment(.center)
                        .foregroundStyle(BrandTheme.errorText)
                    Button("Try again") {
                        machine.send(.appeared)
                    }
                    .buttonStyle(BrandPrimaryButton())
                }
                .padding()
            case let .ready(conversations):
                if conversations.isEmpty {
                    ContentUnavailableView(
                        "No conversations yet",
                        systemImage: "bubble.left.and.bubble.right",
                        description: Text(
                            "Start a live conversation and it will "
                            + "appear here."
                        )
                    )
                } else {
                    List(conversations) { conversation in
                        Button {
                            onOpenConversation(conversation)
                        } label: {
                            VStack(
                                alignment: .leading,
                                spacing: 4
                            ) {
                                Text(conversation.title)
                                    .foregroundStyle(
                                        BrandTheme.primaryText
                                    )
                                Text(
                                    conversation.updatedAt.formatted(
                                        date: .abbreviated,
                                        time: .shortened
                                    )
                                    + " · \(conversation.messageCount) messages"
                                )
                                .font(.caption)
                                .foregroundStyle(
                                    BrandTheme.secondaryText
                                )
                            }
                        }
                        .swipeActions {
                            Button("Delete", role: .destructive) {
                                machine.send(
                                    .deleteRequested(conversation.id)
                                )
                            }
                        }
                    }
                    .listStyle(.plain)
                    .refreshable {
                        machine.send(.appeared)
                    }
                }
            }
        }
        .frame(maxWidth: 560)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { BrandTheme.pageBackground.ignoresSafeArea() }
        .navigationTitle("History")
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Done") {
                    onDismiss()
                }
            }
        }
        .task {
            machine.send(.appeared)
        }
    }
}

public struct ConversationDetailScreen: View {
    private let machine: ConversationHistoryMachine
    private let conversation: SavedConversation
    private let onContinue: @MainActor () -> Void
    private let onDismiss: @MainActor () -> Void

    public init(
        machine: ConversationHistoryMachine,
        conversation: SavedConversation,
        onContinue: @escaping @MainActor () -> Void = {},
        onDismiss: @escaping @MainActor () -> Void = {}
    ) {
        self.machine = machine
        self.conversation = conversation
        self.onContinue = onContinue
        self.onDismiss = onDismiss
    }

    public var body: some View {
        VStack(spacing: 16) {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    ForEach(conversation.messages) { message in
                        VStack(
                            alignment: .leading,
                            spacing: 4
                        ) {
                            Text(roleLabel(message.role))
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(
                                    BrandTheme.secondaryText
                                )
                            Text(message.text)
                                .foregroundStyle(
                                    BrandTheme.primaryText
                                )
                                .frame(
                                    maxWidth: .infinity,
                                    alignment: .leading
                                )
                        }
                        .padding(12)
                        .background(BrandTheme.cardBackground)
                        .clipShape(
                            RoundedRectangle(
                                cornerRadius: 12,
                                style: .continuous
                            )
                        )
                    }
                }
                .padding()
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)

            VStack(spacing: 12) {
                Button("Continue with context") {
                    onContinue()
                }
                .buttonStyle(BrandPrimaryButton())

                Button("Delete conversation", role: .destructive) {
                    machine.send(
                        .deleteRequested(conversation.id)
                    )
                    onDismiss()
                }
                .buttonStyle(BrandSecondaryButton())
            }
            .padding(.horizontal)
            .padding(.bottom)
        }
        .frame(maxWidth: 560)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { BrandTheme.pageBackground.ignoresSafeArea() }
        .navigationTitle(conversation.title)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Back") {
                    onDismiss()
                }
            }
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
}

#if os(iOS)
private struct CameraPreview: UIViewRepresentable {
    let session: AVCaptureSession

    func makeUIView(context: Context) -> CameraPreviewView {
        let view = CameraPreviewView()
        configure(view)
        return view
    }

    func updateUIView(_ uiView: CameraPreviewView, context: Context) {
        configure(uiView)
    }

    private func configure(_ view: CameraPreviewView) {
        view.previewLayer.session = session
        view.previewLayer.videoGravity = .resizeAspectFill
        if let connection = view.previewLayer.connection,
           connection.isVideoRotationAngleSupported(90)
        {
            connection.videoRotationAngle = 90
        }
    }
}

private final class CameraPreviewView: UIView {
    override class var layerClass: AnyClass {
        AVCaptureVideoPreviewLayer.self
    }

    var previewLayer: AVCaptureVideoPreviewLayer {
        layer as! AVCaptureVideoPreviewLayer
    }
}
#endif

private let previewSavedConversation = SavedConversation(
    id: "preview-conversation",
    userID: "preview-user",
    provider: .vertexGemini,
    createdAt: Date(timeIntervalSince1970: 1),
    updatedAt: Date(timeIntervalSince1970: 2),
    messages: [
        LiveConversationMachine.Transcript(
            role: .user,
            text: "Plan my week"
        ),
        LiveConversationMachine.Transcript(
            role: .assistant,
            text: "Here is a plan."
        ),
    ]
)

#Preview("Conversation history") {
    ConversationHistoryScreen(
        machine: ConversationHistoryMachine(
            userID: "preview-user",
            state: .ready([previewSavedConversation]),
            actors: ConversationHistoryMachine.Actors(
                list: { [previewSavedConversation] },
                delete: { _ in }
            )
        )
    )
}

#Preview("Conversation detail") {
    ConversationDetailScreen(
        machine: ConversationHistoryMachine(
            userID: "preview-user",
            state: .ready([previewSavedConversation]),
            actors: ConversationHistoryMachine.Actors(
                list: { [previewSavedConversation] },
                delete: { _ in }
            )
        ),
        conversation: previewSavedConversation
    )
}