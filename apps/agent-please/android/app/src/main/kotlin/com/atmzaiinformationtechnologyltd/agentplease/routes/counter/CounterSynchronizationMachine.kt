package com.atmzaiinformationtechnologyltd.agentplease.routes.counter

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AgentPleaseApiError
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.CounterSnapshot
import kotlinx.coroutines.CancellationException

class CounterSynchronizationMachine(
    private val userId: String,
    private val actors: Actors
) {
    data class Actors(
        val readOutbox: suspend (userId: String) -> List<CounterOutboxEntry>,
        val incrementCounter: suspend (commandId: String) -> CounterSnapshot,
        val acknowledge: suspend (
            commandId: String,
            snapshot: CounterSnapshot
        ) -> Unit,
        val readCounter: suspend () -> CounterSnapshot,
        val applySnapshot: suspend (snapshot: CounterSnapshot) -> Unit,
        val recordRetry: suspend (commandId: String) -> Unit
    )

    sealed interface State {
        data object Idle : State
        data class ReadingOutbox(val readAttempt: Int) : State
        data class Incrementing(
            val entry: CounterOutboxEntry,
            val readAttempt: Int
        ) : State
        data class Acknowledging(
            val entry: CounterOutboxEntry,
            val snapshot: CounterSnapshot,
            val readAttempt: Int
        ) : State
        data class ReadingCounter(val readAttempt: Int) : State
        data class ApplyingSnapshot(
            val snapshot: CounterSnapshot,
            val readAttempt: Int
        ) : State
        data class CheckingOutbox(val readAttempt: Int) : State
        data class RecordingRetry(
            val entry: CounterOutboxEntry,
            val statusCode: Int?,
            val message: String,
            val readAttempt: Int
        ) : State
        data object Completed : State
        data class Failed(
            val commandId: String,
            val attempt: Int,
            val statusCode: Int?,
            val message: String,
            val readAttempt: Int
        ) : State
    }

    sealed interface Event {
        data class Start(val readAttempt: Int) : Event
        data class OutboxLoaded(
            val entries: List<CounterOutboxEntry>
        ) : Event
        data class OutboxFailed(val message: String) : Event
        data class IncrementSucceeded(
            val entry: CounterOutboxEntry,
            val snapshot: CounterSnapshot
        ) : Event
        data class IncrementFailed(
            val entry: CounterOutboxEntry,
            val statusCode: Int?,
            val message: String
        ) : Event
        data object Acknowledged : Event
        data class AcknowledgeFailed(
            val entry: CounterOutboxEntry,
            val message: String
        ) : Event
        data class CounterReadSucceeded(
            val snapshot: CounterSnapshot
        ) : Event
        data class CounterReadFailed(
            val statusCode: Int?,
            val message: String
        ) : Event
        data object SnapshotApplied : Event
        data class SnapshotApplyFailed(val message: String) : Event
        data object RetryRecorded : Event
        data class RetryRecordFailed(val message: String) : Event
    }

    sealed interface Effect {
        data object ReadOutbox : Effect
        data class Increment(val entry: CounterOutboxEntry) : Effect
        data class Acknowledge(
            val entry: CounterOutboxEntry,
            val snapshot: CounterSnapshot
        ) : Effect
        data object ReadCounter : Effect
        data class ApplySnapshot(val snapshot: CounterSnapshot) : Effect
        data class RecordRetry(val entry: CounterOutboxEntry) : Effect
    }

    data class Transition(
        val state: State,
        val effect: Effect? = null
    )

    sealed interface Outcome {
        data object Completed : Outcome
        data class Failed(
            val commandId: String,
            val attempt: Int,
            val statusCode: Int?,
            val message: String
        ) : Outcome
    }

    var state: State = State.Idle
        private set

    suspend fun synchronize(): Outcome {
        var transition = transition(
            State.Idle,
            Event.Start(startingReadAttempt())
        )
        while (true) {
            state = transition.state
            when (val current = state) {
                State.Completed -> return Outcome.Completed
                is State.Failed ->
                    return Outcome.Failed(
                        commandId = current.commandId,
                        attempt = current.attempt,
                        statusCode = current.statusCode,
                        message = current.message
                    )
                else -> {
                    val effect = transition.effect
                        ?: error(
                            "A synchronization effect is required in $current."
                        )
                    transition = transition(state, execute(effect))
                }
            }
        }
    }

    private fun startingReadAttempt(): Int =
        when (val current = state) {
            is State.Failed -> current.readAttempt
            else -> 0
        }

    private suspend fun execute(effect: Effect): Event =
        when (effect) {
            Effect.ReadOutbox ->
                try {
                    Event.OutboxLoaded(actors.readOutbox(userId))
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Throwable) {
                    Event.OutboxFailed(
                        error.message ?: error.toString()
                    )
                }
            is Effect.Increment ->
                try {
                    Event.IncrementSucceeded(
                        effect.entry,
                        actors.incrementCounter(effect.entry.commandId)
                    )
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Throwable) {
                    Event.IncrementFailed(
                        effect.entry,
                        (error as? AgentPleaseApiError)?.statusCode,
                        error.message ?: error.toString()
                    )
                }
            is Effect.Acknowledge ->
                try {
                    actors.acknowledge(
                        effect.entry.commandId,
                        effect.snapshot
                    )
                    Event.Acknowledged
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Throwable) {
                    Event.AcknowledgeFailed(
                        effect.entry,
                        error.message ?: error.toString()
                    )
                }
            Effect.ReadCounter ->
                try {
                    Event.CounterReadSucceeded(actors.readCounter())
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Throwable) {
                    Event.CounterReadFailed(
                        (error as? AgentPleaseApiError)?.statusCode,
                        error.message ?: error.toString()
                    )
                }
            is Effect.ApplySnapshot ->
                try {
                    actors.applySnapshot(effect.snapshot)
                    Event.SnapshotApplied
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Throwable) {
                    Event.SnapshotApplyFailed(
                        error.message ?: error.toString()
                    )
                }
            is Effect.RecordRetry ->
                try {
                    actors.recordRetry(effect.entry.commandId)
                    Event.RetryRecorded
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Throwable) {
                    Event.RetryRecordFailed(
                        error.message ?: error.toString()
                    )
                }
        }

    companion object {
        fun transition(from: State, on: Event): Transition =
            when (from) {
                State.Idle -> when (on) {
                    is Event.Start ->
                        Transition(
                            State.ReadingOutbox(on.readAttempt),
                            Effect.ReadOutbox
                        )
                    else -> Transition(from)
                }
                is State.ReadingOutbox -> when (on) {
                    is Event.OutboxLoaded ->
                        if (on.entries.isEmpty()) {
                            Transition(
                                State.ReadingCounter(from.readAttempt),
                                Effect.ReadCounter
                            )
                        } else {
                            Transition(
                                State.Incrementing(
                                    on.entries.first(),
                                    from.readAttempt
                                ),
                                Effect.Increment(on.entries.first())
                            )
                        }
                    is Event.OutboxFailed ->
                        Transition(
                            State.Failed(
                                commandId = "",
                                attempt = from.readAttempt,
                                statusCode = null,
                                message = on.message,
                                readAttempt = from.readAttempt
                            )
                        )
                    else -> Transition(from)
                }
                is State.Incrementing -> when (on) {
                    is Event.IncrementSucceeded ->
                        Transition(
                            State.Acknowledging(
                                on.entry,
                                on.snapshot,
                                from.readAttempt
                            ),
                            Effect.Acknowledge(on.entry, on.snapshot)
                        )
                    is Event.IncrementFailed ->
                        Transition(
                            State.RecordingRetry(
                                on.entry,
                                on.statusCode,
                                on.message,
                                from.readAttempt
                            ),
                            Effect.RecordRetry(on.entry)
                        )
                    else -> Transition(from)
                }
                is State.Acknowledging -> when (on) {
                    Event.Acknowledged ->
                        Transition(
                            State.ReadingOutbox(from.readAttempt),
                            Effect.ReadOutbox
                        )
                    is Event.AcknowledgeFailed ->
                        Transition(
                            State.Failed(
                                commandId = from.entry.commandId,
                                attempt = from.entry.attempts + 1,
                                statusCode = null,
                                message = on.message,
                                readAttempt = from.readAttempt
                            )
                        )
                    else -> Transition(from)
                }
                is State.ReadingCounter -> when (on) {
                    is Event.CounterReadSucceeded ->
                        Transition(
                            State.ApplyingSnapshot(
                                on.snapshot,
                                from.readAttempt
                            ),
                            Effect.ApplySnapshot(on.snapshot)
                        )
                    is Event.CounterReadFailed -> {
                        val nextAttempt = from.readAttempt + 1
                        Transition(
                            State.Failed(
                                commandId = "",
                                attempt = nextAttempt,
                                statusCode = on.statusCode,
                                message = on.message,
                                readAttempt = nextAttempt
                            )
                        )
                    }
                    else -> Transition(from)
                }
                is State.ApplyingSnapshot -> when (on) {
                    Event.SnapshotApplied ->
                        Transition(
                            State.CheckingOutbox(0),
                            Effect.ReadOutbox
                        )
                    is Event.SnapshotApplyFailed ->
                        Transition(
                            State.Failed(
                                commandId = "",
                                attempt = from.readAttempt,
                                statusCode = null,
                                message = on.message,
                                readAttempt = from.readAttempt
                            )
                        )
                    else -> Transition(from)
                }
                is State.CheckingOutbox -> when (on) {
                    is Event.OutboxLoaded ->
                        if (on.entries.isEmpty()) {
                            Transition(State.Completed)
                        } else {
                            Transition(
                                State.Incrementing(
                                    on.entries.first(),
                                    from.readAttempt
                                ),
                                Effect.Increment(on.entries.first())
                            )
                        }
                    is Event.OutboxFailed ->
                        Transition(
                            State.Failed(
                                commandId = "",
                                attempt = from.readAttempt,
                                statusCode = null,
                                message = on.message,
                                readAttempt = from.readAttempt
                            )
                        )
                    else -> Transition(from)
                }
                is State.RecordingRetry -> when (on) {
                    Event.RetryRecorded ->
                        Transition(
                            State.Failed(
                                commandId = from.entry.commandId,
                                attempt = from.entry.attempts + 1,
                                statusCode = from.statusCode,
                                message = from.message,
                                readAttempt = from.readAttempt
                            )
                        )
                    is Event.RetryRecordFailed ->
                        Transition(
                            State.Failed(
                                commandId = from.entry.commandId,
                                attempt = from.entry.attempts + 1,
                                statusCode = null,
                                message = on.message,
                                readAttempt = from.readAttempt
                            )
                        )
                    else -> Transition(from)
                }
                State.Completed, is State.Failed -> Transition(from)
            }
    }
}