import {
  verifyAuthenticationResponse,
  verifyRegistrationResponse
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { assign, emit, fromPromise, setup } from 'xstate';
import type {
  CounterCommand,
  LoginCommand,
  PasskeyUser,
  RegistrationCommand,
  RegistrationResult,
  SessionResult,
  UserCommand,
  UserResult,
  VerifiedLogin,
  VerifiedRegistration
} from './types.js';

type UserContext = {
  storage: DurableObjectStorage;
  activeCommand: UserCommand | null;
  queuedCommands: UserCommand[];
  verification: VerifiedRegistration | null;
  loginVerification: VerifiedLogin | null;
  result: UserResult | null;
  completionSequence: number;
  lastCompletedCommandId: string | null;
  lastResult: UserResult | null;
};

type UserEmittedEvent =
  | {
      type: 'command.completed';
      commandId: string;
      result: Extract<UserResult, { ok: true }>;
    }
  | {
      type: 'command.failed';
      commandId: string;
      result: Extract<UserResult, { ok: false }>;
    };

type VerifyRegistrationInput = {
  command: RegistrationCommand;
};

type PersistRegistrationInput = {
  storage: DurableObjectStorage;
  command: RegistrationCommand;
  verification: VerifiedRegistration;
};

type VerifyLoginInput = {
  storage: DurableObjectStorage;
  command: LoginCommand;
};

type PersistLoginInput = {
  storage: DurableObjectStorage;
  command: LoginCommand;
  verification: VerifiedLogin;
};

type CounterInput = {
  storage: DurableObjectStorage;
  command: CounterCommand;
};

type SessionInput = {
  storage: DurableObjectStorage;
  command: Extract<UserCommand, { type: 'session.revoke' }>;
};

const sessionLifetimeMilliseconds = 30 * 24 * 60 * 60 * 1000;

export const userMachine = setup({
  types: {
    context: {} as UserContext,
    events: {} as UserCommand,
    emitted: {} as UserEmittedEvent,
    input: {} as { storage: DurableObjectStorage }
  },
  actions: {
    activateCommand: assign({
      activeCommand: ({ event }) => event as UserCommand,
      verification: () => null,
      loginVerification: () => null,
      result: () => null
    }),
    queueCommand: assign({
      queuedCommands: ({ context, event }) => [
        ...context.queuedCommands,
        event as UserCommand
      ]
    }),
    dequeueCommand: assign({
      activeCommand: ({ context }) => context.queuedCommands[0] ?? null,
      queuedCommands: ({ context }) => context.queuedCommands.slice(1),
      verification: () => null,
      loginVerification: () => null,
      result: () => null
    })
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
          sql.exec(`
            CREATE TABLE IF NOT EXISTS sessions (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES user_profile(id) ON DELETE CASCADE,
              created_at INTEGER NOT NULL,
              expires_at INTEGER NOT NULL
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
          const result: RegistrationResult = { ok: true, kind: 'registration', user };
          sql.exec(
            'INSERT INTO processed_commands (command_id, command_type, result_json, created_at) VALUES (?, ?, ?, ?)',
            input.command.commandId,
            'registration.verify',
            JSON.stringify(result),
            createdAt
          );
          return result;
        })
    ),
    verifyLogin: fromPromise<VerifiedLogin, VerifyLoginInput>(async ({ input }) => {
      const passkey = input.storage.sql
        .exec<{
          public_key: ArrayBuffer;
          counter: number;
          transports: string;
        }>(
          'SELECT public_key, counter, transports FROM passkeys WHERE id = ?',
          input.command.credential.id
        )
        .toArray()[0];
      if (!passkey) {
        throw new Error('The passkey is not registered for this user.');
      }
      const verification = await verifyAuthenticationResponse({
        response: input.command.credential,
        expectedChallenge: input.command.challenge,
        expectedOrigin: input.command.expectedOrigin,
        expectedRPID: input.command.expectedRpId,
        credential: {
          id: input.command.credential.id,
          publicKey: new Uint8Array(passkey.public_key),
          counter: passkey.counter,
          transports: JSON.parse(passkey.transports) as string[]
        },
        requireUserVerification: true
      });
      if (!verification.verified) {
        throw new Error('The passkey assertion could not be verified.');
      }
      return {
        credentialId: verification.authenticationInfo.credentialID,
        newCounter: verification.authenticationInfo.newCounter
      };
    }),
    persistLogin: fromPromise<UserResult, PersistLoginInput>(async ({ input }) =>
      input.storage.transactionSync(() => {
        const { sql } = input.storage;
        const existingCommand = sql
          .exec<{ result_json: string }>(
            'SELECT result_json FROM processed_commands WHERE command_id = ?',
            input.command.commandId
          )
          .toArray()[0];
        if (existingCommand) {
          return JSON.parse(existingCommand.result_json) as UserResult;
        }

        const userRow = sql
          .exec<{ id: string; name: string; display_name: string }>(
            'SELECT id, name, display_name FROM user_profile WHERE id = ?',
            input.command.userId
          )
          .toArray()[0];
        if (!userRow) {
          return {
            ok: false,
            error: {
              code: 'user_not_found',
              message: 'The user is not registered.',
              retryable: false
            }
          };
        }
        const passkey = sql
          .exec<{ id: string }>('SELECT id FROM passkeys WHERE id = ?', input.verification.credentialId)
          .toArray()[0];
        if (!passkey) {
          return {
            ok: false,
            error: {
              code: 'credential_not_found',
              message: 'The passkey is not registered for this user.',
              retryable: false
            }
          };
        }

        const user: PasskeyUser = {
          id: userRow.id,
          name: userRow.name,
          displayName: userRow.display_name
        };
        const sessionId = crypto.randomUUID();
        const createdAt = Date.now();
        const sessionExpiresAt = createdAt + sessionLifetimeMilliseconds;
        sql.exec(
          'UPDATE passkeys SET counter = ? WHERE id = ?',
          input.verification.newCounter,
          input.verification.credentialId
        );
        sql.exec(
          'INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
          sessionId,
          user.id,
          createdAt,
          sessionExpiresAt
        );
        const result: UserResult = {
          ok: true,
          kind: 'login',
          user,
          sessionId,
          sessionExpiresAt
        };
        sql.exec(
          'INSERT INTO processed_commands (command_id, command_type, result_json, created_at) VALUES (?, ?, ?, ?)',
          input.command.commandId,
          'login.verify',
          JSON.stringify(result),
          createdAt
        );
        return result;
      })
    ),
    readCounter: fromPromise<UserResult, CounterInput>(async ({ input }) =>
      input.storage.transactionSync(() => {
        const { sql } = input.storage;
        const session = sql
          .exec<{ user_id: string; expires_at: number }>(
            'SELECT user_id, expires_at FROM sessions WHERE id = ?',
            input.command.sessionId
          )
          .toArray()[0];
        if (
          !session ||
          session.user_id !== input.command.userId ||
          session.expires_at <= Date.now()
        ) {
          return {
            ok: false,
            error: {
              code: 'session_invalid',
              message: 'The session is invalid or has expired.',
              retryable: false
            }
          };
        }
        const userRow = sql
          .exec<{ id: string; name: string; display_name: string }>(
            'SELECT id, name, display_name FROM user_profile WHERE id = ?',
            input.command.userId
          )
          .toArray()[0];
        const counterRow = sql
          .exec<{ value: number }>(
            'SELECT value FROM counters WHERE user_id = ?',
            input.command.userId
          )
          .toArray()[0];
        if (!userRow || !counterRow) {
          return {
            ok: false,
            error: {
              code: 'counter_not_found',
              message: 'The counter is not available for this user.',
              retryable: false
            }
          };
        }
        return {
          ok: true,
          kind: 'counter',
          user: {
            id: userRow.id,
            name: userRow.name,
            displayName: userRow.display_name
          },
          counter: counterRow.value
        };
      })
    ),
    incrementCounter: fromPromise<UserResult, CounterInput>(async ({ input }) =>
      input.storage.transactionSync(() => {
        const { sql } = input.storage;
        const session = sql
          .exec<{ user_id: string; expires_at: number }>(
            'SELECT user_id, expires_at FROM sessions WHERE id = ?',
            input.command.sessionId
          )
          .toArray()[0];
        if (
          !session ||
          session.user_id !== input.command.userId ||
          session.expires_at <= Date.now()
        ) {
          return {
            ok: false,
            error: {
              code: 'session_invalid',
              message: 'The session is invalid or has expired.',
              retryable: false
            }
          };
        }
        const userRow = sql
          .exec<{ id: string; name: string; display_name: string }>(
            'SELECT id, name, display_name FROM user_profile WHERE id = ?',
            input.command.userId
          )
          .toArray()[0];
        const counterRow = sql
          .exec<{ value: number }>(
            'UPDATE counters SET value = value + 1 WHERE user_id = ? RETURNING value',
            input.command.userId
          )
          .toArray()[0];
        if (!userRow || !counterRow) {
          return {
            ok: false,
            error: {
              code: 'counter_not_found',
              message: 'The counter is not available for this user.',
              retryable: false
            }
          };
        }
        return {
          ok: true,
          kind: 'counter',
          user: {
            id: userRow.id,
            name: userRow.name,
            displayName: userRow.display_name
          },
          counter: counterRow.value
        };
      })
    ),
    revokeSession: fromPromise<SessionResult, SessionInput>(async ({ input }) =>
      input.storage.transactionSync(() => {
        const { sql } = input.storage;
        const userRow = sql
          .exec<{ id: string; name: string; display_name: string }>(
            'SELECT id, name, display_name FROM user_profile WHERE id = ?',
            input.command.userId
          )
          .toArray()[0];
        if (!userRow) {
          return {
            ok: false,
            error: {
              code: 'user_not_found',
              message: 'The user is not registered.',
              retryable: false
            }
          };
        }
        sql.exec(
          'DELETE FROM sessions WHERE id = ? AND user_id = ?',
          input.command.sessionId,
          input.command.userId
        );
        return {
          ok: true,
          kind: 'session',
          user: {
            id: userRow.id,
            name: userRow.name,
            displayName: userRow.display_name
          }
        };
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
    loginVerification: null,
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
            verification: () => null,
            loginVerification: () => null,
            result: () => null
          })
        },
        {
          guard: ({ context }) =>
            context.queuedCommands[0]?.type === 'registration.verify',
          target: 'verifyingRegistration',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) => context.queuedCommands[0]?.type === 'login.verify',
          target: 'verifyingLogin',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) => context.queuedCommands[0]?.type === 'counter.read',
          target: 'readingCounter',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) =>
            context.queuedCommands[0]?.type === 'counter.increment',
          target: 'incrementingCounter',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) => context.queuedCommands[0]?.type === 'session.revoke',
          target: 'revokingSession',
          actions: 'dequeueCommand'
        }
      ]
    },
    initializationFailed: {
      type: 'final'
    },
    idle: {
      on: {
        'registration.verify': {
          target: 'verifyingRegistration',
          actions: 'activateCommand'
        },
        'login.verify': {
          target: 'verifyingLogin',
          actions: 'activateCommand'
        },
        'counter.read': {
          target: 'readingCounter',
          actions: 'activateCommand'
        },
        'counter.increment': {
          target: 'incrementingCounter',
          actions: 'activateCommand'
        },
        'session.revoke': {
          target: 'revokingSession',
          actions: 'activateCommand'
        }
      }
    },
    verifyingRegistration: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'verifyRegistration',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'registration.verify') {
            throw new Error('A registration command is required.');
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
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'persistRegistration',
        input: ({ context }) => {
          if (
            context.activeCommand?.type !== 'registration.verify' ||
            !context.verification
          ) {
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
    verifyingLogin: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'verifyLogin',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'login.verify') {
            throw new Error('A login command is required.');
          }
          return { storage: context.storage, command: context.activeCommand };
        },
        onDone: {
          target: 'persistingLogin',
          actions: assign({ loginVerification: ({ event }) => event.output })
        },
        onError: {
          target: 'failed',
          actions: assign({
            result: ({ event }) => ({
              ok: false,
              error: {
                code: 'login_verification_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The passkey assertion could not be verified.',
                retryable: false
              }
            })
          })
        }
      }
    },
    persistingLogin: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'persistLogin',
        input: ({ context }) => {
          if (
            context.activeCommand?.type !== 'login.verify' ||
            !context.loginVerification
          ) {
            throw new Error('Verified login data is required.');
          }
          return {
            storage: context.storage,
            command: context.activeCommand,
            verification: context.loginVerification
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
                code: 'login_persistence_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The session could not be created.',
                retryable: true
              }
            })
          })
        }
      }
    },
    readingCounter: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'readCounter',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'counter.read') {
            throw new Error('A counter read command is required.');
          }
          return { storage: context.storage, command: context.activeCommand };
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
                code: 'counter_read_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The counter could not be read.',
                retryable: true
              }
            })
          })
        }
      }
    },
    incrementingCounter: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'incrementCounter',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'counter.increment') {
            throw new Error('A counter increment command is required.');
          }
          return { storage: context.storage, command: context.activeCommand };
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
                code: 'counter_increment_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The counter could not be incremented.',
                retryable: true
              }
            })
          })
        }
      }
    },
    revokingSession: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'revokeSession',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'session.revoke') {
            throw new Error('A session revoke command is required.');
          }
          return { storage: context.storage, command: context.activeCommand };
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
                code: 'session_revoke_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The session could not be revoked.',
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
          type: 'command.completed',
          commandId: context.activeCommand?.commandId ?? '',
          result: context.result as Extract<UserResult, { ok: true }>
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
          result: context.result as Extract<UserResult, { ok: false }>
        }))
      ],
      always: { target: 'dispatching' }
    }
  }
});
