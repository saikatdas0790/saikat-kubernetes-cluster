import { createActor, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import { homeSessionMachine } from './HomeSessionMachine.js';

const user = {
  id: 'user-id',
  name: 'user-user-id',
  displayName: 'Agent Please user'
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

describe('home session machine', () => {
  test('ends the session and transitions to signed out', async () => {
    let requestInput: RequestInfo | URL | undefined;
    let requestInit: RequestInit | undefined;
    const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requestInput = input;
      requestInit = init;
      return jsonResponse({ type: 'session.ended', payload: {} });
    }) as typeof fetch;
    const actor = createActor(homeSessionMachine, {
      input: { user, fetch: fetchStub }
    }).start();

    actor.send({ type: 'signout.requested' });
    await waitFor(actor, (state) => state.matches('signedOut'));

    expect(requestInput).toBe('/user/user-id/transition');
    expect(requestInit?.method).toBe('POST');
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      type: 'session.ended',
      payload: {}
    });
  });

  test('surfaces the backend error and keeps the user signed in', async () => {
    const actor = createActor(homeSessionMachine, {
      input: {
        user,
        fetch: (async () =>
          jsonResponse(
            { payload: { error: { message: 'The session has expired.' } } },
            401
          )) as typeof fetch
      }
    }).start();

    actor.send({ type: 'signout.requested' });
    await waitFor(
      actor,
      (state) => state.context.errorMessage === 'The session has expired.'
    );

    expect(actor.getSnapshot().matches('signedIn')).toBe(true);
  });
});