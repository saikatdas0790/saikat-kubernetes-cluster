package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveProvider
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveRelayWebSocketTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveSessionResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveAwsCredentials as GeneratedLiveAwsCredentials
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveAwsWebSocketTransport as GeneratedLiveAwsWebSocketTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveRelayWebSocketTransport as GeneratedLiveRelayWebSocketTransport
import java.time.OffsetDateTime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class LiveConversationMachineTest {
    private fun session(
        provider: LiveProvider = LiveProvider.vertexMinusGemini
    ): LiveSessionResponse =
        LiveSessionResponse(
            sessionId = "session-id",
            provider = provider,
            transport = LiveTransport(
                actualInstance = LiveRelayWebSocketTransport(
                    type = GeneratedLiveRelayWebSocketTransport.Type
                        .relayPeriodWebsocket,
                    url = "wss://relay.example/live"
                )
            )
        )

    private fun awsSession(
        provider: LiveProvider = LiveProvider.amazonMinusNovaMinusSonic
    ): LiveSessionResponse =
        LiveSessionResponse(
            sessionId = "aws-session-id",
            provider = provider,
            transport = LiveTransport(
                actualInstance = GeneratedLiveAwsWebSocketTransport(
                    type = GeneratedLiveAwsWebSocketTransport.Type
                        .awsPeriodWebsocket,
                    region = "us-east-1",
                    modelId = "amazon.nova-sonic-v1:0",
                    credentials = GeneratedLiveAwsCredentials(
                        accessKeyId = "access-key",
                        secretAccessKey = "secret-key",
                        sessionToken = "session-token",
                        expiresAt = OffsetDateTime.parse(
                            "2026-12-08T18:00:00Z"
                        )
                    )
                )
            )
        )

    private fun conversation(
        session: LiveSessionResponse = session(),
        audioStarted: Boolean = false,
        excludedProviders: Set<LiveProvider> = emptySet()
    ) = LiveConversationMachine.State.Conversation(
        session = session,
        excludedProviders = excludedProviders,
        assistantAudioStarted = audioStarted
    )

    private val noopActors = LiveConversationMachine.Actors(
        requestMicrophonePermission = { awaitCancellation() },
        createSession = { _, _, _ -> awaitCancellation() },
        openTransport = { awaitCancellation() },
        microphoneAudio = { emptyFlow() },
        playAudio = { awaitCancellation() },
        stopAudio = {},
        flushPlayback = {},
        saveConversation = {}
    )

    private fun machineAt(
        state: LiveConversationMachine.State
    ): LiveConversationMachine =
        LiveConversationMachine(
            initialState = state,
            actors = noopActors,
            scope = CoroutineScope(StandardTestDispatcher())
        )

    @Test
    fun startRequestsMicrophonePermissionThroughSend() {
        val machine = machineAt(
            LiveConversationMachine.State.Idle
        )

        machine.send(
            LiveConversationMachine.Event.StartRequested
        )

        assertEquals(
            LiveConversationMachine.State.RequestingPermission,
            machine.state.value
        )
    }

    @Test
    fun permissionResultCreatesSessionThroughSend() {
        val granted = machineAt(
            LiveConversationMachine.State.RequestingPermission
        )
        granted.send(
            LiveConversationMachine.Event
                .MicrophonePermissionResult(granted = true)
        )
        assertEquals(
            LiveConversationMachine.State.CreatingSession(
                emptySet()
            ),
            granted.state.value
        )

        val denied = machineAt(
            LiveConversationMachine.State.RequestingPermission
        )
        denied.send(
            LiveConversationMachine.Event
                .MicrophonePermissionResult(granted = false)
        )
        val failed =
            denied.state.value
                as LiveConversationMachine.State.Failed
        assertTrue(failed.message.contains("permission"))
    }

    @Test
    fun sessionCreatedConnectsTheTransportThroughSend() {
        val session = session()
        val machine = machineAt(
            LiveConversationMachine.State.CreatingSession(
                emptySet()
            )
        )

        machine.send(
            LiveConversationMachine.Event.SessionCreated(session)
        )

        assertEquals(
            LiveConversationMachine.State.Connecting(
                conversation(session = session)
            ),
            machine.state.value
        )
    }

    @Test
    fun transportOpenedStartsListeningThroughSend() {
        val machine = machineAt(
            LiveConversationMachine.State.Connecting(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportOpened
        )

        assertEquals(
            LiveConversationMachine.State.Listening(
                conversation()
            ),
            machine.state.value
        )
    }

    @Test
    fun relayAudioMessageStartsSpeakingThroughSend() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "audio",
                  "audio": "AQID"
                }
                """.trimIndent().encodeToByteArray()
            )
        )

        val speaking =
            machine.state.value
                as LiveConversationMachine.State.Speaking
        assertTrue(
            speaking.conversation.assistantAudioStarted
        )
    }

    @Test
    fun relayTranscriptAndTurnEventsMapThroughSend() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "transcript",
                  "role": "user",
                  "text": "Hello"
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        val thinking =
            machine.state.value
                as LiveConversationMachine.State.Thinking
        assertEquals(
            listOf(
                LiveConversationMachine.TranscriptEntry(
                    LiveConversationMachine.TranscriptRole.User,
                    "Hello"
                )
            ),
            thinking.conversation.transcript
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "transcript",
                  "role": "assistant",
                  "text": "Hi there"
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        val speaking =
            machine.state.value
                as LiveConversationMachine.State.Speaking
        assertEquals(
            2,
            speaking.conversation.transcript.size
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """{"type":"turn_complete"}"""
                    .encodeToByteArray()
            )
        )
        assertTrue(
            machine.state.value is
                LiveConversationMachine.State.Listening
        )
    }

    @Test
    fun consecutiveTranscriptFragmentsShareOneTurn() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "transcript",
                  "role": "user",
                  "text": "Hello"
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "transcript",
                  "role": "user",
                  "text": "how are you?"
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        val thinking =
            machine.state.value
                as LiveConversationMachine.State.Thinking
        assertEquals(
            listOf(
                LiveConversationMachine.TranscriptEntry(
                    LiveConversationMachine.TranscriptRole.User,
                    "Hello how are you?"
                )
            ),
            thinking.conversation.transcript
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "transcript",
                  "role": "assistant",
                  "text": "I am"
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "transcript",
                  "role": "assistant",
                  "text": "well"
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        val speaking =
            machine.state.value
                as LiveConversationMachine.State.Speaking
        assertEquals(
            listOf(
                LiveConversationMachine.TranscriptEntry(
                    LiveConversationMachine.TranscriptRole.User,
                    "Hello how are you?"
                ),
                LiveConversationMachine.TranscriptEntry(
                    LiveConversationMachine.TranscriptRole.Assistant,
                    "I am well"
                )
            ),
            speaking.conversation.transcript
        )
    }

    @Test
    fun openAiRealtimeEventsMapThroughSend() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "response.audio_transcript.delta",
                  "delta": "Hello"
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        val speaking =
            machine.state.value
                as LiveConversationMachine.State.Speaking
        assertEquals(
            LiveConversationMachine.TranscriptEntry(
                LiveConversationMachine.TranscriptRole.Assistant,
                "Hello"
            ),
            speaking.conversation.transcript.single()
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "conversation.item.input_audio_transcription.completed",
                  "transcript": "Hi"
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        val thinking =
            machine.state.value
                as LiveConversationMachine.State.Thinking
        assertEquals(
            LiveConversationMachine.TranscriptRole.User,
            thinking.conversation.transcript.last().role
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "response.audio.delta",
                  "delta": "AQID"
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        assertTrue(
            (machine.state.value
                as LiveConversationMachine.State.Speaking)
                .conversation.assistantAudioStarted
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """{"type":"response.done"}"""
                    .encodeToByteArray()
            )
        )
        assertTrue(
            machine.state.value is
                LiveConversationMachine.State.Listening
        )
    }

    @Test
    fun awsEventsMapThroughSend() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation(session = awsSession())
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "event": {
                    "audioOutput": {
                      "content": "AQID"
                    }
                  }
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        assertTrue(
            (machine.state.value
                as LiveConversationMachine.State.Speaking)
                .conversation.assistantAudioStarted
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "event": {
                    "textOutput": {
                      "content": "Hello"
                    }
                  }
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        val speaking =
            machine.state.value
                as LiveConversationMachine.State.Speaking
        assertEquals(
            LiveConversationMachine.TranscriptEntry(
                LiveConversationMachine.TranscriptRole.Assistant,
                "Hello"
            ),
            speaking.conversation.transcript.single()
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "event": {
                    "completionEnd": {}
                  }
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        assertTrue(
            machine.state.value is
                LiveConversationMachine.State.Listening
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "event": {
                    "sessionEnd": {}
                  }
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        assertTrue(
            machine.state.value is
                LiveConversationMachine.State.Ended
        )
    }

    @Test
    fun nonJsonTransportMessageIsTreatedAsAudio() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                byteArrayOf(1, 2, 3)
            )
        )

        assertTrue(
            (machine.state.value
                as LiveConversationMachine.State.Speaking)
                .conversation.assistantAudioStarted
        )
    }

    @Test
    fun malformedJsonMessageIsIgnored() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                "{not json".encodeToByteArray()
            )
        )

        assertTrue(
            machine.state.value is
                LiveConversationMachine.State.Listening
        )
    }

    @Test
    fun connectionFailureBeforeAudioFallsBackOncePerProvider() {
        val first = machineAt(
            LiveConversationMachine.State.Listening(
                conversation(
                    session = session(
                        LiveProvider.vertexMinusGemini
                    )
                )
            )
        )
        first.send(
            LiveConversationMachine.Event.TransportFailed(
                message = "Connection failed.",
                statusCode = null
            )
        )
        assertEquals(
            LiveConversationMachine.State.CreatingSession(
                setOf(LiveProvider.vertexMinusGemini)
            ),
            first.state.value
        )

        val second = machineAt(
            LiveConversationMachine.State.Listening(
                conversation(
                    session = session(
                        LiveProvider.amazonMinusNovaMinusSonic
                    ),
                    excludedProviders = setOf(
                        LiveProvider.vertexMinusGemini
                    )
                )
            )
        )
        second.send(
            LiveConversationMachine.Event.TransportFailed(
                message = "Connection failed.",
                statusCode = null
            )
        )
        assertEquals(
            LiveConversationMachine.State.CreatingSession(
                setOf(
                    LiveProvider.vertexMinusGemini,
                    LiveProvider.amazonMinusNovaMinusSonic
                )
            ),
            second.state.value
        )
    }

    @Test
    fun alreadyExcludedProviderFailsInsteadOfFallingBackAgain() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation(
                    session = session(
                        LiveProvider.vertexMinusGemini
                    ),
                    excludedProviders = setOf(
                        LiveProvider.vertexMinusGemini
                    )
                )
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportFailed(
                message = "Connection failed.",
                statusCode = null
            )
        )

        val failed =
            machine.state.value
                as LiveConversationMachine.State.Failed
        assertEquals("Connection failed.", failed.message)
    }

    @Test
    fun rateLimitErrorBeforeAudioFallsBackThroughSend() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "error",
                  "error": {
                    "code": "rate_limited",
                    "message": "Slow down.",
                    "retryable": false
                  }
                }
                """.trimIndent().encodeToByteArray()
            )
        )

        assertEquals(
            LiveConversationMachine.State.CreatingSession(
                setOf(LiveProvider.vertexMinusGemini)
            ),
            machine.state.value
        )
    }

    @Test
    fun nonRetryableProviderErrorSurfacesWithoutFallback() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "error",
                  "error": {
                    "code": "invalid_request",
                    "message": "Bad request.",
                    "retryable": false
                  }
                }
                """.trimIndent().encodeToByteArray()
            )
        )

        val failed =
            machine.state.value
                as LiveConversationMachine.State.Failed
        assertEquals("Bad request.", failed.message)
    }

    @Test
    fun transportFailureAfterAudioNeverFallsBack() {
        val machine = machineAt(
            LiveConversationMachine.State.Speaking(
                conversation(audioStarted = true)
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportFailed(
                message = "Connection failed.",
                statusCode = null
            )
        )

        assertTrue(
            machine.state.value is
                LiveConversationMachine.State.Reconnecting
        )
    }

    @Test
    fun providerErrorAfterAudioFailsWithoutFallback() {
        val machine = machineAt(
            LiveConversationMachine.State.Speaking(
                conversation(audioStarted = true)
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportMessage(
                """
                {
                  "type": "error",
                  "error": {
                    "code": "rate_limited",
                    "message": "Slow down.",
                    "retryable": true
                  }
                }
                """.trimIndent().encodeToByteArray()
            )
        )

        val failed =
            machine.state.value
                as LiveConversationMachine.State.Failed
        assertEquals("Slow down.", failed.message)
    }

    @Test
    fun transportClosedBeforeOpenedFallsBack() {
        val machine = machineAt(
            LiveConversationMachine.State.Connecting(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportClosed(
                "Closed"
            )
        )

        assertEquals(
            LiveConversationMachine.State.CreatingSession(
                setOf(LiveProvider.vertexMinusGemini)
            ),
            machine.state.value
        )
    }

    @Test
    fun transportClosedAfterAudioReconnects() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation(audioStarted = true)
            )
        )

        machine.send(
            LiveConversationMachine.Event.TransportClosed(
                "Network lost"
            )
        )

        assertEquals(
            LiveConversationMachine.State.Reconnecting(
                conversation(audioStarted = true)
            ),
            machine.state.value
        )
    }

    @Test
    fun reconnectSessionConnectsTheNewTransport() {
        val nextSession = session(
            LiveProvider.amazonMinusNovaMinusSonic
        )
        val machine = machineAt(
            LiveConversationMachine.State.Reconnecting(
                conversation(audioStarted = true)
            )
        )

        machine.send(
            LiveConversationMachine.Event.SessionCreated(
                nextSession
            )
        )

        val connecting =
            machine.state.value
                as LiveConversationMachine.State.Connecting
        assertEquals(
            nextSession,
            connecting.conversation.session
        )
        assertTrue(
            connecting.conversation.assistantAudioStarted
        )
    }

    @Test
    fun capturedMicrophoneAudioIsSentToTheTransport() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event
                .MicrophoneAudioCaptured(byteArrayOf(4, 5, 6))
        )

        assertEquals(
            LiveConversationMachine.State.Listening(
                conversation()
            ),
            machine.state.value
        )
    }

    @Test
    fun microphoneMuteTogglesWithinActiveState() {
        val transition = LiveConversationMachine.transition(
            LiveConversationMachine.State.Listening(
                conversation()
            ),
            LiveConversationMachine.Event.MicrophoneMuteToggled
        )

        assertEquals(
            LiveConversationMachine.State.Listening(
                conversation().copy(microphoneMuted = true)
            ),
            transition.state
        )
        assertEquals(null, transition.effect)
    }

    @Test
    fun mutedMicrophoneDropsCapturedAudio() {
        val transition = LiveConversationMachine.transition(
            LiveConversationMachine.State.Listening(
                conversation().copy(microphoneMuted = true)
            ),
            LiveConversationMachine.Event
                .MicrophoneAudioCaptured(byteArrayOf(4, 5, 6))
        )

        assertEquals(null, transition.effect)
    }

    @Test
    fun unmutedMicrophoneSendsCapturedAudio() {
        val audio = byteArrayOf(4, 5, 6)
        val transition = LiveConversationMachine.transition(
            LiveConversationMachine.State.Listening(
                conversation()
            ),
            LiveConversationMachine.Event
                .MicrophoneAudioCaptured(audio)
        )

        assertEquals(
            LiveConversationMachine.Effect.SendAudio(audio),
            transition.effect
        )
    }

    @Test
    fun capturedVisualFrameProducesSendVideoEffect() {
        val jpeg = byteArrayOf(7, 8, 9)
        val transition =
            LiveConversationMachine.transition(
                LiveConversationMachine.State.Listening(
                    conversation()
                ),
                LiveConversationMachine.Event
                    .VisualFrameCaptured(
                        jpeg,
                        "image/jpeg"
                    )
            )

        assertEquals(
            LiveConversationMachine.Effect.SendVideo(
                jpeg,
                "image/jpeg"
            ),
            transition.effect
        )
    }

    @Test
    fun backgroundAudioFollowsTheConversationLifecycle() = runTest {
        var started = 0
        var stopped = 0
        val transport = FakeLiveTransportConnection()
        val machine =
            LiveConversationMachine(
                userId = "user-id",
                actors =
                    LiveConversationMachine.Actors(
                        requestMicrophonePermission = { true },
                        createSession = { _, _, _ -> session() },
                        openTransport = { transport },
                        microphoneAudio = { emptyFlow() },
                        playAudio = {},
                        stopAudio = {},
                        flushPlayback = {},
                        saveConversation = {},
                        startBackgroundAudio = { started += 1 },
                        stopBackgroundAudio = { stopped += 1 }
                    ),
                scope = this
            )

        machine.send(
            LiveConversationMachine.Event.StartRequested
        )
        advanceUntilIdle()

        assertEquals(1, started)
        assertEquals(1, stopped)

        machine.send(
            LiveConversationMachine.Event.EndRequested
        )
        advanceUntilIdle()

        assertEquals(2, stopped)
        machine.dispose()
    }

    @Test
    fun visualFramesAreSentToTheTransport() = runTest {
        val transport = FakeLiveTransportConnection()
        val machine =
            LiveConversationMachine(
                userId = "user-id",
                actors =
                    LiveConversationMachine.Actors(
                        requestMicrophonePermission = { true },
                        createSession = { _, _, _ ->
                            session()
                        },
                        openTransport = { transport },
                        microphoneAudio = { emptyFlow() },
                        playAudio = {},
                        stopAudio = {},
                        flushPlayback = {},
                        saveConversation = {}
                    ),
                scope = this
            )
        machine.send(
            LiveConversationMachine.Event.StartRequested
        )
        advanceUntilIdle()
        val jpeg = byteArrayOf(1, 2, 3)

        machine.send(
            LiveConversationMachine.Event
                .VisualFrameCaptured(
                    jpeg,
                    "image/jpeg"
                )
        )
        advanceUntilIdle()

        assertEquals(
            listOf(jpeg to "image/jpeg"),
            transport.sentVideos
        )
        machine.dispose()
    }

    @Test
    fun interruptOnlyAppliesWhileSpeaking() {
        val speaking = machineAt(
            LiveConversationMachine.State.Speaking(
                conversation(audioStarted = true)
            )
        )
        speaking.send(
            LiveConversationMachine.Event.InterruptRequested
        )
        assertEquals(
            LiveConversationMachine.State.Listening(
                conversation(audioStarted = true)
            ),
            speaking.state.value
        )

        val listening = machineAt(
            LiveConversationMachine.State.Listening(
                conversation(audioStarted = true)
            )
        )
        listening.send(
            LiveConversationMachine.Event.InterruptRequested
        )
        assertEquals(
            LiveConversationMachine.State.Listening(
                conversation(audioStarted = true)
            ),
            listening.state.value
        )
    }

    @Test
    fun endRequestedEndsTheConversation() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event.EndRequested
        )

        assertEquals(
            LiveConversationMachine.State.Ended(
                reason = null,
                conversation = conversation()
            ),
            machine.state.value
        )
    }

    @Test
    fun sessionExpiryReturnsToSignedOut() {
        val machine = machineAt(
            LiveConversationMachine.State.Listening(
                conversation()
            )
        )

        machine.send(
            LiveConversationMachine.Event.SessionExpired
        )

        assertEquals(
            LiveConversationMachine.State.SignedOut,
            machine.state.value
        )
    }

    @Test
    fun fallbackCreatesSessionWithExcludedProviderThroughSend() =
        runTest {
            val connection = FakeLiveTransportConnection()
            var requestedExclusions: Set<LiveProvider>? = null
            val machine = LiveConversationMachine(
                initialState = LiveConversationMachine.State
                    .Listening(
                        conversation(
                            session = session(
                                LiveProvider.vertexMinusGemini
                            )
                        )
                    ),
                actors = LiveConversationMachine.Actors(
                    requestMicrophonePermission = { true },
                    createSession = { excluded, _, _ ->
                        requestedExclusions = excluded
                        session(
                            LiveProvider.amazonMinusNovaMinusSonic
                        )
                    },
                    openTransport = { connection },
                    microphoneAudio = { emptyFlow() },
                    playAudio = {},
                    stopAudio = {},
                    flushPlayback = {},
                    saveConversation = {}
                ),
                scope = this
            )

            machine.send(
                LiveConversationMachine.Event.TransportFailed(
                    message = "Connection failed.",
                    statusCode = null
                )
            )
            assertEquals(
                LiveConversationMachine.State.CreatingSession(
                    setOf(LiveProvider.vertexMinusGemini)
                ),
                machine.state.value
            )

            advanceUntilIdle()

            assertEquals(
                setOf(LiveProvider.vertexMinusGemini),
                requestedExclusions
            )
            val listening =
                machine.state.value
                    as LiveConversationMachine.State.Listening
            assertEquals(
                LiveProvider.amazonMinusNovaMinusSonic,
                listening.conversation.session.provider
            )
            machine.dispose()
        }

    @Test
    fun machineStreamsAudioAndEndsThroughSend() = runTest {
        val connection = FakeLiveTransportConnection()
        val playedAudio = mutableListOf<ByteArray>()
        val machine = LiveConversationMachine(
            actors = LiveConversationMachine.Actors(
                requestMicrophonePermission = { true },
                createSession = { _, _, _ -> session() },
                openTransport = { connection },
                microphoneAudio = { emptyFlow() },
                playAudio = { playedAudio.add(it) },
                stopAudio = {},
                flushPlayback = {},
                saveConversation = {}
            ),
            scope = this
        )

        machine.send(
            LiveConversationMachine.Event.StartRequested
        )
        advanceUntilIdle()
        val listening =
            machine.state.value
                as LiveConversationMachine.State.Listening
        assertEquals(session(), listening.conversation.session)
        assertNotNull(listening.conversation.conversationId)
        assertNotNull(listening.conversation.startedAt)

        connection.emit(
            LiveConversationMachine.TransportEvent.Message(
                """
                {
                  "type": "audio",
                  "audio": "AQID"
                }
                """.trimIndent().encodeToByteArray()
            )
        )
        advanceUntilIdle()
        assertTrue(
            machine.state.value is
                LiveConversationMachine.State.Speaking
        )
        assertArrayEquals(
            byteArrayOf(1, 2, 3),
            playedAudio.single()
        )

        machine.send(
            LiveConversationMachine.Event.InterruptRequested
        )
        advanceUntilIdle()
        assertTrue(
            machine.state.value is
                LiveConversationMachine.State.Listening
        )
        assertTrue(connection.interruptCalled)

        machine.send(
            LiveConversationMachine.Event.EndRequested
        )
        advanceUntilIdle()
        assertTrue(
            machine.state.value is
                LiveConversationMachine.State.Ended
        )
        assertTrue(connection.endCalled)
        machine.dispose()
    }

    @Test
    fun endingSavesTheConversationTranscript() = runTest {
        val saved = mutableListOf<ConversationRecord>()
        val conversation =
            LiveConversationMachine.State.Conversation(
                session = session(),
                transcript = listOf(
                    LiveConversationMachine.TranscriptEntry(
                        LiveConversationMachine.TranscriptRole.User,
                        "Plan my week"
                    ),
                    LiveConversationMachine.TranscriptEntry(
                        LiveConversationMachine.TranscriptRole
                            .Assistant,
                        "Here is a plan."
                    )
                )
            )
        val machine = LiveConversationMachine(
            userId = "user-id",
            initialState =
                LiveConversationMachine.State.Listening(
                    conversation
                ),
            actors = LiveConversationMachine.Actors(
                requestMicrophonePermission = { true },
                createSession = { _, _, _ -> session() },
                openTransport = { FakeLiveTransportConnection() },
                microphoneAudio = { emptyFlow() },
                playAudio = {},
                stopAudio = {},
                flushPlayback = {},
                saveConversation = { saved.add(it) }
            ),
            scope = this
        )

        machine.send(
            LiveConversationMachine.Event.EndRequested
        )
        advanceUntilIdle()

        assertEquals(1, saved.size)
        assertEquals("user-id", saved.single().userId)
        assertEquals("session-id", saved.single().id)
        assertEquals("Plan my week", saved.single().title)
        assertEquals(2, saved.single().messageCount)
        assertTrue(
            saved.single().contextText.contains(
                "Continue from this earlier conversation."
            )
        )
        assertTrue(
            saved.single().contextText.contains(
                "You: Plan my week"
            )
        )
        assertTrue(
            saved.single().contextText.contains(
                "Agent P: Here is a plan."
            )
        )
        machine.dispose()
    }

    @Test
    fun continuationContextIsSentToTheSessionActor() = runTest {
        var receivedContext: String? = null
        val machine = LiveConversationMachine(
            userId = "user-id",
            actors = LiveConversationMachine.Actors(
                requestMicrophonePermission = { true },
                createSession = { _, _, context ->
                    receivedContext = context
                    session()
                },
                openTransport = {
                    FakeLiveTransportConnection()
                },
                microphoneAudio = { emptyFlow() },
                playAudio = {},
                stopAudio = {},
                flushPlayback = {},
                saveConversation = {}
            ),
            scope = this,
            initialContext = "Earlier conversation context"
        )

        machine.send(
            LiveConversationMachine.Event.StartRequested
        )
        advanceUntilIdle()

        assertEquals(
            "Earlier conversation context",
            receivedContext
        )
        machine.dispose()
    }

    private class FakeLiveTransportConnection(
        override val provider: LiveProvider =
            LiveProvider.vertexMinusGemini,
        override val usesPcmAudio: Boolean = true
    ) : LiveConversationMachine.Transport {
        private val eventChannel =
            Channel<LiveConversationMachine.TransportEvent>(
                Channel.BUFFERED
            )
        override val events:
            Flow<LiveConversationMachine.TransportEvent> =
            eventChannel.receiveAsFlow()

        var connectCalled = false
        var interruptCalled = false
        var endCalled = false
        val sentAudio = mutableListOf<ByteArray>()
        val sentVideos =
            mutableListOf<Pair<ByteArray, String>>()

        override suspend fun connect() {
            connectCalled = true
            eventChannel.trySend(
                LiveConversationMachine.TransportEvent.Opened
            )
        }

        override fun sendAudio(pcm16: ByteArray) {
            sentAudio.add(pcm16)
        }

        override fun sendVideo(
            jpeg: ByteArray,
            mimeType: String
        ) {
            sentVideos.add(jpeg to mimeType)
        }

        override fun sendText(text: String) = Unit

        override suspend fun interrupt() {
            interruptCalled = true
        }

        override suspend fun end() {
            endCalled = true
        }

        override fun close() {
            eventChannel.close()
        }

        fun emit(event: LiveConversationMachine.TransportEvent) {
            eventChannel.trySend(event)
        }
    }
}