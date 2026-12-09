import type {
  PublicKeyCredentialCreationOptionsJSON,
  RegistrationResponseJSON
} from '@simplewebauthn/server';
import { env, exports } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { createActor, fromPromise, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import type { User } from './routes/user/user.js';
import type { UserResult } from './routes/user/_components/userMachine.js';
import {
  workerMachine,
  type VerifyRegistrationInput
} from './workerMachine.js';

const transitionBaseUrl = 'https://agentp.lease/user';

async function registrationExpectedOrigins(
  environment: typeof env
): Promise<string[]> {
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
  const commands: { expectedOrigin?: string[] }[] = [];
  const user = {
    id: userId,
    name: `user-${userId}`,
    displayName: 'Agent Please user'
  };
  const actor = createActor(workerMachine, {
    input: {
      request,
      environment: {
        ...environment,
        USER: {
          getByName: () => ({
            transition: async (command: { expectedOrigin?: string[] }) => {
              commands.push(command);
              return {
                ok: true,
                kind: 'registration',
                user,
                sessionId: 'session-id',
                sessionExpiresAt: Date.now() + 60_000
              };
            }
          })
        }
      } as unknown as typeof env,
      currentTime: Date.now()
    }
  }).start();
  const snapshot = await waitFor(actor, (current) => current.status === 'done');
  actor.stop();
  if (!snapshot.output) throw new Error('Expected a worker response.');
  return commands[0]?.expectedOrigin ?? [];
}

test('Android WebAuthn origins extend the configured web origin', async () => {
  await expect(
    registrationExpectedOrigins({
      ...env,
      WEBAUTHN_ORIGIN: 'https://agentp.lease',
      WEBAUTHN_ANDROID_ORIGINS:
        'android:apk-key-hash:first, android:apk-key-hash:second'
    } as unknown as typeof env)
  ).resolves.toEqual([
    'https://agentp.lease',
    'android:apk-key-hash:first',
    'android:apk-key-hash:second'
  ]);
});

test('Android WebAuthn origins default to the web origin only', async () => {
  await expect(
    registrationExpectedOrigins({
      ...env,
      WEBAUTHN_ORIGIN: 'https://agentp.lease',
      WEBAUTHN_ANDROID_ORIGINS: ''
    } as unknown as typeof env)
  ).resolves.toEqual(['https://agentp.lease']);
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

describe('worker transition endpoint', () => {
  test('serves health and rejects unknown routes', async () => {
    const health = await exports.default.fetch('https://agentp.lease/healthz');
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok' });

    const missing = await exports.default.fetch('https://agentp.lease/api/unknown');
    expect(missing.status).toBe(404);
  });

  test('requires a ticket for the live relay WebSocket', async () => {
    const response = await exports.default.fetch(
      `${transitionBaseUrl}/${crypto.randomUUID()}/ws`,
      { headers: { upgrade: 'websocket' } }
    );
    expect(response.status).toBe(401);
    const body = await response.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(body.type).toBe('live.ticket.failed');
    expect(body.payload.error.code).toBe('live_ticket_missing');
  });

  test('rejects an unknown live relay ticket', async () => {
    const response = await exports.default.fetch(
      `${transitionBaseUrl}/${crypto.randomUUID()}/ws?ticket=unknown`,
      { headers: { upgrade: 'websocket' } }
    );
    expect(response.status).toBe(401);
    const body = await response.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(body.type).toBe('live.ticket.failed');
    expect(body.payload.error.code).toBe('live_ticket_invalid');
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

  test('rejects session reads without a session', async () => {
    const response = await postTransition('anonymous', {
      type: 'session.read',
      payload: {}
    });
    expect(response.status).toBe(401);
    const body = await response.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(body.type).toBe('session.invalid');
    expect(body.payload.error.code).toBe('session_missing');

    const userScopedResponse = await postTransition(
      crypto.randomUUID(),
      { type: 'session.read', payload: {} }
    );
    expect(userScopedResponse.status).toBe(401);
    const userScopedBody = await userScopedResponse.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(userScopedBody.type).toBe('session.invalid');
    expect(userScopedBody.payload.error.code).toBe('session_missing');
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

  });
