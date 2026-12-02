import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { env } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { createActor, fromPromise, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import type { User } from './user.js';
import type {
  PasskeyUser,
  RegistrationCommand,
  RegistrationResult,
  VerifiedRegistration
} from './types.js';
import { userMachine } from './userMachine.js';

const user: PasskeyUser = {
  id: 'user-id',
  name: 'ada@example.com',
  displayName: 'Ada Lovelace'
};

const command: RegistrationCommand = {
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
        initializeStorage: fromPromise(async () => {}),
        verifyRegistration: fromPromise(async () => {
          if (overrides.verificationError) throw overrides.verificationError;
          return verification;
        }),
        persistRegistration: fromPromise(async () => {
          if (overrides.persistenceError) throw overrides.persistenceError;
          return overrides.persistenceResult ?? { ok: true, user };
        })
      }
    }),
    { input: { storage } }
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
    const completed = new Promise<Extract<RegistrationResult, { ok: true }>>(
      (resolve) => {
        actor.on('registration.completed', (event) => resolve(event.result));
      }
    );

    actor.send({ type: 'registration.requested', command });

    expect(await completed).toEqual({ ok: true, user });
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.stop();
  });

  test('queues commands received while another command is in flight', async () => {
    const actor = startTestActor({} as DurableObjectStorage);
    const completedCommands: string[] = [];
    actor.on('registration.completed', (event) => {
      completedCommands.push(event.commandId);
    });
    const secondCommand = {
      ...command,
      commandId: 'registration:second-ceremony-id'
    };

    actor.send({ type: 'registration.requested', command });
    actor.send({ type: 'registration.requested', command: secondCommand });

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
    const failed = new Promise<Extract<RegistrationResult, { ok: false }>>(
      (resolve) => {
        actor.on('registration.failed', (event) => resolve(event.result));
      }
    );

    actor.send({ type: 'registration.requested', command });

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
    const failed = new Promise<Extract<RegistrationResult, { ok: false }>>(
      (resolve) => {
        actor.on('registration.failed', (event) => resolve(event.result));
      }
    );

    actor.send({ type: 'registration.requested', command });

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
        { input: { storage: state.storage } }
      ).start();

      const firstCompletion = new Promise<Extract<RegistrationResult, { ok: true }>>(
        (resolve) => {
          actor.on('registration.completed', (event) => resolve(event.result));
        }
      );
      actor.send({ type: 'registration.requested', command });
      expect(await firstCompletion).toEqual({ ok: true, user });
      await waitFor(actor, (snapshot) => snapshot.matches('idle'));

      const secondCompletion = new Promise<Extract<RegistrationResult, { ok: true }>>(
        (resolve) => {
          actor.on('registration.completed', (event) => resolve(event.result));
        }
      );
      actor.send({ type: 'registration.requested', command });
      expect(await secondCompletion).toEqual({ ok: true, user });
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
        state.storage.sql.exec<{ value: number }>('SELECT value FROM counters').one()
          .value
      ).toBe(0);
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
});
