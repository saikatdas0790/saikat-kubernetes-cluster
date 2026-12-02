import { createActor } from 'xstate';
import { describe, expect, test } from 'vitest';
import type { Counter } from './counter.js';
import { counterMachine } from './CounterMachine.js';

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

function startCounter() {
  return createActor(counterMachine, {
    input: { counter: null, errorMessage: null }
  }).start();
}

describe('counter machine', () => {
  test('starts initializing and ignores increment requests before mounting', () => {
    const actor = startCounter();
    expect(actor.getSnapshot().value).toBe('initializing');
    expect(actor.getSnapshot().context).toEqual({ counter: null, errorMessage: null });

    actor.send({ type: 'increment.requested' });

    expect(actor.getSnapshot().value).toBe('initializing');
    actor.stop();
  });

  test('mounts into ready with the server-provided counter', () => {
    const actor = startCounter();
    actor.send({
      type: 'component.mounted',
      counter: firstCounter,
      errorMessage: null
    });

    expect(actor.getSnapshot().value).toBe('ready');
    expect(actor.getSnapshot().context).toEqual({
      counter: firstCounter,
      errorMessage: null
    });
    actor.stop();
  });

  test('mounts into failed when the initial load failed', () => {
    const actor = startCounter();
    actor.send({
      type: 'component.mounted',
      counter: null,
      errorMessage: 'Counter API returned HTTP 503: unavailable'
    });

    expect(actor.getSnapshot().value).toBe('failed');
    expect(actor.getSnapshot().context).toEqual({
      counter: null,
      errorMessage: 'Counter API returned HTTP 503: unavailable'
    });

    actor.send({ type: 'increment.requested' });
    expect(actor.getSnapshot().value).toBe('failed');
    actor.stop();
  });

  test('starts from server-provided input for the first paint', () => {
    const readyActor = createActor(counterMachine, {
      input: { counter: firstCounter, errorMessage: null }
    }).start();
    expect(readyActor.getSnapshot().value).toBe('ready');
    expect(readyActor.getSnapshot().context.counter).toEqual(firstCounter);
    readyActor.stop();

    const failedActor = createActor(counterMachine, {
      input: { counter: null, errorMessage: 'Counter API returned HTTP 503' }
    }).start();
    expect(failedActor.getSnapshot().value).toBe('failed');
    expect(failedActor.getSnapshot().context.errorMessage).toBe(
      'Counter API returned HTTP 503'
    );
    failedActor.stop();
  });

  test('mounts into failed when neither a counter nor an error is available', () => {
    const actor = startCounter();
    actor.send({ type: 'component.mounted', counter: null, errorMessage: null });

    expect(actor.getSnapshot().value).toBe('failed');
    expect(actor.getSnapshot().context).toEqual({
      counter: null,
      errorMessage: 'The counter is unavailable.'
    });
    actor.stop();
  });

  test('increments and accepts the returned counter', () => {
    const actor = startCounter();
    actor.send({
      type: 'component.mounted',
      counter: firstCounter,
      errorMessage: null
    });
    actor.send({ type: 'increment.requested' });
    expect(actor.getSnapshot().value).toBe('incrementing');

    actor.send({ type: 'increment.succeeded', counter: secondCounter });

    expect(actor.getSnapshot().value).toBe('ready');
    expect(actor.getSnapshot().context).toEqual({
      counter: secondCounter,
      errorMessage: null
    });
    actor.stop();
  });

  test('preserves the last counter when an increment fails and can retry', () => {
    const actor = startCounter();
    actor.send({
      type: 'component.mounted',
      counter: firstCounter,
      errorMessage: null
    });
    actor.send({ type: 'increment.requested' });
    actor.send({
      type: 'increment.failed',
      errorMessage: 'Counter API returned HTTP 502: bad gateway'
    });

    expect(actor.getSnapshot().value).toBe('failed');
    expect(actor.getSnapshot().context).toEqual({
      counter: firstCounter,
      errorMessage: 'Counter API returned HTTP 502: bad gateway'
    });

    actor.send({ type: 'increment.requested' });
    expect(actor.getSnapshot().value).toBe('incrementing');
    expect(actor.getSnapshot().context.errorMessage).toBeNull();
    actor.stop();
  });

  test('ignores duplicate responses and mount events after initialization', () => {
    const actor = startCounter();
    actor.send({
      type: 'component.mounted',
      counter: firstCounter,
      errorMessage: null
    });
    actor.send({ type: 'increment.requested' });
    actor.send({ type: 'increment.succeeded', counter: secondCounter });
    const readySnapshot = actor.getSnapshot();

    actor.send({ type: 'increment.succeeded', counter: { ...secondCounter, count: 9 } });
    actor.send({
      type: 'component.mounted',
      counter: firstCounter,
      errorMessage: null
    });

    expect(actor.getSnapshot()).toBe(readySnapshot);
    actor.stop();
  });
});