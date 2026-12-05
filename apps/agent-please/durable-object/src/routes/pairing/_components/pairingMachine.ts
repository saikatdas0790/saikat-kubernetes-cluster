import { assign, emit, fromPromise, setup } from 'xstate';
import type {
  PairingCommand,
  PairingResult,
  WorkerEnvironment
} from '../../../lib/types.js';

const maximumPairingAttempts = 5;

type PairingContext = {
  storage: DurableObjectStorage;
  environment: WorkerEnvironment;
  activeCommand: PairingCommand | null;
  queuedCommands: PairingCommand[];
  result: PairingResult | null;
  completionSequence: number;
  lastCompletedCommandId: string | null;
  lastResult: PairingResult | null;
};

type PairingEmittedEvent =
  | { type: 'command.completed'; commandId: string; result: PairingResult }
  | { type: 'command.failed'; commandId: string; result: PairingResult };

type PairingRow = {
  code_hash: string;
  user_id: string;
  session_id: string;
  status: 'pending' | 'claimed' | 'consumed' | 'cancelled';
  attempts: number;
  created_at: number;
  expires_at: number;
  claimed_at: number | null;
  consumed_at: number | null;
};

function errorResult(
  code: string,
  message: string,
  retryable = false
): Extract<PairingResult, { ok: false }> {
  return { ok: false, error: { code, message, retryable } };
}

