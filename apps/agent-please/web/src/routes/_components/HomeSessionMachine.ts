import { assign, fromPromise, setup } from 'xstate';
import type { PasskeyUser } from '#lib/authTypes.js';

export type HomeSessionInput = {
  user: PasskeyUser;
  fetch?: typeof fetch;
};

type HomeSessionContext = {
  user: PasskeyUser;
  fetch: typeof fetch;
  errorMessage: string | null;
};

export const homeSessionMachine = setup({
  types: {
    context: {} as HomeSessionContext,
    input: {} as HomeSessionInput,
    events: {} as { type: 'signout.requested' }
  },
  actors: {
    endSession: fromPromise<void, { user: PasskeyUser; fetch: typeof fetch }>(
      async ({ input }) => {
        const response = await input.fetch(
          `/user/${encodeURIComponent(input.user.id)}/transition`,
          {
            method: 'POST',
            headers: {
              accept: 'application/json',
              'content-type': 'application/json'
            },
            body: JSON.stringify({ type: 'session.ended', payload: {} })
          }
        );
        const body = (await response.json()) as {
          payload?: { error?: { message?: string } };
        };
        if (!response.ok) {
          throw new Error(
            body.payload?.error?.message ??
              `Sign-out returned HTTP ${response.status}`
          );
        }
      }
    )
  }
}).createMachine({
  id: 'homeSession',
  context: ({ input }) => ({
    user: input.user,
    fetch: input.fetch ?? globalThis.fetch.bind(globalThis),
    errorMessage: null
  }),
  initial: 'signedIn',
  states: {
    signedIn: {
      on: {
        'signout.requested': 'signingOut'
      }
    },
    signingOut: {
      invoke: {
        src: 'endSession',
        input: ({ context }) => ({
          user: context.user,
          fetch: context.fetch
        }),
        onDone: 'signedOut',
        onError: {
          target: 'signedIn',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The session could not be ended.'
          })
        }
      }
    },
    signedOut: {
      type: 'final'
    }
  }
});