import Foundation
import Testing
@testable import AgentPleaseFeature

@MainActor
private func waitForLiveState(
    _ machine: LiveConversationMachine,
    timeout: Duration = .seconds(1),
    predicate: @escaping @MainActor (LiveConversationMachine) -> Bool
) async throws {
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: timeout)
    while clock.now < deadline {
        if predicate(machine) {
            return
        }
        try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("Timed out waiting for live conversation state")
}

private func idleConnection() -> LiveConversationMachine.ConnectionResource {
    LiveConversationMachine.ConnectionResource(
        nextFrame: { nil },
        sendAudio: { _ in },
        sendText: { _ in },
        interrupt: {},
        end: {},
        close: {}
    )
}

private func relayFrame(_ json: String) -> LiveConversationMachine.TransportFrame {
    .data(Data(json.utf8))
}

private func liveSession(
    id: String = "session-id",
    provider: LiveConversationMachine.Provider = .vertexGemini,
    transport: LiveConversationMachine.Transport = .relayWebSocket(
        URL(string: "wss://live.example/session")!
    ),
    excludedProviders: [LiveConversationMachine.Provider] = [],
    transcripts: [LiveConversationMachine.Transcript] = [],
    hasAssistantAudioStarted: Bool = false
) -> LiveConversationMachine.Session {
    LiveConversationMachine.Session(
        id: id,
        provider: provider,
        transport: transport,
        excludedProviders: excludedProviders,
        transcripts: transcripts,
        hasAssistantAudioStarted: hasAssistantAudioStarted
    )
}

@MainActor
struct LiveConversationMachineTests {
    @Test func startRequestsMicrophonePermission() {
        let transition = LiveConversationMachine.transition(
            from: .idle,
            on: .startRequested
        )

        #expect(transition.state == .requestingPermission)
        #expect(transition.effect == .requestMicrophonePermission)
    }

    @Test func deniedPermissionFailsWithoutCreatingASession() {
        let transition = LiveConversationMachine.transition(
            from: .requestingPermission,
            on: .permissionResolved(granted: false, message: nil)
        )

        guard case let .failed(failure, _) = transition.state else {
            Issue.record("Expected a failed state")
            return
        }
        #expect(failure.code == "microphone_permission_denied")
        #expect(transition.effect == nil)
    }

    @Test func grantedPermissionCreatesASession() {
        let transition = LiveConversationMachine.transition(
            from: .requestingPermission,
            on: .permissionResolved(granted: true, message: nil)
        )

        let request = LiveConversationMachine.SessionRequest()
        #expect(transition.state == .creatingSession(request))
        #expect(transition.effect == .createSession(request))
    }

    @Test func createdSessionConnectsAndStartsAudio() {
        let session = liveSession()
        let connecting = LiveConversationMachine.transition(
            from: .creatingSession(LiveConversationMachine.SessionRequest()),
            on: .sessionCreated(session)
        )
        #expect(connecting.state == .connecting(session))
        #expect(connecting.effect == .connect(session))

        let listening = LiveConversationMachine.transition(
            from: connecting.state,
            on: .connectionEstablished(sessionID: session.id)
        )
        #expect(listening.state == .listening(session))
        #expect(listening.effect == .startAudio(session))
    }

    @Test func capturedAudioIsSentOnlyForTheActiveSession() {
        let session = liveSession()
        let audio = Data([0, 1, 2, 3])
        let transition = LiveConversationMachine.transition(
            from: .listening(session),
            on: .audioCaptured(sessionID: session.id, audio)
        )

        #expect(transition.state == .listening(session))
        #expect(transition.effect == .sendAudio(audio))

        let stale = LiveConversationMachine.transition(
            from: .listening(session),
            on: .audioCaptured(sessionID: "stale", audio)
        )
        #expect(stale.effect == nil)
    }

    @Test func muteToggleChangesMicrophoneModeWithoutChangingState() {
        let session = liveSession()
        let transition = LiveConversationMachine.transition(
            from: .listening(session),
            on: .microphoneMuteToggled,
            microphoneMode: .live
        )

        #expect(transition.state == .listening(session))
        #expect(transition.effect == nil)
        #expect(transition.microphoneMode == .muted)
    }

