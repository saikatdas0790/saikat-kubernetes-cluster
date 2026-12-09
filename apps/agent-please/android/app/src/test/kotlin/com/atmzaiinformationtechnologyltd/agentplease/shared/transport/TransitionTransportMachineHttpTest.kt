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
    fun sessionReadSendsTheTransitionAndMapsTheResponse() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "type": "session.read",
                      "payload": {
                        "user": {
                          "id": "user-id",
                          "name": "user-user-id",
                          "displayName": "Agent Please user"
                        }
                      }
                    }
                    """.trimIndent()
                )
        )

        val result = TransitionTransportMachine.perform(
            TransitionTransportMachine.Request.User(
                UserTransition.SessionRead,
                userId = "anonymous"
            ),
            actors()
        )

        assertEquals(
            UserTransitionResult.SessionRead(
                PasskeyUser(
                    id = "user-id",
                    name = "user-user-id",
                    displayName = "Agent Please user"
                )
            ),
            result
        )
        val request = server.takeRequest()
        assertEquals("/user/anonymous/transition", request.path)
        assertEquals(
            "{\"type\":\"session.read\",\"payload\":{}}",
            request.body.readUtf8()
        )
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
                    UserTransition.SessionRead,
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