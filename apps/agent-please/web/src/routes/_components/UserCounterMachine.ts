import { assign, fromPromise, setup, stopChild } from 'xstate';
import type { PasskeyUser } from '#lib/authTypes.js';
import {
  realtimeMachine,
  type RealtimeStatus
} from './RealtimeMachine.js';

export interface UserCounterContext {
  user: PasskeyUser;
  counter: number;
  errorMessage: string | null;
  realtimeStatus: RealtimeStatus;
  realtimeCounter: number | null;
  realtimeTicketUrl: string | null;
}

export type UserCounterEvent =
  | { type: 'increment.requested' }
  | { type: 'signout.requested' };

export const userCounterMachine = setup({
  types: {
    context: {} as UserCounterContext,
    events: {} as UserCounterEvent,
    input: {} as {
      user: PasskeyUser;
      counter: number;
      errorMessage: string | null;
      realtimeTicketUrl: string | null;
    }
  },
  actors: {
    realtime: realtimeMachine,
    incrementCounter: fromPromise<
      { user: PasskeyUser; counter: number },
      { userId: string }
    >(async () => {
      const response = await fetch('/user/anonymous/transition', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json'
        },
        body: JSON.stringify({ type: 'counter.increment', payload: {} }),
        signal: AbortSignal.timeout(15_000)
      });
      const body = (await response.json()) as {
        type?: string;
        payload?: {
          user?: { id?: string; name?: string; displayName?: string };
          counter?: number;
          error?: { message?: string };
        };
      };
      if (!response.ok) {
        throw new Error(
          body.payload?.error?.message ?? `Request returned HTTP ${response.status}`
        );
      }
      const user = body.payload?.user;
      const counter = body.payload?.counter;
      if (
        body.type !== 'counter.incremented' ||
        !user ||
        typeof user.id !== 'string' ||
        typeof user.name !== 'string' ||
        typeof user.displayName !== 'string' ||
        typeof counter !== 'number' ||
        !Number.isSafeInteger(counter) ||
        counter < 0
      ) {
        throw new Error('Counter response was invalid.');
      }
      return {
        user: { id: user.id, name: user.name, displayName: user.displayName },
        counter
      };
    }),
    endSession: fromPromise<void, { userId: string }>(async () => {
      const response = await fetch('/user/anonymous/transition', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json'
        },
        body: JSON.stringify({ type: 'session.ended', payload: {} }),
        signal: AbortSignal.timeout(15_000)
      });
      const body = (await response.json()) as {
        type?: string;
        payload?: { error?: { message?: string } };
      };
      if (!response.ok) {
        throw new Error(
          body.payload?.error?.message ?? `Request returned HTTP ${response.status}`
        );
      }
      if (body.type !== 'session.ended') {
        throw new Error('Sign-out response was invalid.');
      }
    })
  }
}).createMachine({
  id: 'userCounter',
  initial: 'ready',
  context: ({ input }) => ({
    user: input.user,
    counter: input.counter,
    errorMessage: input.errorMessage,
    realtimeStatus: 'connecting',
    realtimeCounter: null,
    realtimeTicketUrl: input.realtimeTicketUrl
  }),
  invoke: {
    id: 'realtime',
    src: 'realtime',
    input: ({ context }) => ({ ticketUrl: context.realtimeTicketUrl }),
    onSnapshot: {
      actions: assign({
        realtimeStatus: ({ event }) => event.snapshot.context.status,
        counter: ({ context, event }) => {
          const incoming = event.snapshot.context.counter;
          return incoming !== null && incoming !== context.realtimeCounter
            ? incoming
            : context.counter;
        },
        realtimeCounter: ({ context, event }) =>
          event.snapshot.context.counter ?? context.realtimeCounter
      })
    }
  },
  states: {
    ready: {
      on: {
        'increment.requested': {
          target: 'incrementing',
          actions: assign({ errorMessage: () => null })
        },
        'signout.requested': {
          target: 'signingOut',
          actions: assign({ errorMessage: () => null })
        }
      }
    },
    incrementing: {
      invoke: {
        src: 'incrementCounter',
        input: ({ context }) => ({ userId: context.user.id }),
        onDone: {
          target: 'ready',
          actions: assign({
            user: ({ event }) => event.output.user,
            counter: ({ event }) => event.output.counter,
            errorMessage: () => null
          })
        },
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The counter could not be incremented.'
          })
        }
      }
    },
    failed: {
      on: {
        'increment.requested': {
          target: 'incrementing',
          actions: assign({ errorMessage: () => null })
        },
        'signout.requested': {
          target: 'signingOut',
          actions: assign({ errorMessage: () => null })
        }
      }
    },
    signingOut: {
      invoke: {
        src: 'endSession',
        input: ({ context }) => ({ userId: context.user.id }),
        onDone: {
          target: 'signedOut'
        },
        onError: {
          target: 'failed',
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
      entry: stopChild('realtime')
    }
  }
});
