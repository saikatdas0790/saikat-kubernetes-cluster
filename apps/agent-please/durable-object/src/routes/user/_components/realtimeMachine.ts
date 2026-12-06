import { assign, fromPromise, setup } from 'xstate';
import type {
  RealtimeAttachment,
  RealtimeServerMessage
} from '../../../lib/types.js';
import {
  realtimeSessionHeader,
  realtimeUserHeader
} from '../../../lib/types.js';

const jsonHeaders = {
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8'
};

export type RealtimePorts = {
  createSocketPair: () => { client: WebSocket; server: WebSocket };
  accept: (socket: WebSocket, attachment: RealtimeAttachment) => void;
  send: (socket: WebSocket, message: RealtimeServerMessage) => void;
  close: (socket: WebSocket, code?: number, reason?: string) => void;
  getSockets: () => WebSocket[];
  readCounter: (userId: string, sessionId: string) => Promise<number | null>;
  reportError: (error: unknown) => void;
  now: () => number;
};

export type RealtimeEvent =
  | { type: 'connection.requested'; request: Request }
  | {
      type: 'message.received';
      socket: WebSocket;
      data: string | ArrayBuffer;
      attachment: RealtimeAttachment | null;
    }
  | {
      type: 'close.received';
      socket: WebSocket;
      code: number;
      reason: string;
    }
  | { type: 'error.received'; error: unknown }
  | { type: 'counter.updated'; message: RealtimeServerMessage };

type RealtimeContext = {
  event: RealtimeEvent;
  ports: RealtimePorts;
  output: Response | null;
  userId: string | null;
  sessionId: string | null;
  counter: number | null;
  error: unknown;
};

const readCounterForConnection = fromPromise<
  number | null,
  { userId: string; sessionId: string; ports: RealtimePorts }
>(async ({ input }) => input.ports.readCounter(input.userId, input.sessionId));

const readCounterForSocket = fromPromise<
  number | null,
  { attachment: RealtimeAttachment; ports: RealtimePorts }
>(async ({ input }) =>
  input.ports.readCounter(input.attachment.userId, input.attachment.sessionId)
);

const acceptConnection = fromPromise<
  Response,
  {
    userId: string;
    sessionId: string;
    counter: number;
    ports: RealtimePorts;
  }
>(async ({ input }) => {
  const { client, server } = input.ports.createSocketPair();
  input.ports.accept(server, {
    userId: input.userId,
    sessionId: input.sessionId,
    connectedAt: input.ports.now()
  });
  input.ports.send(server, {
    type: 'counter.snapshot',
    payload: { counter: input.counter, version: input.counter }
  });
  return new Response(null, { status: 101, webSocket: client });
});

