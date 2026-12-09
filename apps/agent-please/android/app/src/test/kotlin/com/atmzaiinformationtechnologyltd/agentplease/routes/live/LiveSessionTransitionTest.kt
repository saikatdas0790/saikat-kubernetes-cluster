package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveProvider
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveSessionRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransitionTransportMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransition
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransitionResult
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.apis.DefaultApi
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.infrastructure.ApiClient
import kotlinx.coroutines.test.runTest
import okhttp3.CookieJar
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class LiveSessionTransitionTest {
    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun actors(): TransitionTransportMachine.Actors {
        val api = ApiClient(
            baseUrl = server.url("/").toString(),
            okHttpClientBuilder = OkHttpClient.Builder()
                .cookieJar(CookieJar.NO_COOKIES)
        ).createService(DefaultApi::class.java)
        return TransitionTransportMachine.Actors { request ->
            when (request) {
                is TransitionTransportMachine.HttpRequest.User -> {
                    val response = api.postUserTransition(
                        request.userId,
                        request.request
                    )
                    when {
                        !response.isSuccessful ->
                            TransitionTransportMachine.HttpResponse
                                .HttpError(
                                    response.code(),
                                    response.errorBody()?.string()
                                )
                        else ->
                            response.body()
                                ?.let(
                                    TransitionTransportMachine
                                        .HttpResponse::UserSuccess
                                )
                                ?: TransitionTransportMachine
                                    .HttpResponse
                                    .EmptyBody(response.code())
                    }
                }
                is TransitionTransportMachine.HttpRequest.Pairing ->
                    TransitionTransportMachine.HttpResponse
                        .NetworkFailure(
                            "Pairing is not used in this test."
                        )
            }
        }
    }

    @Test
    fun liveSessionRequestedUsesTheUserTransitionEndpoint() =
        runTest {
            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setBody(
                        """
                        {
                          "type": "live.session.created",
                          "payload": {
                            "sessionId": "session-id",
                            "provider": "vertex-gemini",
                            "transport": {
                              "type": "relay.websocket",
                              "url": "wss://relay.example/live"
                            }
                          }
                        }
                        """.trimIndent()
                    )
            )

            val result = TransitionTransportMachine.perform(
                TransitionTransportMachine.Request.User(
                    userId = "anonymous",
                    transition =
                        UserTransition.LiveSessionRequested(
                            LiveSessionRequest(
                                sdpOffer = "v=0\r\n",
                                excludedProviders = listOf(
                                    LiveProvider.vertexMinusGemini
                                )
                            )
                        )
                ),
                actors()
            )

            val request = server.takeRequest()
            assertEquals(
                "/user/anonymous/transition",
                request.path
            )
            val body = request.body.readUtf8()
            assertTrue(
                body.contains("\"type\":\"live.session.requested\"")
            )
            assertTrue(body, body.contains("\"sdpOffer\""))
            assertTrue(
                body.contains(
                    "\"excludedProviders\":[\"vertex-gemini\"]"
                )
            )

            val created =
                result as UserTransitionResult.LiveSessionCreated
            assertEquals(
                "session-id",
                created.session.sessionId
            )
            assertEquals(
                LiveProvider.vertexMinusGemini,
                created.session.provider
            )
        }

    @Test
    fun liveSessionFailedSurfacesTheUpstreamError() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "type": "live.session.failed",
                      "payload": {
                        "error": {
                          "code": "rate_limited",
                          "message": "Slow down.",
                          "retryable": true
                        }
                      }
                    }
                    """.trimIndent()
                )
        )

        val error = try {
            TransitionTransportMachine.perform(
                TransitionTransportMachine.Request.User(
                    userId = "anonymous",
                    transition =
                        UserTransition.LiveSessionRequested(
                            LiveSessionRequest()
                        )
                ),
                actors()
            )
            null
        } catch (error: AgentPleaseApiError) {
            error
        }

        assertEquals("Slow down.", error?.message)
        assertEquals(200, error?.statusCode)
    }
}