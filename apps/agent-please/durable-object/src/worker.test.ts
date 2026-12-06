import type {
  PublicKeyCredentialCreationOptionsJSON,
  RegistrationResponseJSON
} from '@simplewebauthn/server';
import { env, exports } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { createActor, fromPromise, waitFor } from 'xstate';
import { describe, expect, test, vi } from 'vitest';
import type { User } from './routes/user/user.js';
import type { RealtimeServerMessage, UserResult } from './lib/types.js';
import {
  webAuthnOrigins,
  workerMachine,
  type VerifyRegistrationInput
} from './workerMachine.js';

const transitionBaseUrl = 'https://agentp.lease/user';

test('Android WebAuthn origins extend the configured web origin', () => {
  const environment = {
    WEBAUTHN_ORIGIN: 'https://agentp.lease',
    WEBAUTHN_ANDROID_ORIGINS:
      'android:apk-key-hash:first, android:apk-key-hash:second'
  };

  expect(webAuthnOrigins(environment)).toEqual([
    'https://agentp.lease',
    'android:apk-key-hash:first',
    'android:apk-key-hash:second'
  ]);
});

test('Android WebAuthn origins default to the web origin only', () => {
  const environment = {
    WEBAUTHN_ORIGIN: 'https://agentp.lease'
  };

  expect(webAuthnOrigins(environment)).toEqual([
    'https://agentp.lease'
  ]);
});

const credential: RegistrationResponseJSON = {
  id: 'credential-id',
  rawId: 'credential-id',
  type: 'public-key',
  response: {
    clientDataJSON: 'client-data',
    attestationObject: 'attestation-object'
  },
  clientExtensionResults: {}
};

