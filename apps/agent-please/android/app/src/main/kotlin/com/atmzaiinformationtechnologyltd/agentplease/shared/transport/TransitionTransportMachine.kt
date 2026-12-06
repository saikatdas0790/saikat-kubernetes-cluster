package com.atmzaiinformationtechnologyltd.agentplease.shared.transport

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.infrastructure.Serializer
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.CounterIncrementRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.CounterIncrementRequestPayload
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.CounterIncrementedResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.CounterReadRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.CounterReadResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.ErrorResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LoginCompletedResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LoginOptionsIssuedResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LoginOptionsRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LoginSubmittedRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LoginSubmittedRequestPayload
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingCancelledRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingCancelledResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingClaimRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingClaimRequestPayload
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingClaimedResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingCompletedResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingRegistrationOptionsIssuedResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingRegistrationOptionsRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingRegistrationOptionsRequestPayload
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingRegistrationSubmittedRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingRegistrationSubmittedRequestPayload
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingStartedRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingStartedResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingStatusRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingStatusRequestPayload
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.PairingStatusResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RealtimeTicketIssuedResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RealtimeTicketRequestedRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationCompletedResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationOptionsIssuedResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationOptionsRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationSubmittedRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationSubmittedRequestPayload
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.SessionEndedRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.SessionEndedResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.UserTransitionRequest
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.UserTransitionResponse
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