export const pairingMachine = setup({
  types: {
    context: {} as PairingContext,
    events: {} as PairingCommand,
    emitted: {} as PairingEmittedEvent,
    input: {} as {
      storage: DurableObjectStorage;
      environment: WorkerEnvironment;
    }
  },
  actions: {
    activateCommand: assign({
      activeCommand: ({ event }) => event as PairingCommand,
      result: () => null
    }),
    queueCommand: assign({
      queuedCommands: ({ context, event }) => [
        ...context.queuedCommands,
        event as PairingCommand
      ]
    }),
    dequeueCommand: assign({
      activeCommand: ({ context }) => context.queuedCommands[0] ?? null,
      queuedCommands: ({ context }) => context.queuedCommands.slice(1),
      result: () => null
    })
  },
  actors: {
    initializeStorage: fromPromise<void, { storage: DurableObjectStorage }>(
      async ({ input }) => {
        input.storage.transactionSync(() => {
          input.storage.sql.exec(`
            CREATE TABLE IF NOT EXISTS pairing_state (
              singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
              code_hash TEXT NOT NULL,
              user_id TEXT NOT NULL,
              session_id TEXT NOT NULL,
              status TEXT NOT NULL CHECK (status IN ('pending', 'claimed', 'consumed', 'cancelled')),
              attempts INTEGER NOT NULL CHECK (attempts BETWEEN 0 AND 100),
              created_at INTEGER NOT NULL,
              expires_at INTEGER NOT NULL,
              claimed_at INTEGER,
              consumed_at INTEGER
            ) STRICT
          `);
        });
      }
    ),
    processCommand: fromPromise<
      PairingResult,
      { storage: DurableObjectStorage; environment: WorkerEnvironment; command: PairingCommand }
    >(async ({ input }) => {
      const { storage, environment, command } = input;
      const row = storage.sql
        .exec<PairingRow>('SELECT * FROM pairing_state WHERE singleton = 1')
        .toArray()[0];

      if (command.type === 'pairing.publish') {
        if (row && row.code_hash !== command.codeHash) {
          return errorResult(
            'pairing_conflict',
            'This pairing code is already in use.'
          );
        }
        storage.transactionSync(() => {
          storage.sql.exec(
            `INSERT INTO pairing_state (
              singleton, code_hash, user_id, session_id, status, attempts,
              created_at, expires_at, claimed_at, consumed_at
            ) VALUES (1, ?, ?, ?, 'pending', 0, ?, ?, NULL, NULL)
            ON CONFLICT(singleton) DO UPDATE SET
              code_hash = excluded.code_hash,
              user_id = excluded.user_id,
              session_id = excluded.session_id,
              status = 'pending',
              attempts = 0,
              created_at = excluded.created_at,
              expires_at = excluded.expires_at,
              claimed_at = NULL,
              consumed_at = NULL`,
            command.codeHash,
            command.userId,
            command.sessionId,
            command.createdAt,
            command.expiresAt
          );
        });
        return { ok: true, kind: 'published' };
      }

      if (!row) {
        return errorResult('pairing_not_found', 'This pairing code is not valid.');
      }

      if (command.type === 'pairing.claim') {
        let codeDifference =
          row.code_hash.length === command.codeHash.length ? 0 : 1;
        for (let index = 0; index < row.code_hash.length; index += 1) {
          codeDifference |=
            row.code_hash.charCodeAt(index) ^ command.codeHash.charCodeAt(index);
        }
        if (codeDifference !== 0) {
          return errorResult('pairing_not_found', 'This pairing code is not valid.');
        }
        if (row.status !== 'pending') {
          return errorResult(
            'pairing_unavailable',
            'This pairing code is no longer available.'
          );
        }
        if (row.expires_at <= command.currentTime) {
          return errorResult('pairing_expired', 'This pairing code has expired.');
        }
        if (row.attempts >= maximumPairingAttempts) {
          return errorResult(
            'pairing_attempts_exhausted',
            'This pairing code has had too many attempts.'
          );
        }
        storage.transactionSync(() => {
          storage.sql.exec(
            'UPDATE pairing_state SET attempts = attempts + 1 WHERE singleton = 1'
          );
        });
        const claim = await environment.USER.getByName(row.user_id).transition({
          type: 'pairing.claim',
          commandId: command.commandId,
          userId: row.user_id,
          pairingId: command.pairingId,
          codeHash: command.codeHash,
          currentTime: command.currentTime
        });
        if (!claim.ok || claim.kind !== 'pairingClaim') {
          return claim.ok
            ? errorResult('pairing_claim_failed', 'The device could not be linked.')
            : claim;
        }
        storage.transactionSync(() => {
          storage.sql.exec(
            `UPDATE pairing_state
             SET status = 'claimed', claimed_at = ?
             WHERE singleton = 1`,
            command.currentTime
          );
        });
        return claim;
      }

      if (row.user_id !== command.userId) {
        return errorResult('pairing_not_found', 'This pairing code is not valid.');
      }

      if (command.type === 'pairing.cancel') {
        if (row.status === 'pending' || row.status === 'claimed') {
          storage.transactionSync(() => {
            storage.sql.exec(
              `UPDATE pairing_state SET status = 'cancelled' WHERE singleton = 1`
            );
          });
        }
        return { ok: true, kind: 'cancelled' };
      }

      if (command.type === 'pairing.consume') {
        if (row.status === 'claimed') {
          storage.transactionSync(() => {
            storage.sql.exec(
              `UPDATE pairing_state
               SET status = 'consumed', consumed_at = ?
               WHERE singleton = 1`,
              command.currentTime
            );
          });
        }
        return { ok: true, kind: 'consumed' };
      }

      return errorResult('pairing_invalid_command', 'The pairing command is invalid.');
    })
  }
}).createMachine({
  id: 'pairing',
  initial: 'initializing',
  context: ({ input }) => ({
    storage: input.storage,
    environment: input.environment,
    activeCommand: null,
    queuedCommands: [],
    result: null,
    completionSequence: 0,
    lastCompletedCommandId: null,
    lastResult: null
  }),
  states: {
    initializing: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'initializeStorage',
        input: ({ context }) => ({ storage: context.storage }),
        onDone: { target: 'dispatching' },
        onError: { target: 'initializationFailed' }
      }
    },
    dispatching: {
      always: [
        {
          guard: ({ context }) => context.queuedCommands.length === 0,
          target: 'idle',
          actions: assign({
            activeCommand: () => null,
            result: () => null
          })
        },
        {
          target: 'processing',
          actions: 'dequeueCommand'
        }
      ]
    },
    idle: {
      on: {
        'pairing.publish': { target: 'processing', actions: 'activateCommand' },
        'pairing.claim': { target: 'processing', actions: 'activateCommand' },
        'pairing.cancel': { target: 'processing', actions: 'activateCommand' },
        'pairing.consume': { target: 'processing', actions: 'activateCommand' }
      }
    },
    processing: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'processCommand',
        input: ({ context }) => {
          if (!context.activeCommand) {
            throw new Error('A pairing command is required.');
          }
          return {
            storage: context.storage,
            environment: context.environment,
            command: context.activeCommand
          };
        },
        onDone: [
          {
            guard: ({ event }) => event.output.ok,
            target: 'completed',
            actions: assign({ result: ({ event }) => event.output })
          },
          {
            target: 'failed',
            actions: assign({ result: ({ event }) => event.output })
          }
        ],
        onError: {
          target: 'failed',
          actions: assign({
            result: ({ event }) =>
              errorResult(
                'pairing_unavailable',
                event.error instanceof Error
                  ? event.error.message
                  : 'The pairing service is unavailable.',
                true
              )
          })
        }
      }
    },
    completed: {
      entry: [
        assign({
          completionSequence: ({ context }) => context.completionSequence + 1,
          lastCompletedCommandId: ({ context }) =>
            context.activeCommand?.commandId ?? null,
          lastResult: ({ context }) => context.result
        }),
        emit(({ context }) => ({
          type: 'command.completed',
          commandId: context.activeCommand?.commandId ?? '',
          result: context.result as PairingResult
        }))
      ],
      always: { target: 'dispatching' }
    },
    failed: {
      entry: [
        assign({
          completionSequence: ({ context }) => context.completionSequence + 1,
          lastCompletedCommandId: ({ context }) =>
            context.activeCommand?.commandId ?? null,
          lastResult: ({ context }) => context.result
        }),
        emit(({ context }) => ({
          type: 'command.failed',
          commandId: context.activeCommand?.commandId ?? '',
          result: context.result as PairingResult
        }))
      ],
      always: { target: 'dispatching' }
    },
    initializationFailed: {
      type: 'final'
    }
  }
});
