package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import androidx.room.withTransaction
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.CounterSnapshot
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

class CounterMachine(
    private val userId: String,
    initialState: State = State.Loading,
    private val actors: Actors,
    val realtime: RealtimeMachine,
    private val scope: CoroutineScope,
    private val commandIdProvider: () -> String = {
        UUID.randomUUID().toString()
    }
) {
    sealed interface State {
        data object Loading : State
        data class Ready(val projection: CounterProjection) : State
        data class SigningOut(val projection: CounterProjection) : State
        data class Failed(
            val projection: CounterProjection,
            val message: String
        ) : State
        data class LoadFailed(val message: String) : State
        data object SignedOut : State
    }

    sealed interface Event {
        data object Appeared : Event
        data class LocalProjectionChanged(
            val projection: CounterProjection?
        ) : Event
        data class StartCompleted(
            val hasLocalProjection: Boolean
        ) : Event
        data object IncrementRequested : Event
        data object IncrementEnqueued : Event
        data class SynchronizationFinished(
            val outcome: CounterSynchronizationMachine.Outcome
        ) : Event
        data object RetryElapsed : Event
        data class RejectionReconciled(val message: String) : Event
        data class RealtimeVersionReceived(val version: Int) : Event
        data object RealtimeCatchUpRequested : Event
        data class LocalOperationFailed(val message: String) : Event
        data object SignOutRequested : Event
        data object SignOutCompleted : Event
        data class SignOutFailed(val message: String) : Event
    }

    sealed interface Effect {
        data object Start : Effect
        data object Synchronize : Effect
        data object EnqueueIncrement : Effect
        data class ReconcileRejected(
            val commandId: String,
            val message: String
        ) : Effect
        data class ScheduleRetry(val attempt: Int) : Effect
        data object EndSession : Effect
        data object StopRealtime : Effect
    }

    data class Transition(
        val state: State,
        val effect: Effect? = null
    )

    data class Actors(
        val observeProjection: (String) -> Flow<CounterProjection?>,
        val currentProjection: suspend (String) -> CounterProjection?,
        val enqueueIncrement: suspend (String, String) -> Unit,
        val synchronize: suspend () -> CounterSynchronizationMachine.Outcome,
        val readCounter: suspend () -> CounterSnapshot,
        val reconcileRejection: suspend (
            commandId: String,
            authoritativeSnapshot: CounterSnapshot?
        ) -> Unit,
        val endSession: suspend () -> Unit
    )

    private val _state = MutableStateFlow(initialState)
    val state: StateFlow<State> = _state.asStateFlow()

    private var observationJob: Job? = null
    private var retryJob: Job? = null
    private var synchronizationInFlight = false
    private var synchronizationRequested = false

    init {
        realtime.onCounter = { _, version ->
            send(Event.RealtimeVersionReceived(version))
        }
        realtime.onCatchUp = {
            send(Event.RealtimeCatchUpRequested)
        }
    }

    fun send(event: Event) {
        val transition = transition(_state.value, event)
        _state.value = transition.state
        transition.effect?.let(::run)
    }

    private fun run(effect: Effect) {
        scope.launch {
            when (effect) {
                Effect.Start -> {
                    observationJob?.cancel()
                    retryJob?.cancel()
                    observationJob = scope.launch {
                        try {
                            actors.observeProjection(userId)
                                .collect { projection ->
                                    send(
                                        Event.LocalProjectionChanged(
                                            projection
                                        )
                                    )
                                }
                        } catch (error: CancellationException) {
                            throw error
                        } catch (error: Throwable) {
                            send(
                                Event.LocalOperationFailed(
                                    error.message ?: error.toString()
                                )
                            )
                        }
                    }
                    realtime.send(RealtimeMachine.Event.StartRequested)
                    val hasLocalProjection = try {
                        actors.currentProjection(userId) != null
                    } catch (error: CancellationException) {
                        throw error
                    } catch (_: Throwable) {
                        false
                    }
                    send(Event.StartCompleted(hasLocalProjection))
                }
                Effect.Synchronize -> {
                    val ownsSynchronization = synchronized(this) {
                        if (synchronizationInFlight) {
                            synchronizationRequested = true
                            false
                        } else {
                            synchronizationInFlight = true
                            true
                        }
                    }
                    if (!ownsSynchronization) return@launch
                    try {
                        while (true) {
                            val outcome = try {
                                actors.synchronize()
                            } catch (error: CancellationException) {
                                throw error
                            } catch (error: Throwable) {
                                send(
                                    Event.LocalOperationFailed(
                                        error.message ?: error.toString()
                                    )
                                )
                                null
                            }
                            if (outcome != null) {
                                if (outcome is
                                    CounterSynchronizationMachine.Outcome.Completed
                                ) {
                                    retryJob?.cancel()
                                }
                                send(Event.SynchronizationFinished(outcome))
                            }
                            val continueSynchronization =
                                synchronized(this) {
                                    if (synchronizationRequested) {
                                        synchronizationRequested = false
                                        true
                                    } else {
                                        synchronizationInFlight = false
                                        false
                                    }
                                }
                            if (!continueSynchronization) break
                        }
                    } catch (error: CancellationException) {
                        synchronized(this) {
                            synchronizationInFlight = false
                            synchronizationRequested = false
                        }
                        throw error
                    } catch (error: Throwable) {
                        synchronized(this) {
                            synchronizationInFlight = false
                            synchronizationRequested = false
                        }
                        send(
                            Event.LocalOperationFailed(
                                error.message ?: error.toString()
                            )
                        )
                    }
                }
                Effect.EnqueueIncrement -> {
                    val commandId = commandIdProvider()
                    try {
                        actors.enqueueIncrement(userId, commandId)
                        send(Event.IncrementEnqueued)
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.LocalOperationFailed(
                                error.message ?: error.toString()
                            )
                        )
                    }
                }
                is Effect.ReconcileRejected -> {
                    try {
                        val authoritativeSnapshot = try {
                            actors.readCounter()
                        } catch (error: CancellationException) {
                            throw error
                        } catch (_: Throwable) {
                            null
                        }
                        actors.reconcileRejection(
                            effect.commandId,
                            authoritativeSnapshot
                        )
                        send(Event.RejectionReconciled(effect.message))
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.LocalOperationFailed(
                                error.message ?: error.toString()
                            )
                        )
                    }
                }
                is Effect.ScheduleRetry -> {
                    retryJob?.cancel()
                    retryJob = scope.launch {
                        try {
                            val delaySeconds =
                                minOf(30, 1 shl minOf(effect.attempt, 5))
                            delay(delaySeconds * 1000L)
                            send(Event.RetryElapsed)
                        } catch (error: CancellationException) {
                            throw error
                        }
                    }
                }
                Effect.EndSession -> {
                    try {
                        actors.endSession()
                        send(Event.SignOutCompleted)
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Throwable) {
                        send(
                            Event.SignOutFailed(
                                error.message ?: error.toString()
                            )
                        )
                    }
                }
                Effect.StopRealtime ->
                    realtime.send(RealtimeMachine.Event.StopRequested)
            }
        }
    }

    companion object {
        fun transition(from: State, on: Event): Transition {
            if (on is Event.SynchronizationFinished &&
                from !is State.SignedOut
            ) {
                return when (val outcome = on.outcome) {
                    CounterSynchronizationMachine.Outcome.Completed ->
                        Transition(from)
                    is CounterSynchronizationMachine.Outcome.Failed -> {
                        val retryable =
                            outcome.statusCode == null ||
                                outcome.statusCode !in 400..499 ||
                                outcome.statusCode == 408 ||
                                outcome.statusCode == 429
                        if (retryable) {
                            val retryState = if (from is State.Loading) {
                                State.LoadFailed(outcome.message)
                            } else {
                                from
                            }
                            Transition(
                                retryState,
                                Effect.ScheduleRetry(outcome.attempt)
                            )
                        } else {
                            val rejectedState = when (from) {
                                is State.Ready ->
                                    State.Failed(
                                        from.projection,
                                        outcome.message
                                    )
                                is State.Failed ->
                                    State.Failed(
                                        from.projection,
                                        outcome.message
                                    )
                                is State.SigningOut ->
                                    State.Failed(
                                        from.projection,
                                        outcome.message
                                    )
                                is State.LoadFailed ->
                                    State.LoadFailed(outcome.message)
                                State.Loading ->
                                    State.LoadFailed(outcome.message)
                                State.SignedOut -> from
                            }
                            Transition(
                                rejectedState,
                                Effect.ReconcileRejected(
                                    outcome.commandId,
                                    outcome.message
                                )
                            )
                        }
                    }
                }
            }
            if (on is Event.RealtimeVersionReceived) {
                return when (from) {
                    is State.Ready ->
                        if (on.version > from.projection.version) {
                            Transition(from, Effect.Synchronize)
                        } else {
                            Transition(from)
                        }
                    is State.Failed ->
                        if (on.version > from.projection.version) {
                            Transition(from, Effect.Synchronize)
                        } else {
                            Transition(from)
                        }
                    is State.SigningOut ->
                        if (on.version > from.projection.version) {
                            Transition(from, Effect.Synchronize)
                        } else {
                            Transition(from)
                        }
                    State.Loading, is State.LoadFailed ->
                        Transition(from, Effect.Synchronize)
                    State.SignedOut -> Transition(from)
                }
            }
            if (on is Event.RetryElapsed) {
                return if (from is State.SignedOut) {
                    Transition(from)
                } else {
                    Transition(from, Effect.Synchronize)
                }
            }
            if (on is Event.RealtimeCatchUpRequested) {
                return if (from is State.SignedOut) {
                    Transition(from)
                } else {
                    Transition(from, Effect.Synchronize)
                }
            }
            if (on is Event.RejectionReconciled) {
                val nextState = when (from) {
                    is State.Ready ->
                        State.Failed(from.projection, on.message)
                    is State.Failed ->
                        State.Failed(from.projection, on.message)
                    is State.SigningOut ->
                        State.Failed(from.projection, on.message)
                    is State.LoadFailed -> State.LoadFailed(on.message)
                    State.Loading -> State.LoadFailed(on.message)
                    State.SignedOut -> State.SignedOut
                }
                return Transition(nextState)
            }
            if (on is Event.LocalOperationFailed) {
                val nextState = when (from) {
                    is State.Ready ->
                        State.Failed(from.projection, on.message)
                    is State.Failed ->
                        State.Failed(from.projection, on.message)
                    is State.SigningOut ->
                        State.Failed(from.projection, on.message)
                    is State.LoadFailed -> State.LoadFailed(on.message)
                    State.Loading -> State.LoadFailed(on.message)
                    State.SignedOut -> State.SignedOut
                }
                return Transition(nextState)
            }
            if (on is Event.IncrementEnqueued) {
                return if (from is State.SignedOut ||
                    from is State.SigningOut
                ) {
                    Transition(from)
                } else {
                    Transition(from, Effect.Synchronize)
                }
            }
            return when (from) {
                State.Loading -> when (on) {
                    Event.Appeared ->
                        Transition(State.Loading, Effect.Start)
                    is Event.LocalProjectionChanged ->
                        if (on.projection != null) {
                            Transition(
                                State.Ready(on.projection),
                                Effect.Synchronize
                            )
                        } else {
                            Transition(from)
                        }
                    is Event.StartCompleted ->
                        if (on.hasLocalProjection) {
                            Transition(from)
                        } else {
                            Transition(from, Effect.Synchronize)
                        }
                    else -> Transition(from)
                }
                is State.Ready -> when (on) {
                    Event.IncrementRequested ->
                        Transition(from, Effect.EnqueueIncrement)
                    Event.SignOutRequested ->
                        Transition(
                            State.SigningOut(from.projection),
                            Effect.EndSession
                        )
                    is Event.LocalProjectionChanged ->
                        if (on.projection != null) {
                            Transition(State.Ready(on.projection))
                        } else {
                            Transition(from)
                        }
                    else -> Transition(from)
                }
                is State.SigningOut -> when (on) {
                    Event.SignOutCompleted ->
                        Transition(State.SignedOut, Effect.StopRealtime)
                    is Event.SignOutFailed ->
                        Transition(
                            State.Failed(from.projection, on.message)
                        )
                    is Event.LocalProjectionChanged ->
                        if (on.projection != null) {
                            Transition(State.SigningOut(on.projection))
                        } else {
                            Transition(from)
                        }
                    else -> Transition(from)
                }
                is State.Failed -> when (on) {
                    Event.IncrementRequested ->
                        Transition(from, Effect.EnqueueIncrement)
                    Event.SignOutRequested ->
                        Transition(
                            State.SigningOut(from.projection),
                            Effect.EndSession
                        )
                    is Event.LocalProjectionChanged ->
                        if (on.projection != null) {
                            Transition(
                                State.Failed(on.projection, from.message)
                            )
                        } else {
                            Transition(from)
                        }
                    else -> Transition(from)
                }
                is State.LoadFailed -> when (on) {
                    Event.Appeared ->
                        Transition(State.Loading, Effect.Start)
                    is Event.LocalProjectionChanged ->
                        if (on.projection != null) {
                            Transition(
                                State.Ready(on.projection),
                                Effect.Synchronize
                            )
                        } else {
                            Transition(from)
                        }
                    else -> Transition(from)
                }
                State.SignedOut -> Transition(from)
            }
        }
    }
}

