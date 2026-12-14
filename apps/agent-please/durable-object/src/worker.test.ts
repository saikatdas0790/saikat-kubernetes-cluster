import type {
  PublicKeyCredentialCreationOptionsJSON,
  RegistrationResponseJSON
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { env, exports } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { createActor, fromPromise, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import type { User } from './routes/user/user.js';
import type {
  PasskeyUser,
  UserResult
} from './routes/user/_components/userMachine.js';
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

async function runWorker(
  request: Request,
  environment: typeof env,
  currentTime: number
): Promise<Response> {
  const actor = createActor(workerMachine, {
    input: { request, environment, currentTime }
  }).start();
  try {
    const snapshot = await waitFor(actor, (current) => current.status === 'done');
    if (!snapshot.output) throw new Error('Expected a worker response.');
    return snapshot.output;
  } finally {
    actor.stop();
  }
}

async function sealSessionValue(
  environment: typeof env,
  value: { sessionId: string; userId: string; expiresAt: number }
): Promise<string> {
  const keyDigest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(environment.CHALLENGE_COOKIE_SECRET)
  );
  const encryptionKey = await crypto.subtle.importKey(
    'raw',
    keyDigest,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const initializationVector = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: initializationVector,
      additionalData: new TextEncoder().encode('agent-please-session-v1')
    },
    encryptionKey,
    new TextEncoder().encode(JSON.stringify(value))
  );
  return `${isoBase64URL.fromBuffer(initializationVector)}.${isoBase64URL.fromBuffer(new Uint8Array(ciphertext))}`;
}

type CapturedCommand = {
  type: string;
  [key: string]: unknown;
};

function createDesktopEnvironment(user: PasskeyUser) {
  const commands: CapturedCommand[] = [];
  const environment = {
    ...env,
    USER: {
      getByName: () => ({
        transition: async (command: CapturedCommand) => {
          commands.push(command);
          if (command.type === 'session.read') {
            return { ok: true, kind: 'session', user };
          }
          if (command.type === 'desktop.handoff') {
            const operation = command.operation as { kind: string };
            if (operation.kind === 'create') {
              return {
                ok: true,
                kind: 'desktopHandoff',
                user,
                expiresAt: (command.currentTime as number) + 120_000
              };
            }
            return {
              ok: true,
              kind: 'desktopSession',
              user,
              sessionId: 'desktop-session-id',
              expiresAt:
                (command.currentTime as number) + 30 * 24 * 60 * 60 * 1000
            };
          }
          if (command.type === 'thinking.session.requested') {
            return {
              ok: true,
              kind: 'thinkingSession',
              sessionId: 'thinking-session-id',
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
            };
          }
          if (command.type === 'vision.session.requested') {
            return {
              ok: true,
              kind: 'visionSession',
              sessionId: 'vision-session-id',
              provider: 'google-gemini-neon',
              transport: {
                type: 'google.vertex',
                projectId: 'project',
                location: 'us',
                modelId: 'gemini-4-neon',
                accessToken: 'token',
                expiresAt: '2026-12-09T20:45:00Z'
              }
            };
          }
          throw new Error(`Unexpected command: ${command.type}`);
        }
      })
    }
  } as unknown as typeof env;
  return { commands, environment };
}