    @Test func mutedMicrophoneDropsCapturedAudio() {
        let session = liveSession()
        let audio = Data([0, 1, 2, 3])
        let transition = LiveConversationMachine.transition(
            from: .listening(session),
            on: .audioCaptured(sessionID: session.id, audio),
            microphoneMode: .muted
        )

        #expect(transition.state == .listening(session))
        #expect(transition.effect == nil)
    }

    @Test func videoFramesAreSentOnlyForTheActiveSession() {
        let session = liveSession()
        let frame = Data([1, 2, 3])
        let transition = LiveConversationMachine.transition(
            from: .listening(session),
            on: .videoFrameCaptured(
                sessionID: session.id,
                frame,
                mimeType: "image/jpeg"
            )
        )
        #expect(transition.state == .listening(session))
        #expect(
            transition.effect
                == .sendVideo(frame, mimeType: "image/jpeg")
        )

        let stale = LiveConversationMachine.transition(
            from: .listening(session),
            on: .videoFrameCaptured(
                sessionID: "stale",
                frame,
                mimeType: "image/jpeg"
            )
        )
        #expect(stale.effect == nil)
    }

    @Test func visualSessionRequirementSurvivesReconnect() {
        let request = LiveConversationMachine.SessionRequest(
            requiresVideo: true
        )
        let connecting = LiveConversationMachine.transition(
            from: .creatingSession(request),
            on: .sessionCreated(liveSession())
        )
        guard case let .connecting(session) = connecting.state else {
            Issue.record("Expected a connecting state")
            return
        }
        #expect(session.requiresVideo)

        let reconnecting = LiveConversationMachine.transition(
            from: connecting.state,
            on: .connectionFailed(
                sessionID: session.id,
                LiveConversationMachine.TransportFailure(
                    message: "Connection lost",
                    retryable: true
                )
            )
        )
        guard case let .reconnecting(reconnection, _) =
            reconnecting.state else {
            Issue.record("Expected a reconnecting state")
            return
        }
        #expect(reconnection.request.requiresVideo)
    }

    @Test func providerFailureBeforeAudioReconnectsWithExcludedProvider() {
        let session = liveSession()
        let failure = LiveConversationMachine.TransportFailure(
            code: "rate_limit_exceeded",
            message: "The provider is busy.",
            retryable: true
        )
        let transition = LiveConversationMachine.transition(
            from: .connecting(session),
            on: .connectionFailed(sessionID: session.id, failure)
        )

        guard case let .reconnecting(reconnection, previousSession) =
            transition.state
        else {
            Issue.record("Expected a reconnecting state")
            return
        }
        #expect(previousSession == session)
        #expect(reconnection.failedProvider == .vertexGemini)
        #expect(reconnection.request.excludedProviders == [.vertexGemini])
        #expect(reconnection.reason == "The provider is busy.")
        #expect(
            transition.effect == .createSession(reconnection.request)
        )
    }

    @Test func providerFailureCanUseOneRetryPerProvider() {
        let session = liveSession(
            provider: .amazonNovaSonic,
            excludedProviders: [.vertexGemini]
        )
        let failure = LiveConversationMachine.TransportFailure(
            code: "connection_closed",
            message: "The provider disconnected.",
            retryable: true
        )
        let transition = LiveConversationMachine.transition(
            from: .connecting(session),
            on: .connectionFailed(sessionID: session.id, failure)
        )

        guard case let .reconnecting(reconnection, _) = transition.state else {
            Issue.record("Expected a second reconnecting state")
            return
        }
        #expect(
            reconnection.request.excludedProviders
                == [.vertexGemini, .amazonNovaSonic]
        )
    }

    @Test func providerFailureStopsAfterAllProvidersWereExcluded() {
        let session = liveSession(
            provider: .azureGPTLive,
            excludedProviders: [.vertexGemini, .amazonNovaSonic]
        )
        let failure = LiveConversationMachine.TransportFailure(
            code: "connection_closed",
            message: "The provider disconnected.",
            retryable: true
        )
        let transition = LiveConversationMachine.transition(
            from: .connecting(session),
            on: .connectionFailed(sessionID: session.id, failure)
        )

        guard case let .failed(actualFailure, _) = transition.state else {
            Issue.record("Expected a failed state")
            return
        }
        #expect(actualFailure == failure)
        #expect(transition.effect == .endConversation)
    }

    @Test func nonRetryableProviderErrorDoesNotFallback() {
        let session = liveSession()
        let transition = LiveConversationMachine.transition(
            from: .listening(session),
            on: .transportFrame(
                sessionID: session.id,
                relayFrame(
                    #"{"type":"error","error":{"code":"invalid_request","message":"The request was invalid.","retryable":false}}"#
                )
            )
        )

        guard case .failed = transition.state else {
            Issue.record("Expected a failed state")
            return
        }
        #expect(transition.effect == .endConversation)
    }

    @Test func connectionFailureFallsBackEvenWithoutRetryableFlag() {
        let session = liveSession()
        let failure = LiveConversationMachine.TransportFailure(
            code: "connection_failed",
            message: "The provider could not be reached.",
            retryable: false
        )
        let transition = LiveConversationMachine.transition(
            from: .connecting(session),
            on: .connectionFailed(sessionID: session.id, failure)
        )

        guard case let .reconnecting(reconnection, _) = transition.state else {
            Issue.record("Expected a reconnecting state")
            return
        }
        #expect(reconnection.request.excludedProviders == [.vertexGemini])
    }

    @Test func audioStartsTheSpeakingState() {
        let session = liveSession()
        let audio = Data([4, 5, 6])
        let transition = LiveConversationMachine.transition(
            from: .listening(session),
            on: .transportFrame(
                sessionID: session.id,
                relayFrame(
                    #"{"type":"audio","audio":"\#(audio.base64EncodedString())"}"#
                )
            )
        )

        guard case let .speaking(updatedSession) = transition.state else {
            Issue.record("Expected a speaking state")
            return
        }
        #expect(updatedSession.hasAssistantAudioStarted)
        #expect(transition.effect == .playAudio(audio))
    }

    @Test func neverFallsBackAfterAssistantAudioStarted() {
        let session = liveSession(hasAssistantAudioStarted: true)
        let failure = LiveConversationMachine.TransportFailure(
            code: "rate_limit_exceeded",
            message: "The provider disconnected.",
            retryable: true
        )
        let transition = LiveConversationMachine.transition(
            from: .speaking(session),
            on: .connectionFailed(sessionID: session.id, failure)
        )

        guard case let .failed(actualFailure, failedSession) = transition.state
        else {
            Issue.record("Expected a failed state")
            return
        }
        #expect(actualFailure == failure)
        #expect(failedSession == session)
        #expect(transition.effect == .endConversation)
    }

    @Test func transportErrorsBeforeAudioCanFallback() {
        let session = liveSession()
        let transition = LiveConversationMachine.transition(
            from: .listening(session),
            on: .transportFrame(
                sessionID: session.id,
                relayFrame(
                    #"{"type":"error","error":{"code":"rate_limit_exceeded","message":"The provider is busy.","retryable":false}}"#
                )
            )
        )

        guard case let .reconnecting(reconnection, _) = transition.state else {
            Issue.record("Expected a reconnecting state")
            return
        }
        #expect(reconnection.request.excludedProviders == [.vertexGemini])
    }

    @Test func transcriptEventsUpdateTheSession() {
        let session = liveSession()
        let userTranscript = LiveConversationMachine.Transcript(
            role: .user,
            text: "Hello"
        )
        let userTransition = LiveConversationMachine.transition(
            from: .listening(session),
            on: .transportFrame(
                sessionID: session.id,
                relayFrame(
                    #"{"type":"transcript","role":"user","text":"Hello"}"#
                )
            )
        )
        guard case let .listening(updated) = userTransition.state else {
            Issue.record("Expected a listening state")
            return
        }
        #expect(updated.transcripts == [userTranscript])
        #expect(!updated.hasAssistantAudioStarted)

        let assistantTranscript = LiveConversationMachine.Transcript(
            role: .assistant,
            text: "Hi"
        )
        let assistantTransition = LiveConversationMachine.transition(
            from: userTransition.state,
            on: .transportFrame(
                sessionID: session.id,
                relayFrame(
                    #"{"type":"transcript","role":"assistant","text":"Hi"}"#
                )
            )
        )
        guard case let .speaking(speaking) = assistantTransition.state else {
            Issue.record("Expected a speaking state")
            return
        }
        #expect(speaking.transcripts == [userTranscript, assistantTranscript])
    }

    @Test func transcriptFragmentsShareOneTurnPerSpeaker() {
        let session = liveSession()
        var state = LiveConversationMachine.State.listening(session)
        for text in ["Hello", "how are you?"] {
            let transition = LiveConversationMachine.transition(
                from: state,
                on: .transportFrame(
                    sessionID: session.id,
                    relayFrame(
                        #"{"type":"transcript","role":"user","text":"\#(text)"}"#
                    )
                )
            )
            state = transition.state
        }
        guard case let .listening(userTurn) = state else {
            Issue.record("Expected a user turn")
            return
        }
        #expect(
            userTurn.transcripts.map(\.text) == ["Hello how are you?"]
        )

        for text in ["I am", "well"] {
            let transition = LiveConversationMachine.transition(
                from: state,
                on: .transportFrame(
                    sessionID: session.id,
                    relayFrame(
                        #"{"type":"transcript","role":"assistant","text":"\#(text)"}"#
                    )
                )
            )
            state = transition.state
        }
        guard case let .speaking(assistantTurn) = state else {
            Issue.record("Expected an assistant turn")
            return
        }
        #expect(
            assistantTurn.transcripts.map(\.text)
                == ["Hello how are you?", "I am well"]
        )
    }

    @Test func endStopsTheConversation() {
        let session = liveSession()
        let transition = LiveConversationMachine.transition(
            from: .speaking(session),
            on: .endRequested
        )

        guard case let .ended(reason, endedSession) = transition.state else {
            Issue.record("Expected an ended state")
            return
        }
        #expect(reason == "Ended by you.")
        #expect(endedSession == session)
        #expect(transition.effect == .endConversation)
    }

    @Test func sessionEndedUsesTheProviderReason() {
        let session = liveSession()
        let transition = LiveConversationMachine.transition(
            from: .listening(session),
            on: .transportFrame(
                sessionID: session.id,
                relayFrame(
                    #"{"type":"session_ended","reason":"Session complete"}"#
                )
            )
        )

        guard case let .ended(reason, _) = transition.state else {
            Issue.record("Expected an ended state")
            return
        }
        #expect(reason == "Session complete")
        #expect(transition.effect == .endConversation)
    }

    @Test func fallbackRunsOneNewSessionRequestPerExcludedProvider() async throws {
        actor Recorder {
            var requests: [LiveConversationMachine.SessionRequest] = []
            var providers: [LiveConversationMachine.Provider] = []

            func record(
                _ request: LiveConversationMachine.SessionRequest,
                provider: LiveConversationMachine.Provider
            ) {
                requests.append(request)
                providers.append(provider)
            }
        }

        let recorder = Recorder()
        let firstSession = liveSession(id: "first", provider: .vertexGemini)
        let secondSession = liveSession(
            id: "second",
            provider: .amazonNovaSonic,
            excludedProviders: [.vertexGemini]
        )
        let actors = LiveConversationMachine.Actors(
            createSession: { _, request, _ in
                let provider: LiveConversationMachine.Provider
                let session: LiveConversationMachine.Session
                if request.excludedProviders.isEmpty {
                    provider = .vertexGemini
                    session = firstSession
                } else {
                    provider = .amazonNovaSonic
                    session = secondSession
                }
                await recorder.record(request, provider: provider)
                return session
            },
            connect: { session, _ in
                if session.provider == .vertexGemini {
                    throw LiveTransportError(
                        failure: .init(
                            code: "rate_limit_exceeded",
                            message: "The provider is busy.",
                            retryable: true
                        )
                    )
                }
                return idleConnection()
            },
            nextFrame: { _ in
                try await Task.sleep(for: .seconds(60))
                return nil
            },
            startAudio: { _, _ in
                AsyncStream { continuation in
                    continuation.finish()
                }
            }
        )
        let machine = LiveConversationMachine(
            userID: "user-id",
            actors: actors
        )

        machine.send(.startRequested)
        machine.send(.permissionResolved(granted: true, message: nil))
        try await waitForLiveState(machine) {
            if case let .listening(session) = $0.state {
                return session.provider == .amazonNovaSonic
            }
            return false
        }

        let requests = await recorder.requests
        let providers = await recorder.providers
        #expect(requests.map(\.excludedProviders) == [
            [],
            [.vertexGemini],
        ])
        #expect(providers == [.vertexGemini, .amazonNovaSonic])
    }

    @Test func savedConversationsKeepTheLatestTranscript() async throws {
        actor Recorder {
            var conversations: [SavedConversation] = []

            func record(_ conversation: SavedConversation) {
                conversations.append(conversation)
            }
        }

        let recorder = Recorder()
        let session = liveSession(
            transcripts: [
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
        let actors = LiveConversationMachine.Actors(
            saveConversation: { conversation in
                await recorder.record(conversation)
            }
        )
        let machine = LiveConversationMachine(
            userID: "user-id",
            state: .listening(session),
            actors: actors
        )

        machine.send(.endRequested)
        try await waitForLiveState(machine) {
            if case .ended = $0.state {
                return true
            }
            return false
        }

        let clock = ContinuousClock()
        let deadline = clock.now.advanced(by: .seconds(1))
        while await recorder.conversations.isEmpty,
              clock.now < deadline {
            try await Task.sleep(for: .milliseconds(10))
        }
        let saved = await recorder.conversations
        #expect(saved.count == 1)
        #expect(saved.first?.userID == "user-id")
        #expect(saved.first?.id == "session-id")
        #expect(saved.first?.title == "Plan my week")
        #expect(saved.first?.messageCount == 2)
        #expect(
            saved.first?.contextText.contains(
                "Continue from this earlier conversation."
            ) == true
        )
        #expect(
            saved.first?.contextText.contains(
                "You: Plan my week"
            ) == true
        )
        #expect(
            saved.first?.contextText.contains(
                "Agent P: Here is a plan."
            ) == true
        )
    }

    @Test func continuationContextIsSentWithTheSessionRequest() async throws {
        actor Recorder {
            var requests: [LiveConversationMachine.SessionRequest] = []

            func record(
                _ request: LiveConversationMachine.SessionRequest
            ) {
                requests.append(request)
            }
        }

        let recorder = Recorder()
        let session = liveSession()
        let actors = LiveConversationMachine.Actors(
            createSession: { _, request, _ in
                await recorder.record(request)
                return session
            },
            connect: { _, _ in idleConnection() },
            nextFrame: { _ in
                try await Task.sleep(for: .seconds(60))
                return nil
            },
            startAudio: { _, _ in
                AsyncStream { continuation in
                    continuation.finish()
                }
            }
        )
        let machine = LiveConversationMachine(
            userID: "user-id",
            initialContext: "Earlier conversation context",
            actors: actors
        )

        machine.send(.startRequested)
        machine.send(.permissionResolved(granted: true, message: nil))
        try await waitForLiveState(machine) {
            if case .listening = $0.state {
                return true
            }
            return false
        }

        let requests = await recorder.requests
        #expect(requests.count == 1)
        #expect(
            requests.first?.context
                == "Earlier conversation context"
        )
        #expect(requests.first?.conversationID != nil)
        #expect(requests.first?.startedAt != nil)
    }
}