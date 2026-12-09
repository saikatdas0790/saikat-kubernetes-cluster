package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import android.content.ContextWrapper
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveProvider
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveSessionResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransitionTransportMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveAwsCredentials as GeneratedLiveAwsCredentials
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveAwsWebSocketTransport as GeneratedLiveAwsWebSocketTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveRelayWebSocketTransport as GeneratedLiveRelayWebSocketTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveWebRtcTransport as GeneratedLiveWebRtcTransport
import java.time.OffsetDateTime
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class LiveTransportInliningTest {
    private val transportActors =
        TransitionTransportMachine.Actors {
            error("The transition API is not used in this test.")
        }

    private fun actors(
        scope: kotlinx.coroutines.CoroutineScope,
        awsInputObserver: ((ByteArray) -> Unit)? = null
    ): LiveConversationMachine.Actors =
        liveConversationActors(
            context = ContextWrapper(null),
            transport = transportActors,
            okHttpClient = OkHttpClient(),
            permissionGateway = MicrophonePermissionGateway(
                ContextWrapper(null)
            ),
            scope = scope,
            awsInputObserver = awsInputObserver
        )

    private fun relaySession() = LiveSessionResponse(
        sessionId = "relay-session",
        provider = LiveProvider.vertexMinusGemini,
        transport = LiveTransport(
            actualInstance = GeneratedLiveRelayWebSocketTransport(
                type = GeneratedLiveRelayWebSocketTransport.Type
                    .relayPeriodWebsocket,
                url = "wss://relay.example/live"
            )
        )
    )

    private fun awsSession(
        systemInstructions: String? = "You are a test assistant."
    ) = LiveSessionResponse(
        sessionId = "aws-session",
        provider = LiveProvider.amazonMinusNovaMinusSonic,
        transport = LiveTransport(
            actualInstance = GeneratedLiveAwsWebSocketTransport(
                type = GeneratedLiveAwsWebSocketTransport.Type
                    .awsPeriodWebsocket,
                region = "us-east-1",
                modelId = "amazon.nova-sonic-v1:0",
                systemInstructions = systemInstructions,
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

    private fun webRtcSession() = LiveSessionResponse(
        sessionId = "webrtc-session",
        provider = LiveProvider.azureMinusGptMinusLive,
        transport = LiveTransport(
            actualInstance = GeneratedLiveWebRtcTransport(
                type = GeneratedLiveWebRtcTransport.Type.webrtc,
                sdpAnswer = "v=0"
            )
        )
    )

    @Test
    fun relayTransportIsConstructedInline() = runTest {
        val transport = actors(this).openTransport(relaySession())

        assertEquals(
            LiveProvider.vertexMinusGemini,
            transport.provider
        )
        assertTrue(transport.usesPcmAudio)
        transport.close()
    }

    @Test
    fun awsTransportIsConstructedInline() = runTest {
        val transport = actors(this).openTransport(awsSession())

        assertEquals(
            LiveProvider.amazonMinusNovaMinusSonic,
            transport.provider
        )
        assertTrue(transport.usesPcmAudio)
        transport.close()
    }

    @Test
    fun awsSystemBlockPrecedesAudio() = runTest {
        val observed = mutableListOf<String>()
        val transport = actors(this) { bytes ->
            observed.add(bytes.decodeToString())
        }.openTransport(
            awsSession(
                systemInstructions = "You are a test assistant."
            )
        )

        transport.connect()
        transport.sendAudio(ByteArray(480))
        advanceUntilIdle()
        transport.close()

        val promptStartIndex = observed.indexOfFirst {
            it.contains("\"promptStart\"")
        }
        val systemStartIndex = observed.indexOfFirst {
            it.contains("\"role\": \"SYSTEM\"")
        }
        val systemTextIndex = observed.indexOfFirst {
            it.contains("\"textInput\"") &&
                it.contains("You are a test assistant.")
        }
        val audioIndex = observed.indexOfFirst {
            it.contains("\"audioInput\"")
        }
        assertTrue(promptStartIndex >= 0)
        assertTrue(systemStartIndex > promptStartIndex)
        assertTrue(systemTextIndex > systemStartIndex)
        assertTrue(audioIndex > systemTextIndex)
        assertTrue(
            observed[systemStartIndex]
                .contains("\"interactive\": false")
        )
    }

    @Test
    fun awsSystemBlockUsesDefaultInstructions() = runTest {
        val observed = mutableListOf<String>()
        val transport = actors(this) { bytes ->
            observed.add(bytes.decodeToString())
        }.openTransport(awsSession(systemInstructions = null))

        transport.connect()
        transport.sendAudio(ByteArray(480))
        advanceUntilIdle()
        transport.close()

        assertTrue(
            observed.any {
                it.contains("\"textInput\"") &&
                    it.contains("You are a helpful assistant.")
            }
        )
    }

    @Test
    fun webRtcTransportRequiresThePreparedOffer() = runTest {
        try {
            val transport =
                actors(this).openTransport(webRtcSession())
            transport.close()
            fail("Expected the missing SDP offer to fail.")
        } catch (error: IllegalStateException) {
            assertTrue(
                error.message.orEmpty().contains("SDP offer")
            )
        }
    }
}