function postTransition(userId: string, body: unknown, cookie?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  return exports.default.fetch(`${transitionBaseUrl}/${userId}/transition`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
}

async function seedRealtimeUser(
  userId: string,
  sessionId: string,
  tickets: string[]
) {
  const stub = env.USER.getByName(userId);
  await runInDurableObject(stub, async (instance: User, state) => {
    await instance.transition({
      type: 'counter.read',
      commandId: `warmup:${crypto.randomUUID()}`,
      userId,
      sessionId: 'warmup'
    });
    const currentTime = Date.now();
    state.storage.transactionSync(() => {
      const { sql } = state.storage;
      sql.exec(
        'INSERT OR REPLACE INTO user_profile (singleton, id, webauthn_user_id, name, display_name, created_at) VALUES (1, ?, ?, ?, ?, ?)',
        userId,
        'webauthn-user-id',
        'ada@example.com',
        'Ada Lovelace',
        currentTime
      );
      sql.exec(
        'INSERT OR REPLACE INTO counters (user_id, value) VALUES (?, 0)',
        userId
      );
      sql.exec(
        'INSERT OR REPLACE INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
        sessionId,
        userId,
        currentTime,
        currentTime + 60_000
      );
      for (const ticket of tickets) {
        sql.exec(
          'INSERT INTO realtime_tickets (ticket, user_id, session_id, expires_at) VALUES (?, ?, ?, ?)',
          ticket,
          userId,
          sessionId,
          currentTime + 60_000
        );
      }
    });
  });
  return stub;
}

async function connectRealtime(
  userId: string,
  ticket: string
): Promise<WebSocket> {
  const response = await exports.default.fetch(
    `${transitionBaseUrl}/${userId}/ws?ticket=${encodeURIComponent(ticket)}`,
    {
      headers: {
        Upgrade: 'websocket',
        Origin: 'http://localhost:8787'
      }
    }
  );
  expect(response.status).toBe(101);
  const socket = response.webSocket;
  if (!socket) throw new Error('Expected a WebSocket in the response.');
  socket.accept();
  return socket;
}

function recordMessages(socket: WebSocket): RealtimeServerMessage[] {
  const messages: RealtimeServerMessage[] = [];
  socket.addEventListener('message', (event) => {
    messages.push(JSON.parse(event.data as string) as RealtimeServerMessage);
  });
  return messages;
}

describe('worker transition endpoint', () => {
  test('serves health and rejects unknown routes', async () => {
    const health = await exports.default.fetch('https://agentp.lease/healthz');
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok' });

    const missing = await exports.default.fetch('https://agentp.lease/api/unknown');
    expect(missing.status).toBe(404);
  });

  test('issues registration options and an encrypted challenge cookie', async () => {
    const response = await postTransition(crypto.randomUUID(), {
      type: 'registration.options.requested',
      payload: { name: 'ada@example.com', displayName: 'Ada Lovelace' }
    });

    expect(response.status).toBe(200);
    const body = await response.json<{
      type: string;
      payload: { options: PublicKeyCredentialCreationOptionsJSON };
    }>();
    expect(body.type).toBe('registration.options.issued');
    expect(body.payload.options.challenge.length).toBeGreaterThan(0);
    expect(body.payload.options.rp.id).toBe('localhost');
    expect(body.payload.options.user.name).toBe('ada@example.com');
    expect(body.payload.options.user.displayName).toBe('Ada Lovelace');
    expect(body.payload.options.authenticatorSelection?.residentKey).toBe('required');

    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('agent_please_registration=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Max-Age=300');
  });

  test('issues login options with a login challenge cookie', async () => {
    const response = await postTransition('anonymous', {
      type: 'login.options.requested',
      payload: {}
    });

    expect(response.status).toBe(200);
    const body = await response.json<{
      type: string;
      payload: { options: { challenge: string; rpId?: string } };
    }>();
    expect(body.type).toBe('login.options.issued');
    expect(body.payload.options.challenge.length).toBeGreaterThan(0);
    expect(body.payload.options.rpId).toBe('localhost');
    expect(response.headers.get('set-cookie')).toContain('agent_please_login=');
  });

  test('rejects counter reads without a session', async () => {
    const response = await postTransition('anonymous', {
      type: 'counter.read',
      payload: {}
    });

    expect(response.status).toBe(401);
    const body = await response.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(body.type).toBe('session.invalid');
    expect(body.payload.error.code).toBe('session_missing');
  });

  test('requires a command id for counter increments before session validation', async () => {
    const invalid = await postTransition('anonymous', {
      type: 'counter.increment',
      payload: {}
    });
    expect(invalid.status).toBe(400);
    const invalidBody = await invalid.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(invalidBody.type).toBe('worker.invalid_transition');
    expect(invalidBody.payload.error.code).toBe('invalid_transition');

    const valid = await postTransition('anonymous', {
      type: 'counter.increment',
      payload: { commandId: crypto.randomUUID() }
    });
    expect(valid.status).toBe(401);
    const validBody = await valid.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(validBody.type).toBe('session.invalid');
    expect(validBody.payload.error.code).toBe('session_missing');
  });

  test('rejects realtime ticket requests without a session', async () => {
    const response = await postTransition('anonymous', {
      type: 'realtime.ticket.requested',
      payload: {}
    });

    expect(response.status).toBe(401);
    const body = await response.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(body.type).toBe('session.invalid');
    expect(body.payload.error.code).toBe('session_missing');
  });

  test('reports a missing login challenge', async () => {
    const response = await postTransition(crypto.randomUUID(), {
      type: 'login.submitted',
      payload: {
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
      }
    });

    expect(response.status).toBe(400);
    const body = await response.json<{
      payload: { error: { code: string } };
    }>();
    expect(body.payload.error.code).toBe('login_challenge_missing');
  });

  test('rejects unknown transition types', async () => {
    const response = await postTransition(crypto.randomUUID(), {
      type: 'unknown',
      payload: {}
    });
    expect(response.status).toBe(400);
    const body = await response.json<{ type: string }>();
    expect(body.type).toBe('worker.invalid_transition');
  });

  test('rejects malformed registration submissions', async () => {
    const response = await postTransition(crypto.randomUUID(), {
      type: 'registration.submitted',
      payload: { credential: { id: 'incomplete' } }
    });
    expect(response.status).toBe(400);
    const body = await response.json<{ type: string }>();
    expect(body.type).toBe('worker.invalid_transition');
  });

  test('reports a missing registration challenge', async () => {
    const response = await postTransition(crypto.randomUUID(), {
      type: 'registration.submitted',
      payload: { credential }
    });
    expect(response.status).toBe(400);
    const body = await response.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(body.type).toBe('registration.failed');
    expect(body.payload.error.code).toBe('registration_challenge_missing');
  });

  test('reports an invalid registration challenge', async () => {
    const response = await postTransition(
      crypto.randomUUID(),
      { type: 'registration.submitted', payload: { credential } },
      'agent_please_registration=not-a-valid-cookie'
    );
    expect(response.status).toBe(400);
    const body = await response.json<{
      payload: { error: { code: string } };
    }>();
    expect(body.payload.error.code).toBe('registration_challenge_invalid');
  });

  test('rejects a challenge issued to a different user id', async () => {
    const optionsResponse = await postTransition(crypto.randomUUID(), {
      type: 'registration.options.requested',
      payload: { name: 'ada@example.com', displayName: 'Ada Lovelace' }
    });
    const cookie = optionsResponse.headers.get('set-cookie')?.split(';')[0] ?? '';

    const response = await postTransition(
      crypto.randomUUID(),
      { type: 'registration.submitted', payload: { credential } },
      cookie
    );

    expect(response.status).toBe(400);
    const body = await response.json<{
      payload: { error: { code: string } };
    }>();
    expect(body.payload.error.code).toBe('registration_challenge_invalid');
  });

  test('reports an expired registration challenge', async () => {
    const userId = crypto.randomUUID();
    const optionsResponse = await postTransition(userId, {
      type: 'registration.options.requested',
      payload: { name: 'ada@example.com', displayName: 'Ada Lovelace' }
    });
    const cookie = optionsResponse.headers.get('set-cookie')?.split(';')[0] ?? '';
    const request = new Request(`${transitionBaseUrl}/${userId}/transition`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ type: 'registration.submitted', payload: { credential } })
    });
    const actor = createActor(workerMachine, {
      input: {
        request,
        environment: env,
        currentTime: Date.now() + 301_000
      }
    }).start();
    const snapshot = await waitFor(actor, (current) => current.status === 'done');
    if (!snapshot.output) throw new Error('Expected a worker response.');
    const body = await snapshot.output.json<{
      payload: { error: { code: string } };
    }>();
    expect(body.payload.error.code).toBe('registration_challenge_expired');
    actor.stop();
  });

  test('registration completion returns a single session cookie header', async () => {
    const userId = crypto.randomUUID();
    const optionsResponse = await postTransition(userId, {
      type: 'registration.options.requested',
      payload: {}
    });
    const cookie = optionsResponse.headers.get('set-cookie')?.split(';')[0] ?? '';
    const request = new Request(`${transitionBaseUrl}/${userId}/transition`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ type: 'registration.submitted', payload: { credential } })
    });
    const user: { id: string; name: string; displayName: string } = {
      id: userId,
      name: `user-${userId}`,
      displayName: 'Agent Please user'
    };
    const actor = createActor(
      workerMachine.provide({
        actors: {
          verifyRegistration: fromPromise<UserResult, VerifyRegistrationInput>(async () => ({
            ok: true,
            kind: 'registration',
            user,
            sessionId: 'session-id',
            sessionExpiresAt: Date.now() + 60_000
          }))
        }
      }),
      { input: { request, environment: env, currentTime: Date.now() } }
    ).start();
    const snapshot = await waitFor(actor, (current) => current.status === 'done');
    if (!snapshot.output) throw new Error('Expected a worker response.');

    const setCookie = snapshot.output.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('agent_please_session=');
    expect(setCookie).not.toContain('agent_please_registration=');
    actor.stop();
  });

  test('publishes and validates a pairing rendezvous', async () => {
    const pairingId = crypto.randomUUID();
    const pairing = env.PAIRING.getByName(pairingId);
    const currentTime = Date.now();
    const published = await pairing.transition({
      type: 'pairing.publish',
      commandId: 'pairing:publish:1',
      pairingId,
      codeHash: 'expected-code-hash',
      userId: crypto.randomUUID(),
      sessionId: 'session-id',
      createdAt: currentTime,
      expiresAt: currentTime + 300_000
    });
    expect(published).toEqual({ ok: true, kind: 'published' });

    const rejected = await pairing.transition({
      type: 'pairing.claim',
      commandId: 'pairing:claim:1',
      pairingId,
      codeHash: 'wrong-code-hash',
      currentTime
    });
    expect(rejected).toMatchObject({
      ok: false,
      error: { code: 'pairing_not_found' }
    });
  });

  test('streams counter updates to every connected device', async () => {
    const userId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    const stub = await seedRealtimeUser(userId, sessionId, [
      'first-ticket',
      'second-ticket'
    ]);

    const first = await connectRealtime(userId, 'first-ticket');
    const firstMessages = recordMessages(first);
    const second = await connectRealtime(userId, 'second-ticket');
    const secondMessages = recordMessages(second);

    first.send(JSON.stringify({ type: 'counter.read' }));
    second.send(JSON.stringify({ type: 'counter.read' }));
    await vi.waitFor(() => {
      expect(firstMessages).toContainEqual({
        type: 'counter.snapshot',
        payload: { counter: 0, version: 0 }
      });
      expect(secondMessages).toContainEqual({
        type: 'counter.snapshot',
        payload: { counter: 0, version: 0 }
      });
    });

    const result = await stub.transition({
      type: 'counter.increment',
      commandId: 'counter:increment:realtime',
      userId,
      sessionId
    });
    expect(result).toMatchObject({ ok: true, kind: 'counter', counter: 1 });

    await vi.waitFor(() => {
      expect(firstMessages).toContainEqual({
        type: 'counter.updated',
        payload: { counter: 1, version: 1 }
      });
      expect(secondMessages).toContainEqual({
        type: 'counter.updated',
        payload: { counter: 1, version: 1 }
      });
    });

    first.close();
    second.close();
  });

  test('rejects realtime upgrades without a valid single-use ticket', async () => {
    const userId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    await seedRealtimeUser(userId, sessionId, ['single-use-ticket']);

    const missing = await exports.default.fetch(
      `${transitionBaseUrl}/${userId}/ws`,
      {
        headers: {
          Upgrade: 'websocket',
          Origin: 'http://localhost:8787'
        }
      }
    );
    expect(missing.status).toBe(401);

    const invalid = await exports.default.fetch(
      `${transitionBaseUrl}/${userId}/ws?ticket=wrong`,
      {
        headers: {
          Upgrade: 'websocket',
          Origin: 'http://localhost:8787'
        }
      }
    );
    expect(invalid.status).toBe(401);

    const wrongOrigin = await exports.default.fetch(
      `${transitionBaseUrl}/${userId}/ws?ticket=single-use-ticket`,
      {
        headers: {
          Upgrade: 'websocket',
          Origin: 'https://evil.example'
        }
      }
    );
    expect(wrongOrigin.status).toBe(403);

    const notAnUpgrade = await exports.default.fetch(
      `${transitionBaseUrl}/${userId}/ws?ticket=single-use-ticket`
    );
    expect(notAnUpgrade.status).toBe(426);

    const socket = await connectRealtime(userId, 'single-use-ticket');
    socket.close();

    const reused = await exports.default.fetch(
      `${transitionBaseUrl}/${userId}/ws?ticket=single-use-ticket`,
      {
        headers: {
          Upgrade: 'websocket',
          Origin: 'http://localhost:8787'
        }
      }
    );
    expect(reused.status).toBe(401);
  });
});