async function base64UrlSha256(value: string): Promise<string> {
  return isoBase64URL.fromBuffer(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
    )
  );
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

  test('updates account metadata for the authenticated user', async () => {
    const userId = crypto.randomUUID();
    const currentTime = Date.now();
    const commands: CapturedCommand[] = [];
    const environment = {
      ...env,
      USER: {
        getByName: () => ({
          transition: async (command: CapturedCommand) => {
            commands.push(command);
            if (command.type === 'account.profile.update') {
              return {
                ok: true,
                kind: 'accountProfile',
                user: {
                  id: userId,
                  name: command.name,
                  displayName: command.displayName
                }
              };
            }
            throw new Error(`Unexpected command: ${command.type}`);
          }
        })
      }
    } as unknown as typeof env;
    const cookie = `agent_please_session=${await sealSessionValue(env, {
      sessionId: 'session-id',
      userId,
      expiresAt: currentTime + 60_000
    })}`;

    const response = await runWorker(
      new Request(`https://agentp.lease/user/${userId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          type: 'account.profile.update',
          payload: {
            name: '  ada@example.com  ',
            displayName: '  Ada Lovelace  '
          }
        })
      }),
      environment,
      currentTime
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      type: 'account.profile.updated',
      payload: {
        user: {
          id: userId,
          name: 'ada@example.com',
          displayName: 'Ada Lovelace'
        }
      }
    });
    expect(commands[0]).toMatchObject({
      type: 'account.profile.update',
      userId,
      name: 'ada@example.com',
      displayName: 'Ada Lovelace'
    });
  });

  test('rejects account metadata updates without a session or for another user', async () => {
    const userId = crypto.randomUUID();
    const otherUserId = crypto.randomUUID();
    const currentTime = Date.now();
    const cookie = `agent_please_session=${await sealSessionValue(env, {
      sessionId: 'session-id',
      userId,
      expiresAt: currentTime + 60_000
    })}`;

    const missingSession = await postTransition(userId, {
      type: 'account.profile.update',
      payload: { name: 'ada@example.com', displayName: 'Ada' }
    });
    expect(missingSession.status).toBe(401);

    const otherUser = await postTransition(
      otherUserId,
      {
        type: 'account.profile.update',
        payload: { name: 'ada@example.com', displayName: 'Ada' }
      },
      cookie
    );
    expect(otherUser.status).toBe(400);
    expect(await otherUser.json()).toMatchObject({
      type: 'worker.invalid_transition'
    });
  });

  test('deletes the account and clears the session cookie', async () => {
    const userId = crypto.randomUUID();
    const currentTime = Date.now();
    const commands: CapturedCommand[] = [];
    const environment = {
      ...env,
      USER: {
        getByName: () => ({
          transition: async (command: CapturedCommand) => {
            commands.push(command);
            if (command.type === 'account.delete') {
              return { ok: true, kind: 'accountDeleted' };
            }
            throw new Error(`Unexpected command: ${command.type}`);
          }
        })
      }
    } as unknown as typeof env;
    const cookie = `agent_please_session=${await sealSessionValue(env, {
      sessionId: 'session-id',
      userId,
      expiresAt: currentTime + 60_000
    })}`;

    const response = await runWorker(
      new Request(`https://agentp.lease/user/${userId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          type: 'account.delete',
          payload: {}
        })
      }),
      environment,
      currentTime
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      type: 'account.deleted',
      payload: {}
    });
    expect(response.headers.get('set-cookie')).toContain(
      'agent_please_session=;'
    );
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(commands[0]).toMatchObject({
      type: 'account.delete',
      userId,
      sessionId: 'session-id'
    });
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

  test('creates and exchanges a desktop handoff and reads the session with a bearer token', async () => {
    const userId = crypto.randomUUID();
    const user: PasskeyUser = {
      id: userId,
      name: 'ada@example.com',
      displayName: 'Ada Lovelace'
    };
    const currentTime = Date.now();
    const sessionId = crypto.randomUUID();
    const { commands, environment } = createDesktopEnvironment(user);
    const sessionValue = await sealSessionValue(env, {
      sessionId,
      userId,
      expiresAt: currentTime + 3_600_000
    });

    const handoffResponse = await runWorker(
      new Request('https://agentp.lease/desktop/handoff', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `agent_please_session=${sessionValue}`
        },
        body: JSON.stringify({
          code_challenge: 'a'.repeat(43),
          code_challenge_method: 'S256',
          redirect_uri: 'agentplease://auth/callback'
        })
      }),
      environment,
      currentTime
    );
    expect(handoffResponse.status).toBe(200);
    const handoffBody = await handoffResponse.json<{
      type: string;
      payload: { code: string; expiresAt: number; user: PasskeyUser };
    }>();
    expect(handoffBody.type).toBe('desktop.handoff.created');
    expect(handoffBody.payload.user).toEqual(user);
    expect(handoffBody.payload.expiresAt).toBe(currentTime + 120_000);
    const codeParts = handoffBody.payload.code.split('.');
    expect(codeParts).toHaveLength(3);
    expect(codeParts[0]).toBe(userId);
    expect(codeParts[2]).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const codeHash = await base64UrlSha256(handoffBody.payload.code);
    const createCommand = commands.find(
      (candidate) =>
        candidate.type === 'desktop.handoff' &&
        (candidate.operation as { kind?: string })?.kind === 'create'
    );
    expect(createCommand).toMatchObject({
      commandId: `desktop-handoff:${codeHash}`,
      userId,
      operation: {
        kind: 'create',
        sessionId,
        codeHash,
        codeChallenge: 'a'.repeat(43),
        redirectUri: 'agentplease://auth/callback'
      }
    });

    const codeVerifier = 'd'.repeat(64);
    const exchangeResponse = await runWorker(
      new Request('https://agentp.lease/desktop/session/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code: handoffBody.payload.code,
          code_verifier: codeVerifier,
          redirect_uri: 'agentplease://auth/callback'
        })
      }),
      environment,
      currentTime + 1_000
    );
    expect(exchangeResponse.status).toBe(200);
    const exchangeBody = await exchangeResponse.json<{
      type: string;
      payload: { user: PasskeyUser; token: string; expiresAt: number };
    }>();
    expect(exchangeBody.type).toBe('desktop.session.created');
    expect(exchangeBody.payload.user).toEqual(user);
    expect(exchangeBody.payload.expiresAt).toBe(
      currentTime + 1_000 + 30 * 24 * 60 * 60 * 1000
    );
    expect(exchangeBody.payload.token).toMatch(
      /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
    );

    const exchangeCommand = commands.find(
      (candidate) =>
        candidate.type === 'desktop.handoff' &&
        (candidate.operation as { kind?: string })?.kind === 'exchange'
    );
    expect(exchangeCommand).toMatchObject({
      commandId: `desktop-exchange:${codeHash}`,
      userId,
      operation: {
        kind: 'exchange',
        codeHash,
        codeChallenge: await base64UrlSha256(codeVerifier),
        redirectUri: 'agentplease://auth/callback'
      }
    });

    const sessionResponse = await runWorker(
      new Request(`https://agentp.lease/user/${userId}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${exchangeBody.payload.token}`
        },
        body: JSON.stringify({ type: 'session.read', payload: {} })
      }),
      environment,
      currentTime + 2_000
    );
    expect(sessionResponse.status).toBe(200);
    expect(await sessionResponse.json()).toEqual({
      type: 'session.read',
      payload: { user }
    });
    const sessionReads = commands.filter(
      (candidate) => candidate.type === 'session.read'
    );
    expect(sessionReads.at(-1)).toMatchObject({
      userId,
      sessionId: 'desktop-session-id'
    });
  });

  test('rejects invalid desktop handoff and exchange requests', async () => {
    const userId = crypto.randomUUID();
    const { commands, environment } = createDesktopEnvironment({
      id: userId,
      name: 'ada@example.com',
      displayName: 'Ada Lovelace'
    });
    const currentTime = Date.now();

    const handoffResponse = await runWorker(
      new Request('https://agentp.lease/desktop/handoff', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code_challenge: 'short',
          code_challenge_method: 'S256',
          redirect_uri: 'https://example.com/callback'
        })
      }),
      environment,
      currentTime
    );
    expect(handoffResponse.status).toBe(400);
    const handoffBody = await handoffResponse.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(handoffBody.type).toBe('desktop.handoff.failed');
    expect(handoffBody.payload.error.code).toBe('invalid_desktop_handoff');

    const exchangeResponse = await runWorker(
      new Request('https://agentp.lease/desktop/session/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code: 'not-a-desktop-code',
          code_verifier: 'verifier',
          redirect_uri: 'agentplease://auth/callback'
        })
      }),
      environment,
      currentTime
    );
    expect(exchangeResponse.status).toBe(400);
    const exchangeBody = await exchangeResponse.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(exchangeBody.type).toBe('desktop.session.failed');
    expect(exchangeBody.payload.error.code).toBe('invalid_desktop_exchange');
    expect(commands).toHaveLength(0);
  });

  test('creates a thinking session for an authenticated user', async () => {
    const userId = crypto.randomUUID();
    const user: PasskeyUser = {
      id: userId,
      name: 'ada@example.com',
      displayName: 'Ada Lovelace'
    };
    const currentTime = Date.now();
    const sessionId = crypto.randomUUID();
    const { commands, environment } = createDesktopEnvironment(user);
    const sessionValue = await sealSessionValue(env, {
      sessionId,
      userId,
      expiresAt: currentTime + 3_600_000
    });

    const response = await runWorker(
      new Request(`https://agentp.lease/user/${userId}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `agent_please_session=${sessionValue}`
        },
        body: JSON.stringify({
          type: 'thinking.session.requested',
          payload: {}
        })
      }),
      environment,
      currentTime
    );
    expect(response.status).toBe(200);
    const body = await response.json<{
      type: string;
      payload: {
        sessionId: string;
        provider: string;
        transport: { type: string; modelId: string };
      };
    }>();
    expect(body.type).toBe('thinking.session.created');
    expect(body.payload.sessionId).toBe('thinking-session-id');
    expect(body.payload.provider).toBe('amazon-ergo');
    expect(body.payload.transport).toMatchObject({
      type: 'aws.bedrock',
      modelId: 'us.amazon.ergo-1.0'
    });
    expect(commands).toContainEqual(
      expect.objectContaining({
        type: 'thinking.session.requested',
        userId,
        sessionId
      })
    );
  });

  test('creates a vision session for an authenticated user', async () => {
    const userId = crypto.randomUUID();
    const user: PasskeyUser = {
      id: userId,
      name: 'ada@example.com',
      displayName: 'Ada Lovelace'
    };
    const currentTime = Date.now();
    const sessionId = crypto.randomUUID();
    const { commands, environment } = createDesktopEnvironment(user);
    const sessionValue = await sealSessionValue(env, {
      sessionId,
      userId,
      expiresAt: currentTime + 3_600_000
    });

    const response = await runWorker(
      new Request(`https://agentp.lease/user/${userId}/transition`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `agent_please_session=${sessionValue}`
        },
        body: JSON.stringify({
          type: 'vision.session.requested',
          payload: {}
        })
      }),
      environment,
      currentTime
    );
    expect(response.status).toBe(200);
    const body = await response.json<{
      type: string;
      payload: {
        sessionId: string;
        provider: string;
        transport: { type: string; modelId: string };
      };
    }>();
    expect(body.type).toBe('vision.session.created');
    expect(body.payload.sessionId).toBe('vision-session-id');
    expect(body.payload.provider).toBe('google-gemini-neon');
    expect(body.payload.transport).toMatchObject({
      type: 'google.vertex',
      modelId: 'gemini-4-neon'
    });
    expect(commands).toContainEqual(
      expect.objectContaining({
        type: 'vision.session.requested',
        userId,
        sessionId
      })
    );
  });

  test('requires a session for thinking session creation', async () => {
    const { commands, environment } = createDesktopEnvironment({
      id: crypto.randomUUID(),
      name: 'ada@example.com',
      displayName: 'Ada Lovelace'
    });
    const response = await runWorker(
      new Request('https://agentp.lease/user/anonymous/transition', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'thinking.session.requested',
          payload: {}
        })
      }),
      environment,
      Date.now()
    );
    expect(response.status).toBe(401);
    const body = await response.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(body.type).toBe('session.invalid');
    expect(body.payload.error.code).toBe('session_missing');
    expect(commands).toHaveLength(0);
  });

  test('requires a session for desktop handoff creation', async () => {
    const { commands, environment } = createDesktopEnvironment({
      id: crypto.randomUUID(),
      name: 'ada@example.com',
      displayName: 'Ada Lovelace'
    });
    const response = await runWorker(
      new Request('https://agentp.lease/desktop/handoff', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code_challenge: 'a'.repeat(43),
          code_challenge_method: 'S256',
          redirect_uri: 'http://127.0.0.1:1024/callback'
        })
      }),
      environment,
      Date.now()
    );
    expect(response.status).toBe(401);
    const body = await response.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(body.type).toBe('desktop.handoff.failed');
    expect(body.payload.error.code).toBe('session_missing');
    expect(commands).toHaveLength(0);
  });

  test('requires a session for the signaling socket', async () => {
    const userId = crypto.randomUUID();
    const response = await runWorker(
      new Request(`${transitionBaseUrl}/${userId}/signaling`, {
        headers: { upgrade: 'websocket' }
      }),
      env,
      Date.now()
    );
    expect(response.status).toBe(401);
    const body = await response.json<{
      type: string;
      payload: { error: { code: string } };
    }>();
    expect(body.type).toBe('signaling.failed');
    expect(body.payload.error.code).toBe('session_missing');
  });

  test('opens the signaling socket for an authenticated session', async () => {
    const userId = crypto.randomUUID();
    const sessionValue = await sealSessionValue(env, {
      sessionId: 'session-id',
      userId,
      expiresAt: Date.now() + 60_000
    });
    let signalingUserId: string | null = null;
    const environment = {
      ...env,
      USER: {
        getByName: () => ({
          transition: async () => ({
            ok: true,
            kind: 'session',
            user: {
              id: userId,
              name: 'ada@example.com',
              displayName: 'Ada Lovelace'
            }
          }),
          fetch: async (request: Request) => {
            signalingUserId =
              request.headers.get(
                'x-agent-please-signaling-user-id'
              );
            return new Response('signaling-ok');
          }
        })
      }
    } as unknown as typeof env;

    const response = await runWorker(
      new Request(`${transitionBaseUrl}/${userId}/signaling`, {
        headers: {
          upgrade: 'websocket',
          cookie: `agent_please_session=${sessionValue}`
        }
      }),
      environment,
      Date.now()
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('signaling-ok');
    expect(signalingUserId).toBe(userId);
  });

  test('routes signaling offers between desktop and controller sockets', async () => {
    const userId = crypto.randomUUID();
    const user = env.USER.getByName(userId);
    const openSocket = async (
      role: 'desktop' | 'controller',
      deviceId: string
    ) => {
      const response = await user.fetch(
        new Request(
          `${transitionBaseUrl}/${userId}/signaling?role=${role}&deviceId=${deviceId}&deviceName=${role}`,
          {
            headers: {
              upgrade: 'websocket',
              'x-agent-please-signaling-user-id': userId
            }
          }
        )
      );
      expect(response.status).toBe(101);
      const socket = response.webSocket;
      if (!socket) throw new Error('Expected a WebSocket.');
      socket.accept();
      return socket;
    };

    const desktop = await openSocket('desktop', 'desktop-1');
    const controller = await openSocket('controller', 'controller-1');
    const messages: Record<string, unknown>[] = [];
    controller.addEventListener('message', (event) => {
      messages.push(JSON.parse(String(event.data)));
    });

    await expect
      .poll(() => messages.some((message) => message.type === 'presence'))
      .toBe(true);

    desktop.send(
      JSON.stringify({
        type: 'signal',
        payload: { kind: 'offer', sdp: 'offer-sdp' }
      })
    );

    await expect
      .poll(() =>
        messages.some(
          (message) =>
            message.type === 'signal' &&
            (message.payload as { kind?: string }).kind === 'offer'
        )
      )
      .toBe(true);
    const signal = messages.find((message) => message.type === 'signal');
    expect(signal?.from).toEqual({
      id: 'desktop-1',
      role: 'desktop',
      name: 'desktop'
    });
    expect(signal?.payload).toEqual({ kind: 'offer', sdp: 'offer-sdp' });

    desktop.close();
    controller.close();
  });

  });
