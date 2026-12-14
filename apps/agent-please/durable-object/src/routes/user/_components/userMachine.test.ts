import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { env } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { createActor, fromPromise, waitFor, type Actor } from 'xstate';
import { describe, expect, test } from 'vitest';
import type { User } from '../user.js';
import {
  userMachine,
  type DesktopHandoffCommand,
  type PasskeyUser,
  type RegistrationCommand,
  type RegistrationResult,
  type ThinkingSessionInput,
  type ThinkingSessionResult,
  type UserCommand,
  type UserResult,
  type VerifiedRegistration
} from './userMachine.js';

const user: PasskeyUser = {
  id: 'user-id',
  name: 'ada@example.com',
  displayName: 'Ada Lovelace'
};

const command: RegistrationCommand = {
  type: 'registration.verify',
  commandId: 'registration:ceremony-id',
  userId: user.id,
  userName: user.name,
  displayName: user.displayName,
  challenge: 'challenge',
  expectedOrigin: 'https://agentp.lease',
  expectedRpId: 'agentp.lease',
  credential: {
    id: 'credential-id',
    rawId: 'credential-id',
    type: 'public-key',
    response: {
      clientDataJSON: 'client-data',
      attestationObject: 'attestation-object'
    },
    clientExtensionResults: {}
  }
};

const registrationResult: RegistrationResult = {
  ok: true,
  kind: 'registration',
  user,
  sessionId: 'session-id',
  sessionExpiresAt: 1_800_000_000_000
};

const verification: VerifiedRegistration = {
  credentialId: 'credential-id',
  publicKey: new Uint8Array([1, 2, 3, 4]),
  counter: 0,
  transports: ['internal'],
  deviceType: 'singleDevice',
  backedUp: false
};

function startTestActor(
  storage: DurableObjectStorage,
  overrides: {
    verificationError?: unknown;
    persistenceError?: unknown;
    persistenceResult?: RegistrationResult;
  } = {}
) {
  return createActor(
    userMachine.provide({
      actors: {
        initializeStorage: fromPromise(async () => { }),
        verifyRegistration: fromPromise(async () => {
          if (overrides.verificationError) throw overrides.verificationError;
          return verification;
        }),
        persistRegistration: fromPromise(async () => {
          if (overrides.persistenceError) throw overrides.persistenceError;
          return overrides.persistenceResult ?? registrationResult;
        })
      }
    }),
    { input: { storage, environment: env, pairing: env.PAIRING } }
  ).start();
}

function finishCommand(
  actor: Actor<typeof userMachine>,
  command: UserCommand
): Promise<UserResult> {
  return new Promise((resolve) => {
    const completed = actor.on('command.completed', (event) => {
      if (event.commandId !== command.commandId) return;
      completed.unsubscribe();
      failed.unsubscribe();
      resolve(event.result);
    });
    const failed = actor.on('command.failed', (event) => {
      if (event.commandId !== command.commandId) return;
      completed.unsubscribe();
      failed.unsubscribe();
      resolve(event.result);
    });
    actor.send(command);
  });
}

async function registerDesktopUser(actor: Actor<typeof userMachine>) {
  const registration = await finishCommand(actor, command);
  if (!registration.ok || registration.kind !== 'registration') {
    throw new Error('Expected a successful registration.');
  }
  return registration;
}

function startDesktopActor(state: { storage: DurableObjectStorage }) {
  return createActor(
    userMachine.provide({
      actors: {
        verifyRegistration: fromPromise(async () => verification)
      }
    }),
    {
      input: {
        storage: state.storage,
        environment: env,
        pairing: env.PAIRING
      }
    }
  ).start();
}

