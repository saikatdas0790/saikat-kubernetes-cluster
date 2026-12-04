import { assign, fromPromise, setup } from 'xstate';

export type RealtimeTicketInput = {
  authApiUrl: string;
  realtimeUrl: string;
  cookie: string | null;
  fetch: typeof fetch;
};

export type RealtimeTicketResult =
  | { kind: 'issued'; url: string }
  | { kind: 'unauthenticated' }
  | { kind: 'failed'; errorMessage: string };

type RealtimeTicketContext = {
  request: RealtimeTicketInput;
  result: RealtimeTicketResult | null;
};

export const realtimeTicketMachine = setup({
  types: {
    context: {} as RealtimeTicketContext,
    input: {} as RealtimeTicketInput,
    output: {} as RealtimeTicketResult
  },
  actors: {
    requestTicket: fromPromise<RealtimeTicketResult, RealtimeTicketInput>(
      async ({ input }) => {
        try {
          const response = await input.fetch(
            new URL('/user/anonymous/transition', input.authApiUrl),
            {
              method: 'POST',
              headers: {
                accept: 'application/json',
                'content-type': 'application/json',
                ...(input.cookie ? { cookie: input.cookie } : {})
              },
              body: JSON.stringify({
                type: 'realtime.ticket.requested',
                payload: {}
              }),
              signal: AbortSignal.timeout(10_000)
            }
          );
          const body = (await response.json()) as {
            type?: string;
            payload?: {
              ticket?: unknown;
              userId?: unknown;
              error?: { message?: string };
            };
          };
          if (response.status === 401) {
            return { kind: 'unauthenticated' };
          }
          if (!response.ok) {
            return {
              kind: 'failed',
              errorMessage:
                body.payload?.error?.message ??
                `Realtime ticket request returned HTTP ${response.status}`
            };
          }
          const ticket = body.payload?.ticket;
          const userId = body.payload?.userId;
          if (
            body.type !== 'realtime.ticket.issued' ||
            typeof ticket !== 'string' ||
            ticket.length === 0 ||
            typeof userId !== 'string' ||
            userId.length === 0
          ) {
            return {
              kind: 'failed',
              errorMessage: 'Realtime ticket response was invalid.'
            };
          }
          const url = new URL(
            `/user/${encodeURIComponent(userId)}/ws`,
            input.realtimeUrl
          );
          url.searchParams.set('ticket', ticket);
          return { kind: 'issued', url: url.toString() };
        } catch (error) {
          return {
            kind: 'failed',
            errorMessage:
              error instanceof Error
                ? error.message
                : 'The realtime ticket could not be requested.'
          };
        }
      }
    )
  }
}).createMachine({
  id: 'realtimeTicket',
  context: ({ input }) => ({ request: input, result: null }),
  initial: 'requesting',
  output: ({ context }) =>
    context.result ?? {
      kind: 'failed',
      errorMessage: 'The realtime ticket request did not complete.'
    },
  states: {
    requesting: {
      invoke: {
        src: 'requestTicket',
        input: ({ context }) => context.request,
        onDone: {
          target: 'done',
          actions: assign({ result: ({ event }) => event.output })
        }
      }
    },
    done: {
      type: 'final'
    }
  }
});