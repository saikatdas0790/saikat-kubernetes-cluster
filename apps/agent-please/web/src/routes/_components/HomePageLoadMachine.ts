import { assign, fromPromise, setup } from 'xstate';
import type { PasskeyUser } from '#lib/authTypes.js';

export interface HomePageLoadInput {
  authApiUrl: string;
  cookie: string | null;
  fetch: typeof fetch;
  setHeaders: (headers: Record<string, string>) => void;
}

export type HomePageLoadResult =
  | { kind: 'authenticated'; user: PasskeyUser }
  | { kind: 'unauthenticated' }
  | {
      kind: 'failed';
      errorMessage: string;
      retryable: boolean;
    };

export type HomePageLoadOutput =
  | {
      authenticated: true;
      user: PasskeyUser;
      loadErrorMessage: null;
      serverUnavailable: false;
    }
  | {
      authenticated: false;
      user: null;
      loadErrorMessage: string | null;
      serverUnavailable: boolean;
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
    loadSession: fromPromise<HomePageLoadResult, HomePageLoadInput>(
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
              body: JSON.stringify({ type: 'session.read', payload: {} }),
              signal: AbortSignal.timeout(10_000)
            }
          );
          const body = (await response.json()) as {
            type?: string;
            payload?: {
              user?: { id?: string; name?: string; displayName?: string };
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
                `Session request returned HTTP ${response.status}`,
              retryable:
                response.status >= 500 ||
                response.status === 408 ||
                response.status === 429
            };
          }

          const user = body.payload?.user;
          if (
            body.type !== 'session.read' ||
            !user ||
            typeof user.id !== 'string' ||
            typeof user.name !== 'string' ||
            typeof user.displayName !== 'string'
          ) {
            return {
              kind: 'failed',
              errorMessage: 'Session response was invalid.',
              retryable: false
            };
          }

          return {
            kind: 'authenticated',
            user: {
              id: user.id,
              name: user.name,
              displayName: user.displayName
            }
          };
        } catch (error) {
          return {
            kind: 'failed',
            errorMessage:
              error instanceof Error
                ? error.message
                : 'The session could not be loaded.',
            retryable: true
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
        loadErrorMessage: null,
        serverUnavailable: false
      };
    }
    if (result?.kind === 'unauthenticated') {
      return {
        authenticated: false,
        user: null,
        loadErrorMessage: null,
        serverUnavailable: false
      };
    }
    return {
      authenticated: false,
      user: null,
      loadErrorMessage:
        result?.kind === 'failed'
          ? result.errorMessage
          : 'The session could not be loaded.',
      serverUnavailable: result?.kind === 'failed' ? result.retryable : true
    };
  },
  states: {
    loading: {
      entry: ({ context }) => {
        context.request.setHeaders({ 'cache-control': 'no-store' });
      },
      invoke: {
        src: 'loadSession',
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
                  : 'The session could not be loaded.',
              retryable: true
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