describe('user machine', () => {
  test('initializes before accepting registration', async () => {
    const actor = startTestActor({} as DurableObjectStorage);
    expect(actor.getSnapshot().value).toBe('initializing');

    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.stop();
  });

  test('verifies and persists a registration', async () => {
    const actor = startTestActor({} as DurableObjectStorage);
    const completed = new Promise<UserResult>((resolve) => {
      actor.on('command.completed', (event) => resolve(event.result));
    });

    actor.send(command);

    expect(await completed).toEqual(registrationResult);
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.stop();
  });

  test('queues commands received while another command is in flight', async () => {
    const actor = startTestActor({} as DurableObjectStorage);
    const completedCommands: string[] = [];
    actor.on('command.completed', (event) => {
      completedCommands.push(event.commandId);
    });
    const secondCommand: RegistrationCommand = {
      ...command,
      commandId: 'registration:second-ceremony-id'
    };

    actor.send(command);
    actor.send(secondCommand);

    await waitFor(
      actor,
      (snapshot) => snapshot.matches('idle') && completedCommands.length === 2
    );
    expect(completedCommands).toEqual([
      'registration:ceremony-id',
      'registration:second-ceremony-id'
    ]);
    actor.stop();
  });

  test('reports verification failures', async () => {
    const actor = startTestActor({} as DurableObjectStorage, {
      verificationError: new Error('bad attestation')
    });
    const failed = new Promise<UserResult>((resolve) => {
      actor.on('command.failed', (event) => resolve(event.result));
    });

    actor.send(command);

    const result = await failed;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('registration_verification_failed');
      expect(result.error.message).toBe('bad attestation');
    }
    actor.stop();
  });

  test('reports persistence failures as retryable', async () => {
    const actor = startTestActor({} as DurableObjectStorage, {
      persistenceError: new Error('disk full')
    });
    const failed = new Promise<UserResult>((resolve) => {
      actor.on('command.failed', (event) => resolve(event.result));
    });

    actor.send(command);

    const result = await failed;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('registration_persistence_failed');
      expect(result.error.retryable).toBe(true);
    }
    actor.stop();
  });

  test('writes relational rows and returns the stored result for a duplicate command', async () => {
    const stub = env.USER.getByName('user-id');
    await runInDurableObject(stub, async (_instance: User, state) => {
      const actor = createActor(
        userMachine.provide({
          actors: {
            verifyRegistration: fromPromise(async () => verification)
          }
        }),
        {
          input: {
            storage: state.storage,
            environment: env,
            pairing: env.PAIRING
          }
        }
      ).start();

      const firstCompletion = new Promise<UserResult>((resolve) => {
        actor.on('command.completed', (event) => resolve(event.result));
      });
      actor.send(command);
      expect(await firstCompletion).toMatchObject({ ok: true, kind: 'registration', user });
      await waitFor(actor, (snapshot) => snapshot.matches('idle'));

      const secondCompletion = new Promise<UserResult>((resolve) => {
        actor.on('command.completed', (event) => resolve(event.result));
      });
      actor.send(command);
      expect(await secondCompletion).toMatchObject({ ok: true, kind: 'registration', user });
      await waitFor(actor, (snapshot) => snapshot.matches('idle'));

      const profile = state.storage.sql
        .exec<{
          id: string;
          webauthn_user_id: string;
          name: string;
          display_name: string;
        }>('SELECT id, webauthn_user_id, name, display_name FROM user_profile')
        .one();
      expect(profile).toEqual({
        id: user.id,
        webauthn_user_id: isoBase64URL.fromBuffer(new TextEncoder().encode(user.id)),
        name: user.name,
        display_name: user.displayName
      });

      const passkey = state.storage.sql
        .exec<{
          id: string;
          user_id: string;
          counter: number;
          transports: string;
          device_type: string;
          backed_up: number;
        }>(
          'SELECT id, user_id, counter, transports, device_type, backed_up FROM passkeys'
        )
        .one();
      expect(passkey).toEqual({
        id: verification.credentialId,
        user_id: user.id,
        counter: 0,
        transports: JSON.stringify(verification.transports),
        device_type: verification.deviceType,
        backed_up: 0
      });

      expect(
        state.storage.sql
          .exec<{ count: number }>('SELECT COUNT(*) AS count FROM processed_commands')
          .one().count
      ).toBe(1);
      expect(
        state.storage.sql
          .exec<{ count: number }>('SELECT COUNT(*) AS count FROM passkeys')
          .one().count
      ).toBe(1);
      actor.stop();
    });
  });

  test('creates a session and reads and revokes it', async () => {
    const stub = env.USER.getByName('user-id');
    await runInDurableObject(stub, async (_instance: User, state) => {
      const actor = createActor(
        userMachine.provide({
          actors: {
            verifyRegistration: fromPromise(async () => verification),
            verifyLogin: fromPromise(async () => ({
              credentialId: verification.credentialId,
              newCounter: 1
            }))
          }
        }),
        {
          input: {
            storage: state.storage,
            environment: env,
            pairing: env.PAIRING
          }
        }
      ).start();
      const completions: UserResult[] = [];
      actor.on('command.completed', (event) => {
        completions.push(event.result);
      });

      actor.send(command);
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 1
      );

      actor.send({
        type: 'login.verify',
        commandId: 'login:ceremony-id',
        userId: user.id,
        challenge: 'challenge',
        expectedOrigin: 'https://agentp.lease',
        expectedRpId: 'agentp.lease',
        credential: {
          id: 'credential-id',
          rawId: 'credential-id',
          type: 'public-key',
          response: {
            clientDataJSON: 'client-data',
            authenticatorData: 'authenticator-data',
            signature: 'signature',
            userHandle: 'user-handle'
          },
          clientExtensionResults: {}
        }
      });
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 2
      );

      const loginResult = completions[1];
      expect(loginResult).toMatchObject({ ok: true, kind: 'login', user });
      if (!loginResult.ok || loginResult.kind !== 'login') {
        throw new Error('Expected a successful login result.');
      }

      actor.send({
        type: 'session.read',
        commandId: 'session:read:1',
        userId: user.id,
        sessionId: loginResult.sessionId
      });
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 3
      );
      expect(completions[2]).toMatchObject({ ok: true, kind: 'session', user });

      actor.send({
        type: 'session.revoke',
        commandId: 'session:revoke:1',
        userId: user.id,
        sessionId: loginResult.sessionId
      });
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 4
      );
      expect(completions[3]).toMatchObject({ ok: true, kind: 'session' });
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            'SELECT COUNT(*) AS count FROM sessions WHERE id = ?',
            loginResult.sessionId
          )
          .one().count
      ).toBe(0);
      actor.stop();
    });
  });

  test('updates account metadata and returns the stored result for a replay', async () => {
    const stub = env.USER.getByName('account-profile-user');
    await runInDurableObject(stub, async (_instance: User, state) => {
      const actor = startDesktopActor(state);
      try {
        await registerDesktopUser(actor);
        const updateCommand = {
          type: 'account.profile.update',
          commandId: 'account-profile:1',
          userId: user.id,
          name: 'ada@example.com',
          displayName: 'Ada Lovelace'
        } as const;
        const updated = await finishCommand(actor, updateCommand);
        expect(updated).toEqual({
          ok: true,
          kind: 'accountProfile',
          user: {
            id: user.id,
            name: 'ada@example.com',
            displayName: 'Ada Lovelace'
          }
        });
        expect(await finishCommand(actor, updateCommand)).toEqual(updated);

        const profile = state.storage.sql
          .exec<{ name: string; display_name: string }>(
            'SELECT name, display_name FROM user_profile WHERE id = ?',
            user.id
          )
          .one();
        expect(profile).toEqual({
          name: 'ada@example.com',
          display_name: 'Ada Lovelace'
        });
      } finally {
        actor.stop();
      }
    });
  });

  test('deletes account data and invalidates the session', async () => {
    const stub = env.USER.getByName('account-delete-user');
    await runInDurableObject(stub, async (_instance: User, state) => {
      const actor = startDesktopActor(state);
      try {
        const registration = await registerDesktopUser(actor);
        const deleted = await finishCommand(actor, {
          type: 'account.delete',
          commandId: 'account-delete:1',
          userId: user.id,
          sessionId: registration.sessionId
        });
        expect(deleted).toEqual({
          ok: true,
          kind: 'accountDeleted'
        });

        for (const table of [
          'user_profile',
          'passkeys',
          'sessions',
          'live_tickets',
          'device_pairings',
          'desktop_handoffs',
          'processed_commands'
        ]) {
          const count = state.storage.sql
            .exec<{ count: number }>(
              `SELECT COUNT(*) AS count FROM ${table}`
            )
            .one().count;
          expect(count).toBe(0);
        }

        const session = await finishCommand(actor, {
          type: 'session.read',
          commandId: 'session-read:after-delete',
          userId: user.id,
          sessionId: registration.sessionId
        });
        expect(session).toEqual({
          ok: false,
          error: {
            code: 'session_invalid',
            message: 'The session is invalid or has expired.',
            retryable: false
          }
        });
      } finally {
        actor.stop();
      }
    });
  });

  test('creates and exchanges a desktop handoff', async () => {
    const stub = env.USER.getByName('desktop-handoff-user');
    await runInDurableObject(stub, async (_instance: User, state) => {
      const actor = startDesktopActor(state);
      try {
        const registration = await registerDesktopUser(actor);
        const currentTime = Date.now();
        const createCommand: DesktopHandoffCommand = {
          type: 'desktop.handoff',
          commandId: 'desktop-handoff:create-code-hash',
          userId: user.id,
          currentTime,
          operation: {
            kind: 'create',
            sessionId: registration.sessionId,
            codeHash: 'create-code-hash',
            codeChallenge: 'create-code-challenge',
            redirectUri: 'agentplease://auth/callback'
          }
        };
        const handoff = await finishCommand(actor, createCommand);

        expect(handoff).toEqual({
          ok: true,
          kind: 'desktopHandoff',
          user,
          expiresAt: currentTime + 120_000
        });
        expect(await finishCommand(actor, createCommand)).toEqual(handoff);
        expect(
          state.storage.sql
            .exec<{ count: number }>(
              'SELECT COUNT(*) AS count FROM desktop_handoffs'
            )
            .one().count
        ).toBe(1);
        expect(
          state.storage.sql
            .exec<{
              code_hash: string;
              user_id: string;
              session_id: string;
              code_challenge: string;
              redirect_uri: string;
              expires_at: number;
              consumed_at: number | null;
            }>(
              `SELECT code_hash, user_id, session_id, code_challenge,
                      redirect_uri, expires_at, consumed_at
               FROM desktop_handoffs`
            )
            .one()
        ).toEqual({
          code_hash: 'create-code-hash',
          user_id: user.id,
          session_id: registration.sessionId,
          code_challenge: 'create-code-challenge',
          redirect_uri: 'agentplease://auth/callback',
          expires_at: currentTime + 120_000,
          consumed_at: null
        });

        const exchangeCommand: DesktopHandoffCommand = {
          type: 'desktop.handoff',
          commandId: 'desktop-exchange:create-code-hash',
          userId: user.id,
          currentTime: currentTime + 1_000,
          operation: {
            kind: 'exchange',
            codeHash: 'create-code-hash',
            codeChallenge: 'create-code-challenge',
            redirectUri: 'agentplease://auth/callback'
          }
        };
        const exchanged = await finishCommand(actor, exchangeCommand);
        expect(exchanged).toMatchObject({ ok: true, kind: 'desktopSession', user });
        if (!exchanged.ok || exchanged.kind !== 'desktopSession') {
          throw new Error('Expected a desktop session.');
        }
        expect(exchanged.expiresAt).toBe(
          currentTime + 1_000 + 30 * 24 * 60 * 60 * 1000
        );
        expect(
          state.storage.sql
            .exec<{ consumed_at: number | null }>(
              'SELECT consumed_at FROM desktop_handoffs WHERE code_hash = ?',
              'create-code-hash'
            )
            .one().consumed_at
        ).toBe(currentTime + 1_000);
        expect(
          state.storage.sql
            .exec<{ count: number }>('SELECT COUNT(*) AS count FROM sessions')
            .one().count
        ).toBe(2);

        const sessionRead = await finishCommand(actor, {
          type: 'session.read',
          commandId: 'session:read:desktop',
          userId: user.id,
          sessionId: exchanged.sessionId
        });
        expect(sessionRead).toMatchObject({ ok: true, kind: 'session', user });
      } finally {
        actor.stop();
      }
    });
  });

  test('rejects a desktop exchange with a PKCE mismatch without consuming it', async () => {
    const stub = env.USER.getByName('desktop-pkce-user');
    await runInDurableObject(stub, async (_instance: User, state) => {
      const actor = startDesktopActor(state);
      try {
        const registration = await registerDesktopUser(actor);
        const currentTime = Date.now();
        await finishCommand(actor, {
          type: 'desktop.handoff',
          commandId: 'desktop-handoff:pkce-code-hash',
          userId: user.id,
          currentTime,
          operation: {
            kind: 'create',
            sessionId: registration.sessionId,
            codeHash: 'pkce-code-hash',
            codeChallenge: 'expected-challenge',
            redirectUri: 'http://127.0.0.1:49152/callback'
          }
        });

        const rejected = await finishCommand(actor, {
          type: 'desktop.handoff',
          commandId: 'desktop-exchange:pkce-code-hash',
          userId: user.id,
          currentTime: currentTime + 1_000,
          operation: {
            kind: 'exchange',
            codeHash: 'pkce-code-hash',
            codeChallenge: 'wrong-challenge',
            redirectUri: 'http://127.0.0.1:49152/callback'
          }
        });
        expect(rejected).toMatchObject({
          ok: false,
          error: { code: 'desktop_pkce_mismatch' }
        });
        expect(
          state.storage.sql
            .exec<{ consumed_at: number | null }>(
              'SELECT consumed_at FROM desktop_handoffs WHERE code_hash = ?',
              'pkce-code-hash'
            )
            .one().consumed_at
        ).toBeNull();
        expect(
          state.storage.sql
            .exec<{ count: number }>('SELECT COUNT(*) AS count FROM sessions')
            .one().count
        ).toBe(1);

        const accepted = await finishCommand(actor, {
          type: 'desktop.handoff',
          commandId: 'desktop-exchange:pkce-code-hash',
          userId: user.id,
          currentTime: currentTime + 2_000,
          operation: {
            kind: 'exchange',
            codeHash: 'pkce-code-hash',
            codeChallenge: 'expected-challenge',
            redirectUri: 'http://127.0.0.1:49152/callback'
          }
        });
        expect(accepted).toMatchObject({ ok: true, kind: 'desktopSession', user });
      } finally {
        actor.stop();
      }
    });
  });

  test('returns the same desktop session for a replayed exchange', async () => {
    const stub = env.USER.getByName('desktop-replay-user');
    await runInDurableObject(stub, async (_instance: User, state) => {
      const actor = startDesktopActor(state);
      try {
        const registration = await registerDesktopUser(actor);
        const currentTime = Date.now();
        await finishCommand(actor, {
          type: 'desktop.handoff',
          commandId: 'desktop-handoff:replay-code-hash',
          userId: user.id,
          currentTime,
          operation: {
            kind: 'create',
            sessionId: registration.sessionId,
            codeHash: 'replay-code-hash',
            codeChallenge: 'replay-challenge',
            redirectUri: 'http://[::1]:65535/callback'
          }
        });
        const exchangeCommand: DesktopHandoffCommand = {
          type: 'desktop.handoff',
          commandId: 'desktop-exchange:replay-code-hash',
          userId: user.id,
          currentTime: currentTime + 1_000,
          operation: {
            kind: 'exchange',
            codeHash: 'replay-code-hash',
            codeChallenge: 'replay-challenge',
            redirectUri: 'http://[::1]:65535/callback'
          }
        };

        const first = await finishCommand(actor, exchangeCommand);
        const second = await finishCommand(actor, exchangeCommand);
        expect(first).toMatchObject({ ok: true, kind: 'desktopSession', user });
        expect(second).toEqual(first);
        expect(
          state.storage.sql
            .exec<{ count: number }>('SELECT COUNT(*) AS count FROM sessions')
            .one().count
        ).toBe(2);

        const replayWithWrongVerifier = await finishCommand(actor, {
          ...exchangeCommand,
          operation: {
            ...exchangeCommand.operation,
            codeChallenge: 'different-challenge'
          }
        });
        expect(replayWithWrongVerifier).toMatchObject({
          ok: false,
          error: { code: 'desktop_pkce_mismatch' }
        });
        expect(
          state.storage.sql
            .exec<{ count: number }>('SELECT COUNT(*) AS count FROM sessions')
            .one().count
        ).toBe(2);
      } finally {
        actor.stop();
      }
    });
  });

  test('rejects an expired desktop handoff', async () => {
    const stub = env.USER.getByName('desktop-expiry-user');
    await runInDurableObject(stub, async (_instance: User, state) => {
      const actor = startDesktopActor(state);
      try {
        const registration = await registerDesktopUser(actor);
        const currentTime = Date.now();
        await finishCommand(actor, {
          type: 'desktop.handoff',
          commandId: 'desktop-handoff:expiry-code-hash',
          userId: user.id,
          currentTime,
          operation: {
            kind: 'create',
            sessionId: registration.sessionId,
            codeHash: 'expiry-code-hash',
            codeChallenge: 'expiry-challenge',
            redirectUri: 'agentplease://auth/callback'
          }
        });

        const expired = await finishCommand(actor, {
          type: 'desktop.handoff',
          commandId: 'desktop-exchange:expiry-code-hash',
          userId: user.id,
          currentTime: currentTime + 120_000,
          operation: {
            kind: 'exchange',
            codeHash: 'expiry-code-hash',
            codeChallenge: 'expiry-challenge',
            redirectUri: 'agentplease://auth/callback'
          }
        });
        expect(expired).toMatchObject({
          ok: false,
          error: { code: 'desktop_handoff_expired' }
        });
        expect(
          state.storage.sql
            .exec<{ consumed_at: number | null }>(
              'SELECT consumed_at FROM desktop_handoffs WHERE code_hash = ?',
              'expiry-code-hash'
            )
            .one().consumed_at
        ).toBeNull();
        expect(
          state.storage.sql
            .exec<{ count: number }>('SELECT COUNT(*) AS count FROM sessions')
            .one().count
        ).toBe(1);
      } finally {
        actor.stop();
      }
    });
  });

  test('rejects a desktop exchange with a different redirect URI', async () => {
    const stub = env.USER.getByName('desktop-redirect-user');
    await runInDurableObject(stub, async (_instance: User, state) => {
      const actor = startDesktopActor(state);
      try {
        const registration = await registerDesktopUser(actor);
        const currentTime = Date.now();
        await finishCommand(actor, {
          type: 'desktop.handoff',
          commandId: 'desktop-handoff:redirect-code-hash',
          userId: user.id,
          currentTime,
          operation: {
            kind: 'create',
            sessionId: registration.sessionId,
            codeHash: 'redirect-code-hash',
            codeChallenge: 'redirect-challenge',
            redirectUri: 'agentplease://auth/callback'
          }
        });

        const rejected = await finishCommand(actor, {
          type: 'desktop.handoff',
          commandId: 'desktop-exchange:redirect-code-hash',
          userId: user.id,
          currentTime: currentTime + 1_000,
          operation: {
            kind: 'exchange',
            codeHash: 'redirect-code-hash',
            codeChallenge: 'redirect-challenge',
            redirectUri: 'http://127.0.0.1:49152/callback'
          }
        });
        expect(rejected).toMatchObject({
          ok: false,
          error: { code: 'desktop_redirect_mismatch' }
        });
        expect(
          state.storage.sql
            .exec<{ consumed_at: number | null }>(
              'SELECT consumed_at FROM desktop_handoffs WHERE code_hash = ?',
              'redirect-code-hash'
            )
            .one().consumed_at
        ).toBeNull();

        const accepted = await finishCommand(actor, {
          type: 'desktop.handoff',
          commandId: 'desktop-exchange:redirect-code-hash',
          userId: user.id,
          currentTime: currentTime + 2_000,
          operation: {
            kind: 'exchange',
            codeHash: 'redirect-code-hash',
            codeChallenge: 'redirect-challenge',
            redirectUri: 'agentplease://auth/callback'
          }
        });
        expect(accepted).toMatchObject({ ok: true, kind: 'desktopSession', user });
      } finally {
        actor.stop();
      }
    });
  });

  test('creates a thinking session through the provider actor', async () => {
    const stub = env.USER.getByName('thinking-session-user');
    await runInDurableObject(stub, async (_instance: User, state) => {
      const actor = createActor(
        userMachine.provide({
          actors: {
            verifyRegistration: fromPromise(async () => verification),
            requestThinkingSession: fromPromise<
                ThinkingSessionResult,
                ThinkingSessionInput
              >(async () => ({
                ok: true,
                kind: 'thinkingSession',
                sessionId: 'thinking-session',
                provider: 'amazon-ergo',
                transport: {
                  type: 'aws.bedrock',
                  region: 'us-east-1',
                  modelId: 'us.amazon.ergo-1.0',
                  credentials: {
                    accessKeyId: 'temporary-access-key',
                    secretAccessKey: 'temporary-secret-key',
                    sessionToken: 'temporary-session-token',
                    expiresAt: '2026-12-09T20:45:00Z'
                  }
                }
              })
            )
          }
        }),
        {
          input: {
            storage: state.storage,
            environment: env,
            pairing: env.PAIRING
          }
        }
      ).start();
      try {
        const registration = await registerDesktopUser(actor);
        const result = await finishCommand(actor, {
          type: 'thinking.session.requested',
          commandId: 'thinking:1',
          userId: user.id,
          sessionId: registration.sessionId
        });

        expect(result).toMatchObject({
          ok: true,
          kind: 'thinkingSession',
          sessionId: 'thinking-session',
          provider: 'amazon-ergo'
        });
      } finally {
        actor.stop();
      }
    });
  });

  });
