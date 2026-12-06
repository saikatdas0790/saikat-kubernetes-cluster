package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.CounterSnapshot
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CounterPersistenceReducerTest {
    private val user = PasskeyUser(
        id = "user-id",
        name = "user-user-id",
        displayName = "Agent Please user"
    )
    private val current = AcknowledgedCounter(
        user = user,
        counter = 7,
        version = 7
    )

    @Test
    fun projectionAddsPendingIncrementsToAcknowledgedCounter() {
        val projection = CounterProjection(
            user = user,
            acknowledgedCounter = 7,
            version = 7,
            pendingIncrements = 2
        )

        assertEquals(9, projection.counter)
    }

    @Test
    fun remoteSnapshotNeverRegressesTheVersion() {
        assertNull(
            CounterPersistenceReducer.mergeSnapshot(
                current = current,
                snapshot = CounterSnapshot(
                    user = user,
                    counter = 6,
                    version = 6
                )
            )
        )
        assertEquals(
            current.copy(
                user = user.copy(displayName = "Updated"),
                counter = 7,
                version = 7
            ),
            CounterPersistenceReducer.mergeSnapshot(
                current = current,
                snapshot = CounterSnapshot(
                    user = user.copy(displayName = "Updated"),
                    counter = 7,
                    version = 7
                )
            )
        )
    }

    @Test
    fun acknowledgingTheSameSnapshotTwiceIsIdempotent() {
        val snapshot = CounterSnapshot(
            user = user,
            counter = 8,
            version = 8
        )
        val first = CounterPersistenceReducer.mergeSnapshot(
            current = current,
            snapshot = snapshot
        )
        val second = CounterPersistenceReducer.mergeSnapshot(
            current = first,
            snapshot = snapshot
        )

        assertEquals(
            AcknowledgedCounter(user = user, counter = 8, version = 8),
            first
        )
        assertEquals(first, second)
    }

    @Test
    fun acknowledgementUsesTheServerCounterInsteadOfAddingLocally() {
        val acknowledged = CounterPersistenceReducer.mergeSnapshot(
            current = current,
            snapshot = CounterSnapshot(
                user = user,
                counter = 9,
                version = 9
            )
        )

        assertEquals(9, acknowledged?.counter)
        assertEquals(9, acknowledged?.version)
    }

    @Test
    fun acknowledgementNeverRegressesANewerRealtimeVersion() {
        val newer = current.copy(counter = 10, version = 10)

        assertNull(
            CounterPersistenceReducer.mergeSnapshot(
                current = newer,
                snapshot = CounterSnapshot(
                    user = user,
                    counter = 8,
                    version = 8
                )
            )
        )
    }
}