package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(tableName = "acknowledged_counter")
data class AcknowledgedCounterEntity(
    @PrimaryKey val userId: String,
    val name: String,
    val displayName: String,
    val counter: Int,
    val version: Int
)

@Entity(
    tableName = "counter_local_mutations",
    indices = [Index("userId")]
)
data class CounterLocalMutationEntity(
    @PrimaryKey val commandId: String,
    val userId: String,
    val createdAtEpochMillis: Long
)

@Entity(
    tableName = "counter_outbox",
    indices = [Index("userId")]
)
data class CounterOutboxEntity(
    @PrimaryKey val commandId: String,
    val userId: String,
    val createdAtEpochMillis: Long,
    val attempts: Int
)

data class CounterProjectionRow(
    val userId: String,
    val name: String,
    val displayName: String,
    val counter: Int,
    val version: Int,
    val pendingIncrements: Int
)