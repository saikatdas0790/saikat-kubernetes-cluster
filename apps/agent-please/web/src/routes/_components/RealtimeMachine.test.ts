import { createActor, waitFor } from 'xstate';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  parseRealtimeServerMessage,
  realtimeMachine
} from './RealtimeMachine.js';

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  private listeners = new Map<
    string,
    ((event: { data?: unknown }) => void)[]
  >();

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }

  addEventListener(
    type: string,
    listener: (event: { data?: unknown }) => void
  ) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  close() {
    this.dispatch('close', {});
  }

  send() {}

  dispatch(type: string, event: { data?: unknown }) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

function webSocketFactory(url: string): WebSocket {
  return new FakeWebSocket(url) as unknown as WebSocket;
}

function ticketResponse(url = 'wss://api.example.com/user/user-id/ws?ticket=t') {
  return vi.fn(async () =>
    Response.json({ url })
  ) as unknown as typeof fetch;
}

afterEach(() => {
  FakeWebSocket.instances = [];
  vi.unstubAllGlobals();
});

describe('realtime machine', () => {
  test('requests a ticket with the browser fetch receiver', async () => {
    const browserFetch = vi.fn(function (this: unknown) {
      if (this !== globalThis) throw new TypeError('Illegal invocation');
      return Promise.resolve(Response.json({ url: 'wss://api.example.com/user/user-id/ws' }));
    });
    vi.stubGlobal('fetch', browserFetch);
    const actor = createActor(realtimeMachine, {
      input: { ticketUrl: '/realtime/ticket', webSocketFactory }
    }).start();

    try {
      await waitFor(actor, (state) => state.matches('connecting') || state.matches('retrying'), {
        timeout: 1000
      });
      expect(actor.getSnapshot().matches({ connecting: 'opening' })).toBe(true);
      expect(browserFetch.mock.contexts).toEqual([globalThis]);
    } finally {
      actor.stop();
    }
  });

  test('stays disabled without a ticket endpoint', async () => {
    const fetchStub = vi.fn();
    const actor = createActor(realtimeMachine, {
      input: { ticketUrl: null, fetch: fetchStub as unknown as typeof fetch }
    }).start();

    const snapshot = await waitFor(actor, (state) => state.status === 'done');
    expect(snapshot.context.status).toBe('disabled');
    expect(fetchStub).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(0);
    actor.stop();
  });

  test('connects, reports live, and applies counter messages', async () => {
    const actor = createActor(realtimeMachine, {
      input: {
        ticketUrl: '/realtime/ticket',
        fetch: ticketResponse(),
        webSocketFactory
      }
    }).start();

    await vi.waitFor(() =>
      expect(FakeWebSocket.instances).toHaveLength(1)
    );
    const socket = FakeWebSocket.instances[0];
    expect(socket.url).toBe(
      'wss://api.example.com/user/user-id/ws?ticket=t'
    );

    socket.dispatch('open', {});
    await waitFor(actor, (state) => state.matches({ connecting: 'live' }));
    expect(actor.getSnapshot().context.status).toBe('live');

    socket.dispatch('message', {
      data: JSON.stringify({
        type: 'counter.snapshot',
        payload: { counter: 5, version: 5 }
      })
    });
    await vi.waitFor(() =>
      expect(actor.getSnapshot().context.counter).toBe(5)
    );

    socket.dispatch('message', {
      data: JSON.stringify({
        type: 'counter.updated',
        payload: { counter: 6, version: 6 }
      })
    });
    await vi.waitFor(() =>
      expect(actor.getSnapshot().context.counter).toBe(6)
    );

    socket.dispatch('message', { data: 'not json' });
    expect(actor.getSnapshot().context.counter).toBe(6);

    socket.dispatch('message', {
      data: JSON.stringify({
        type: 'counter.updated',
        payload: { counter: 5, version: 5 }
      })
    });
    expect(actor.getSnapshot().context.counter).toBe(6);
    expect(actor.getSnapshot().context.version).toBe(6);

    socket.dispatch('close', {});
    await waitFor(actor, (state) => state.matches('retrying'));
    expect(actor.getSnapshot().context.status).toBe('retrying');
    actor.stop();
  });

  test('stops when the ticket endpoint rejects the session', async () => {
    const fetchStub = vi.fn(async () => new Response('{}', { status: 401 }));
    const actor = createActor(realtimeMachine, {
      input: {
        ticketUrl: '/realtime/ticket',
        fetch: fetchStub as unknown as typeof fetch,
        webSocketFactory
      }
    }).start();

    const snapshot = await waitFor(actor, (state) => state.status === 'done');
    expect(snapshot.context.status).toBe('disabled');
    expect(FakeWebSocket.instances).toHaveLength(0);
    actor.stop();
  });
});

describe('parseRealtimeServerMessage', () => {
  test('accepts counter messages and rejects malformed payloads', () => {
    expect(
      parseRealtimeServerMessage(
        '{"type":"counter.snapshot","payload":{"counter":2,"version":2}}'
      )
    ).toEqual({
      type: 'counter.snapshot',
      payload: { counter: 2, version: 2 }
    });
    expect(
      parseRealtimeServerMessage(
        '{"type":"counter.updated","payload":{"counter":3,"version":3}}'
      )
    ).toEqual({
      type: 'counter.updated',
      payload: { counter: 3, version: 3 }
    });

    for (const raw of [
      'not json',
      'null',
      '[]',
      '{}',
      '{"type":"counter.updated","payload":{"counter":-1}}',
      '{"type":"counter.updated","payload":{"counter":1.5}}',
      '{"type":"other","payload":{"counter":1}}',
      '{"type":"counter.updated","payload":{"counter":1}}',
      '{"type":"counter.updated","payload":{"counter":1,"version":-1}}'
    ]) {
      expect(parseRealtimeServerMessage(raw)).toBeNull();
    }
  });
});