import { describe, expect, test } from 'vitest';
import type { Counter } from './counter.js';
import {
  canIncrementCounter,
  counterForState,
  initialCounterState,
  stateForServerSnapshot,
  transitionCounter
} from './CounterMachine.js';

const firstCounter: Counter = {
  count: 7,
  objectPod: 'object-pod-a',
  requestPod: 'request-pod-a'
};
const secondCounter: Counter = {
  count: 8,
  objectPod: 'object-pod-b',
  requestPod: 'request-pod-b'
};

describe('counter state machine', () => {
  test('derives the first paint from the server snapshot', () => {
    expect(stateForServerSnapshot(firstCounter, null)).toEqual({
      status: 'ready',
      counter: firstCounter
    });
    expect(stateForServerSnapshot(null, 'Counter API returned HTTP 503')).toEqual({
      status: 'failed',
      counter: null,
      errorMessage: 'Counter API returned HTTP 503'
    });
    expect(stateForServerSnapshot(null, null)).toBe(initialCounterState);
  });

  test('starts initializing and accepts only the mount event', () => {
    expect(initialCounterState).toEqual({ status: 'initializing' });
    expect(
      transitionCounter(initialCounterState, { type: 'increment.requested' })
    ).toBe(initialCounterState);
  });

  test('mounts into ready with the server-provided counter', () => {
    const ready = transitionCounter(initialCounterState, {
      type: 'component.mounted',
      counter: firstCounter,
      errorMessage: null
    });
    expect(ready).toEqual({ status: 'ready', counter: firstCounter });
    expect(counterForState(ready)).toEqual(firstCounter);
    expect(canIncrementCounter(ready)).toBe(true);
  });

  test('mounts into failed when the initial load failed', () => {
    const failed = transitionCounter(initialCounterState, {
      type: 'component.mounted',
      counter: null,
      errorMessage: 'Counter API returned HTTP 503: unavailable'
    });
    expect(failed).toEqual({
      status: 'failed',
      counter: null,
      errorMessage: 'Counter API returned HTTP 503: unavailable'
    });
    expect(counterForState(failed)).toBeNull();
    expect(canIncrementCounter(failed)).toBe(false);
    expect(transitionCounter(failed, { type: 'increment.requested' })).toBe(failed);
  });

  test('preserves the last counter when an increment fails and can retry', () => {
    const ready = transitionCounter(initialCounterState, {
      type: 'component.mounted',
      counter: firstCounter,
      errorMessage: null
    });
    const incrementing = transitionCounter(ready, { type: 'increment.requested' });
    expect(incrementing).toEqual({ status: 'incrementing', counter: firstCounter });
    expect(canIncrementCounter(incrementing)).toBe(false);

    const failed = transitionCounter(incrementing, {
      type: 'increment.failed',
      errorMessage: 'Counter API returned HTTP 502: bad gateway'
    });
    expect(failed).toEqual({
      status: 'failed',
      counter: firstCounter,
      errorMessage: 'Counter API returned HTTP 502: bad gateway'
    });
    expect(counterForState(failed)).toEqual(firstCounter);
    expect(canIncrementCounter(failed)).toBe(true);
    expect(transitionCounter(failed, { type: 'increment.requested' })).toEqual({
      status: 'incrementing',
      counter: firstCounter
    });
  });

  test('accepts a successful increment and ignores duplicate responses', () => {
    const ready = transitionCounter(initialCounterState, {
      type: 'component.mounted',
      counter: firstCounter,
      errorMessage: null
    });
    const incrementing = transitionCounter(ready, { type: 'increment.requested' });
    const updated = transitionCounter(incrementing, {
      type: 'increment.succeeded',
      counter: secondCounter
    });
    expect(updated).toEqual({ status: 'ready', counter: secondCounter });
    expect(
      transitionCounter(updated, {
        type: 'increment.succeeded',
        counter: { ...secondCounter, count: 9 }
      })
    ).toBe(updated);
    expect(transitionCounter(updated, { type: 'component.mounted', counter: firstCounter, errorMessage: null })).toBe(updated);
  });

  test('does not mutate the prior state or counter', () => {
    const ready = Object.freeze({
      status: 'ready' as const,
      counter: Object.freeze({ ...firstCounter })
    });
    const incrementing = transitionCounter(ready, { type: 'increment.requested' });
    expect(ready).toEqual({ status: 'ready', counter: firstCounter });
    expect(incrementing).not.toBe(ready);
  });
});