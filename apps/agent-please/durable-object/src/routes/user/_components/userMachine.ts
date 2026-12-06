import {
  verifyAuthenticationResponse,
  verifyRegistrationResponse
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { assign, createActor, emit, fromPromise, setup, waitFor } from 'xstate';
import { pairingCodeMachine } from '../../pairing/_components/pairingCodeMachine.js';
import type { Pairing } from '../../pairing/pairing.js';
import type {
  CounterCommand,
  LoginCommand,
  PairingCancelCommand,
  PairingClaimCommand,
  PairingCompleteCommand,
  PairingRegistrationOptionsCommand,
  PairingStartCommand,
  PairingStatus,
  PairingStatusCommand,
  PasskeyUser,
  RealtimeBroadcast,
  RealtimeTicketCommand,
  RealtimeTicketConsumeCommand,
  RealtimeTicketConsumeResult,
  RealtimeTicketResult,
  RegistrationCommand,
  RegistrationResult,
  SessionResult,
  UserCommand,
  UserResult,
  VerifiedLogin,
  VerifiedRegistration
} from '../../../lib/types.js';

type PairingRow = {
  id: string;
  user_id: string;
  session_id: string;
  code_hash: string;
  status: PairingStatus;
  created_at: number;
  expires_at: number;
  claimed_at: number | null;
  claim_id: string | null;
  claim_secret_hash: string | null;
  consumed_at: number | null;
  credential_id: string | null;
};

const pairingLifetimeMilliseconds = 5 * 60 * 1000;
const sessionLifetimeMilliseconds = 30 * 24 * 60 * 60 * 1000;
const realtimeTicketLifetimeMilliseconds = 60 * 1000;
const textEncoder = new TextEncoder();

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value));
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function pairingError(
  code: string,
  message: string,
  retryable = false
): Extract<UserResult, { ok: false }> {
  return { ok: false, error: { code, message, retryable } };
}

