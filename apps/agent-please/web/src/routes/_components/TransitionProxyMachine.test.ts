import { createActor, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import { transitionProxyMachine } from './TransitionProxyMachine.js';

async function runTransitionProxy({
  request,
  response,
  fetchError,
  actorType = 'user',
  actorId = 'user-id'
}: {
  request: Request;
  response?: () => Response;
  fetchError?: unknown;
  actorType?: 'user' | 'pairing';
  actorId?: string;
}) {
  let requestInput: RequestInfo | URL | undefined;
  let requestInit: RequestInit | undefined;
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requestInput = input;
    requestInit = init;
    if (fetchError) throw fetchError;
    if (!response) throw new Error('No stubbed response was provided.');
    return response();
  }) as typeof fetch;

  const actor = createActor(transitionProxyMachine, {
    input: {
      authApiUrl: 'https://api.example.com',
      actorType,
      actorId,
      request,
      fetch: fetchStub
    }
  }).start();
  const snapshot = await waitFor(actor, (state) => state.status === 'done');

  return {
    output: snapshot.output,
    requestInit,
    requestInput,
    state: snapshot.value
  };
}

describe('transition proxy machine', () => {
  test('forwards the transition request and preserves response headers', async () => {
    const request = new Request('https://app.example.com/user/user-id/transition', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        cookie: 'agent_please_session=session-value',
        'x-not-forwarded': 'ignored'
      },
      body: JSON.stringify({ type: 'counter.increment', payload: {} })
    });
    const result = await runTransitionProxy({
      request,
      actorId: 'user id',
      response: () =>
        new Response(JSON.stringify({ type: 'counter.incremented' }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'set-cookie': 'agent_please_session=next-session; HttpOnly',
            'x-backend-header': 'not-forwarded'
          }
        })
    });

    expect(result.state).toBe('responding');
    const output = result.output;
    if (!output || output.kind !== 'response') {
      throw new Error('Expected a proxied response.');
    }
    expect(result.requestInput).toEqual(
      new URL('https://api.example.com/user/user%20id/transition')
    );
    expect(result.requestInit?.method).toBe('POST');
    expect(result.requestInit?.headers).toBeInstanceOf(Headers);
    const forwardedHeaders = result.requestInit?.headers as Headers;
    expect(forwardedHeaders.get('accept')).toBe('application/json');
    expect(forwardedHeaders.get('content-type')).toBe('application/json');
    expect(forwardedHeaders.get('cookie')).toBe(
      'agent_please_session=session-value'
    );
    expect(forwardedHeaders.get('x-not-forwarded')).toBeNull();
    expect(
      new TextDecoder().decode(result.requestInit?.body as ArrayBuffer)
    ).toBe(JSON.stringify({ type: 'counter.increment', payload: {} }));
    expect(output.response.status).toBe(200);
    expect(output.response.headers.get('content-type')).toBe('application/json');
    expect(output.response.headers.get('cache-control')).toBe('no-store');
    expect(output.response.headers.get('set-cookie')).toBe(
      'agent_please_session=next-session; HttpOnly'
    );
    expect(output.response.headers.get('x-backend-header')).toBeNull();
    await expect(output.response.json()).resolves.toEqual({
      type: 'counter.incremented'
    });
  });

  test('uses the default content type and omits missing cookies', async () => {
    const result = await runTransitionProxy({
      request: new Request('https://app.example.com/user/user-id/transition', {
        method: 'POST',
        body: '{}'
      }),
      response: () => new Response(null, { status: 204 })
    });

    expect(result.state).toBe('responding');
    const output = result.output;
    if (!output || output.kind !== 'response') {
      throw new Error('Expected a proxied response.');
    }
    expect(output.response.status).toBe(204);
    expect(output.response.headers.get('content-type')).toBe(
      'application/json; charset=utf-8'
    );
    expect(output.response.headers.get('set-cookie')).toBeNull();
  });

  test('returns the original transport failure', async () => {
    const failure = new Error('backend unavailable');
    const result = await runTransitionProxy({
      request: new Request('https://app.example.com/user/user-id/transition', {
        method: 'POST',
        body: '{}'
      }),
      fetchError: failure
    });

    expect(result.state).toBe('failed');
    expect(result.output).toEqual({ kind: 'failed', error: failure });
  });

  test('forwards pairing actor transitions to the pairing route', async () => {
    const result = await runTransitionProxy({
      actorType: 'pairing',
      actorId: 'pairing-id',
      request: new Request('https://app.example.com/pairing/pairing-id/transition', {
        method: 'POST',
        body: JSON.stringify({ type: 'pairing.claim', payload: { code: 'words' } })
      }),
      response: () =>
        new Response(JSON.stringify({ type: 'pairing.claimed' }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
    });

    expect(result.requestInput).toEqual(
      new URL('https://api.example.com/pairing/pairing-id/transition')
    );
    expect(result.state).toBe('responding');
  });
});