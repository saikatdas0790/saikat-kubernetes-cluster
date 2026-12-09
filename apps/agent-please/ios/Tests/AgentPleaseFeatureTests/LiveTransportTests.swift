import Foundation
import Testing
@testable import AgentPleaseFeature

private func liveSession(
    transport: LiveConversationMachine.Transport
) -> LiveConversationMachine.Session {
    LiveConversationMachine.Session(
        id: "session-id",
        provider: .vertexGemini,
        transport: transport
    )
}

private func relaySession() -> LiveConversationMachine.Session {
    liveSession(
        transport: .relayWebSocket(
            URL(string: "wss://live.example/session")!
        )
    )
}

private func realtimeSession() -> LiveConversationMachine.Session {
    liveSession(transport: .webRTC(sdpAnswer: "answer"))
}

private func bedrockSession() -> LiveConversationMachine.Session {
    liveSession(
        transport: .awsWebSocket(
            region: "us-east-1",
            modelID: "amazon.nova-2-sonic-v1:0",
            credentials: LiveConversationMachine.AWSCredentials(
                accessKeyID: "access",
                secretAccessKey: "secret",
                sessionToken: "token",
                expiresAt: Date(timeIntervalSince1970: 0)
            ),
            systemInstructions: "Be kind."
        )
    )
}

@MainActor
private func frameTransition(
    from state: LiveConversationMachine.State,
    session: LiveConversationMachine.Session,
    json: String
) -> LiveConversationMachine.Transition {
    LiveConversationMachine.transition(
        from: state,
        on: .transportFrame(
            sessionID: session.id,
            .data(Data(json.utf8))
        )
    )
}

private func eventPayload(_ data: Data) throws -> [String: Any] {
    let object = try JSONSerialization.jsonObject(with: data)
        as? [String: Any]
    return object?["event"] as? [String: Any] ?? [:]
}

@MainActor
struct LiveTransportTests {
    @Test func relayFramesAreParsedInsideTheMachine() {
        let session = relaySession()
        let audio = Data([0, 1, 2, 250, 255])
        let audioTransition = frameTransition(
            from: .listening(session),
            session: session,
            json: #"{"type":"audio","audio":"\#(audio.base64EncodedString())"}"#
        )
        guard case let .speaking(speaking) = audioTransition.state else {
            Issue.record("Expected a speaking state")
            return
        }
        #expect(speaking.hasAssistantAudioStarted)
        #expect(audioTransition.effect == .playAudio(audio))

        let userTransition = frameTransition(
            from: .listening(session),
            session: session,
            json: #"{"type":"transcript","role":"user","text":"Hello"}"#
        )
        guard case let .listening(withUser) = userTransition.state else {
            Issue.record("Expected a listening state")
            return
        }
        #expect(
            withUser.transcripts == [
                LiveConversationMachine.Transcript(
                    role: .user,
                    text: "Hello"
                ),
            ]
        )