class TransitionTransportMachine(
    private val request: Request,
    private val actors: Actors,
    private val scope: CoroutineScope,
    private val onResult: (Result) -> Unit
) {
    sealed interface State {
        data class Idle(val request: Request) : State
        data class Sending(val request: HttpRequest) : State
        data class Succeeded(val result: Result) : State
        data class Failed(val error: AgentPleaseApiError) : State
    }

    sealed interface Event {
        data object Start : Event
        data class ResponseReceived(val response: HttpResponse) : Event
    }

    sealed interface Effect {
        data class Send(val request: HttpRequest) : Effect
    }

    data class Transition(
        val state: State,
        val effect: Effect? = null
    )

    sealed interface Request {
        data class User(
            val transition: UserTransition,
            val userId: String
        ) : Request

        data class Pairing(
            val transition: PairingTransition,
            val pairingId: String
        ) : Request
    }

    sealed interface HttpRequest {
        data class User(
            val userId: String,
            val request: UserTransitionRequest
        ) : HttpRequest

        data class Pairing(
            val pairingId: String,
            val request: PairingClaimRequest
        ) : HttpRequest
    }

    sealed interface HttpResponse {
        data class UserSuccess(
            val response: UserTransitionResponse
        ) : HttpResponse

        data class PairingSuccess(
            val response: PairingClaimedResponse
        ) : HttpResponse

        data class HttpError(
            val statusCode: Int,
            val body: String?
        ) : HttpResponse

        data class EmptyBody(val statusCode: Int) : HttpResponse

        data class NetworkFailure(val message: String) : HttpResponse
    }

    sealed interface Result {
        data class User(
            val result: UserTransitionResult
        ) : Result

        data class Pairing(
            val result: PairingTransitionResult
        ) : Result

        data class Failure(
            val error: AgentPleaseApiError
        ) : Result
    }

    data class Actors(
        val send: suspend (HttpRequest) -> HttpResponse
    )

    var state: State = State.Idle(request)
        private set

    fun send(event: Event) {
        val transition = transition(state, event)
        state = transition.state
        transition.effect?.let(::run)
        when (val current = state) {
            is State.Succeeded -> onResult(current.result)
            is State.Failed ->
                onResult(Result.Failure(current.error))
            else -> Unit
        }
    }

    private fun run(effect: Effect) {
        scope.launch {
            when (effect) {
                is Effect.Send -> {
                    val response = try {
                        actors.send(effect.request)
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        HttpResponse.NetworkFailure(
                            error.message ?: error.toString()
                        )
                    }
                    send(Event.ResponseReceived(response))
                }
            }
        }
    }

    companion object {
        suspend fun perform(
            request: Request.User,
            actors: Actors
        ): UserTransitionResult {
            val result = coroutineScope {
                val deferred = CompletableDeferred<Result>()
                val machine = TransitionTransportMachine(
                    request = request,
                    actors = actors,
                    scope = this,
                    onResult = { deferred.complete(it) }
                )
                machine.send(Event.Start)
                deferred.await()
            }
            return when (result) {
                is Result.User -> result.result
                is Result.Failure -> throw result.error
                is Result.Pairing ->
                    throw AgentPleaseApiError(
                        statusCode = 200,
                        body = result.toString(),
                        message = "Unexpected user transition response."
                    )
            }
        }

        suspend fun perform(
            request: Request.Pairing,
            actors: Actors
        ): PairingTransitionResult {
            val result = coroutineScope {
                val deferred = CompletableDeferred<Result>()
                val machine = TransitionTransportMachine(
                    request = request,
                    actors = actors,
                    scope = this,
                    onResult = { deferred.complete(it) }
                )
                machine.send(Event.Start)
                deferred.await()
            }
            return when (result) {
                is Result.Pairing -> result.result
                is Result.Failure -> throw result.error
                is Result.User ->
                    throw AgentPleaseApiError(
                        statusCode = 200,
                        body = result.toString(),
                        message = "Unexpected pairing claim response."
                    )
            }
        }

        fun transition(from: State, on: Event): Transition =
            when (from) {
                is State.Idle -> when (on) {
                    Event.Start ->
                        when (val request = from.request) {
                            is Request.User -> {
                                val httpRequest = when (request.transition) {
                                    UserTransition.RegistrationOptionsRequested ->
                                        RegistrationOptionsRequest(
                                            type = RegistrationOptionsRequest
                                                .Type
                                                .registrationPeriodOptionsPeriodRequested,
                                            payload = emptyMap<String, Any>()
                                        )
                                    is UserTransition.RegistrationSubmitted ->
                                        RegistrationSubmittedRequest(
                                            type = RegistrationSubmittedRequest
                                                .Type
                                                .registrationPeriodSubmitted,
                                            payload =
                                                RegistrationSubmittedRequestPayload(
                                                    credential =
                                                        request.transition.credential
                                                )
                                        )
                                    UserTransition.LoginOptionsRequested ->
                                        LoginOptionsRequest(
                                            type = LoginOptionsRequest.Type
                                                .loginPeriodOptionsPeriodRequested,
                                            payload = emptyMap<String, Any>()
                                        )
                                    is UserTransition.LoginSubmitted ->
                                        LoginSubmittedRequest(
                                            type = LoginSubmittedRequest.Type
                                                .loginPeriodSubmitted,
                                            payload = LoginSubmittedRequestPayload(
                                                credential =
                                                    request.transition.credential
                                            )
                                        )
                                    UserTransition.CounterRead ->
                                        CounterReadRequest(
                                            type = CounterReadRequest.Type
                                                .counterPeriodRead,
                                            payload = emptyMap<String, Any>()
                                        )
                                    is UserTransition.CounterIncrement ->
                                        CounterIncrementRequest(
                                            type = CounterIncrementRequest
                                                .Type
                                                .counterPeriodIncrement,
                                            payload =
                                                CounterIncrementRequestPayload(
                                                    commandId =
                                                        java.util.UUID
                                                            .fromString(
                                                                request
                                                                    .transition
                                                                    .commandId
                                                            )
                                                )
                                        )
                                    UserTransition.RealtimeTicketRequested ->
                                        RealtimeTicketRequestedRequest(
                                            type =
                                                RealtimeTicketRequestedRequest
                                                    .Type
                                                    .realtimePeriodTicketPeriodRequested,
                                            payload = emptyMap<String, Any>()
                                        )
                                    UserTransition.SessionEnded ->
                                        SessionEndedRequest(
                                            type = SessionEndedRequest.Type
                                                .sessionPeriodEnded,
                                            payload = emptyMap<String, Any>()
                                        )
                                    UserTransition.PairingStarted ->
                                        PairingStartedRequest(
                                            type = PairingStartedRequest.Type
                                                .pairingPeriodStarted,
                                            payload = emptyMap<String, Any>()
                                        )
                                    is UserTransition.PairingStatusRequested ->
                                        PairingStatusRequest(
                                            type = PairingStatusRequest.Type
                                                .pairingPeriodStatusPeriodRequested,
                                            payload = PairingStatusRequestPayload(
                                                pairingId =
                                                    request.transition.pairingId
                                            )
                                        )
                                    is UserTransition.PairingCancelled ->
                                        PairingCancelledRequest(
                                            type = PairingCancelledRequest
                                                .Type
                                                .pairingPeriodCancelled,
                                            payload = PairingStatusRequestPayload(
                                                pairingId =
                                                    request.transition.pairingId
                                            )
                                        )
                                    is UserTransition
                                        .PairingRegistrationOptionsRequested ->
                                        PairingRegistrationOptionsRequest(
                                            type =
                                                PairingRegistrationOptionsRequest
                                                    .Type
                                                    .pairingPeriodRegistrationPeriodOptionsPeriodRequested,
                                            payload =
                                                PairingRegistrationOptionsRequestPayload(
                                                    pairingId =
                                                        request.transition
                                                            .claim.pairingId,
                                                    claimId =
                                                        request.transition
                                                            .claim.claimId,
                                                    claimSecret =
                                                        request.transition
                                                            .claim.claimSecret
                                                )
                                        )
                                    is UserTransition
                                        .PairingRegistrationSubmitted ->
                                        PairingRegistrationSubmittedRequest(
                                            type =
                                                PairingRegistrationSubmittedRequest
                                                    .Type
                                                    .pairingPeriodRegistrationPeriodSubmitted,
                                            payload =
                                                PairingRegistrationSubmittedRequestPayload(
                                                    credential =
                                                        request.transition
                                                            .credential,
                                                    pairingId =
                                                        request.transition
                                                            .claim.pairingId,
                                                    claimId =
                                                        request.transition
                                                            .claim.claimId,
                                                    claimSecret =
                                                        request.transition
                                                            .claim.claimSecret
                                                )
                                        )
                                }
                                Transition(
                                    State.Sending(
                                        HttpRequest.User(
                                            userId = request.userId,
                                            request = UserTransitionRequest(
                                                actualInstance = httpRequest
                                            )
                                        )
                                    ),
                                    Effect.Send(
                                        HttpRequest.User(
                                            userId = request.userId,
                                            request = UserTransitionRequest(
                                                actualInstance = httpRequest
                                            )
                                        )
                                    )
                                )
                            }
                            is Request.Pairing -> {
                                val httpRequest = when (request.transition) {
                                    is PairingTransition.Claim ->
                                        PairingClaimRequest(
                                            type = PairingClaimRequest.Type
                                                .pairingPeriodClaim,
                                            payload = PairingClaimRequestPayload(
                                                code = request.transition.code
                                            )
                                        )
                                }
                                Transition(
                                    State.Sending(
                                        HttpRequest.Pairing(
                                            pairingId = request.pairingId,
                                            request = httpRequest
                                        )
                                    ),
                                    Effect.Send(
                                        HttpRequest.Pairing(
                                            pairingId = request.pairingId,
                                            request = httpRequest
                                        )
                                    )
                                )
                            }
                        }
                    else -> Transition(from)
                }
                is State.Sending -> when (on) {
                    is Event.ResponseReceived ->
                        when (val response = on.response) {
                            is HttpResponse.UserSuccess ->
                                when (
                                    val actual = response.response.actualInstance
                                ) {
                                    is RegistrationOptionsIssuedResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .RegistrationOptionsIssued(
                                                            actual.payload.options
                                                        )
                                                )
                                            )
                                        )
                                    is RegistrationCompletedResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .RegistrationCompleted(
                                                            actual.payload.user
                                                        )
                                                )
                                            )
                                        )
                                    is LoginOptionsIssuedResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .LoginOptionsIssued(
                                                            actual.payload.options
                                                        )
                                                )
                                            )
                                        )
                                    is LoginCompletedResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .LoginCompleted(
                                                            actual.payload.user
                                                        )
                                                )
                                            )
                                        )
                                    is CounterReadResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .CounterRead(
                                                            CounterSnapshot(
                                                                user =
                                                                    actual.payload.user,
                                                                counter =
                                                                    actual.payload.counter,
                                                                version =
                                                                    actual.payload.version
                                                            )
                                                        )
                                                )
                                            )
                                        )
                                    is CounterIncrementedResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .CounterIncremented(
                                                            CounterSnapshot(
                                                                user =
                                                                    actual.payload.user,
                                                                counter =
                                                                    actual.payload.counter,
                                                                version =
                                                                    actual.payload.version
                                                            )
                                                        )
                                                )
                                            )
                                        )
                                    is RealtimeTicketIssuedResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .RealtimeTicketIssued(
                                                            ticket =
                                                                actual.payload.ticket,
                                                            userId =
                                                                actual.payload.userId,
                                                            expiresAt =
                                                                actual.payload
                                                                    .expiresAt
                                                                    .toDouble()
                                                        )
                                                )
                                            )
                                        )
                                    is SessionEndedResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .SessionEnded
                                                )
                                            )
                                        )
                                    is PairingStartedResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .PairingStarted(
                                                            StartedPairing(
                                                                code =
                                                                    actual.payload.code,
                                                                pairingId =
                                                                    actual.payload
                                                                        .pairingId,
                                                                expiresAt =
                                                                    actual.payload
                                                                        .expiresAt
                                                                        .toDouble()
                                                            )
                                                        )
                                                )
                                            )
                                        )
                                    is PairingStatusResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .PairingStatusReceived(
                                                            PairingStatus
                                                                .fromWireValue(
                                                                    actual.payload
                                                                        .status.value
                                                                )
                                                        )
                                                )
                                            )
                                        )
                                    is PairingCancelledResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .PairingCancelledReceived(
                                                            PairingStatus
                                                                .fromWireValue(
                                                                    actual.payload
                                                                        .status.value
                                                                )
                                                        )
                                                )
                                            )
                                        )
                                    is PairingRegistrationOptionsIssuedResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .PairingRegistrationOptionsIssued(
                                                            actual.payload.options
                                                        )
                                                )
                                            )
                                        )
                                    is PairingCompletedResponse ->
                                        Transition(
                                            State.Succeeded(
                                                Result.User(
                                                    UserTransitionResult
                                                        .PairingCompleted(
                                                            actual.payload.user
                                                        )
                                                )
                                            )
                                        )
                                    else ->
                                        Transition(
                                            State.Failed(
                                                AgentPleaseApiError(
                                                    statusCode = 200,
                                                    body = response.response
                                                        .toString(),
                                                    message =
                                                        "Unexpected user transition response."
                                                )
                                            )
                                        )
                                }
                            is HttpResponse.PairingSuccess -> {
                                val claim = response.response.payload
                                Transition(
                                    State.Succeeded(
                                        Result.Pairing(
                                            PairingTransitionResult.Claimed(
                                                PairingClaim(
                                                    userId = claim.userId,
                                                    pairingId = claim.pairingId,
                                                    claimId = claim.claimId,
                                                    claimSecret =
                                                        claim.claimSecret,
                                                    expiresAt =
                                                        claim.expiresAt
                                                            .toDouble()
                                                )
                                            )
                                        )
                                    )
                                )
                            }
                            is HttpResponse.HttpError -> {
                                val parsed = response.body?.let { raw ->
                                    runCatching {
                                        Serializer.gson.fromJson(
                                            raw,
                                            ErrorResponse::class.java
                                        )
                                    }.getOrNull()
                                }
                                Transition(
                                    State.Failed(
                                        AgentPleaseApiError(
                                            statusCode = response.statusCode,
                                            body = response.body,
                                            message =
                                                parsed?.payload?.error?.message
                                                    ?: "Request returned HTTP ${response.statusCode}"
                                        )
                                    )
                                )
                            }
                            is HttpResponse.EmptyBody ->
                                Transition(
                                    State.Failed(
                                        AgentPleaseApiError(
                                            statusCode = response.statusCode,
                                            body = null,
                                            message =
                                                "The server returned an empty response."
                                        )
                                    )
                                )
                            is HttpResponse.NetworkFailure ->
                                Transition(
                                    State.Failed(
                                        AgentPleaseApiError(
                                            statusCode = null,
                                            body = null,
                                            message = response.message
                                        )
                                    )
                                )
                        }
                    else -> Transition(from)
                }
                is State.Succeeded -> Transition(from)
                is State.Failed -> Transition(from)
            }
    }
}