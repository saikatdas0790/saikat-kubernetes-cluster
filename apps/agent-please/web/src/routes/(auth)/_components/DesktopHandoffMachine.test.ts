import { createActor, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import {
  desktopHandoffMachine,
  isAllowedDesktopRedirectUri,
  type DesktopHandoffInput
} from './DesktopHandoffMachine.js';

const user = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'user-00000000-0000-4000-8000-000000000001',
  displayName: 'Agent Please user'
};

const handoff = {
  code: 'desktop-code',
  expiresAt: 1_800_000_000_000,
  user
};

const validInput = {
  state: 'desktop-state',
  codeChallenge: 'pkce-code-challenge',
  codeChallengeMethod: 'S256',
  redirectUri: 'agentplease://auth/callback'
};

type FetchCall = {
  input: RequestInfo | URL;
  init?: RequestInit;
};

function createFetchStub(
  respond: (call: FetchCall) => Response | Promise<Response>
) {
  const calls: FetchCall[] = [];
  const fetchStub = (async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const call = { input, init };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  return { calls, fetch: fetchStub };
}

function handoffResponse(
  body: unknown = { type: 'desktop.handoff.created', payload: handoff },
  status = 200
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function startHandoff(
  fetchImpl: typeof fetch,
  overrides: Partial<DesktopHandoffInput> = {}
) {
  const actor = createActor(desktopHandoffMachine, {
    input: {
      ...validInput,
      fetch: fetchImpl,
      ...overrides
    }
  }).start();
  actor.send({ type: 'handoff.started' });
  return actor;
}

describe('desktop handoff machine', () => {
  test.each([
    ['missing state', { state: null }],
    ['missing code challenge', { codeChallenge: null }],
    ['unsupported challenge method', { codeChallengeMethod: 'plain' }],
    ['external redirect URI', { redirectUri: 'https://example.com/callback' }],
    ['localhost redirect URI', { redirectUri: 'http://localhost:49152/callback' }],
    [
      'redirect URI with a trailing slash',
      { redirectUri: 'agentplease://auth/callback/' }
    ]
  ])('rejects %s without calling the handoff endpoint', async (_name, overrides) => {
    const { calls, fetch } = createFetchStub(() => handoffResponse());
    const actor = startHandoff(fetch, overrides);

    const snapshot = await waitFor(actor, (state) => state.matches('failed'));

    expect(snapshot.context.errorMessage).toBeTruthy();
    expect(calls).toHaveLength(0);
    actor.stop();
  });

  test('accepts only loopback callback ports in the native range', () => {
    expect(isAllowedDesktopRedirectUri('agentplease://auth/callback')).toBe(true);
    expect(isAllowedDesktopRedirectUri('http://127.0.0.1:1024/callback')).toBe(
      true
    );
    expect(isAllowedDesktopRedirectUri('http://127.0.0.1:65535/callback')).toBe(
      true
    );
    expect(isAllowedDesktopRedirectUri('http://[::1]:49152/callback')).toBe(true);
    expect(isAllowedDesktopRedirectUri('http://127.0.0.1:1023/callback')).toBe(
      false
    );
    expect(isAllowedDesktopRedirectUri('http://127.0.0.1:65536/callback')).toBe(
      false
    );
    expect(isAllowedDesktopRedirectUri('http://[::1]:9999/callback')).toBe(true);
    expect(isAllowedDesktopRedirectUri('https://[::1]:49152/callback')).toBe(
      false
    );
  });

  test('creates a handoff from the existing session', async () => {
    const { calls, fetch } = createFetchStub(() => handoffResponse());
    const actor = startHandoff(fetch);

    const snapshot = await waitFor(actor, (state) =>
      state.matches('readyToReturn')
    );

    expect(snapshot.context.user).toEqual(user);
    expect(snapshot.context.code).toBe(handoff.code);
    expect(snapshot.context.expiresAt).toBe(handoff.expiresAt);
    expect(calls).toHaveLength(1);
    expect(calls[0].input).toBe('/desktop/handoff');
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.credentials).toBe('same-origin');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      code_challenge: validInput.codeChallenge,
      code_challenge_method: 'S256',
      redirect_uri: validInput.redirectUri
    });
    actor.stop();
  });

  test('waits for passkey authentication after a 401 and then creates the handoff', async () => {
    let requestCount = 0;
    const { calls, fetch } = createFetchStub(() => {
      requestCount += 1;
      return requestCount === 1
        ? new Response(null, { status: 401 })
        : handoffResponse();
    });
    const actor = startHandoff(fetch);

    await waitFor(actor, (state) => state.matches('awaitingAuthentication'));
    actor.send({ type: 'authentication.completed' });
    const snapshot = await waitFor(actor, (state) =>
      state.matches('readyToReturn')
    );

    expect(calls).toHaveLength(2);
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({
      code_challenge: validInput.codeChallenge,
      code_challenge_method: 'S256',
      redirect_uri: validInput.redirectUri
    });
    expect(snapshot.context.user).toEqual(user);
    actor.stop();
  });

  test.each([
    'agentplease://auth/callback',
    'http://127.0.0.1:1024/callback',
    'http://[::1]:65535/callback'
  ])('builds a callback URL that preserves code and state for %s', async (redirectUri) => {
    const { fetch } = createFetchStub(() => handoffResponse());
    const actor = startHandoff(fetch, {
      redirectUri,
      state: 'state with spaces & symbols',
      codeChallenge: 'another-pkce-challenge'
    });
    await waitFor(actor, (state) => state.matches('readyToReturn'));

    actor.send({ type: 'return.requested' });
    const snapshot = await waitFor(actor, (state) =>
      state.matches('redirecting')
    );

    expect(snapshot.context.callbackUrl).not.toBeNull();
    const callbackUrl = new URL(snapshot.context.callbackUrl as string);
    expect(`${callbackUrl.protocol}//${callbackUrl.host}${callbackUrl.pathname}`).toBe(
      redirectUri
    );
    expect(callbackUrl.searchParams.get('code')).toBe(handoff.code);
    expect(callbackUrl.searchParams.get('state')).toBe(
      'state with spaces & symbols'
    );
    actor.stop();
  });

  test('surfaces the backend error message for non-401 failures', async () => {
    const { fetch } = createFetchStub(() =>
      handoffResponse(
        { payload: { error: { message: 'The handoff service is unavailable.' } } },
        503
      )
    );
    const actor = startHandoff(fetch);

    const snapshot = await waitFor(actor, (state) => state.matches('failed'));

    expect(snapshot.context.errorMessage).toBe(
      'The handoff service is unavailable.'
    );
    actor.stop();
  });

  test('fails when the success response is malformed', async () => {
    const { fetch } = createFetchStub(() =>
      handoffResponse({ type: 'desktop.handoff.created', payload: {} })
    );
    const actor = startHandoff(fetch);

    const snapshot = await waitFor(actor, (state) => state.matches('failed'));

    expect(snapshot.context.errorMessage).toBe(
      'The desktop handoff response was invalid.'
    );
    actor.stop();
  });

  test('fails when the handoff request cannot be sent', async () => {
    const { fetch } = createFetchStub(() => {
      throw new Error('network unavailable');
    });
    const actor = startHandoff(fetch);

    const snapshot = await waitFor(actor, (state) => state.matches('failed'));

    expect(snapshot.context.errorMessage).toBe('network unavailable');
    actor.stop();
  });
});