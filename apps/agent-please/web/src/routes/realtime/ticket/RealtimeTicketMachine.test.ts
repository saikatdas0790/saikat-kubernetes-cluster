import { createActor, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import { realtimeTicketMachine } from './RealtimeTicketMachine.js';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

async function runTicketRequest({
  response,
  fetchError,
  cookie = 'agent_please_session=session-value'
}: {
  response?: () => Response;
  fetchError?: unknown;
  cookie?: string | null;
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

  const actor = createActor(realtimeTicketMachine, {
    input: {
      authApiUrl: 'https://api.example.com',
      realtimeUrl: 'wss://api.example.com',
      cookie,
      fetch: fetchStub
    }
  }).start();
  const snapshot = await waitFor(actor, (state) => state.status === 'done');
  actor.stop();
  return { output: snapshot.output, requestInput, requestInit };
}

describe('realtime ticket machine', () => {
  test('requests a ticket and builds the WebSocket URL', async () => {
    const result = await runTicketRequest({
      response: () =>
        jsonResponse({
          type: 'realtime.ticket.issued',
          payload: { ticket: 'ticket-value', userId: 'user-id' }
        })
    });

    expect(result.output).toEqual({
      kind: 'issued',
      url: 'wss://api.example.com/user/user-id/ws?ticket=ticket-value'
    });
    expect(result.requestInput).toEqual(
      new URL('https://api.example.com/user/anonymous/transition')
    );
    expect(result.requestInit?.method).toBe('POST');
    expect(result.requestInit?.headers).toMatchObject({
      cookie: 'agent_please_session=session-value'
    });
    expect(JSON.parse(String(result.requestInit?.body))).toEqual({
      type: 'realtime.ticket.requested',
      payload: {}
    });
  });

  test('reports unauthenticated and invalid ticket responses', async () => {
    const unauthenticated = await runTicketRequest({
      response: () => jsonResponse({}, 401)
    });
    expect(unauthenticated.output).toEqual({ kind: 'unauthenticated' });

    const invalid = await runTicketRequest({
      response: () =>
        jsonResponse({
          type: 'realtime.ticket.issued',
          payload: { ticket: '', userId: 'user-id' }
        })
    });
    expect(invalid.output).toMatchObject({ kind: 'failed' });

    const failed = await runTicketRequest({
      response: () =>
        jsonResponse(
          { payload: { error: { message: 'The session is invalid.' } } },
          403
        )
    });
    expect(failed.output).toEqual({
      kind: 'failed',
      errorMessage: 'The session is invalid.'
    });
  });

  test('reports transport failures', async () => {
    const result = await runTicketRequest({
      fetchError: new Error('connection refused')
    });
    expect(result.output).toEqual({
      kind: 'failed',
      errorMessage: 'connection refused'
    });
  });
});