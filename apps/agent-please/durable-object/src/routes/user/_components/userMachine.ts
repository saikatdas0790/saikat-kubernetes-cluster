import {
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { assign, createActor, emit, fromPromise, setup, waitFor } from 'xstate';
import { pairingCodeMachine } from '../../pairing/_components/pairingCodeMachine.js';
import type {
  PairingClaimResult,
  PairingStatus
} from '../../pairing/_components/pairingMachine.js';
import type { Pairing } from '../../pairing/pairing.js';
import type { WorkerEnvironment } from '../../../lib/types.js';
import {
  LiveProviderError,
  type LiveProvider,
  type LiveTransport
} from './live/protocolMachine.js';
import { createLiveProviderSession } from './live/providerSelectionMachine.js';
import { attachVertexRelay } from './live/vertexMachine.js';
import {
  createThinkingProviderSession,
  createVisionProviderSession,
  type ThinkingProviderSession
} from './thinking/thinkingProviderMachine.js';

export interface PasskeyUser {
  id: string;
  name: string;
  displayName: string;
}

export interface RegistrationCommand {
  type: 'registration.verify';
  commandId: string;
  userId: string;
  userName: string;
  displayName: string;
  challenge: string;
  expectedOrigin: string | string[];
  expectedRpId: string;
  credential: RegistrationResponseJSON;
}

export interface LoginCommand {
  type: 'login.verify';
  commandId: string;
  userId: string;
  challenge: string;
  expectedOrigin: string | string[];
  expectedRpId: string;
  credential: AuthenticationResponseJSON;
}

export interface SessionReadCommand {
  type: 'session.read';
  commandId: string;
  userId: string;
  sessionId: string;
}

export interface LiveSessionRequestedCommand {
  type: 'live.session.requested';
  commandId: string;
  userId: string;
  sessionId: string;
  sdpOffer?: string;
  excludedProviders?: LiveProvider[];
  context?: string;
  requiresVideo?: boolean;
}

export interface ThinkingSessionRequestedCommand {
  type: 'thinking.session.requested';
  commandId: string;
  userId: string;
  sessionId: string;
  excludedProviders?: ThinkingProviderSession['provider'][];
}

export interface VisionSessionRequestedCommand {
  type: 'vision.session.requested';
  commandId: string;
  userId: string;
  sessionId: string;
  excludedProviders?: ThinkingProviderSession['provider'][];
}

export interface LiveTicketConsumeCommand {
  type: 'live.ticket.consume';
  commandId: string;
  userId: string;
  ticket: string;
}

export interface SessionRevokeCommand {
  type: 'session.revoke';
  commandId: string;
  userId: string;
  sessionId: string;
}

export interface AccountProfileUpdateCommand {
  type: 'account.profile.update';
  commandId: string;
  userId: string;
  name: string;
  displayName: string;
}

export interface AccountDeleteCommand {
  type: 'account.delete';
  commandId: string;
  userId: string;
  sessionId: string;
}

export interface PairingStartCommand {
  type: 'pairing.start';
  commandId: string;
  userId: string;
  sessionId: string;
  currentTime: number;
}

export interface PairingStatusCommand {
  type: 'pairing.status';
  commandId: string;
  userId: string;
  sessionId: string;
  pairingId: string;
  currentTime: number;
}

export interface PairingCancelCommand {
  type: 'pairing.cancel';
  commandId: string;
  userId: string;
  sessionId: string;
  pairingId: string;
  currentTime: number;
}

export interface PairingClaimCommand {
  type: 'pairing.claim';
  commandId: string;
  userId: string;
  pairingId: string;
  codeHash: string;
  currentTime: number;
}

export interface PairingRegistrationOptionsCommand {
  type: 'pairing.registration.options';
  commandId: string;
  userId: string;
  pairingId: string;
  claimId: string;
  claimSecret: string;
  currentTime: number;
}

export interface PairingCompleteCommand {
  type: 'pairing.complete';
  commandId: string;
  userId: string;
  pairingId: string;
  claimId: string;
  claimSecret: string;
  challenge: string;
  expectedOrigin: string | string[];
  expectedRpId: string;
  credential: RegistrationResponseJSON;
  currentTime: number;
}

export type DesktopHandoffOperation =
  | {
      kind: 'create';
      sessionId: string;
      codeHash: string;
      codeChallenge: string;
      redirectUri: string;
    }
  | {
      kind: 'exchange';
      codeHash: string;
      codeChallenge: string;
      redirectUri: string;
    };

export interface DesktopHandoffCommand {
  type: 'desktop.handoff';
  commandId: string;
  userId: string;
  operation: DesktopHandoffOperation;
  currentTime: number;
}

export type UserCommand =
  | RegistrationCommand
  | LoginCommand
  | SessionReadCommand
  | LiveSessionRequestedCommand
  | ThinkingSessionRequestedCommand
  | VisionSessionRequestedCommand
  | LiveTicketConsumeCommand
  | SessionRevokeCommand
  | AccountProfileUpdateCommand
  | AccountDeleteCommand
  | PairingStartCommand
  | PairingStatusCommand
  | PairingCancelCommand
  | PairingClaimCommand
  | PairingRegistrationOptionsCommand
  | PairingCompleteCommand
  | DesktopHandoffCommand;

export interface VerifiedRegistration {
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  deviceType: string;
  backedUp: boolean;
}

export interface VerifiedLogin {
  credentialId: string;
  newCounter: number;
}

export type RegistrationResult =
  | {
      ok: true;
      kind: 'registration';
      user: PasskeyUser;
      sessionId: string;
      sessionExpiresAt: number;
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type LoginResult =
  | {
      ok: true;
      kind: 'login';
      user: PasskeyUser;
      sessionId: string;
      sessionExpiresAt: number;
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type SessionResult =
  | { ok: true; kind: 'session'; user: PasskeyUser }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type AccountProfileResult =
  | { ok: true; kind: 'accountProfile'; user: PasskeyUser }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type AccountDeleteResult =
  | { ok: true; kind: 'accountDeleted' }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type LiveSessionResult =
  | {
      ok: true;
      kind: 'liveSession';
      sessionId: string;
      provider: LiveProvider;
      transport: LiveTransport;
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type ThinkingSessionResult =
  | ({
      ok: true;
      kind: 'thinkingSession';
      sessionId: string;
    } & ThinkingProviderSession)
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type VisionSessionResult =
  | ({
      ok: true;
      kind: 'visionSession';
      sessionId: string;
    } & ThinkingProviderSession)
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type LiveTicketConsumeResult =
  | {
      ok: true;
      kind: 'liveTicket';
      provider: LiveProvider;
      context?: string;
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type PairingStartResult =
  | {
      ok: true;
      kind: 'pairingStarted';
      pairingId: string;
      code: string;
      expiresAt: number;
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type PairingStatusResult =
  | {
      ok: true;
      kind: 'pairingStatus';
      status: PairingStatus;
      expiresAt: number;
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type PairingCancelResult =
  | { ok: true; kind: 'pairingCancelled'; status: PairingStatus }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type PairingRegistrationOptionsResult =
  | {
      ok: true;
      kind: 'pairingOptions';
      user: PasskeyUser;
      credentials: { id: string; transports: string[] }[];
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type DesktopHandoffResult =
  | {
      ok: true;
      kind: 'desktopHandoff';
      user: PasskeyUser;
      expiresAt: number;
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type DesktopSessionResult =
  | {
      ok: true;
      kind: 'desktopSession';
      user: PasskeyUser;
      sessionId: string;
      expiresAt: number;
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type UserResult =
  | RegistrationResult
  | LoginResult
  | SessionResult
  | AccountProfileResult
  | AccountDeleteResult
  | LiveSessionResult
  | ThinkingSessionResult
  | VisionSessionResult
  | LiveTicketConsumeResult
  | PairingStartResult
  | PairingStatusResult
  | PairingCancelResult
  | PairingClaimResult
  | PairingRegistrationOptionsResult
  | DesktopHandoffResult
  | DesktopSessionResult;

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
const desktopHandoffLifetimeMilliseconds = 2 * 60 * 1000;

type UserContext = {
  storage: DurableObjectStorage;
  environment: WorkerEnvironment;
  pairing: DurableObjectNamespace<Pairing>;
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

type SessionInput = {
  storage: DurableObjectStorage;
  command: SessionReadCommand | Extract<UserCommand, { type: 'session.revoke' }>;
};

type AccountProfileUpdateInput = {
  storage: DurableObjectStorage;
  command: AccountProfileUpdateCommand;
};

type AccountDeleteInput = {
  storage: DurableObjectStorage;
  pairing: DurableObjectNamespace<Pairing>;
  command: AccountDeleteCommand;
};

type LiveSessionInput = {
  storage: DurableObjectStorage;
  environment: WorkerEnvironment;
  command: LiveSessionRequestedCommand;
};

export type ThinkingSessionInput = {
  storage: DurableObjectStorage;
  environment: WorkerEnvironment;
  command: ThinkingSessionRequestedCommand;
};

export type VisionSessionInput = {
  storage: DurableObjectStorage;
  environment: WorkerEnvironment;
  command: VisionSessionRequestedCommand;
};

type LiveTicketConsumeInput = {
  storage: DurableObjectStorage;
  command: LiveTicketConsumeCommand;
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

type DesktopHandoffInput = {
  storage: DurableObjectStorage;
  command: DesktopHandoffCommand;
};

export const userMachine = setup({
  types: {
    context: {} as UserContext,
    events: {} as UserCommand,
    emitted: {} as UserEmittedEvent,
    input: {} as {
      storage: DurableObjectStorage;
      environment: WorkerEnvironment;
      pairing: DurableObjectNamespace<Pairing>;
    }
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
            DROP TABLE IF EXISTS counters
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
            DROP TABLE IF EXISTS realtime_tickets
          `);
          sql.exec(`
            DELETE FROM processed_commands
            WHERE command_type IN (
              'counter.read',
              'counter.increment',
              'realtime.ticket',
              'realtime.ticket.consume'
            )
          `);
          sql.exec(`
            CREATE TABLE IF NOT EXISTS live_tickets (
              ticket TEXT PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES user_profile(id) ON DELETE CASCADE,
              provider TEXT NOT NULL,
              context TEXT,
              expires_at INTEGER NOT NULL
            ) STRICT
          `);
          const liveTicketColumns = sql
            .exec<{ name: string }>('PRAGMA table_info(live_tickets)')
            .toArray();
          if (
            !liveTicketColumns.some(
              (column) => column.name === 'context'
            )
          ) {
            sql.exec('ALTER TABLE live_tickets ADD COLUMN context TEXT');
          }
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
          sql.exec(`
            CREATE TABLE IF NOT EXISTS desktop_handoffs (
              code_hash TEXT PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES user_profile(id) ON DELETE CASCADE,
              session_id TEXT NOT NULL,
              code_challenge TEXT NOT NULL,
              redirect_uri TEXT NOT NULL,
              created_at INTEGER NOT NULL,
              expires_at INTEGER NOT NULL,
              consumed_at INTEGER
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
    readSession: fromPromise<SessionResult, SessionInput>(async ({ input }) =>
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
    requestLiveSession: fromPromise<LiveSessionResult, LiveSessionInput>(
      async ({ input }) => {
        const session = input.storage.sql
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
        const userRow = input.storage.sql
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
        const user: PasskeyUser = {
          id: userRow.id,
          name: userRow.name,
          displayName: userRow.display_name
        };
        const result = await createLiveProviderSession(input.environment, user, {
          sdpOffer: input.command.sdpOffer,
          excludedProviders: input.command.excludedProviders ?? [],
          ...(input.command.context
            ? { systemInstructions: input.command.context }
            : {}),
          requiresVideo: input.command.requiresVideo === true
        });
        if (result.relayTicket) {
          input.storage.sql.exec(
            'DELETE FROM live_tickets WHERE expires_at <= ?',
            Date.now()
          );
          input.storage.sql.exec(
            'INSERT OR REPLACE INTO live_tickets (ticket, user_id, provider, context, expires_at) VALUES (?, ?, ?, ?, ?)',
            result.relayTicket,
            user.id,
            result.provider,
            input.command.context ?? null,
            Date.now() + 60_000
          );
        }
        return {
          ok: true,
          kind: 'liveSession',
          sessionId: crypto.randomUUID(),
          provider: result.provider,
          transport: result.transport
        };
      }
    ),
    requestThinkingSession: fromPromise<
      ThinkingSessionResult,
      ThinkingSessionInput
    >(async ({ input }) => {
      const session = input.storage.sql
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
      const userRow = input.storage.sql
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
      const providerSession = await createThinkingProviderSession(
        input.environment,
        {
          excludedProviders: input.command.excludedProviders ?? []
        }
      );
      return {
        ok: true,
        kind: 'thinkingSession',
        sessionId: crypto.randomUUID(),
        ...providerSession
      };
    }),
    requestVisionSession: fromPromise<
      VisionSessionResult,
      VisionSessionInput
    >(async ({ input }) => {
      const session = input.storage.sql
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
      const providerSession = await createVisionProviderSession(
        input.environment,
        {
          excludedProviders: input.command.excludedProviders ?? []
        }
      );
      return {
        ok: true,
        kind: 'visionSession',
        sessionId: crypto.randomUUID(),
        ...providerSession
      };
    }),
    consumeLiveTicket: fromPromise<
      LiveTicketConsumeResult,
      LiveTicketConsumeInput
    >(async ({ input }) =>
      input.storage.transactionSync(() => {
        const ticket = input.storage.sql
          .exec<{
            user_id: string;
            provider: LiveProvider;
            context: string | null;
            expires_at: number;
          }>(
            'SELECT user_id, provider, context, expires_at FROM live_tickets WHERE ticket = ?',
            input.command.ticket
          )
          .toArray()[0];
        if (
          !ticket ||
          ticket.user_id !== input.command.userId ||
          ticket.expires_at <= Date.now()
        ) {
          return {
            ok: false,
            error: {
              code: 'live_ticket_invalid',
              message: 'The live ticket is invalid or has expired.',
              retryable: false
            }
          };
        }
        input.storage.sql.exec(
          'DELETE FROM live_tickets WHERE ticket = ?',
          input.command.ticket
        );
        return {
          ok: true,
          kind: 'liveTicket',
          provider: ticket.provider,
          ...(ticket.context ? { context: ticket.context } : {})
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
    updateAccountProfile: fromPromise<
      AccountProfileResult,
      AccountProfileUpdateInput
    >(async ({ input }) =>
      input.storage.transactionSync(() => {
        const { sql } = input.storage;
        const existingCommand = sql
          .exec<{ result_json: string }>(
            'SELECT result_json FROM processed_commands WHERE command_id = ?',
            input.command.commandId
          )
          .toArray()[0];
        if (existingCommand) {
          return JSON.parse(
            existingCommand.result_json
          ) as AccountProfileResult;
        }
        const name = input.command.name.trim();
        const displayName = input.command.displayName.trim();
        if (
          name.length === 0 ||
          name.length > 200 ||
          displayName.length === 0 ||
          displayName.length > 200 ||
          /[\u0000-\u001f\u007f]/.test(name) ||
          /[\u0000-\u001f\u007f]/.test(displayName)
        ) {
          return {
            ok: false,
            error: {
              code: 'invalid_account_profile',
              message:
                'The account name and display name must each be between 1 and 200 characters.',
              retryable: false
            }
          };
        }
        const existingUser = sql
          .exec<{ id: string }>(
            'SELECT id FROM user_profile WHERE id = ?',
            input.command.userId
          )
          .toArray()[0];
        if (!existingUser) {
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
          'UPDATE user_profile SET name = ?, display_name = ? WHERE id = ?',
          name,
          displayName,
          input.command.userId
        );
        const result: AccountProfileResult = {
          ok: true,
          kind: 'accountProfile',
          user: {
            id: input.command.userId,
            name,
            displayName
          }
        };
        sql.exec(
          'INSERT INTO processed_commands (command_id, command_type, result_json, created_at) VALUES (?, ?, ?, ?)',
          input.command.commandId,
          'account.profile.update',
          JSON.stringify(result),
          Date.now()
        );
        return result;
      })
    ),
    deleteAccount: fromPromise<AccountDeleteResult, AccountDeleteInput>(
      async ({ input }) => {
        const session = input.storage.sql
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
        const pairingIds = input.storage.sql
          .exec<{ id: string }>(
            'SELECT id FROM device_pairings WHERE user_id = ?',
            input.command.userId
          )
          .toArray();
        await Promise.all(
          pairingIds.map(({ id }) =>
            input.pairing.getByName(id).deleteAll()
          )
        );
        return input.storage.transactionSync(() => {
          const { sql } = input.storage;
          sql.exec(
            'DELETE FROM live_tickets WHERE user_id = ?',
            input.command.userId
          );
          sql.exec(
            'DELETE FROM desktop_handoffs WHERE user_id = ?',
            input.command.userId
          );
          sql.exec(
            'DELETE FROM device_pairings WHERE user_id = ?',
            input.command.userId
          );
          sql.exec(
            'DELETE FROM sessions WHERE user_id = ?',
            input.command.userId
          );
          sql.exec(
            'DELETE FROM passkeys WHERE user_id = ?',
            input.command.userId
          );
          sql.exec('DELETE FROM processed_commands');
          sql.exec(
            'DELETE FROM user_profile WHERE id = ?',
            input.command.userId
          );
          return { ok: true, kind: 'accountDeleted' };
        });
      }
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
        return {
          ok: false,
          error: {
            code: 'session_invalid',
            message: 'The session is invalid or has expired.',
            retryable: false
          }
        };
      }
      const user = sql
        .exec<{ id: string }>(
          'SELECT id FROM user_profile WHERE id = ?',
          input.command.userId
        )
        .toArray()[0];
      if (!user) {
        return {
          ok: false,
          error: {
            code: 'user_not_found',
            message: 'The user is not registered.',
            retryable: false
          }
        };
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
        return {
          ok: false,
          error: {
            code: 'pairing_code_failed',
            message: 'The pairing code could not be generated.',
            retryable: true
          }
        };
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
        return {
          ok: false,
          error: {
            code: 'pairing_publish_failed',
            message: 'The pairing code could not be published.',
            retryable: true
          }
        };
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
          return {
            ok: false,
            error: {
              code: 'session_invalid',
              message: 'The session is invalid or has expired.',
              retryable: false
            }
          };
        }
        const pairing = sql
          .exec<PairingRow>(
            'SELECT * FROM device_pairings WHERE id = ? AND user_id = ?',
            input.command.pairingId,
            input.command.userId
          )
          .toArray()[0];
        if (!pairing) {
          return {
            ok: false,
            error: {
              code: 'pairing_not_found',
              message: 'The pairing code was not found.',
              retryable: false
            }
          };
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
        return {
          ok: false,
          error: {
            code: 'session_invalid',
            message: 'The session is invalid or has expired.',
            retryable: false
          }
        };
      }
      const pairing = sql
        .exec<PairingRow>(
          'SELECT * FROM device_pairings WHERE id = ? AND user_id = ?',
          input.command.pairingId,
          input.command.userId
        )
        .toArray()[0];
      if (!pairing) {
        return {
          ok: false,
          error: {
            code: 'pairing_not_found',
            message: 'The pairing code was not found.',
            retryable: false
          }
        };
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
        return {
          ok: false,
          error: {
            code: 'pairing_not_found',
            message: 'The pairing code is not valid.',
            retryable: false
          }
        };
      }
      if (pairing.status !== 'pending') {
        return {
          ok: false,
          error: {
            code: 'pairing_unavailable',
            message: 'This pairing code is no longer available.',
            retryable: false
          }
        };
      }
      if (pairing.expires_at <= input.command.currentTime) {
        return {
          ok: false,
          error: {
            code: 'pairing_expired',
            message: 'This pairing code has expired.',
            retryable: false
          }
        };
      }
      const claimId = crypto.randomUUID();
      const claimSecretBytes = crypto.getRandomValues(new Uint8Array(32));
      let claimSecretBinary = '';
      for (const byte of claimSecretBytes) {
        claimSecretBinary += String.fromCharCode(byte);
      }
      const claimSecret = btoa(claimSecretBinary)
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, '');
      const claimSecretDigest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(claimSecret)
      );
      const claimSecretDigestBytes = new Uint8Array(claimSecretDigest);
      let claimSecretDigestBinary = '';
      for (const byte of claimSecretDigestBytes) {
        claimSecretDigestBinary += String.fromCharCode(byte);
      }
      const claimSecretHash = btoa(claimSecretDigestBinary)
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, '');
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
      const claimSecretDigest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(input.command.claimSecret)
      );
      const claimSecretDigestBytes = new Uint8Array(claimSecretDigest);
      let claimSecretDigestBinary = '';
      for (const byte of claimSecretDigestBytes) {
        claimSecretDigestBinary += String.fromCharCode(byte);
      }
      const claimSecretHash = btoa(claimSecretDigestBinary)
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, '');
      if (
        !pairing ||
        pairing.status !== 'claimed' ||
        pairing.claim_id !== input.command.claimId ||
        !pairing.claim_secret_hash ||
        pairing.claim_secret_hash !== claimSecretHash
      ) {
        return {
          ok: false,
          error: {
            code: 'pairing_claim_invalid',
            message: 'The device link is invalid. Start again from the other device.',
            retryable: false
          }
        };
      }
      if (pairing.expires_at <= input.command.currentTime) {
        return {
          ok: false,
          error: {
            code: 'pairing_expired',
            message: 'This pairing code has expired.',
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
        const claimSecretDigest = await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(input.command.claimSecret)
        );
        const claimSecretDigestBytes = new Uint8Array(claimSecretDigest);
        let claimSecretDigestBinary = '';
        for (const byte of claimSecretDigestBytes) {
          claimSecretDigestBinary += String.fromCharCode(byte);
        }
        const claimSecretHash = btoa(claimSecretDigestBinary)
          .replaceAll('+', '-')
          .replaceAll('/', '_')
          .replace(/=+$/, '');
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
            return {
              ok: false,
              error: {
                code: 'pairing_claim_invalid',
                message: 'The device link is invalid or has expired.',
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
          const existingCredential = sql
            .exec<{ id: string }>(
              'SELECT id FROM passkeys WHERE id = ?',
              input.verification.credentialId
            )
            .toArray()[0];
          if (existingCredential) {
            return {
              ok: false,
              error: {
                code: 'credential_already_registered',
                message: 'This passkey is already registered.',
                retryable: false
              }
            };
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
    ),
    desktopHandoff: fromPromise<UserResult, DesktopHandoffInput>(
      async ({ input }) => {
        const { operation } = input.command;
        if (operation.kind === 'create') {
          return input.storage.transactionSync((): UserResult => {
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

            const session = sql
              .exec<{ user_id: string; expires_at: number }>(
                'SELECT user_id, expires_at FROM sessions WHERE id = ?',
                operation.sessionId
              )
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

            const existingHandoff = sql
              .exec<{ code_hash: string }>(
                'SELECT code_hash FROM desktop_handoffs WHERE code_hash = ?',
                operation.codeHash
              )
              .toArray()[0];
            if (existingHandoff) {
              return {
                ok: false,
                error: {
                  code: 'desktop_handoff_unavailable',
                  message: 'The desktop handoff could not be created.',
                  retryable: false
                }
              };
            }

            const createdAt = input.command.currentTime;
            const expiresAt =
              createdAt + desktopHandoffLifetimeMilliseconds;
            sql.exec(
              `INSERT INTO desktop_handoffs (
                code_hash, user_id, session_id, code_challenge, redirect_uri,
                created_at, expires_at, consumed_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
              operation.codeHash,
              input.command.userId,
              operation.sessionId,
              operation.codeChallenge,
              operation.redirectUri,
              createdAt,
              expiresAt
            );
            const result: DesktopHandoffResult = {
              ok: true,
              kind: 'desktopHandoff',
              user: {
                id: userRow.id,
                name: userRow.name,
                displayName: userRow.display_name
              },
              expiresAt
            };
            sql.exec(
              'INSERT INTO processed_commands (command_id, command_type, result_json, created_at) VALUES (?, ?, ?, ?)',
              input.command.commandId,
              'desktop.handoff.create',
              JSON.stringify(result),
              createdAt
            );
            return result;
          });
        }

        return input.storage.transactionSync((): UserResult => {
          const { sql } = input.storage;
          const handoff = sql
            .exec<{
              code_hash: string;
              user_id: string;
              session_id: string;
              code_challenge: string;
              redirect_uri: string;
              created_at: number;
              expires_at: number;
              consumed_at: number | null;
            }>(
              'SELECT * FROM desktop_handoffs WHERE code_hash = ?',
              operation.codeHash
            )
            .toArray()[0];
          if (!handoff || handoff.user_id !== input.command.userId) {
            return {
              ok: false,
              error: {
                code: 'desktop_handoff_invalid',
                message: 'The desktop handoff code is invalid.',
                retryable: false
              }
            };
          }
          if (handoff.redirect_uri !== operation.redirectUri) {
            return {
              ok: false,
              error: {
                code: 'desktop_redirect_mismatch',
                message: 'The redirect URI does not match the handoff.',
                retryable: false
              }
            };
          }
          if (handoff.code_challenge !== operation.codeChallenge) {
            return {
              ok: false,
              error: {
                code: 'desktop_pkce_mismatch',
                message: 'The PKCE verifier does not match the handoff.',
                retryable: false
              }
            };
          }

          const existingCommand = sql
            .exec<{ result_json: string }>(
              'SELECT result_json FROM processed_commands WHERE command_id = ?',
              input.command.commandId
            )
            .toArray()[0];
          if (existingCommand) {
            return JSON.parse(existingCommand.result_json) as UserResult;
          }

          if (handoff.consumed_at !== null) {
            return {
              ok: false,
              error: {
                code: 'desktop_handoff_consumed',
                message: 'The desktop handoff code has already been used.',
                retryable: false
              }
            };
          }
          if (handoff.expires_at <= input.command.currentTime) {
            return {
              ok: false,
              error: {
                code: 'desktop_handoff_expired',
                message: 'The desktop handoff code has expired.',
                retryable: false
              }
            };
          }

          const session = sql
            .exec<{ user_id: string; expires_at: number }>(
              'SELECT user_id, expires_at FROM sessions WHERE id = ?',
              handoff.session_id
            )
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

          const createdAt = input.command.currentTime;
          const sessionId = crypto.randomUUID();
          const sessionExpiresAt =
            createdAt + sessionLifetimeMilliseconds;
          sql.exec(
            'UPDATE desktop_handoffs SET consumed_at = ? WHERE code_hash = ?',
            createdAt,
            operation.codeHash
          );
          sql.exec(
            'INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
            sessionId,
            input.command.userId,
            createdAt,
            sessionExpiresAt
          );
          const result: DesktopSessionResult = {
            ok: true,
            kind: 'desktopSession',
            user: {
              id: userRow.id,
              name: userRow.name,
              displayName: userRow.display_name
            },
            sessionId,
            expiresAt: sessionExpiresAt
          };
          sql.exec(
            'INSERT INTO processed_commands (command_id, command_type, result_json, created_at) VALUES (?, ?, ?, ?)',
            input.command.commandId,
            'desktop.handoff.exchange',
            JSON.stringify(result),
            createdAt
          );
          return result;
        });
      }
    )
  }
}).createMachine({
  id: 'user',
  initial: 'initializing',
  context: ({ input }) => ({
    storage: input.storage,
    environment: input.environment,
    pairing: input.pairing,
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
          guard: ({ context }) => context.queuedCommands[0]?.type === 'session.read',
          target: 'readingSession',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) =>
            context.queuedCommands[0]?.type === 'account.profile.update',
          target: 'updatingAccountProfile',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) =>
            context.queuedCommands[0]?.type === 'account.delete',
          target: 'deletingAccount',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) =>
            context.queuedCommands[0]?.type === 'live.session.requested',
          target: 'requestingLiveSession',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) =>
            context.queuedCommands[0]?.type === 'thinking.session.requested',
          target: 'requestingThinkingSession',
          actions: 'dequeueCommand'
        },
        {
          guard: ({ context }) =>
            context.queuedCommands[0]?.type === 'live.ticket.consume',
          target: 'consumingLiveTicket',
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
        },
        {
          guard: ({ context }) =>
            context.queuedCommands[0]?.type === 'desktop.handoff',
          target: 'processingDesktopHandoff',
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
        'session.read': {
          target: 'readingSession',
          actions: 'activateCommand'
        },
        'account.profile.update': {
          target: 'updatingAccountProfile',
          actions: 'activateCommand'
        },
        'account.delete': {
          target: 'deletingAccount',
          actions: 'activateCommand'
        },
        'live.session.requested': {
          target: 'requestingLiveSession',
          actions: 'activateCommand'
        },
        'thinking.session.requested': {
          target: 'requestingThinkingSession',
          actions: 'activateCommand'
        },
        'vision.session.requested': {
          target: 'requestingVisionSession',
          actions: 'activateCommand'
        },
        'live.ticket.consume': {
          target: 'consumingLiveTicket',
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
        },
        'desktop.handoff': {
          target: 'processingDesktopHandoff',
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
    readingSession: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'readSession',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'session.read') {
            throw new Error('A session read command is required.');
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
                code: 'session_read_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The session could not be read.',
                retryable: true
              }
            })
          })
        }
      }
    },
    updatingAccountProfile: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'updateAccountProfile',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'account.profile.update') {
            throw new Error('An account profile update command is required.');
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
                code: 'account_profile_update_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The account profile could not be updated.',
                retryable: true
              }
            })
          })
        }
      }
    },
    deletingAccount: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'deleteAccount',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'account.delete') {
            throw new Error('An account deletion command is required.');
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
            result: ({ event }) => ({
              ok: false,
              error: {
                code: 'account_delete_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The account could not be deleted.',
                retryable: true
              }
            })
          })
        }
      }
    },
    requestingLiveSession: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'requestLiveSession',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'live.session.requested') {
            throw new Error('A live session command is required.');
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
            result: ({ event }) => ({
              ok: false,
              error: {
                code: 'live_session_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The live session could not be created.',
                retryable: true
              }
            })
          })
        }
      }
    },
    requestingThinkingSession: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'requestThinkingSession',
        input: ({ context }) => {
          if (
            context.activeCommand?.type !== 'thinking.session.requested'
          ) {
            throw new Error('A thinking session command is required.');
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
            result: ({ event }) => ({
              ok: false,
              error: {
                code: 'thinking_session_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The thinking session could not be created.',
                retryable: true
              }
            })
          })
        }
      }
    },
    requestingVisionSession: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'requestVisionSession',
        input: ({ context }) => {
          if (
            context.activeCommand?.type !== 'vision.session.requested'
          ) {
            throw new Error('A vision session command is required.');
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
            result: ({ event }) => ({
              ok: false,
              error: {
                code: 'vision_session_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The vision session could not be created.',
                retryable: true
              }
            })
          })
        }
      }
    },
    consumingLiveTicket: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'consumeLiveTicket',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'live.ticket.consume') {
            throw new Error('A live ticket command is required.');
          }
          return {
            storage: context.storage,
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
            result: ({ event }) => ({
              ok: false,
              error: {
                code: 'live_ticket_consume_failed',
                message:
                  event.error instanceof Error
                    ? event.error.message
                    : 'The live ticket could not be consumed.',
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
              ({
                ok: false,
                error: {
                  code: 'pairing_start_failed',
                  message:
                    event.error instanceof Error
                      ? event.error.message
                      : 'The pairing code could not be created.',
                  retryable: true
                }
              })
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
              ({
                ok: false,
                error: {
                  code: 'pairing_status_failed',
                  message:
                    event.error instanceof Error
                      ? event.error.message
                      : 'The pairing status could not be read.',
                  retryable: true
                }
              })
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
              ({
                ok: false,
                error: {
                  code: 'pairing_cancel_failed',
                  message:
                    event.error instanceof Error
                      ? event.error.message
                      : 'The pairing could not be cancelled.',
                  retryable: true
                }
              })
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
              ({
                ok: false,
                error: {
                  code: 'pairing_claim_failed',
                  message:
                    event.error instanceof Error
                      ? event.error.message
                      : 'The device could not be linked.',
                  retryable: true
                }
              })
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
              ({
                ok: false,
                error: {
                  code: 'pairing_options_failed',
                  message:
                    event.error instanceof Error
                      ? event.error.message
                      : 'The passkey options could not be created.',
                  retryable: true
                }
              })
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
              ({
                ok: false,
                error: {
                  code: 'pairing_verification_failed',
                  message:
                    event.error instanceof Error
                      ? event.error.message
                      : 'The passkey could not be verified.',
                  retryable: false
                }
              })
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
              ({
                ok: false,
                error: {
                  code: 'pairing_persistence_failed',
                  message:
                    event.error instanceof Error
                      ? event.error.message
                      : 'The passkey could not be saved.',
                  retryable: true
                }
              })
          })
        }
      }
    },
    processingDesktopHandoff: {
      on: {
        '*': { actions: 'queueCommand' }
      },
      invoke: {
        src: 'desktopHandoff',
        input: ({ context }) => {
          if (context.activeCommand?.type !== 'desktop.handoff') {
            throw new Error('A desktop handoff command is required.');
          }
          return {
            storage: context.storage,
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
              ({
                ok: false,
                error: {
                  code: 'desktop_handoff_failed',
                  message:
                    event.error instanceof Error
                      ? event.error.message
                      : 'The desktop handoff could not be processed.',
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

type UserFetchContext = {
  request: Request;
  storage: DurableObjectStorage;
  environment: WorkerEnvironment;
  userId: string | null;
  user: PasskeyUser | null;
  clientSocket: WebSocket | null;
  serverSocket: WebSocket | null;
  context: string;
  response: Response | null;
};

const relayAttachment = fromPromise<
  void,
  {
    environment: WorkerEnvironment;
    serverSocket: WebSocket;
    user: PasskeyUser;
    context: string;
  }
>(async ({ input }) => {
  try {
    await attachVertexRelay(
      input.environment,
      input.serverSocket,
      input.user,
      { systemInstructions: input.context }
    );
  } catch (error) {
    const liveError = error instanceof LiveProviderError ? error : null;
    try {
      input.serverSocket.send(
        JSON.stringify({
          type: 'error',
          error: {
            code: liveError?.code ?? 'live_relay_failed',
            message:
              error instanceof Error
                ? error.message
                : 'The live relay could not be established.',
            retryable: liveError?.retryable ?? true
          }
        })
      );
    } catch {
      // * The client socket may already be closed.
    }
    try {
      input.serverSocket.close(
        1011,
        'The live relay could not be established.'
      );
    } catch {
      // * The client socket may already be closed.
    }
  }
});

export const userFetchMachine = setup({
  types: {
    context: {} as UserFetchContext,
    input: {} as {
      request: Request;
      storage: DurableObjectStorage;
      environment: WorkerEnvironment;
    },
    output: {} as Response
  },
  actors: {
    findUser: fromPromise<
      PasskeyUser | null,
      { storage: DurableObjectStorage; userId: string }
    >(async ({ input }) => {
      const userRow = input.storage.sql
        .exec<{ id: string; name: string; display_name: string }>(
          'SELECT id, name, display_name FROM user_profile WHERE id = ?',
          input.userId
        )
        .toArray()[0];
      if (!userRow) return null;
      return {
        id: userRow.id,
        name: userRow.name,
        displayName: userRow.display_name
      };
    }),
    openWebSocketPair: fromPromise<
      { clientSocket: WebSocket; serverSocket: WebSocket },
      Record<string, never>
    >(async () => {
      const webSocketPair = new WebSocketPair();
      const [clientSocket, serverSocket] = Object.values(
        webSocketPair
      ) as [WebSocket, WebSocket];
      serverSocket.accept();
      return { clientSocket, serverSocket };
    })
  }
}).createMachine({
  id: 'userFetch',
  context: ({ input }) => ({
    request: input.request,
    storage: input.storage,
    environment: input.environment,
    userId:
      /^\/user\/([^/]{1,200})\/ws$/.exec(
        new URL(input.request.url).pathname
      )?.[1] ?? null,
    user: null,
    clientSocket: null,
    serverSocket: null,
    context: (() => {
      try {
        const encoded =
          input.request.headers.get('x-agent-please-live-context');
        return encoded
          ? new TextDecoder().decode(isoBase64URL.toBuffer(encoded))
          : '';
      } catch {
        return '';
      }
    })(),
    response: null
  }),
  initial: 'validating',
  output: ({ context }) =>
    context.response ??
    Response.json(
      {
        error: {
          code: 'live_relay_failed',
          message: 'The live relay could not be established.'
        }
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    ),
  states: {
    validating: {
      always: [
        {
          guard: ({ context }) => !context.userId,
          target: 'failed',
          actions: assign({
            response: () =>
              Response.json(
                { error: { code: 'not_found', message: 'Not found.' } },
                { status: 404, headers: { 'Cache-Control': 'no-store' } }
              )
          })
        },
        {
          guard: ({ context }) =>
            context.request.headers.get('upgrade')?.toLowerCase() !==
            'websocket',
          target: 'failed',
          actions: assign({
            response: () =>
              Response.json(
                {
                  error: {
                    code: 'websocket_required',
                    message: 'A WebSocket upgrade is required.'
                  }
                },
                { status: 426, headers: { 'Cache-Control': 'no-store' } }
              )
          })
        },
        {
          guard: ({ context }) =>
            context.request.headers.get(
              'x-agent-please-live-provider'
            ) !== 'vertex-gemini',
          target: 'failed',
          actions: assign({
            response: () =>
              Response.json(
                {
                  error: {
                    code: 'live_relay_unsupported',
                    message: 'This provider does not use a relay WebSocket.'
                  }
                },
                { status: 400, headers: { 'Cache-Control': 'no-store' } }
              )
          })
        },
        { target: 'lookingUpUser' }
      ]
    },
    lookingUpUser: {
      invoke: {
        src: 'findUser',
        input: ({ context }) => ({
          storage: context.storage,
          userId: context.userId as string
        }),
        onDone: [
          {
            guard: ({ event }) => event.output === null,
            target: 'failed',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    error: {
                      code: 'user_not_found',
                      message: 'The user is not registered.'
                    }
                  },
                  { status: 401, headers: { 'Cache-Control': 'no-store' } }
                )
            })
          },
          {
            target: 'openingSocket',
            actions: assign({
              user: ({ event }) => event.output
            })
          }
        ],
        onError: {
          target: 'failed',
          actions: assign({
            response: () =>
              Response.json(
                {
                  error: {
                    code: 'live_relay_failed',
                    message: 'The live relay could not be established.'
                  }
                },
                { status: 500, headers: { 'Cache-Control': 'no-store' } }
              )
          })
        }
      }
    },
    openingSocket: {
      invoke: {
        src: 'openWebSocketPair',
        input: {},
        onDone: {
          target: 'startingRelay',
          actions: assign({
            clientSocket: ({ event }) => event.output.clientSocket,
            serverSocket: ({ event }) => event.output.serverSocket
          })
        },
        onError: {
          target: 'failed',
          actions: assign({
            response: () =>
              Response.json(
                {
                  error: {
                    code: 'live_relay_failed',
                    message: 'The live relay could not be established.'
                  }
                },
                { status: 500, headers: { 'Cache-Control': 'no-store' } }
              )
          })
        }
      }
    },
    startingRelay: {
      entry: [
        ({ context }) => {
          const relayActor = createActor(relayAttachment, {
            input: {
              environment: context.environment,
              serverSocket: context.serverSocket as WebSocket,
              user: context.user as PasskeyUser,
              context: context.context
            }
          }).start();
          relayActor.subscribe({
            complete: () => relayActor.stop()
          });
        },
        assign({
          response: ({ context }) =>
            new Response(null, {
              status: 101,
              webSocket: context.clientSocket as WebSocket
            })
        })
      ],
      always: 'responding'
    },
    responding: { type: 'final' },
    failed: { type: 'final' }
  }
});
