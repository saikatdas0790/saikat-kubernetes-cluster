package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.CounterSnapshot
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser

data class AcknowledgedCounter(
    val user: PasskeyUser,
    val counter: Int,
    val version: Int
)

data class CounterProjection(
    val user: PasskeyUser,
    val acknowledgedCounter: Int,
    val version: Int,
    val pendingIncrements: Int
) {
    val counter: Int
        get() = acknowledgedCounter + pendingIncrements
}

data class CounterOutboxEntry(
    val commandId: String,
    val userId: String,
    val attempts: Int
)

object CounterPersistenceReducer {
    fun mergeSnapshot(
        current: AcknowledgedCounter?,
        snapshot: CounterSnapshot
    ): AcknowledgedCounter? =
        when {
            current == null || snapshot.version >= current.version ->
                AcknowledgedCounter(
                    user = snapshot.user,
                    counter = snapshot.counter,
                    version = snapshot.version
                )
            else -> null
        }
}