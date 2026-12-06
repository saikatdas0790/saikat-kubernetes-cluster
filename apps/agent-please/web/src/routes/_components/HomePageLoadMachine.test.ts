import { createActor, waitFor } from 'xstate';
import { describe, expect, test, vi } from 'vitest';
import { homePageLoadMachine } from './HomePageLoadMachine.js';

const user = {
  id: 'user-id',
  name: 'ada@example.com',
  displayName: 'Ada Lovelace'
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

async function runHomePageLoad({
  response,
  cookie = null,
  fetchError
}: {
  response?: () => Response;
  cookie?: string | null;
  fetchError?: unknown;
}) {
  let requestInput: RequestInfo | URL | undefined;
  let requestInit: RequestInit | undefined;
  const setHeaders = vi.fn();
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requestInput = input;
    requestInit = init;
    if (fetchError) throw fetchError;
    if (!response) throw new Error('No stubbed response was provided.');
    return response();
  }) as typeof fetch;

  const actor = createActor(homePageLoadMachine, {
    input: {
      authApiUrl: 'https://api.example.com',
      cookie,
      fetch: fetchStub,
      setHeaders
    }
  }).start();
  const snapshot = await waitFor(actor, (state) => state.status === 'done');

  return {
    output: snapshot.output,
    requestInit,
    requestInput,
    setHeaders,
    state: snapshot.value
  };
}

describe('home page load machine', () => {
  test('loads the authenticated counter and forwards the session cookie', async () => {
    const result = await runHomePageLoad({
      cookie: 'agent_please_session=session-value',
      response: () =>
        jsonResponse({
          type: 'counter.read',
          payload: { user, counter: 7, version: 7 }
        })
    });

    expect(result.state).toBe('authenticated');
    expect(result.output).toEqual({
      authenticated: true,
      user,
      counter: 7,
      version: 7,
      loadErrorMessage: null,
      serverUnavailable: false
    });
    expect(result.setHeaders).toHaveBeenCalledWith({
      'cache-control': 'no-store'
    });
    expect(result.requestInput).toEqual(
      new URL('https://api.example.com/user/anonymous/transition')
    );
    expect(result.requestInit?.method).toBe('POST');
    expect(result.requestInit?.headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/json',
      cookie: 'agent_please_session=session-value'
    });
    expect(JSON.parse(String(result.requestInit?.body))).toEqual({
      type: 'counter.read',
      payload: {}
    });
  });

  test('treats a 401 response as a signed-out visitor', async () => {
    const result = await runHomePageLoad({
      response: () => jsonResponse({}, 401)
    });

    expect(result.state).toBe('unauthenticated');
    expect(result.output).toEqual({
      authenticated: false,
      user: null,
      counter: null,
      version: null,
      loadErrorMessage: null,
      serverUnavailable: false
    });
  });

  test('surfaces the backend error message for failed responses', async () => {
    const result = await runHomePageLoad({
      response: () =>
        jsonResponse(
          { payload: { error: { message: 'The session has expired.' } } },
          403
        )
    });

    expect(result.state).toBe('failed');
    expect(result.output).toEqual({
      authenticated: false,
      user: null,
      counter: null,
      version: null,
      loadErrorMessage: 'The session has expired.',
      serverUnavailable: false
    });
  });

  test('falls back to the HTTP status when the backend has no error message', async () => {
    const result = await runHomePageLoad({
      response: () => jsonResponse({}, 503)
    });

    expect(result.state).toBe('failed');
    expect(result.output).toEqual({
      authenticated: false,
      user: null,
      counter: null,
      version: null,
      loadErrorMessage: 'Counter request returned HTTP 503',
      serverUnavailable: true
    });
  });

  test('rejects malformed successful responses', async () => {
    const result = await runHomePageLoad({
      response: () =>
        jsonResponse({
          type: 'counter.read',
          payload: { user, counter: -1, version: 0 }
        })
    });

    expect(result.state).toBe('failed');
    expect(result.output).toEqual({
      authenticated: false,
      user: null,
      counter: null,
      version: null,
      loadErrorMessage: 'Counter response was invalid.',
      serverUnavailable: false
    });
  });

  test('surfaces transport failures', async () => {
    const result = await runHomePageLoad({
      fetchError: new Error('network unavailable')
    });

    expect(result.state).toBe('failed');
    expect(result.output).toEqual({
      authenticated: false,
      user: null,
      counter: null,
      version: null,
      loadErrorMessage: 'network unavailable',
      serverUnavailable: true
    });
  });

  test('omits the cookie header when the visitor has none', async () => {
    const result = await runHomePageLoad({
      response: () =>
        jsonResponse({
          type: 'counter.read',
          payload: { user, counter: 0, version: 0 }
        })
    });

    expect(result.requestInit?.headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/json'
    });
  });
});