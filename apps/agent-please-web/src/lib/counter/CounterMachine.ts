import type { Counter } from './counter.js';

export type CounterState =
  | { status: 'initializing' }
  | { status: 'ready'; counter: Counter }
  | { status: 'incrementing'; counter: Counter }
  | { status: 'failed'; counter: Counter | null; errorMessage: string };

export type CounterEvent =
  | { type: 'component.mounted'; counter: Counter | null; errorMessage: string | null }
  | { type: 'increment.requested' }
  | { type: 'increment.succeeded'; counter: Counter }
  | { type: 'increment.failed'; errorMessage: string };

export const initialCounterState: CounterState = { status: 'initializing' };

export function stateForServerSnapshot(
  counter: Counter | null,
  errorMessage: string | null
): CounterState {
  if (errorMessage) return { status: 'failed', counter, errorMessage };
  if (counter) return { status: 'ready', counter };
  return initialCounterState;
}

export function transitionCounter(state: CounterState, event: CounterEvent): CounterState {
  switch (state.status) {
    case 'initializing':
      if (event.type !== 'component.mounted') return state;
      if (event.errorMessage) {
        return { status: 'failed', counter: event.counter, errorMessage: event.errorMessage };
      }
      if (event.counter) {
        return { status: 'ready', counter: event.counter };
      }
      return {
        status: 'failed',
        counter: null,
        errorMessage: 'The counter is unavailable.'
      };
    case 'ready':
      if (event.type === 'increment.requested') {
        return { status: 'incrementing', counter: state.counter };
      }
      return state;
    case 'incrementing':
      if (event.type === 'increment.succeeded') {
        return { status: 'ready', counter: event.counter };
      }
      if (event.type === 'increment.failed') {
        return {
          status: 'failed',
          counter: state.counter,
          errorMessage: event.errorMessage
        };
      }
      return state;
    case 'failed':
      if (event.type === 'increment.requested' && state.counter) {
        return { status: 'incrementing', counter: state.counter };
      }
      return state;
  }
}

export function counterForState(state: CounterState): Counter | null {
  return state.status === 'initializing' ? null : state.counter;
}

export function canIncrementCounter(state: CounterState): boolean {
  return state.status === 'ready' || (state.status === 'failed' && state.counter !== null);
}