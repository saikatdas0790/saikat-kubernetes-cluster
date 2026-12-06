package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface CounterDao {
    @Query(
        """
        SELECT
            acknowledged.userId AS userId,
            acknowledged.name AS name,
            acknowledged.displayName AS displayName,
            acknowledged.counter AS counter,
            acknowledged.version AS version,
            (
                SELECT COUNT(*) FROM counter_local_mutations AS mutations
                WHERE mutations.userId = acknowledged.userId
            ) AS pendingIncrements
        FROM acknowledged_counter AS acknowledged
        WHERE acknowledged.userId = :userId
        """
    )
    fun observeProjection(userId: String): Flow<CounterProjectionRow?>

    @Query("SELECT * FROM acknowledged_counter WHERE userId = :userId")
    suspend fun acknowledgedCounter(userId: String): AcknowledgedCounterEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAcknowledgedCounter(entity: AcknowledgedCounterEntity)

    @Insert
    suspend fun insertLocalMutation(entity: CounterLocalMutationEntity)

    @Insert
    suspend fun insertOutboxEntry(entity: CounterOutboxEntity)

    @Query(
        """
        SELECT * FROM counter_outbox
        WHERE userId = :userId
        ORDER BY createdAtEpochMillis ASC, commandId ASC
        """
    )
    suspend fun outboxEntries(userId: String): List<CounterOutboxEntity>

    @Query(
        "UPDATE counter_outbox SET attempts = attempts + 1 WHERE commandId = :commandId"
    )
    suspend fun incrementOutboxAttempts(commandId: String)

    @Query("DELETE FROM counter_local_mutations WHERE commandId = :commandId")
    suspend fun deleteLocalMutation(commandId: String)

    @Query("DELETE FROM counter_outbox WHERE commandId = :commandId")
    suspend fun deleteOutboxEntry(commandId: String)
}