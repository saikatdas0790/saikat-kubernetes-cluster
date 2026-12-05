package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransitionTransportMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransition
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.UserTransitionResult

fun liveCounterActors(
    transport: TransportActors
): CounterMachine.Actors =
    CounterMachine.Actors(
        readCounter = {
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
        },
        incrementCounter = {
            when (
                val result = TransitionTransportMachine.perform(
                    TransitionTransportMachine.Request.User(
                        transition = UserTransition.CounterIncrement,
                        userId = "anonymous"
                    ),
                    transport
                )
            ) {
                is UserTransitionResult.CounterIncremented -> result.snapshot
                else -> throw AgentPleaseApiError(
                    statusCode = 200,
                    body = result.toString(),
                    message = "Unexpected counter increment response."
                )
            }
        },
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