package com.atmzaiinformationtechnologyltd.agentplease.routes.counter.deviceenrollment

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransitionTransportMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransition
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransitionResult

fun liveDeviceEnrollmentActors(
    transport: TransportActors
): DeviceEnrollmentMachine.Actors =
    DeviceEnrollmentMachine.Actors(
        startPairing = { userId ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition = UserTransition.PairingStarted,
                        userId = userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.PairingStarted -> result.pairing
                else -> throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected pairing start response."
                )
            }
        },
        pairingStatus = { userId, pairingId ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition =
                            UserTransition.PairingStatusRequested(pairingId),
                        userId = userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.PairingStatusReceived -> result.status
                else -> throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected pairing status response."
                )
            }
        },
        cancelPairing = { userId, pairingId ->
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition =
                            UserTransition.PairingCancelled(pairingId),
                        userId = userId
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.PairingCancelledReceived ->
                    result.status
                else ->
                    throw AgentPleaseApiError(
                        statusCode = 200,
                        body = result.toString(),
                        message = "Unexpected pairing cancellation response."
                    )
            }
        }
    )