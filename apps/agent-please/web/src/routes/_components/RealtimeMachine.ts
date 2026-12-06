import { assign, fromCallback, fromPromise, setup } from 'xstate';

export type RealtimeStatus = 'connecting' | 'live' | 'retrying' | 'disabled';

export type RealtimeServerMessage =
  | {
      type: 'counter.snapshot';
      payload: { counter: number; version: number };
    }
  | {
      type: 'counter.updated';
      payload: { counter: number; version: number };
    };

export type RealtimeInput = {
  ticketUrl: string | null;
  fetch?: typeof fetch;
  webSocketFactory?: (url: string) => WebSocket;
};

type RealtimeContext = {
  ticketUrl: string | null;
  socketUrl: string | null;
  counter: number | null;
  version: number | null;
  lastMessage: RealtimeServerMessage | null;
  status: RealtimeStatus;
  fetch: typeof fetch;
  webSocketFactory: (url: string) => WebSocket;
};

type RealtimeEvent =
  | { type: 'socket.opened' }
  | { type: 'socket.message'; message: RealtimeServerMessage }
  | { type: 'socket.closed' };

type TicketResult =
  | { kind: 'ok'; url: string }
  | { kind: 'unauthorized' }
  | { kind: 'failed' };

export function parseRealtimeServerMessage(
  raw: unknown
): RealtimeServerMessage | null {
  if (typeof raw !== 'string') return null;
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return null;
  }
  const candidate = body as { type?: unknown; payload?: unknown };
  if (
    candidate.type !== 'counter.snapshot' &&
    candidate.type !== 'counter.updated'
  ) {
    return null;
  }
  const payload = candidate.payload as {
    counter?: unknown;
    version?: unknown;
  } | null;
  if (typeof payload !== 'object' || payload === null) return null;
  const counter = payload.counter;
  const version = payload.version;
  if (
    typeof counter !== 'number' ||
    !Number.isSafeInteger(counter) ||
    counter < 0 ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 0
  ) {
    return null;
  }
  return { type: candidate.type, payload: { counter, version } };
}

const fetchTicket = fromPromise<
  TicketResult,
  { ticketUrl: string; fetch: typeof fetch }
>(async ({ input }) => {
  try {
    const response = await input.fetch(input.ticketUrl, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(10_000)
    });
    if (response.status === 401) return { kind: 'unauthorized' };
    if (!response.ok) return { kind: 'failed' };
    const body = (await response.json()) as { url?: unknown };
    if (typeof body.url !== 'string') return { kind: 'failed' };
    const url = new URL(body.url);
    if (url.protocol !== 'wss:' && url.protocol !== 'ws:') {
      return { kind: 'failed' };
    }
    return { kind: 'ok', url: url.toString() };
  } catch {
    return { kind: 'failed' };
  }
});

const webSocket = fromCallback<
  RealtimeEvent,
  { url: string; webSocketFactory: (url: string) => WebSocket }
>(({ sendBack, input }) => {
  const socket = input.webSocketFactory(input.url);
  socket.addEventListener('open', () => sendBack({ type: 'socket.opened' }));
  socket.addEventListener('message', (event) => {
    const message = parseRealtimeServerMessage(event.data);
    if (message) sendBack({ type: 'socket.message', message });
  });
  socket.addEventListener('close', () => sendBack({ type: 'socket.closed' }));
  socket.addEventListener('error', () => sendBack({ type: 'socket.closed' }));
  return () => socket.close();
});

export const realtimeMachine = setup({
  types: {
    context: {} as RealtimeContext,
    events: {} as RealtimeEvent,
    input: {} as RealtimeInput
  },
  actors: {
    fetchTicket,
    webSocket
  },
  guards: {
    hasTicketUrl: ({ context }) => context.ticketUrl !== null
  }
}).createMachine({
  id: 'realtime',
  context: ({ input }) => ({
    ticketUrl: input.ticketUrl,
    socketUrl: null,
    counter: null,
    version: null,
    lastMessage: null,
    status: 'connecting',
    fetch: input.fetch ?? globalThis.fetch.bind(globalThis),
    webSocketFactory:
      input.webSocketFactory ?? ((url: string) => new WebSocket(url))
  }),
  initial: 'starting',
  states: {
    starting: {
      always: [
        { guard: 'hasTicketUrl', target: 'requestingTicket' },
        { target: 'disabled' }
      ]
    },
    disabled: {
      entry: assign({ status: () => 'disabled' }),
      type: 'final'
    },
    requestingTicket: {
      invoke: {
        src: 'fetchTicket',
        input: ({ context }) => ({
          ticketUrl: context.ticketUrl as string,
          fetch: context.fetch
        }),
        onDone: [
          {
            guard: ({ event }) => event.output.kind === 'ok',
            target: 'connecting',
            actions: assign({
              socketUrl: ({ event }) =>
                event.output.kind === 'ok' ? event.output.url : null
            })
          },
          {
            guard: ({ event }) => event.output.kind === 'unauthorized',
            target: 'disabled'
          },
          { target: 'retrying' }
        ],
        onError: { target: 'retrying' }
      }
    },
    connecting: {
      initial: 'opening',
      invoke: {
        src: 'webSocket',
        input: ({ context }) => ({
          url: context.socketUrl as string,
          webSocketFactory: context.webSocketFactory
        })
      },
      on: {
        'socket.message': {
          guard: ({ context, event }) =>
            context.version === null ||
            event.message.payload.version > context.version,
          actions: assign({
            counter: ({ event }) => event.message.payload.counter,
            version: ({ event }) => event.message.payload.version,
            lastMessage: ({ event }) => event.message
          })
        },
        'socket.closed': { target: 'retrying' }
      },
      states: {
        opening: {
          entry: assign({ status: () => 'connecting' }),
          on: {
            'socket.opened': { target: 'live' }
          }
        },
        live: {
          entry: assign({ status: () => 'live' })
        }
      }
    },
    retrying: {
      entry: assign({ status: () => 'retrying' }),
      after: {
        1000: 'requestingTicket'
      }
    }
  }
});