package com.atmzaiinformationtechnologyltd.agentplease.routes.auth

import android.app.Activity
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AuthenticationCredential
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PairingTransition
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PairingTransitionResult
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.RegistrationCredential
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransitionTransportMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransition
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransitionResult
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.infrastructure.Serializer
import java.util.Base64

sealed class PasskeyCeremonyError(message: String) : Exception(message) {
    data object Cancelled :
        PasskeyCeremonyError("The passkey request was cancelled or timed out.")
    data object InvalidCredential :
        PasskeyCeremonyError("The passkey response was invalid.")
    data class Failed(val reason: String) : PasskeyCeremonyError(reason)
}

fun liveAuthActors(
    transport: TransportActors,
    activityProvider: () -> Activity
): AuthMachine.Actors =
    AuthMachine.Actors(
        checkSupport = {
            runCatching {
                CredentialManager.create(activityProvider())
                true
            }.getOrDefault(false)
        },
        requestLoginOptions = {
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition = UserTransition.LoginOptionsRequested,
                        userId = "anonymous"
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.LoginOptionsIssued -> result.options
                else -> throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected login options response."
                )
            }
        },
        authenticate = { options ->
            val activity = activityProvider()
            val request = GetCredentialRequest(
                credentialOptions = listOf(
                    GetPublicKeyCredentialOption(
                        requestJson = Serializer.gson.toJson(options)
                    )
                )
            )
            val response = try {
                CredentialManager.create(activity)
                    .getCredential(activity, request)
            } catch (_: GetCredentialCancellationException) {
                throw PasskeyCeremonyError.Cancelled
            } catch (_: NoCredentialException) {
                throw PasskeyCeremonyError.Failed(
                    "No passkey is available on this device."
                )
            } catch (error: GetCredentialException) {
                throw PasskeyCeremonyError.Failed(
                    error.message ?: "The passkey request failed."
                )
            }
            val credential = response.credential as? PublicKeyCredential
                ?: throw PasskeyCeremonyError.InvalidCredential
            runCatching {
                Serializer.gson.fromJson(
                    credential.authenticationResponseJson,
                    AuthenticationCredential::class.java
                )
            }.getOrElse { throw PasskeyCeremonyError.InvalidCredential }
        },
        verifyLogin = { credential ->
            val userHandle = credential.response.userHandle
                ?: throw IllegalArgumentException(
                    "The passkey did not identify a user."
                )
            val userId = String(
                Base64.getUrlDecoder().decode(userHandle),
                Charsets.UTF_8
            )
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition = UserTransition.LoginSubmitted(credential),
                        userId = userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.LoginCompleted -> result.user
                else -> throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected login completion response."
                )
            }
        },
        requestRegistrationOptions = { userId ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition = UserTransition.RegistrationOptionsRequested,
                        userId = userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.RegistrationOptionsIssued ->
                    result.options
                else ->
                    throw AgentPleaseApiError(
                        statusCode = 200,
                        body = result.toString(),
                        message = "Unexpected registration options response."
                    )
            }
        },
        createPasskey = { options ->
            val activity = activityProvider()
            val request = CreatePublicKeyCredentialRequest(
                requestJson = Serializer.gson.toJson(options)
            )
            val response = try {
                CredentialManager.create(activity)
                    .createCredential(activity, request)
            } catch (_: CreateCredentialCancellationException) {
                throw PasskeyCeremonyError.Cancelled
            } catch (error: CreateCredentialException) {
                throw PasskeyCeremonyError.Failed(
                    error.message ?: "The passkey could not be created."
                )
            }
            val registration = response as? CreatePublicKeyCredentialResponse
                ?: throw PasskeyCeremonyError.InvalidCredential
            runCatching {
                Serializer.gson.fromJson(
                    registration.registrationResponseJson,
                    RegistrationCredential::class.java
                )
            }.getOrElse { throw PasskeyCeremonyError.InvalidCredential }
        },
        submitRegistration = { userId, credential ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition = UserTransition.RegistrationSubmitted(
                            credential
                        ),
                        userId = userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.RegistrationCompleted -> result.user
                else ->
                    throw AgentPleaseApiError(
                        statusCode = 200,
                        body = result.toString(),
                        message = "Unexpected registration completion response."
                    )
            }
        },
        claimPairing = { code ->
            val pairingId = PairingCode(code).identifier
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.Pairing(
                        transition = PairingTransition.Claim(code),
                        pairingId = pairingId
                    ),
                    transport
                )
            ) {
                is PairingTransitionResult.Claimed -> result.claim
            }
        },
        requestPairingOptions = { claim ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition =
                            UserTransition.PairingRegistrationOptionsRequested(
                                claim
                            ),
                        userId = claim.userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.PairingRegistrationOptionsIssued ->
                    result.options
                else ->
                    throw AgentPleaseApiError(
                        statusCode = 200,
                        body = result.toString(),
                        message =
                            "Unexpected pairing registration options response."
                    )
            }
        },
        submitPairing = { claim, credential ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition =
                            UserTransition.PairingRegistrationSubmitted(
                                claim = claim,
                                credential = credential
                            ),
                        userId = claim.userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.PairingCompleted -> result.user
                else ->
                    throw AgentPleaseApiError(
                        statusCode = 200,
                        body = result.toString(),
                        message = "Unexpected pairing completion response."
                    )
            }
        }
    )