export const realtimeMachine = setup({
  types: {
    context: {} as RealtimeContext,
    input: {} as { event: RealtimeEvent; ports: RealtimePorts },
    output: {} as Response | null
  },
  actors: {
    acceptConnection,
    readCounterForConnection,
    readCounterForSocket
  },
  guards: {
    isConnectionRequest: ({ context }) =>
      context.event.type === 'connection.requested',
    isWebSocketUpgrade: ({ context }) =>
      context.event.type === 'connection.requested' &&
      context.event.request.headers.get('Upgrade')?.toLowerCase() ===
        'websocket',
    hasRealtimeIdentity: ({ context }) =>
      context.userId !== null && context.sessionId !== null,
    hasCounter: ({ context }) => context.counter !== null,
    isCounterReadMessage: ({ context }) => {
      if (
        context.event.type !== 'message.received' ||
        context.event.attachment === null ||
        typeof context.event.data !== 'string'
      ) {
        return false;
      }
      let body: unknown;
      try {
        body = JSON.parse(context.event.data);
      } catch {
        return false;
      }
      return (
        typeof body === 'object' &&
        body !== null &&
        !Array.isArray(body) &&
        (body as { type?: unknown }).type === 'counter.read'
      );
    },
    isCloseRequest: ({ context }) => context.event.type === 'close.received',
    canEchoCloseCode: ({ context }) => {
      if (context.event.type !== 'close.received') return false;
      const { code } = context.event;
      return (
        code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)
      );
    },
    isErrorEvent: ({ context }) => context.event.type === 'error.received',
    isCounterUpdate: ({ context }) => context.event.type === 'counter.updated'
  },
  actions: {
    captureIdentity: assign({
      userId: ({ context }) =>
        context.event.type === 'connection.requested'
          ? context.event.request.headers.get(realtimeUserHeader)
          : null,
      sessionId: ({ context }) =>
        context.event.type === 'connection.requested'
          ? context.event.request.headers.get(realtimeSessionHeader)
          : null
    }),
    reject: assign({
      output: (
        _,
        params: {
          code: string;
          message: string;
          status: number;
          retryable?: boolean;
        }
      ) =>
        Response.json(
          {
            type: 'realtime.failed',
            payload: {
              error: {
                code: params.code,
                message: params.message,
                retryable: params.retryable ?? false
              }
            }
          },
          { status: params.status, headers: jsonHeaders }
        )
    }),
    sendSnapshotOrClose: ({ context }) => {
      if (context.event.type !== 'message.received') return;
      if (context.counter === null) {
        context.ports.close(
          context.event.socket,
          1008,
          'The session is no longer valid.'
        );
        return;
      }
      context.ports.send(context.event.socket, {
        type: 'counter.snapshot',
        payload: {
          counter: context.counter,
          version: context.counter
        }
      });
    },
    closeWithCode: ({ context }) => {
      if (context.event.type !== 'close.received') return;
      context.ports.close(
        context.event.socket,
        context.event.code,
        context.event.reason
      );
    },
    closeWithoutCode: ({ context }) => {
      if (context.event.type !== 'close.received') return;
      context.ports.close(context.event.socket);
    },
    reportError: ({ context }) => {
      if (context.event.type !== 'error.received') return;
      context.ports.reportError(context.event.error);
    },
    reportFailure: ({ context }, params: { error: unknown }) => {
      context.ports.reportError(params.error);
    },
    broadcastUpdate: ({ context }) => {
      if (context.event.type !== 'counter.updated') return;
      for (const socket of context.ports.getSockets()) {
        try {
          context.ports.send(socket, context.event.message);
        } catch {
          // * A socket can disappear between getSockets() and send().
        }
      }
    }
  }
}).createMachine({
  id: 'realtime',
  context: ({ input }) => ({
    event: input.event,
    ports: input.ports,
    output: null,
    userId: null,
    sessionId: null,
    counter: null,
    error: null
  }),
  initial: 'routing',
  output: ({ context }) => context.output,
  states: {
    routing: {
      always: [
        { guard: 'isConnectionRequest', target: 'connecting' },
        { guard: 'isCounterReadMessage', target: 'receivingMessage' },
        { guard: 'isCloseRequest', target: 'closing' },
        { guard: 'isErrorEvent', target: 'reporting' },
        { guard: 'isCounterUpdate', target: 'broadcasting' },
        { target: 'done' }
      ]
    },
    connecting: {
      initial: 'checkingUpgrade',
      states: {
        checkingUpgrade: {
          always: [
            { guard: 'isWebSocketUpgrade', target: 'checkingIdentity' },
            { target: 'rejectingUpgrade' }
          ]
        },
        checkingIdentity: {
          entry: 'captureIdentity',
          always: [
            { guard: 'hasRealtimeIdentity', target: 'readingCounter' },
            { target: 'rejectingIdentity' }
          ]
        },
        readingCounter: {
          invoke: {
            src: 'readCounterForConnection',
            input: ({ context }) => {
              if (context.userId === null || context.sessionId === null) {
                throw new Error('A realtime identity is required.');
              }
              return {
                userId: context.userId,
                sessionId: context.sessionId,
                ports: context.ports
              };
            },
            onDone: {
              target: 'checkingCounter',
              actions: assign({ counter: ({ event }) => event.output })
            },
            onError: {
              target: 'failing',
              actions: assign({ error: ({ event }) => event.error })
            }
          }
        },
        checkingCounter: {
          always: [
            { guard: 'hasCounter', target: 'accepting' },
            { target: 'rejectingSession' }
          ]
        },
        accepting: {
          invoke: {
            src: 'acceptConnection',
            input: ({ context }) => {
              if (
                context.userId === null ||
                context.sessionId === null ||
                context.counter === null
              ) {
                throw new Error('An accepted realtime connection is required.');
              }
              return {
                userId: context.userId,
                sessionId: context.sessionId,
                counter: context.counter,
                ports: context.ports
              };
            },
            onDone: {
              target: '#realtime.done',
              actions: assign({ output: ({ event }) => event.output })
            },
            onError: {
              target: 'failing',
              actions: assign({ error: ({ event }) => event.error })
            }
          }
        },
        rejectingUpgrade: {
          entry: {
            type: 'reject',
            params: {
              code: 'upgrade_required',
              message: 'Expected a WebSocket upgrade.',
              status: 426
            }
          },
          always: { target: '#realtime.done' }
        },
        rejectingIdentity: {
          entry: {
            type: 'reject',
            params: {
              code: 'realtime_identity_missing',
              message: 'Missing realtime identity.',
              status: 401
            }
          },
          always: { target: '#realtime.done' }
        },
        rejectingSession: {
          entry: {
            type: 'reject',
            params: {
              code: 'session_invalid',
              message: 'The session is invalid or has expired.',
              status: 401
            }
          },
          always: { target: '#realtime.done' }
        },
        failing: {
          entry: {
            type: 'reject',
            params: ({ context }) => ({
              code: 'realtime_accept_failed',
              message:
                context.error instanceof Error
                  ? context.error.message
                  : 'The realtime connection could not be established.',
              status: 500,
              retryable: true
            })
          },
          always: { target: '#realtime.done' }
        }
      }
    },
    receivingMessage: {
      initial: 'readingCounter',
      states: {
        readingCounter: {
          invoke: {
            src: 'readCounterForSocket',
            input: ({ context }) => {
              if (
                context.event.type !== 'message.received' ||
                !context.event.attachment
              ) {
                throw new Error(
                  'A realtime message with an attachment is required.'
                );
              }
              return {
                attachment: context.event.attachment,
                ports: context.ports
              };
            },
            onDone: {
              target: 'sendingSnapshot',
              actions: assign({ counter: ({ event }) => event.output })
            },
            onError: {
              target: '#realtime.done',
              actions: {
                type: 'reportFailure',
                params: ({ event }) => ({ error: event.error })
              }
            }
          }
        },
        sendingSnapshot: {
          entry: 'sendSnapshotOrClose',
          always: { target: '#realtime.done' }
        }
      }
    },
    closing: {
      initial: 'checkingCloseCode',
      states: {
        checkingCloseCode: {
          always: [
            { guard: 'canEchoCloseCode', target: 'echoingClose' },
            { target: 'closingWithoutCode' }
          ]
        },
        echoingClose: {
          entry: 'closeWithCode',
          always: { target: '#realtime.done' }
        },
        closingWithoutCode: {
          entry: 'closeWithoutCode',
          always: { target: '#realtime.done' }
        }
      }
    },
    reporting: {
      entry: 'reportError',
      always: { target: 'done' }
    },
    broadcasting: {
      entry: 'broadcastUpdate',
      always: { target: 'done' }
    },
    done: {
      type: 'final'
    }
  }
});