class RoomCounterLocalStoreActor(
    private val database: CounterDatabase
) {
    private val dao = database.counterDao()

    fun observeProjection(userId: String): Flow<CounterProjection?> =
        dao.observeProjection(userId).map { row -> row?.toProjection() }

    suspend fun currentProjection(userId: String): CounterProjection? =
        observeProjection(userId).first()

    suspend fun enqueueIncrement(userId: String, commandId: String) {
        val now = System.currentTimeMillis()
        database.withTransaction {
            dao.insertLocalMutation(
                CounterLocalMutationEntity(
                    commandId = commandId,
                    userId = userId,
                    createdAtEpochMillis = now
                )
            )
            dao.insertOutboxEntry(
                CounterOutboxEntity(
                    commandId = commandId,
                    userId = userId,
                    createdAtEpochMillis = now,
                    attempts = 0
                )
            )
        }
    }

    suspend fun outbox(userId: String): List<CounterOutboxEntry> =
        dao.outboxEntries(userId).map { entry ->
            CounterOutboxEntry(
                commandId = entry.commandId,
                userId = entry.userId,
                attempts = entry.attempts
            )
        }

    suspend fun acknowledge(
        commandId: String,
        snapshot: CounterSnapshot
    ) {
        database.withTransaction {
            val current = dao.acknowledgedCounter(snapshot.user.id)
                ?.toAcknowledgedCounter()
            CounterPersistenceReducer
                .mergeSnapshot(current, snapshot)
                ?.let { merged ->
                    dao.upsertAcknowledgedCounter(merged.toEntity())
                }
            dao.deleteLocalMutation(commandId)
            dao.deleteOutboxEntry(commandId)
        }
    }

    suspend fun applyRemoteSnapshot(snapshot: CounterSnapshot) {
        database.withTransaction {
            val current = dao.acknowledgedCounter(snapshot.user.id)
                ?.toAcknowledgedCounter()
            CounterPersistenceReducer
                .mergeSnapshot(current, snapshot)
                ?.let { merged ->
                    dao.upsertAcknowledgedCounter(merged.toEntity())
                }
        }
    }

    suspend fun recordRetry(commandId: String) {
        dao.incrementOutboxAttempts(commandId)
    }

    suspend fun reconcileRejection(
        commandId: String,
        authoritativeSnapshot: CounterSnapshot?
    ) {
        database.withTransaction {
            dao.deleteLocalMutation(commandId)
            dao.deleteOutboxEntry(commandId)
            if (authoritativeSnapshot != null) {
                val current =
                    dao.acknowledgedCounter(authoritativeSnapshot.user.id)
                        ?.toAcknowledgedCounter()
                CounterPersistenceReducer
                    .mergeSnapshot(current, authoritativeSnapshot)
                    ?.let { merged ->
                        dao.upsertAcknowledgedCounter(merged.toEntity())
                    }
            }
        }
    }
}

private fun CounterProjectionRow.toProjection(): CounterProjection =
    CounterProjection(
        user = PasskeyUser(
            id = userId,
            name = name,
            displayName = displayName
        ),
        acknowledgedCounter = counter,
        version = version,
        pendingIncrements = pendingIncrements
    )

private fun AcknowledgedCounterEntity.toAcknowledgedCounter():
    AcknowledgedCounter =
    AcknowledgedCounter(
        user = PasskeyUser(
            id = userId,
            name = name,
            displayName = displayName
        ),
        counter = counter,
        version = version
    )

private fun AcknowledgedCounter.toEntity(): AcknowledgedCounterEntity =
    AcknowledgedCounterEntity(
        userId = user.id,
        name = user.name,
        displayName = user.displayName,
        counter = counter,
        version = version
    )