        let assistantTransition = frameTransition(
            from: .listening(session),
            session: session,
            json: #"{"type":"transcript","role":"assistant","text":"Hi"}"#
        )
        guard case let .speaking(withAssistant) = assistantTransition.state else {
            Issue.record("Expected a speaking state")
            return
        }
        #expect(withAssistant.transcripts.last?.text == "Hi")
        #expect(!withAssistant.hasAssistantAudioStarted)
    }

    @Test func relayLifecycleAndErrorFramesDriveTheMachine() {
        let session = relaySession()
        let complete = frameTransition(
            from: .speaking(session),
            session: session,
            json: #"{"type":"turn_complete"}"#
        )
        #expect(complete.state == .listening(session))

        let ended = frameTransition(
            from: .listening(session),
            session: session,
            json: #"{"type":"session_ended","reason":"done"}"#
        )
        guard case let .ended(reason, _) = ended.state else {
            Issue.record("Expected an ended state")
            return
        }
        #expect(reason == "done")
        #expect(ended.effect == .endConversation)

        let failed = frameTransition(
            from: .listening(session),
            session: session,
            json: #"{"type":"error","error":{"code":"rate_limit_exceeded","message":"Too many requests","retryable":true}}"#
        )
        guard case let .reconnecting(reconnection, _) = failed.state else {
            Issue.record("Expected a reconnecting state")
            return
        }
        #expect(reconnection.reason == "Too many requests")
    }

    @Test func realtimeFramesAreParsedInsideTheMachine() {
        let session = realtimeSession()
        let audioTransition = frameTransition(
            from: .listening(session),
            session: session,
            json: #"{"type":"response.output_audio.delta","delta":"\#(Data([4, 5, 6]).base64EncodedString())"}"#
        )
        guard case let .speaking(speaking) = audioTransition.state else {
            Issue.record("Expected a speaking state")
            return
        }
        #expect(speaking.hasAssistantAudioStarted)
        #expect(audioTransition.effect == nil)

        let transcript = frameTransition(
            from: .listening(session),
            session: session,
            json: #"{"type":"conversation.item.input_audio_transcription.completed","transcript":"Hello"}"#
        )
        guard case let .listening(withTranscript) = transcript.state else {
            Issue.record("Expected a listening state")
            return
        }
        #expect(
            withTranscript.transcripts == [
                LiveConversationMachine.Transcript(
                    role: .user,
                    text: "Hello"
                ),
            ]
        )

        let speech = frameTransition(
            from: .speaking(session),
            session: session,
            json: #"{"type":"input_audio_buffer.speech_started"}"#
        )
        #expect(speech.effect == .flushAudio)

        let complete = frameTransition(
            from: .speaking(session),
            session: session,
            json: #"{"type":"response.done","response":{"status":"completed"}}"#
        )
        #expect(complete.state == .listening(session))

        let failure = frameTransition(
            from: .listening(session),
            session: session,
            json: #"{"type":"error","error":{"type":"rate_limit_exceeded","message":"Slow down"}}"#
        )
        guard case let .reconnecting(reconnection, _) = failure.state else {
            Issue.record("Expected a reconnecting state")
            return
        }
        #expect(reconnection.reason == "Slow down")
    }

    @Test func bedrockFramesAreParsedInsideTheMachine() {
        let session = bedrockSession()
        let audio = Data([1, 2, 3])
        let audioTransition = frameTransition(
            from: .listening(session),
            session: session,
            json: #"{"event":{"audioOutput":{"content":"\#(audio.base64EncodedString())"}}}"#
        )
        guard case let .speaking(speaking) = audioTransition.state else {
            Issue.record("Expected a speaking state")
            return
        }
        #expect(speaking.hasAssistantAudioStarted)
        #expect(audioTransition.effect == .playAudio(audio))

        let textTransition = frameTransition(
            from: .listening(session),
            session: session,
            json: #"{"event":{"textOutput":{"role":"ASSISTANT","content":"Hello"}}}"#
        )
        guard case let .speaking(withText) = textTransition.state else {
            Issue.record("Expected a speaking state")
            return
        }
        #expect(
            withText.transcripts == [
                LiveConversationMachine.Transcript(
                    role: .assistant,
                    text: "Hello",
                    isDelta: true
                ),
            ]
        )
        #expect(!withText.hasAssistantAudioStarted)

        let failure = frameTransition(
            from: .listening(session),
            session: session,
            json: #"{"throttlingException":{"message":"Too many requests"}}"#
        )
        guard case let .reconnecting(reconnection, _) = failure.state else {
            Issue.record("Expected a reconnecting state")
            return
        }
        #expect(reconnection.reason == "Too many requests")
    }

    @Test func bedrockPreambleStartsWithSystemContent() throws {
        let events = try AWSConnectionResource.preambleEvents(
            promptName: "prompt",
            audioContentName: "audio",
            systemContentName: "system",
            systemInstructions: "Be kind."
        )
        #expect(events.count == 6)

        let systemStart = try eventPayload(events[2])["contentStart"]
            as? [String: Any]
        #expect(systemStart?["role"] as? String == "SYSTEM")
        #expect(systemStart?["interactive"] as? Bool == false)
        #expect(systemStart?["type"] as? String == "TEXT")
        #expect(systemStart?["contentName"] as? String == "system")

        let systemText = try eventPayload(events[3])["textInput"]
            as? [String: Any]
        #expect(systemText?["content"] as? String == "Be kind.")
        #expect(systemText?["contentName"] as? String == "system")

        let systemEnd = try eventPayload(events[4])["contentEnd"]
            as? [String: Any]
        #expect(systemEnd?["contentName"] as? String == "system")

        let userAudioStart = try eventPayload(events[5])["contentStart"]
            as? [String: Any]
        #expect(userAudioStart?["role"] as? String == "USER")
        #expect(userAudioStart?["type"] as? String == "AUDIO")
        #expect(userAudioStart?["contentName"] as? String == "audio")
    }

    @Test func bedrockPreambleUsesDefaultSystemInstructions() throws {
        let events = try AWSConnectionResource.preambleEvents(
            promptName: "prompt",
            audioContentName: "audio",
            systemContentName: "system",
            systemInstructions: nil
        )
        let systemText = try eventPayload(events[3])["textInput"]
            as? [String: Any]
        let content = systemText?["content"] as? String
        #expect(content?.isEmpty == false)
        #expect(content?.contains("Agent P") == true)
    }
}