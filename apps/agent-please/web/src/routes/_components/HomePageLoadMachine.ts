import { assign, fromPromise, setup } from 'xstate';
import type { PasskeyUser } from '#lib/authTypes.js';

export interface HomePageLoadInput {
  authApiUrl: string;
  cookie: string | null;
  fetch: typeof fetch;
  setHeaders: (headers: Record<string, string>) => void;
}

export type HomePageLoadResult =
  | { kind: 'authenticated'; user: PasskeyUser; counter: number }
  | { kind: 'unauthenticated' }
  | { kind: 'failed'; errorMessage: string };

export type HomePageLoadOutput =
  | {
      authenticated: true;
      user: PasskeyUser;
      counter: number;
      loadErrorMessage: null;
    }
  | {
      authenticated: false;
      user: null;
      counter: null;
      loadErrorMessage: string | null;
    };

interface HomePageLoadContext {
  request: HomePageLoadInput;
  result: HomePageLoadResult | null;
}

export const homePageLoadMachine = setup({
  types: {
    context: {} as HomePageLoadContext,
    input: {} as HomePageLoadInput,
    output: {} as HomePageLoadOutput
  },
  actors: {
    loadCounter: fromPromise<HomePageLoadResult, HomePageLoadInput>(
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
              body: JSON.stringify({ type: 'counter.read', payload: {} }),
              signal: AbortSignal.timeout(10_000)
            }
          );
          const body = (await response.json()) as {
            type?: string;
            payload?: {
              user?: { id?: string; name?: string; displayName?: string };
              counter?: number;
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
                `Counter request returned HTTP ${response.status}`
            };
          }

          const user = body.payload?.user;
          const counter = body.payload?.counter;
          if (
            body.type !== 'counter.read' ||
            !user ||
            typeof user.id !== 'string' ||
            typeof user.name !== 'string' ||
            typeof user.displayName !== 'string' ||
            typeof counter !== 'number' ||
            !Number.isSafeInteger(counter) ||
            counter < 0
          ) {
            return {
              kind: 'failed',
              errorMessage: 'Counter response was invalid.'
            };
          }

          return {
            kind: 'authenticated',
            user: {
              id: user.id,
              name: user.name,
              displayName: user.displayName
            },
            counter
          };
        } catch (error) {
          return {
            kind: 'failed',
            errorMessage:
              error instanceof Error
                ? error.message
                : 'The counter could not be loaded.'
          };
        }
      }
    )
  }
}).createMachine({
  id: 'homePageLoad',
  initial: 'loading',
  context: ({ input }) => ({
    request: input,
    result: null
  }),
  output: ({ context }): HomePageLoadOutput => {
    const result = context.result;
    if (result?.kind === 'authenticated') {
      return {
        authenticated: true,
        user: result.user,
        counter: result.counter,
        loadErrorMessage: null
      };
    }
    if (result?.kind === 'unauthenticated') {
      return {
        authenticated: false,
        user: null,
        counter: null,
        loadErrorMessage: null
      };
    }
    return {
      authenticated: false,
      user: null,
      counter: null,
      loadErrorMessage:
        result?.kind === 'failed'
          ? result.errorMessage
          : 'The counter could not be loaded.'
    };
  },
  states: {
    loading: {
      entry: ({ context }) => {
        context.request.setHeaders({ 'cache-control': 'no-store' });
      },
      invoke: {
        src: 'loadCounter',
        input: ({ context }) => context.request,
        onDone: [
          {
            guard: ({ event }) => event.output.kind === 'authenticated',
            target: 'authenticated',
            actions: assign({
              result: ({ event }) => event.output
            })
          },
          {
            guard: ({ event }) => event.output.kind === 'unauthenticated',
            target: 'unauthenticated',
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
              errorMessage:
                event.error instanceof Error
                  ? event.error.message
                  : 'The counter could not be loaded.'
            })
          })
        }
      }
    },
    authenticated: {
      type: 'final'
    },
    unauthenticated: {
      type: 'final'
    },
    failed: {
      type: 'final'
    }
  }
});