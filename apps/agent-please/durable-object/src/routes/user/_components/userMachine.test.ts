import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { env } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { createActor, fromPromise, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import type { User } from '../user.js';
import type {
  PasskeyUser,
  RealtimeServerMessage,
  RegistrationCommand,
  RegistrationResult,
  UserResult,
  VerifiedRegistration
} from '../../../lib/types.js';
import { userMachine } from './userMachine.js';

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
    { input: { storage, pairing: env.PAIRING } }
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
        { input: { storage: state.storage, pairing: env.PAIRING } }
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

  test('creates a session and reads, increments, and revokes it', async () => {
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
        { input: { storage: state.storage, pairing: env.PAIRING } }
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
        type: 'counter.read',
        commandId: 'counter:read:1',
        userId: user.id,
        sessionId: loginResult.sessionId
      });
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 3
      );
      expect(completions[2]).toMatchObject({ ok: true, kind: 'counter', counter: 0 });

      actor.send({
        type: 'counter.increment',
        commandId: 'counter:increment:1',
        userId: user.id,
        sessionId: loginResult.sessionId
      });
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 4
      );
      expect(completions[3]).toMatchObject({
        ok: true,
        kind: 'counter',
        counter: 1,
        version: 1
      });

      actor.send({
        type: 'counter.increment',
        commandId: 'counter:increment:1',
        userId: user.id,
        sessionId: loginResult.sessionId
      });
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 5
      );
      expect(completions[4]).toMatchObject({
        ok: true,
        kind: 'counter',
        counter: 1,
        version: 1
      });
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            'SELECT COUNT(*) AS count FROM processed_commands WHERE command_id = ?',
            'counter:increment:1'
          )
          .one().count
      ).toBe(1);

      actor.send({
        type: 'session.revoke',
        commandId: 'session:revoke:1',
        userId: user.id,
        sessionId: loginResult.sessionId
      });
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 6
      );
      expect(completions[5]).toMatchObject({ ok: true, kind: 'session' });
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

  test('broadcasts only counter changes and consumes realtime tickets once', async () => {
    const realtimeUser: PasskeyUser = {
      ...user,
      id: crypto.randomUUID()
    };
    const realtimeCommand: RegistrationCommand = {
      ...command,
      userId: realtimeUser.id
    };
    const stub = env.USER.getByName(realtimeUser.id);
    await runInDurableObject(stub, async (_instance: User, state) => {
      const broadcasts: RealtimeServerMessage[] = [];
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
            pairing: env.PAIRING,
            broadcast: (message) => broadcasts.push(message)
          }
        }
      ).start();
      const completions: UserResult[] = [];
      const failures: UserResult[] = [];
      actor.on('command.completed', (event) => {
        completions.push(event.result);
      });
      actor.on('command.failed', (event) => {
        failures.push(event.result);
      });

      actor.send(realtimeCommand);
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 1
      );

      actor.send({
        type: 'login.verify',
        commandId: 'login:realtime-ceremony',
        userId: realtimeUser.id,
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
      if (!loginResult.ok || loginResult.kind !== 'login') {
        throw new Error('Expected a successful login result.');
      }

      actor.send({
        type: 'counter.read',
        commandId: 'counter:read:realtime',
        userId: realtimeUser.id,
        sessionId: loginResult.sessionId
      });
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 3
      );
      expect(broadcasts).toEqual([]);

      actor.send({
        type: 'counter.increment',
        commandId: 'counter:increment:realtime',
        userId: realtimeUser.id,
        sessionId: loginResult.sessionId
      });
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 4
      );
      expect(broadcasts).toEqual([
        { type: 'counter.updated', payload: { counter: 1, version: 1 } }
      ]);

      const currentTime = Date.now();
      actor.send({
        type: 'realtime.ticket',
        commandId: 'realtime:ticket:1',
        userId: realtimeUser.id,
        sessionId: loginResult.sessionId,
        currentTime
      });
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 5
      );
      const ticketResult = completions[4];
      if (!ticketResult.ok || ticketResult.kind !== 'realtimeTicket') {
        throw new Error('Expected a realtime ticket.');
      }
      expect(ticketResult.userId).toBe(realtimeUser.id);
      expect(ticketResult.expiresAt).toBeGreaterThan(currentTime);

      actor.send({
        type: 'realtime.ticket.consume',
        commandId: 'realtime:consume:1',
        userId: realtimeUser.id,
        ticket: ticketResult.ticket,
        currentTime
      });
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && completions.length === 6
      );
      expect(completions[5]).toMatchObject({
        ok: true,
        kind: 'realtimeTicketConsumed',
        userId: realtimeUser.id,
        sessionId: loginResult.sessionId
      });

      actor.send({
        type: 'realtime.ticket.consume',
        commandId: 'realtime:consume:2',
        userId: realtimeUser.id,
        ticket: ticketResult.ticket,
        currentTime
      });
      await waitFor(
        actor,
        (snapshot) => snapshot.matches('idle') && failures.length === 1
      );
      expect(failures[0]).toMatchObject({
        ok: false,
        error: { code: 'realtime_ticket_invalid' }
      });
      actor.stop();
    });
  });
});
