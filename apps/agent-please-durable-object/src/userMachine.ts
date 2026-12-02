import { verifyRegistrationResponse } from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { assign, emit, fromPromise, setup } from 'xstate';
import type {
  PasskeyUser,
  RegistrationCommand,
  RegistrationResult,
  VerifiedRegistration
} from './types.js';

type UserContext = {
  storage: DurableObjectStorage;
  activeCommand: RegistrationCommand | null;
  queuedCommands: RegistrationCommand[];
  verification: VerifiedRegistration | null;
  result: RegistrationResult | null;
  completionSequence: number;
  lastCompletedCommandId: string | null;
  lastResult: RegistrationResult | null;
};

type UserEvent = { type: 'registration.requested'; command: RegistrationCommand };

type UserEmittedEvent =
  | {
      type: 'registration.completed';
      commandId: string;
      result: Extract<RegistrationResult, { ok: true }>;
    }
  | {
      type: 'registration.failed';
      commandId: string;
      result: Extract<RegistrationResult, { ok: false }>;
    };

type VerifyRegistrationInput = {
  command: RegistrationCommand;
};

type PersistRegistrationInput = {
  storage: DurableObjectStorage;
  command: RegistrationCommand;
  verification: VerifiedRegistration;
};

export const userMachine = setup({
  types: {
    context: {} as UserContext,
    events: {} as UserEvent,
    emitted: {} as UserEmittedEvent,
    input: {} as { storage: DurableObjectStorage }
  },
  actors: {
    initializeStorage: fromPromise<void, { storage: DurableObjectStorage }>(
      async ({ input }) => {
        input.storage.transactionSync(() => {
          const { sql } = input.storage;
          sql.exec(`
            CREATE TABLE IF NOT EXISTS user_profile (
              singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
              id TEXT NOT NULL UNIQUE,
              webauthn_user_id TEXT NOT NULL UNIQUE,
              name TEXT NOT NULL,
              display_name TEXT NOT NULL,
              created_at INTEGER NOT NULL
            ) STRICT
          `);
          sql.exec(`
            CREATE TABLE IF NOT EXISTS passkeys (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES user_profile(id) ON DELETE CASCADE,
              public_key BLOB NOT NULL,
              counter INTEGER NOT NULL CHECK (counter BETWEEN 0 AND 4294967295),
              transports TEXT NOT NULL,
              device_type TEXT NOT NULL,
              backed_up INTEGER NOT NULL CHECK (backed_up IN (0, 1)),
              created_at INTEGER NOT NULL
            ) STRICT
          `);
          sql.exec(`
            CREATE TABLE IF NOT EXISTS counters (
              user_id TEXT PRIMARY KEY REFERENCES user_profile(id) ON DELETE CASCADE,
              value INTEGER NOT NULL CHECK (value BETWEEN 0 AND 9007199254740991)
            ) STRICT
          `);
          sql.exec(`
            CREATE TABLE IF NOT EXISTS processed_commands (
              command_id TEXT PRIMARY KEY,
              command_type TEXT NOT NULL,
              result_json TEXT NOT NULL,
              created_at INTEGER NOT NULL
            ) STRICT
          `);
        });
      }
    ),
    verifyRegistration: fromPromise<VerifiedRegistration, VerifyRegistrationInput>(
      async ({ input }) => {
        const verification = await verifyRegistrationResponse({
          response: input.command.credential,
          expectedChallenge: input.command.challenge,
          expectedOrigin: input.command.expectedOrigin,
          expectedRPID: input.command.expectedRpId,
          requireUserVerification: true
        });
        if (!verification.verified || !verification.registrationInfo) {
          throw new Error('The authenticator response could not be verified.');
        }
        const { credential, credentialDeviceType, credentialBackedUp } =
          verification.registrationInfo;
        return {
          credentialId: credential.id,
          publicKey: credential.publicKey,
          counter: credential.counter,
          transports: credential.transports ?? [],
          deviceType: credentialDeviceType,
          backedUp: credentialBackedUp
        };
      }
    ),
    persistRegistration: fromPromise<RegistrationResult, PersistRegistrationInput>(
      async ({ input }) =>
        input.storage.transactionSync(() => {
          const { sql } = input.storage;
          const existingCommand = sql
            .exec<{ result_json: string }>(
              'SELECT result_json FROM processed_commands WHERE command_id = ?',
              input.command.commandId
            )
            .toArray()[0];
          if (existingCommand) {
            return JSON.parse(existingCommand.result_json) as RegistrationResult;
          }

          const existingUser = sql
            .exec<{ id: string }>('SELECT id FROM user_profile WHERE singleton = 1')
            .toArray()[0];
          if (existingUser) {
            return {
              ok: false,
              error: {
                code: 'user_already_exists',
                message: 'This user has already completed registration.',
                retryable: false
              }
            };
          }

          const user: PasskeyUser = {
            id: input.command.userId,
            name: input.command.userName,
            displayName: input.command.displayName
          };
          const createdAt = Date.now();
          const publicKeyBuffer = input.verification.publicKey.slice().buffer;
          const webauthnUserId = isoBase64URL.fromBuffer(
            new TextEncoder().encode(user.id)
          );
          sql.exec(
            'INSERT INTO user_profile (singleton, id, webauthn_user_id, name, display_name, created_at) VALUES (1, ?, ?, ?, ?, ?)',
            user.id,
            webauthnUserId,
            user.name,
            user.displayName,
            createdAt
          );
          sql.exec(
            'INSERT INTO passkeys (id, user_id, public_key, counter, transports, device_type, backed_up, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            input.verification.credentialId,
            user.id,
            publicKeyBuffer,
            input.verification.counter,
            JSON.stringify(input.verification.transports),
            input.verification.deviceType,
            input.verification.backedUp ? 1 : 0,
            createdAt
          );
          sql.exec('INSERT INTO counters (user_id, value) VALUES (?, 0)', user.id);
          const result: RegistrationResult = { ok: true, user };
          sql.exec(
            'INSERT INTO processed_commands (command_id, command_type, result_json, created_at) VALUES (?, ?, ?, ?)',
            input.command.commandId,
            'registration.verify',
            JSON.stringify(result),
            createdAt
          );
          return result;
        })
    )
  }
}).createMachine({
  id: 'user',
  initial: 'initializing',
  context: ({ input }) => ({
    storage: input.storage,
    activeCommand: null,
    queuedCommands: [],
    verification: null,
    result: null,
    completionSequence: 0,
    lastCompletedCommandId: null,
    lastResult: null
  }),
  states: {
    initializing: {
      on: {
        'registration.requested': {
          actions: assign({
            queuedCommands: ({ context, event }) => [
              ...context.queuedCommands,
              event.command
            ]
          })
        }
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
          guard: ({ context }) => context.queuedCommands.length > 0,
          target: 'verifyingRegistration',
          actions: assign({
            activeCommand: ({ context }) => context.queuedCommands[0],
            queuedCommands: ({ context }) => context.queuedCommands.slice(1),
            verification: () => null,
            result: () => null
          })
        },
        {
          target: 'idle',
          actions: assign({
            activeCommand: () => null,
            verification: () => null,
            result: () => null
          })
        }
      ]
    },
    initializationFailed: {
      type: 'final'
    },
    idle: {
      on: {
        'registration.requested': {
          target: 'verifyingRegistration',
          actions: assign({
            activeCommand: ({ event }) => event.command,
            verification: () => null,
            result: () => null
          })
        }
      }
    },
    verifyingRegistration: {
      on: {
        'registration.requested': {
          actions: assign({
            queuedCommands: ({ context, event }) => [
              ...context.queuedCommands,
              event.command
            ]
          })
        }
      },
      invoke: {
        src: 'verifyRegistration',
        input: ({ context }) => {
          if (!context.activeCommand) {
            throw new Error('An active registration command is required.');
          }
          return { command: context.activeCommand };
        },
        onDone: {
          target: 'persistingRegistration',
          actions: assign({ verification: ({ event }) => event.output })
        },
        onError: {
          target: 'failed',
          actions: assign({
            result: ({ event }) => ({
              ok: false,
              error: {
                code: 'registration_verification_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'Registration verification failed.',
                retryable: false
              }
            })
          })
        }
      }
    },
    persistingRegistration: {
      on: {
        'registration.requested': {
          actions: assign({
            queuedCommands: ({ context, event }) => [
              ...context.queuedCommands,
              event.command
            ]
          })
        }
      },
      invoke: {
        src: 'persistRegistration',
        input: ({ context }) => {
          if (!context.activeCommand || !context.verification) {
            throw new Error('Verified registration data is required.');
          }
          return {
            storage: context.storage,
            command: context.activeCommand,
            verification: context.verification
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
            result: ({ event }) => ({
              ok: false,
              error: {
                code: 'registration_persistence_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'Registration could not be persisted.',
                retryable: true
              }
            })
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
          type: 'registration.completed',
          commandId: context.activeCommand?.commandId ?? '',
          result: context.result as Extract<RegistrationResult, { ok: true }>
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
          type: 'registration.failed',
          commandId: context.activeCommand?.commandId ?? '',
          result: context.result as Extract<RegistrationResult, { ok: false }>
        }))
      ],
      always: { target: 'dispatching' }
    }
  }
});