type UserContext = {
  storage: DurableObjectStorage;
  pairing: DurableObjectNamespace<Pairing>;
  broadcast: RealtimeBroadcast;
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

type RealtimeTicketInput = {
  storage: DurableObjectStorage;
  command: RealtimeTicketCommand;
};

type RealtimeTicketConsumeInput = {
  storage: DurableObjectStorage;
  command: RealtimeTicketConsumeCommand;
};

type SessionInput = {
  storage: DurableObjectStorage;
  command: Extract<UserCommand, { type: 'session.revoke' }>;
};

type PairingStartInput = {
  storage: DurableObjectStorage;
  pairing: DurableObjectNamespace<Pairing>;
  command: PairingStartCommand;
};

type PairingStatusInput = {
  storage: DurableObjectStorage;
  command: PairingStatusCommand;
};

type PairingCancelInput = {
  storage: DurableObjectStorage;
  pairing: DurableObjectNamespace<Pairing>;
  command: PairingCancelCommand;
};

type PairingClaimInput = {
  storage: DurableObjectStorage;
  command: PairingClaimCommand;
};

type PairingRegistrationOptionsInput = {
  storage: DurableObjectStorage;
  command: PairingRegistrationOptionsCommand;
};

type VerifyPairingRegistrationInput = {
  command: PairingCompleteCommand;
};

type PersistPairingInput = {
  storage: DurableObjectStorage;
  pairing: DurableObjectNamespace<Pairing>;
  command: PairingCompleteCommand;
  verification: VerifiedRegistration;
};

export const userMachine = setup({
  types: {
    context: {} as UserContext,
    events: {} as UserCommand,
    emitted: {} as UserEmittedEvent,
    input: {} as {
      storage: DurableObjectStorage;
      pairing: DurableObjectNamespace<Pairing>;
      broadcast?: RealtimeBroadcast;
    }
  },
  actions: {
    broadcastCounter: ({ context }, params: { result: UserResult }) => {
      if (params.result.ok && params.result.kind === 'counter') {
        context.broadcast({
          type: 'counter.updated',
          payload: {
            counter: params.result.counter,
            version: params.result.version
          }
        });
      }
    },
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
          sql.exec(`
            CREATE TABLE IF NOT EXISTS realtime_tickets (
              ticket TEXT PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES user_profile(id) ON DELETE CASCADE,
              session_id TEXT NOT NULL,
              expires_at INTEGER NOT NULL
            ) STRICT
          `);
          sql.exec(`
            CREATE TABLE IF NOT EXISTS device_pairings (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES user_profile(id) ON DELETE CASCADE,
              session_id TEXT NOT NULL,
              code_hash TEXT NOT NULL,
              status TEXT NOT NULL CHECK (status IN ('pending', 'claimed', 'consumed', 'cancelled', 'failed')),
              created_at INTEGER NOT NULL,
              expires_at INTEGER NOT NULL,
              claimed_at INTEGER,
              claim_id TEXT,
              claim_secret_hash TEXT,
              consumed_at INTEGER,
              credential_id TEXT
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
          const sessionId = crypto.randomUUID();
          const sessionExpiresAt = createdAt + sessionLifetimeMilliseconds;
          sql.exec(
            'INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
            sessionId,
            user.id,
            createdAt,
            sessionExpiresAt
          );
          const result: RegistrationResult = {
            ok: true,
            kind: 'registration',
            user,
            sessionId,
            sessionExpiresAt
          };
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
          counter: counterRow.value,
          version: counterRow.value
        };
      })
    ),
    incrementCounter: fromPromise<UserResult, CounterInput>(async ({ input }) =>
      input.storage.transactionSync(() => {
        const { sql } = input.storage;
        const existingCommand = sql
          .exec<{ command_type: string; result_json: string }>(
            'SELECT command_type, result_json FROM processed_commands WHERE command_id = ?',
            input.command.commandId
          )
          .toArray()[0];
        if (existingCommand) {
          if (existingCommand.command_type !== 'counter.increment') {
            return {
              ok: false,
              error: {
                code: 'command_id_conflict',
                message: 'The command identifier was already used.',
                retryable: false
              }
            };
          }
          return JSON.parse(existingCommand.result_json) as UserResult;
        }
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
        const result: UserResult = {
          ok: true,
          kind: 'counter',
          user: {
            id: userRow.id,
            name: userRow.name,
            displayName: userRow.display_name
          },
          counter: counterRow.value,
          version: counterRow.value
        };
        sql.exec(
          'INSERT INTO processed_commands (command_id, command_type, result_json, created_at) VALUES (?, ?, ?, ?)',
          input.command.commandId,
          'counter.increment',
          JSON.stringify(result),
          Date.now()
        );
        return result;
      })
    ),
    createRealtimeTicket: fromPromise<
      RealtimeTicketResult,
      RealtimeTicketInput
    >(async ({ input }) =>
      input.storage.transactionSync(() => {
        const { sql } = input.storage;
        const session = sql
          .exec<{
            user_id: string;
            expires_at: number;
          }>('SELECT user_id, expires_at FROM sessions WHERE id = ?', input.command.sessionId)
          .toArray()[0];
        if (
          !session ||
          session.user_id !== input.command.userId ||
          session.expires_at <= input.command.currentTime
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
          .exec<{
            id: string;
          }>('SELECT id FROM user_profile WHERE id = ?', input.command.userId)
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
          'DELETE FROM realtime_tickets WHERE expires_at <= ?',
          input.command.currentTime
        );
        const ticket = randomSecret();
        const expiresAt =
          input.command.currentTime + realtimeTicketLifetimeMilliseconds;
        sql.exec(
          'INSERT INTO realtime_tickets (ticket, user_id, session_id, expires_at) VALUES (?, ?, ?, ?)',
          ticket,
          input.command.userId,
          input.command.sessionId,
          expiresAt
        );
        return {
          ok: true,
          kind: 'realtimeTicket',
          ticket,
          userId: input.command.userId,
          expiresAt
        };
      })
    ),
    consumeRealtimeTicket: fromPromise<
      RealtimeTicketConsumeResult,
      RealtimeTicketConsumeInput
    >(async ({ input }) =>
      input.storage.transactionSync(() => {
        const { sql } = input.storage;
        const ticketRow = sql
          .exec<{
            user_id: string;
            session_id: string;
            expires_at: number;
          }>(
            'SELECT user_id, session_id, expires_at FROM realtime_tickets WHERE ticket = ?',
            input.command.ticket
          )
          .toArray()[0];
        if (!ticketRow || ticketRow.user_id !== input.command.userId) {
          return {
            ok: false,
            error: {
              code: 'realtime_ticket_invalid',
              message: 'The realtime ticket is invalid.',
              retryable: false
            }
          };
        }
        sql.exec(
          'DELETE FROM realtime_tickets WHERE ticket = ?',
          input.command.ticket
        );
        if (ticketRow.expires_at <= input.command.currentTime) {
          return {
            ok: false,
            error: {
              code: 'realtime_ticket_expired',
              message: 'The realtime ticket has expired.',
              retryable: true
            }
          };
        }
        const session = sql
          .exec<{
            user_id: string;
            expires_at: number;
          }>('SELECT user_id, expires_at FROM sessions WHERE id = ?', ticketRow.session_id)
          .toArray()[0];
        if (
          !session ||
          session.user_id !== input.command.userId ||
          session.expires_at <= input.command.currentTime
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
        return {
          ok: true,
          kind: 'realtimeTicketConsumed',
          userId: ticketRow.user_id,
          sessionId: ticketRow.session_id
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
    ),
    startPairing: fromPromise<UserResult, PairingStartInput>(async ({ input }) => {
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
        session.expires_at <= input.command.currentTime
      ) {
        return pairingError(
          'session_invalid',
          'The session is invalid or has expired.'
        );
      }
      const user = sql
        .exec<{ id: string }>(
          'SELECT id FROM user_profile WHERE id = ?',
          input.command.userId
        )
        .toArray()[0];
      if (!user) {
        return pairingError('user_not_found', 'The user is not registered.');
      }

      const codeActor = createActor(pairingCodeMachine, {
        input: { mode: 'generate' }
      }).start();
      const codeSnapshot = await waitFor(
        codeActor,
        (snapshot) => snapshot.status === 'done'
      );
      const codeResult = codeSnapshot.output;
      codeActor.stop();
      if (!codeResult) {
        return pairingError(
          'pairing_code_failed',
          'The pairing code could not be generated.',
          true
        );
      }
      const code = codeResult.code;
      const pairingId = codeResult.pairingId;
      const createdAt = input.command.currentTime;
      const expiresAt = createdAt + pairingLifetimeMilliseconds;
      sql.exec(
        `INSERT INTO device_pairings (
          id, user_id, session_id, code_hash, status, created_at, expires_at
        ) VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
        pairingId,
        input.command.userId,
        input.command.sessionId,
        pairingId,
        createdAt,
        expiresAt
      );
      try {
        await input.pairing.getByName(pairingId).transition({
          type: 'pairing.publish',
          commandId: `${input.command.commandId}:publish`,
          pairingId,
          codeHash: pairingId,
          userId: input.command.userId,
          sessionId: input.command.sessionId,
          createdAt,
          expiresAt
        });
      } catch {
        sql.exec(
          `UPDATE device_pairings SET status = 'failed' WHERE id = ?`,
          pairingId
        );
        return pairingError(
          'pairing_publish_failed',
          'The pairing code could not be published.',
          true
        );
      }
      return {
        ok: true,
        kind: 'pairingStarted',
        pairingId,
        code,
        expiresAt
      };
    }),
    readPairingStatus: fromPromise<UserResult, PairingStatusInput>(
      async ({ input }) => {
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
          session.expires_at <= input.command.currentTime
        ) {
          return pairingError(
            'session_invalid',
            'The session is invalid or has expired.'
          );
        }
        const pairing = sql
          .exec<PairingRow>(
            'SELECT * FROM device_pairings WHERE id = ? AND user_id = ?',
            input.command.pairingId,
            input.command.userId
          )
          .toArray()[0];
        if (!pairing) {
          return pairingError('pairing_not_found', 'The pairing code was not found.');
        }
        const status =
          (pairing.status === 'pending' || pairing.status === 'claimed') &&
          pairing.expires_at <= input.command.currentTime
            ? 'expired'
            : pairing.status;
        return {
          ok: true,
          kind: 'pairingStatus',
          status,
          expiresAt: pairing.expires_at
        };
      }
    ),
    cancelPairing: fromPromise<UserResult, PairingCancelInput>(async ({ input }) => {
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
        session.expires_at <= input.command.currentTime
      ) {
        return pairingError(
          'session_invalid',
          'The session is invalid or has expired.'
        );
      }
      const pairing = sql
        .exec<PairingRow>(
          'SELECT * FROM device_pairings WHERE id = ? AND user_id = ?',
          input.command.pairingId,
          input.command.userId
        )
        .toArray()[0];
      if (!pairing) {
        return pairingError('pairing_not_found', 'The pairing code was not found.');
      }
      if (pairing.status === 'pending' || pairing.status === 'claimed') {
        sql.exec(
          `UPDATE device_pairings SET status = 'cancelled' WHERE id = ?`,
          pairing.id
        );
        await input.pairing
          .getByName(pairing.id)
          .transition({
            type: 'pairing.cancel',
            commandId: `${input.command.commandId}:cancel`,
            userId: input.command.userId,
            pairingId: pairing.id,
            currentTime: input.command.currentTime
          })
          .catch(() => undefined);
      }
      return {
        ok: true,
        kind: 'pairingCancelled',
        status: pairing.status === 'consumed' ? 'consumed' : 'cancelled'
      };
    }),
    claimPairing: fromPromise<UserResult, PairingClaimInput>(async ({ input }) => {
      const { sql } = input.storage;
      const pairing = sql
        .exec<PairingRow>(
          'SELECT * FROM device_pairings WHERE id = ? AND user_id = ?',
          input.command.pairingId,
          input.command.userId
        )
        .toArray()[0];
      if (!pairing || pairing.code_hash !== input.command.codeHash) {
        return pairingError('pairing_not_found', 'The pairing code is not valid.');
      }
      if (pairing.status !== 'pending') {
        return pairingError(
          'pairing_unavailable',
          'This pairing code is no longer available.'
        );
      }
      if (pairing.expires_at <= input.command.currentTime) {
        return pairingError('pairing_expired', 'This pairing code has expired.');
      }
      const claimId = crypto.randomUUID();
      const claimSecret = randomSecret();
      const claimSecretHash = await sha256(claimSecret);
      sql.exec(
        `UPDATE device_pairings
         SET status = 'claimed', claimed_at = ?, claim_id = ?, claim_secret_hash = ?
         WHERE id = ?`,
        input.command.currentTime,
        claimId,
        claimSecretHash,
        pairing.id
      );
      return {
        ok: true,
        kind: 'pairingClaim',
        userId: pairing.user_id,
        pairingId: pairing.id,
        claimId,
        claimSecret,
        expiresAt: pairing.expires_at
      };
    }),
    readPairingRegistrationOptions: fromPromise<
      UserResult,
      PairingRegistrationOptionsInput
    >(async ({ input }) => {
      const { sql } = input.storage;
      const pairing = sql
        .exec<PairingRow>(
          'SELECT * FROM device_pairings WHERE id = ? AND user_id = ?',
          input.command.pairingId,
          input.command.userId
        )
        .toArray()[0];
      if (
        !pairing ||
        pairing.status !== 'claimed' ||
        pairing.claim_id !== input.command.claimId ||
        !pairing.claim_secret_hash ||
        pairing.claim_secret_hash !== (await sha256(input.command.claimSecret))
      ) {
        return pairingError(
          'pairing_claim_invalid',
          'The device link is invalid. Start again from the other device.'
        );
      }
      if (pairing.expires_at <= input.command.currentTime) {
        return pairingError('pairing_expired', 'This pairing code has expired.');
      }
      const userRow = sql
        .exec<{ id: string; name: string; display_name: string }>(
          'SELECT id, name, display_name FROM user_profile WHERE id = ?',
          input.command.userId
        )
        .toArray()[0];
      if (!userRow) {
        return pairingError('user_not_found', 'The user is not registered.');
      }
      const credentials = sql
        .exec<{ id: string; transports: string } >(
          'SELECT id, transports FROM passkeys WHERE user_id = ?',
          input.command.userId
        )
        .toArray()
        .map((credential) => ({
          id: credential.id,
          transports: JSON.parse(credential.transports) as string[]
        }));
      return {
        ok: true,
        kind: 'pairingOptions',
        user: {
          id: userRow.id,
          name: userRow.name,
          displayName: userRow.display_name
        },
        credentials
      };
    }),
    verifyPairingRegistration: fromPromise<
      VerifiedRegistration,
      VerifyPairingRegistrationInput
    >(async ({ input }) => {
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
    }),
    persistPairingRegistration: fromPromise<UserResult, PersistPairingInput>(
      async ({ input }) => {
        const claimSecretHash = await sha256(input.command.claimSecret);
        const result = input.storage.transactionSync((): UserResult => {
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
          const pairing = sql
            .exec<PairingRow>(
              'SELECT * FROM device_pairings WHERE id = ? AND user_id = ?',
              input.command.pairingId,
              input.command.userId
            )
            .toArray()[0];
          if (
            !pairing ||
            pairing.status !== 'claimed' ||
            pairing.claim_id !== input.command.claimId ||
            pairing.claim_secret_hash !== claimSecretHash ||
            pairing.expires_at <= input.command.currentTime
          ) {
            return pairingError(
              'pairing_claim_invalid',
              'The device link is invalid or has expired.'
            );
          }
          const userRow = sql
            .exec<{ id: string; name: string; display_name: string }>(
              'SELECT id, name, display_name FROM user_profile WHERE id = ?',
              input.command.userId
            )
            .toArray()[0];
          if (!userRow) {
            return pairingError('user_not_found', 'The user is not registered.');
          }
          const existingCredential = sql
            .exec<{ id: string }>(
              'SELECT id FROM passkeys WHERE id = ?',
              input.verification.credentialId
            )
            .toArray()[0];
          if (existingCredential) {
            return pairingError(
              'credential_already_registered',
              'This passkey is already registered.'
            );
          }
          const user: PasskeyUser = {
            id: userRow.id,
            name: userRow.name,
            displayName: userRow.display_name
          };
          const publicKeyBuffer = input.verification.publicKey.slice().buffer;
          const createdAt = input.command.currentTime;
          const sessionId = crypto.randomUUID();
          const sessionExpiresAt = createdAt + sessionLifetimeMilliseconds;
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
          sql.exec(
            'INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
            sessionId,
            user.id,
            createdAt,
            sessionExpiresAt
          );
          sql.exec(
            `UPDATE device_pairings
             SET status = 'consumed', consumed_at = ?, credential_id = ?
             WHERE id = ?`,
            createdAt,
            input.verification.credentialId,
            pairing.id
          );
          const completed: UserResult = {
            ok: true,
            kind: 'login',
            user,
            sessionId,
            sessionExpiresAt
          };
          sql.exec(
            'INSERT INTO processed_commands (command_id, command_type, result_json, created_at) VALUES (?, ?, ?, ?)',
            input.command.commandId,
            'pairing.complete',
            JSON.stringify(completed),
            createdAt
          );
          return completed;
        });
        if (result.ok && result.kind === 'login') {
          await input.pairing
            .getByName(input.command.pairingId)
            .transition({
              type: 'pairing.consume',
              commandId: `${input.command.commandId}:consume`,
              userId: input.command.userId,
              pairingId: input.command.pairingId,
              currentTime: input.command.currentTime
            })
            .catch(() => undefined);
        }
        return result;
      }
    )
  }
}).createMachine({
  id: 'user',
  initial: 'initializing',
  context: ({ input }) => ({
    storage: input.storage,
    pairing: input.pairing,
    broadcast: input.broadcast ?? (() => {}),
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
          guard: ({ context }) =>
            context.queuedCommands[0]?.type === 'realtime.ticket',
          target: 'requestingRealtimeTicket',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) =>
            context.queuedCommands[0]?.type === 'realtime.ticket.consume',
          target: 'consumingRealtimeTicket',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) => context.queuedCommands[0]?.type === 'session.revoke',
          target: 'revokingSession',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) => context.queuedCommands[0]?.type === 'pairing.start',
          target: 'startingPairing',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) => context.queuedCommands[0]?.type === 'pairing.status',
          target: 'readingPairingStatus',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) => context.queuedCommands[0]?.type === 'pairing.cancel',
          target: 'cancellingPairing',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) => context.queuedCommands[0]?.type === 'pairing.claim',
          target: 'claimingPairing',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) =>
            context.queuedCommands[0]?.type === 'pairing.registration.options',
          target: 'readingPairingOptions',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) =>
            context.queuedCommands[0]?.type === 'pairing.complete',
          target: 'verifyingPairingRegistration',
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
        'realtime.ticket': {
          target: 'requestingRealtimeTicket',
          actions: 'activateCommand'
        },
        'realtime.ticket.consume': {
          target: 'consumingRealtimeTicket',
          actions: 'activateCommand'
        },
        'session.revoke': {
          target: 'revokingSession',
          actions: 'activateCommand'
        },
        'pairing.start': {
          target: 'startingPairing',
          actions: 'activateCommand'
        },
        'pairing.status': {
          target: 'readingPairingStatus',
          actions: 'activateCommand'
        },
        'pairing.cancel': {
          target: 'cancellingPairing',
          actions: 'activateCommand'
        },
        'pairing.claim': {
          target: 'claimingPairing',
          actions: 'activateCommand'
        },
        'pairing.registration.options': {
          target: 'readingPairingOptions',
          actions: 'activateCommand'
        },
        'pairing.complete': {
          target: 'verifyingPairingRegistration',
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
            actions: [
              assign({ result: ({ event }) => event.output }),
              {
                type: 'broadcastCounter',
                params: ({ event }) => ({ result: event.output })
              }
            ]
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
    requestingRealtimeTicket: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'createRealtimeTicket',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'realtime.ticket') {
            throw new Error('A realtime ticket command is required.');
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
                code: 'realtime_ticket_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The realtime ticket could not be created.',
                retryable: true
              }
            })
          })
        }
      }
    },
    consumingRealtimeTicket: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'consumeRealtimeTicket',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'realtime.ticket.consume') {
            throw new Error('A realtime ticket consume command is required.');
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
                code: 'realtime_ticket_consume_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The realtime ticket could not be consumed.',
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
    startingPairing: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'startPairing',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'pairing.start') {
            throw new Error('A pairing start command is required.');
          }
          return {
            storage: context.storage,
            pairing: context.pairing,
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
              pairingError(
                'pairing_start_failed',
                event.error instanceof Error
                  ? event.error.message
                  : 'The pairing code could not be created.',
                true
              )
          })
        }
      }
    },
    readingPairingStatus: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'readPairingStatus',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'pairing.status') {
            throw new Error('A pairing status command is required.');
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
            result: ({ event }) =>
              pairingError(
                'pairing_status_failed',
                event.error instanceof Error
                  ? event.error.message
                  : 'The pairing status could not be read.',
                true
              )
          })
        }
      }
    },
    cancellingPairing: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'cancelPairing',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'pairing.cancel') {
            throw new Error('A pairing cancel command is required.');
          }
          return {
            storage: context.storage,
            pairing: context.pairing,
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
              pairingError(
                'pairing_cancel_failed',
                event.error instanceof Error
                  ? event.error.message
                  : 'The pairing could not be cancelled.',
                true
              )
          })
        }
      }
    },
    claimingPairing: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'claimPairing',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'pairing.claim') {
            throw new Error('A pairing claim command is required.');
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
            result: ({ event }) =>
              pairingError(
                'pairing_claim_failed',
                event.error instanceof Error
                  ? event.error.message
                  : 'The device could not be linked.',
                true
              )
          })
        }
      }
    },
    readingPairingOptions: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'readPairingRegistrationOptions',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'pairing.registration.options') {
            throw new Error('A pairing registration options command is required.');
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
            result: ({ event }) =>
              pairingError(
                'pairing_options_failed',
                event.error instanceof Error
                  ? event.error.message
                  : 'The passkey options could not be created.',
                true
              )
          })
        }
      }
    },
    verifyingPairingRegistration: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'verifyPairingRegistration',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'pairing.complete') {
            throw new Error('A pairing completion command is required.');
          }
          return { command: context.activeCommand };
        },
        onDone: {
          target: 'persistingPairingRegistration',
          actions: assign({ verification: ({ event }) => event.output })
        },
        onError: {
          target: 'failed',
          actions: assign({
            result: ({ event }) =>
              pairingError(
                'pairing_verification_failed',
                event.error instanceof Error
                  ? event.error.message
                  : 'The passkey could not be verified.'
              )
          })
        }
      }
    },
    persistingPairingRegistration: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'persistPairingRegistration',
        input: ({ context }) => {
          if (
            context.activeCommand?.type !== 'pairing.complete' ||
            !context.verification
          ) {
            throw new Error('Verified pairing registration data is required.');
          }
          return {
            storage: context.storage,
            pairing: context.pairing,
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
            result: ({ event }) =>
              pairingError(
                'pairing_persistence_failed',
                event.error instanceof Error
                  ? event.error.message
                  : 'The passkey could not be saved.',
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
