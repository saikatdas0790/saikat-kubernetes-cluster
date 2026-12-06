package com.atmzaiinformationtechnologyltd.agentplease.shared.transport

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.apis.DefaultApi
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.infrastructure.ApiClient
import kotlinx.coroutines.test.runTest
import okhttp3.CookieJar
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

class TransitionTransportMachineHttpTest {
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
                            TransitionTransportMachine.HttpResponse.HttpError(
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
                is TransitionTransportMachine.HttpRequest.Pairing -> {
                    val response = api.postPairingTransition(
                        request.pairingId,
                        request.request
                    )
                    when {
                        !response.isSuccessful ->
                            TransitionTransportMachine.HttpResponse.HttpError(
                                response.code(),
                                response.errorBody()?.string()
                            )
                        else ->
                            response.body()
                                ?.let(
                                    TransitionTransportMachine
                                        .HttpResponse::PairingSuccess
                                )
                                ?: TransitionTransportMachine
                                    .HttpResponse
                                    .EmptyBody(response.code())
                    }
                }
            }
        }
    }

    @Test
    fun counterReadSendsTheTransitionAndMapsTheResponse() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "type": "counter.read",
                      "payload": {
                        "user": {
                          "id": "user-id",
                          "name": "user-user-id",
                          "displayName": "Agent Please user"
                        },
                        "counter": 7,
                        "version": 7
                      }
                    }
                    """.trimIndent()
                )
        )

        val result = TransitionTransportMachine.perform(
            TransitionTransportMachine.Request.User(
                UserTransition.CounterRead,
                userId = "anonymous"
            ),
            actors()
        )

        assertEquals(
            UserTransitionResult.CounterRead(
                CounterSnapshot(
                    user = PasskeyUser(
                        id = "user-id",
                        name = "user-user-id",
                        displayName = "Agent Please user"
                    ),
                    counter = 7,
                    version = 7
                )
            ),
            result
        )
        val request = server.takeRequest()
        assertEquals("/user/anonymous/transition", request.path)
        assertEquals(
            "{\"type\":\"counter.read\",\"payload\":{}}",
            request.body.readUtf8()
        )
    }

    @Test
    fun counterIncrementSendsCommandIdAndMapsTheVersion() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "type": "counter.incremented",
                      "payload": {
                        "user": {
                          "id": "user-id",
                          "name": "user-user-id",
                          "displayName": "Agent Please user"
                        },
                        "counter": 8,
                        "version": 8
                      }
                    }
                    """.trimIndent()
                )
        )

        val result = TransitionTransportMachine.perform(
            TransitionTransportMachine.Request.User(
                UserTransition.CounterIncrement(
                    commandId = "123e4567-e89b-12d3-a456-426614174000"
                ),
                userId = "anonymous"
            ),
            actors()
        )

        assertEquals(
            UserTransitionResult.CounterIncremented(
                CounterSnapshot(
                    user = PasskeyUser(
                        id = "user-id",
                        name = "user-user-id",
                        displayName = "Agent Please user"
                    ),
                    counter = 8,
                    version = 8
                )
            ),
            result
        )
        val request = server.takeRequest()
        val expectedBody =
            "{\"type\":\"counter.increment\",\"payload\":{\"commandId\":\"123e4567-e89b-12d3-a456-426614174000\"}}"
        assertEquals(expectedBody, request.body.readUtf8())
    }

    @Test
    fun httpErrorPreservesStatusAndBody() = runTest {
        val body =
            """
            {
              "type": "error",
              "payload": {
                "error": {
                  "code": "invalid_request",
                  "message": "The pairing code is invalid.",
                  "retryable": false
                }
              }
            }
            """.trimIndent()
        server.enqueue(
            MockResponse()
                .setResponseCode(400)
                .setBody(body)
        )

        val error = try {
            TransitionTransportMachine.perform(
                TransitionTransportMachine.Request.User(
                    UserTransition.CounterRead,
                    userId = "anonymous"
                ),
                actors()
            )
            null
        } catch (error: AgentPleaseApiError) {
            error
        }

        assertEquals(400, error?.statusCode)
        assertEquals(body, error?.body)
        assertEquals("The pairing code is invalid.", error?.message)
    }
}