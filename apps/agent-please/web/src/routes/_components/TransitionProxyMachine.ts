import { assign, fromPromise, setup } from 'xstate';

export interface TransitionProxyInput {
  authApiUrl: string;
  actorType: 'user' | 'pairing';
  actorId: string;
  request: Request;
  fetch: typeof fetch;
}

export type TransitionProxyResult =
  | { kind: 'response'; response: Response }
  | { kind: 'failed'; error: unknown };

interface TransitionProxyContext {
  request: TransitionProxyInput;
  result: TransitionProxyResult | null;
}

export const transitionProxyMachine = setup({
  types: {
    context: {} as TransitionProxyContext,
    input: {} as TransitionProxyInput,
    output: {} as TransitionProxyResult
  },
  actors: {
    forwardTransition: fromPromise<TransitionProxyResult, TransitionProxyInput>(
      async ({ input }) => {
        try {
          const url = new URL(
            `/${input.actorType}/${encodeURIComponent(input.actorId)}/transition`,
            input.authApiUrl
          );
          const headers = new Headers();
          const contentType = input.request.headers.get('content-type');
          const accept = input.request.headers.get('accept');
          const cookie = input.request.headers.get('cookie');
          if (contentType) headers.set('content-type', contentType);
          if (accept) headers.set('accept', accept);
          if (cookie) headers.set('cookie', cookie);

          const response = await input.fetch(url, {
            method: 'POST',
            headers,
            body: await input.request.arrayBuffer(),
            signal: AbortSignal.timeout(15_000)
          });
          const responseHeaders = new Headers();
          responseHeaders.set(
            'content-type',
            response.headers.get('content-type') ?? 'application/json; charset=utf-8'
          );
          responseHeaders.set('cache-control', 'no-store');
          const setCookie = response.headers.get('set-cookie');
          if (setCookie) responseHeaders.append('set-cookie', setCookie);

          return {
            kind: 'response',
            response: new Response(response.body, {
              status: response.status,
              headers: responseHeaders
            })
          };
        } catch (error) {
          return { kind: 'failed', error };
        }
      }
    )
  }
}).createMachine({
  id: 'transitionProxy',
  initial: 'forwarding',
  context: ({ input }) => ({
    request: input,
    result: null
  }),
  output: ({ context }) =>
    context.result ?? {
      kind: 'failed',
      error: new Error('The transition proxy did not produce a response.')
    },
  states: {
    forwarding: {
      invoke: {
        src: 'forwardTransition',
        input: ({ context }) => context.request,
        onDone: [
          {
            guard: ({ event }) => event.output.kind === 'response',
            target: 'responding',
            actions: assign({
              result: ({ event }) => event.output
            })
          },
          {
            target: 'failed',
            actions: assign({
              result: ({ event }) => event.output
            })
          }
        ],
        onError: {
          target: 'failed',
          actions: assign({
            result: ({ event }) => ({
              kind: 'failed',
              error: event.error
            })
          })
        }
      }
    },
    responding: {
      type: 'final'
    },
    failed: {
      type: 'final'
    }
  }
});