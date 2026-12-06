package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.CounterSnapshot
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransitionTransportMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransition
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransitionResult

fun liveCounterActors(
    transport: TransportActors,
    store: RoomCounterLocalStoreActor,
    userId: String
): CounterMachine.Actors {
    val readCounter: suspend () -> CounterSnapshot = {
        when (
            val result = TransitionTransportMachine.perform(
                TransitionTransportMachine.Request.User(
                    transition = UserTransition.CounterRead,
                    userId = "anonymous"
                ),
                transport
            )
        ) {
            is UserTransitionResult.CounterRead -> result.snapshot
            else -> throw AgentPleaseApiError(
                statusCode = 200,
                body = result.toString(),
                message = "Unexpected counter read response."
            )
        }
    }
    val synchronizer = CounterSynchronizationMachine(
        userId = userId,
        actors = CounterSynchronizationMachine.Actors(
            readOutbox = store::outbox,
            incrementCounter = { commandId ->
                when (
                    val result = TransitionTransportMachine.perform(
                        TransitionTransportMachine.Request.User(
                            transition = UserTransition.CounterIncrement(
                                commandId = commandId
                            ),
                            userId = "anonymous"
                        ),
                        transport
                    )
                ) {
                    is UserTransitionResult.CounterIncremented ->
                        result.snapshot
                    else -> throw AgentPleaseApiError(
                        statusCode = 200,
                        body = result.toString(),
                        message = "Unexpected counter increment response."
                    )
                }
            },
            acknowledge = store::acknowledge,
            readCounter = readCounter,
            applySnapshot = store::applyRemoteSnapshot,
            recordRetry = store::recordRetry
        )
    )
    return CounterMachine.Actors(
        observeProjection = store::observeProjection,
        currentProjection = store::currentProjection,
        enqueueIncrement = store::enqueueIncrement,
        synchronize = synchronizer::synchronize,
        readCounter = readCounter,
        reconcileRejection = store::reconcileRejection,
        endSession = {
            val result = TransitionTransportMachine.perform(
                TransitionTransportMachine.Request.User(
                    transition = UserTransition.SessionEnded,
                    userId = "anonymous"
                ),
                transport
            )
            if (result !is UserTransitionResult.SessionEnded) {
                throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected session end response."
                )
            }
        }
    )
}