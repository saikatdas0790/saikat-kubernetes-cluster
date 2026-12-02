import { assign, setup } from 'xstate';
import type { Counter } from './counter.js';

export interface CounterContext {
  counter: Counter | null;
  errorMessage: string | null;
}

export type CounterEvent =
  | { type: 'component.mounted'; counter: Counter | null; errorMessage: string | null }
  | { type: 'increment.requested' }
  | { type: 'increment.succeeded'; counter: Counter }
  | { type: 'increment.failed'; errorMessage: string };

export const counterMachine = setup({
  types: {
    context: {} as CounterContext,
    events: {} as CounterEvent,
    input: {} as { counter: Counter | null; errorMessage: string | null }
  }
}).createMachine({
  id: 'counter',
  initial: 'initializing',
  context: ({ input }) => ({
    counter: input?.counter ?? null,
    errorMessage: input?.errorMessage ?? null
  }),
  states: {
    initializing: {
      always: [
        {
          guard: ({ context }) => context.errorMessage !== null,
          target: 'failed'
        },
        {
          guard: ({ context }) => context.counter !== null,
          target: 'ready'
        }
      ],
      on: {
        'component.mounted': [
          {
            guard: ({ event }) => event.errorMessage !== null,
            target: 'failed',
            actions: assign({
              counter: ({ event }) => event.counter,
              errorMessage: ({ event }) => event.errorMessage
            })
          },
          {
            guard: ({ event }) => event.counter !== null,
            target: 'ready',
            actions: assign({
              counter: ({ event }) => event.counter,
              errorMessage: () => null
            })
          },
          {
            target: 'failed',
            actions: assign({
              counter: () => null,
              errorMessage: () => 'The counter is unavailable.'
            })
          }
        ]
      }
    },
    ready: {
      on: {
        'increment.requested': {
          target: 'incrementing',
          actions: assign({ errorMessage: () => null })
        }
      }
    },
    incrementing: {
      on: {
        'increment.succeeded': {
          target: 'ready',
          actions: assign({
            counter: ({ event }) => event.counter,
            errorMessage: () => null
          })
        },
        'increment.failed': {
          target: 'failed',
          actions: assign({ errorMessage: ({ event }) => event.errorMessage })
        }
      }
    },
    failed: {
      on: {
        'increment.requested': {
          guard: ({ context }) => context.counter !== null,
          target: 'incrementing',
          actions: assign({ errorMessage: () => null })
        }
      }
    }
  }
});