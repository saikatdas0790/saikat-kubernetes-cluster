package com.atmzaiinformationtechnologyltd.agentplease.shared.transport

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.CounterReadRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.CounterReadResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.CounterReadResponsePayload
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingClaimedResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingClaimedResponsePayload
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.UserTransitionRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.UserTransitionResponse
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TransitionTransportMachineTest {
    private val user = PasskeyUser(
        id = "user-id",
        name = "user-user-id",
        displayName = "Agent Please user"
    )

    @Test
    fun startBuildsTheUserRequestAndSendsIt() {
        val transition = TransitionTransportMachine.transition(
            TransitionTransportMachine.State.Idle(
                TransitionTransportMachine.Request.User(
                    UserTransition.CounterRead,
                    userId = "anonymous"
                )
            ),
            TransitionTransportMachine.Event.Start
        )

        val expectedRequest = UserTransitionRequest(
            actualInstance = CounterReadRequest(
                type = CounterReadRequest.Type.counterPeriodRead,
                payload = emptyMap<String, Any>()
            )
        )
        assertEquals(
            TransitionTransportMachine.State.Sending(
                TransitionTransportMachine.HttpRequest.User(
                    userId = "anonymous",
                    request = expectedRequest
                )
            ),
            transition.state
        )
        assertEquals(
            TransitionTransportMachine.Effect.Send(
                TransitionTransportMachine.HttpRequest.User(
                    userId = "anonymous",
                    request = expectedRequest
                )
            ),
            transition.effect
        )
    }

    @Test
    fun userResponseMapsToTheDomainResult() {
        val response = UserTransitionResponse(
            actualInstance = CounterReadResponse(
                type = CounterReadResponse.Type.counterPeriodRead,
                payload = CounterReadResponsePayload(
                    user = user,
                    counter = 7
                )
            )
        )

        val transition = TransitionTransportMachine.transition(
            TransitionTransportMachine.State.Sending(
                TransitionTransportMachine.HttpRequest.User(
                    userId = "anonymous",
                    request = UserTransitionRequest(
                        actualInstance = CounterReadRequest(
                            type = CounterReadRequest.Type.counterPeriodRead,
                            payload = emptyMap<String, Any>()
                        )
                    )
                )
            ),
            TransitionTransportMachine.Event.ResponseReceived(
                TransitionTransportMachine.HttpResponse.UserSuccess(response)
            )
        )

        assertEquals(
            TransitionTransportMachine.State.Succeeded(
                TransitionTransportMachine.Result.User(
                    UserTransitionResult.CounterRead(
                        CounterSnapshot(user = user, counter = 7)
                    )
                )
            ),
            transition.state
        )
    }

    @Test
    fun pairingResponseMapsToTheDomainResult() {
        val response = PairingClaimedResponse(
            type = PairingClaimedResponse.Type.pairingPeriodClaimed,
            payload = PairingClaimedResponsePayload(
                userId = "user-id",
                pairingId = "pairing-id",
                claimId = "claim-id",
                claimSecret = "claim-secret",
                expiresAt = java.math.BigDecimal.valueOf(1234)
            )
        )

        val transition = TransitionTransportMachine.transition(
            TransitionTransportMachine.State.Sending(
                TransitionTransportMachine.HttpRequest.Pairing(
                    pairingId = "pairing-id",
                    request = com.atmzaiinformationtechnologyltd
                        .agentplease.shared.transport.generated.models
                        .PairingClaimRequest(
                            type = com.atmzaiinformationtechnologyltd
                                .agentplease.shared.transport.generated.models
                                .PairingClaimRequest.Type.pairingPeriodClaim,
                            payload = com.atmzaiinformationtechnologyltd
                                .agentplease.shared.transport.generated.models
                                .PairingClaimRequestPayload(
                                    code = "alpha bravo"
                                )
                        )
                )
            ),
            TransitionTransportMachine.Event.ResponseReceived(
                TransitionTransportMachine.HttpResponse.PairingSuccess(
                    response
                )
            )
        )

        assertEquals(
            TransitionTransportMachine.State.Succeeded(
                TransitionTransportMachine.Result.Pairing(
                    PairingTransitionResult.Claimed(
                        PairingClaim(
                            userId = "user-id",
                            pairingId = "pairing-id",
                            claimId = "claim-id",
                            claimSecret = "claim-secret",
                            expiresAt = 1234.0
                        )
                    )
                )
            ),
            transition.state
        )
    }

    @Test
    fun httpErrorPreservesStatusAndBody() {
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

        val transition = TransitionTransportMachine.transition(
            TransitionTransportMachine.State.Sending(
                TransitionTransportMachine.HttpRequest.User(
                    userId = "anonymous",
                    request = UserTransitionRequest(
                        actualInstance = CounterReadRequest(
                            type = CounterReadRequest.Type.counterPeriodRead,
                            payload = emptyMap<String, Any>()
                        )
                    )
                )
            ),
            TransitionTransportMachine.Event.ResponseReceived(
                TransitionTransportMachine.HttpResponse.HttpError(
                    statusCode = 400,
                    body = body
                )
            )
        )

        val state = transition.state
        assertTrue(state is TransitionTransportMachine.State.Failed)
        val error = (state as TransitionTransportMachine.State.Failed).error
        assertEquals(400, error.statusCode)
        assertEquals(body, error.body)
        assertEquals("The pairing code is invalid.", error.message)
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun startRunsTheActorAndEmitsTheResult() = runTest {
        val results = mutableListOf<TransitionTransportMachine.Result>()
        val machine = TransitionTransportMachine(
            request = TransitionTransportMachine.Request.User(
                UserTransition.CounterRead,
                userId = "anonymous"
            ),
            actors = TransitionTransportMachine.Actors { request ->
                assertEquals(
                    TransitionTransportMachine.HttpRequest.User(
                        userId = "anonymous",
                        request = UserTransitionRequest(
                            actualInstance = CounterReadRequest(
                                type = CounterReadRequest.Type
                                    .counterPeriodRead,
                                payload = emptyMap<String, Any>()
                            )
                        )
                    ),
                    request
                )
                TransitionTransportMachine.HttpResponse.UserSuccess(
                    UserTransitionResponse(
                        actualInstance = CounterReadResponse(
                            type = CounterReadResponse.Type
                                .counterPeriodRead,
                            payload = CounterReadResponsePayload(
                                user = user,
                                counter = 7
                            )
                        )
                    )
                )
            },
            scope = this,
            onResult = { results.add(it) }
        )

        machine.send(TransitionTransportMachine.Event.Start)
        advanceUntilIdle()

        assertEquals(
            listOf(
                TransitionTransportMachine.Result.User(
                    UserTransitionResult.CounterRead(
                        CounterSnapshot(user = user, counter = 7)
                    )
                )
            ),
            results
        )
    }
}