import { IDBFactory } from 'fake-indexeddb';
import { createActor, waitFor } from 'xstate';
import { describe, expect, test, vi } from 'vitest';
import {
  createCounterPersistence,
  type CounterPersistence
} from './counterPersistence.js';
import {
  userCounterMachine,
  type UserCounterInput
} from './UserCounterMachine.js';

const user = {
  id: 'user-id',
  name: 'ada@example.com',
  displayName: 'Ada Lovelace'
};

let databaseSequence = 0;

function createPersistence(): CounterPersistence {
  databaseSequence += 1;
  return createCounterPersistence(
    new IDBFactory(),
    `user-counter-test-${databaseSequence}`
  );
}

function counterRead(counter: number) {
  return Response.json({
    type: 'counter.read',
    payload: { user, counter, version: counter }
  });
}

function incremented(counter: number) {
  return Response.json({
    type: 'counter.incremented',
    payload: { user, counter, version: counter }
  });
}

function startCounter(
  overrides: Partial<UserCounterInput> & {
    persistence: CounterPersistence;
  }
) {
  const actor = createActor(userCounterMachine, {
    input: {
      user,
      counter: 0,
      version: 0,
      loadErrorMessage: null,
      restoreLocalOnFailure: false,
      realtimeTicketUrl: null,
      retryBaseDelayMs: 5,
      retryMaxDelayMs: 20,
      ...overrides
    }
  }).start();
  return actor;
}

async function waitUntilSyncIdle(actor: ReturnType<typeof startCounter>) {
  await waitFor(actor, (state) =>
    state.matches({ ready: { sync: 'idle' } })
  );
}

describe('user counter machine', () => {
  test('persists the optimistic increment before syncing it', async () => {
    const persistence = createPersistence();
    let authoritativeCounter = 0;
    let resolveIncrement: (response: Response) => void = () => {
      throw new Error('The increment request has not started.');
    };
    const fetchStub = vi.fn((_input, init) => {
      const body = JSON.parse(String(init?.body)) as { type: string };
      if (body.type === 'counter.increment') {
        return new Promise<Response>((resolve) => {
          resolveIncrement = resolve;
        });
      }
      return Promise.resolve(counterRead(authoritativeCounter));
    });
    const actor = startCounter({
      persistence,
      fetch: fetchStub as unknown as typeof fetch,
      randomUUID: () => 'command-1'
    });

    await waitUntilSyncIdle(actor);
    actor.send({ type: 'increment.requested' });

    await vi.waitFor(() => {
      expect(actor.getSnapshot().context.pendingIncrementCount).toBe(1);
    });
    expect(actor.getSnapshot().context.acknowledgedCounter).toBe(0);
    expect(
      actor.getSnapshot().context.acknowledgedCounter +
        actor.getSnapshot().context.pendingIncrementCount
    ).toBe(1);
    await vi.waitFor(() => expect(fetchStub).toHaveBeenCalled());
    expect(await persistence.readDueOutbox(user.id, Date.now())).toHaveLength(
      1
    );

    authoritativeCounter = 1;
    resolveIncrement(incremented(1));

    await waitFor(
      actor,
      (state) =>
        state.context.acknowledgedCounter === 1 &&
        state.context.pendingIncrementCount === 0
    );
    expect(await persistence.readDueOutbox(user.id, Date.now())).toEqual([]);
    actor.stop();
  });

  test('retains the outbox and reuses commandId when a retry succeeds', async () => {
    const persistence = createPersistence();
    const commandIds: string[] = [];
    let incrementRequests = 0;
    let authoritativeCounter = 0;
    let releaseRetry: () => void = () => {
      throw new Error('The retry has not started.');
    };
    const fetchStub = vi.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        type: string;
        payload: { commandId?: string };
      };
      if (body.type === 'counter.read') {
        return counterRead(authoritativeCounter);
      }
      incrementRequests += 1;
      commandIds.push(body.payload.commandId as string);
      if (incrementRequests === 1) {
        return Response.json(
          { payload: { error: { message: 'Temporary outage.' } } },
          { status: 503 }
        );
      }
      await new Promise<void>((resolve) => {
        releaseRetry = resolve;
      });
      return incremented(1);
    });
    const actor = startCounter({
      persistence,
      fetch: fetchStub as unknown as typeof fetch,
      randomUUID: () => 'stable-command'
    });

    await waitUntilSyncIdle(actor);
    actor.send({ type: 'increment.requested' });

    await vi.waitFor(() => expect(incrementRequests).toBeGreaterThanOrEqual(2), {
      timeout: 2000
    });
    expect(actor.getSnapshot().context.pendingIncrementCount).toBe(1);
    expect(
      await persistence.readDueOutbox(user.id, Date.now() + 10_000)
    ).toHaveLength(1);

    authoritativeCounter = 1;
    releaseRetry();
    await waitFor(
      actor,
      (state) =>
        state.context.acknowledgedCounter === 1 &&
        state.context.pendingIncrementCount === 0
    );

    expect(commandIds).toEqual(['stable-command', 'stable-command']);
    expect(await persistence.readDueOutbox(user.id, Date.now())).toEqual([]);
    actor.stop();
  });

  test('persists realtime as a trigger and applies only the authoritative snapshot', async () => {
    const persistence = createPersistence();
    let authoritativeCounter = 0;
    const fetchStub = vi.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { type: string };
      if (body.type === 'counter.read') {
        return counterRead(authoritativeCounter);
      }
      return incremented(1);
    });
    const actor = startCounter({
      persistence,
      fetch: fetchStub as unknown as typeof fetch
    });
    await waitUntilSyncIdle(actor);
    authoritativeCounter = 5;

    actor.send({
      type: 'realtime.received',
      message: {
        type: 'counter.updated',
        payload: { counter: 5, version: 5 }
      }
    });
    await waitFor(actor, (state) => state.context.acknowledgedCounter === 5);

    actor.send({
      type: 'realtime.received',
      message: {
        type: 'counter.updated',
        payload: { counter: 4, version: 4 }
      }
    });
    await vi.waitFor(() => expect(fetchStub).toHaveBeenCalledTimes(3));
    await waitUntilSyncIdle(actor);

    expect(actor.getSnapshot().context.acknowledgedCounter).toBe(5);
    expect(actor.getSnapshot().context.acknowledgedVersion).toBe(5);
    expect(await persistence.readRealtimeObservation(user.id)).toMatchObject({
      counter: 5,
      version: 5
    });
    expect(await persistence.readProjection(user.id)).toMatchObject({
      counter: 5,
      version: 5
    });
    actor.stop();
  });

  test('does not double count a realtime echo while an increment is pending', async () => {
    const persistence = createPersistence();
    let authoritativeCounter = 0;
    let resolveIncrement: (response: Response) => void = () => {
      throw new Error('The increment request has not started.');
    };
    const fetchStub = vi.fn((_input, init) => {
      const body = JSON.parse(String(init?.body)) as { type: string };
      if (body.type === 'counter.increment') {
        return new Promise<Response>((resolve) => {
          resolveIncrement = resolve;
        });
      }
      return Promise.resolve(counterRead(authoritativeCounter));
    });
    const actor = startCounter({
      persistence,
      fetch: fetchStub as unknown as typeof fetch,
      randomUUID: () => 'command-1'
    });
    await waitUntilSyncIdle(actor);
    actor.send({ type: 'increment.requested' });

    await vi.waitFor(() => {
      expect(actor.getSnapshot().context.pendingIncrementCount).toBe(1);
    });
    await vi.waitFor(() => expect(fetchStub).toHaveBeenCalled());

    actor.send({
      type: 'realtime.received',
      message: {
        type: 'counter.updated',
        payload: { counter: 1, version: 1 }
      }
    });
    await vi.waitFor(async () => {
      expect(await persistence.readRealtimeObservation(user.id)).toMatchObject(
        { counter: 1, version: 1 }
      );
    });

    expect(actor.getSnapshot().context.acknowledgedCounter).toBe(0);
    expect(actor.getSnapshot().context.pendingIncrementCount).toBe(1);
    expect(
      actor.getSnapshot().context.acknowledgedCounter +
        actor.getSnapshot().context.pendingIncrementCount
    ).toBe(1);

    authoritativeCounter = 1;
    resolveIncrement(incremented(1));
    await waitFor(
      actor,
      (state) =>
        state.context.acknowledgedCounter === 1 &&
        state.context.pendingIncrementCount === 0
    );
    await waitUntilSyncIdle(actor);

    expect(
      actor.getSnapshot().context.acknowledgedCounter +
        actor.getSnapshot().context.pendingIncrementCount
    ).toBe(1);
    expect(await persistence.readProjection(user.id)).toMatchObject({
      counter: 1,
      version: 1,
      pendingCount: 0
    });
    actor.stop();
  });

  test('runs one sync at a time and repeats a pass requested during sync', async () => {
    const persistence = createPersistence();
    const calls: {
      type: string;
      resolve: (response: Response) => void;
    }[] = [];
    let activeRequests = 0;
    let maximumActiveRequests = 0;
    const fetchStub = vi.fn((_input, init) => {
      const body = JSON.parse(String(init?.body)) as { type: string };
      activeRequests += 1;
      maximumActiveRequests = Math.max(
        maximumActiveRequests,
        activeRequests
      );
      return new Promise<Response>((resolve) => {
        calls.push({
          type: body.type,
          resolve: (response) => {
            activeRequests -= 1;
            resolve(response);
          }
        });
      });
    });
    const actor = startCounter({
      persistence,
      fetch: fetchStub as unknown as typeof fetch
    });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].resolve(counterRead(0));
    await waitUntilSyncIdle(actor);
    calls.length = 0;

    actor.send({ type: 'catchup.requested' });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].type).toBe('counter.read');

    actor.send({ type: 'catchup.requested' });
    await Promise.resolve();
    expect(calls).toHaveLength(1);

    calls[0].resolve(counterRead(0));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].type).toBe('counter.read');
    expect(maximumActiveRequests).toBe(1);

    calls[1].resolve(counterRead(0));
    await waitUntilSyncIdle(actor);
    expect(calls).toHaveLength(2);
    expect(maximumActiveRequests).toBe(1);
    actor.stop();
  });

  test('reconciles a definitive rejection with authoritative state', async () => {
    const persistence = createPersistence();
    const requestedTypes: string[] = [];
    const fetchStub = vi.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { type: string };
      requestedTypes.push(body.type);
      if (body.type === 'counter.increment') {
        return Response.json(
          { payload: { error: { message: 'The command was rejected.' } } },
          { status: 400 }
        );
      }
      return counterRead(9);
    });
    const actor = startCounter({
      persistence,
      fetch: fetchStub as unknown as typeof fetch
    });

    await waitUntilSyncIdle(actor);
    actor.send({ type: 'increment.requested' });

    await waitFor(
      actor,
      (state) =>
        state.context.errorMessage === 'The command was rejected.' &&
        state.context.acknowledgedCounter === 9 &&
        state.context.pendingIncrementCount === 0
    );
    expect(await persistence.readDueOutbox(user.id, Date.now())).toEqual([]);
    expect(
      requestedTypes.filter((type) => type === 'counter.increment')
    ).toHaveLength(1);
    actor.stop();
  });

  test('routes initial start and reconnect through the outbox-draining sync actor', async () => {
    const persistence = createPersistence();
    await persistence.setLastUserId(user.id);
    await persistence.ensureProjection(user);
    await persistence.updateAuthoritativeSnapshot({
      user,
      counter: 3,
      version: 3
    });
    await persistence.recordIncrement({
      userId: user.id,
      commandId: 'pending-command',
      now: 10
    });

    const calls: {
      type: string;
      resolve: (response: Response) => void;
    }[] = [];
    let activeRequests = 0;
    let maximumActiveRequests = 0;
    const fetchStub = vi.fn((_input, init) => {
      const body = JSON.parse(String(init?.body)) as { type: string };
      activeRequests += 1;
      maximumActiveRequests = Math.max(
        maximumActiveRequests,
        activeRequests
      );
      return new Promise<Response>((resolve) => {
        calls.push({
          type: body.type,
          resolve: (response) => {
            activeRequests -= 1;
            resolve(response);
          }
        });
      });
    });
    const actor = startCounter({
      persistence,
      user,
      counter: 99,
      version: 99,
      fetch: fetchStub as unknown as typeof fetch
    });

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].type).toBe('counter.increment');
    expect(actor.getSnapshot().context.acknowledgedCounter).toBe(3);
    expect(actor.getSnapshot().context.pendingIncrementCount).toBe(1);

    calls[0].resolve(incremented(4));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].type).toBe('counter.read');
    calls[1].resolve(counterRead(4));
    await waitFor(
      actor,
      (state) =>
        state.context.acknowledgedCounter === 4 &&
        state.context.pendingIncrementCount === 0
    );
    await waitUntilSyncIdle(actor);
    expect(actor.getSnapshot().context.acknowledgedCounter).toBe(4);
    expect(maximumActiveRequests).toBe(1);

    actor.send({ type: 'increment.requested' });
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2].type).toBe('counter.increment');

    actor.send({ type: 'catchup.requested' });
    await Promise.resolve();
    expect(calls).toHaveLength(3);

    calls[2].resolve(incremented(5));
    await vi.waitFor(() => expect(calls).toHaveLength(4));
    expect(calls[3].type).toBe('counter.read');
    calls[3].resolve(counterRead(5));
    await vi.waitFor(() => expect(calls).toHaveLength(5));
    expect(calls[4].type).toBe('counter.read');
    calls[4].resolve(counterRead(5));
    await waitUntilSyncIdle(actor);

    expect(actor.getSnapshot().context.acknowledgedCounter).toBe(5);
    expect(actor.getSnapshot().context.pendingIncrementCount).toBe(0);
    expect(maximumActiveRequests).toBe(1);
    actor.stop();
  });

  test('restores the last signed-in user local projection when the server is unavailable', async () => {
    const persistence = createPersistence();
    await persistence.setLastUserId(user.id);
    await persistence.ensureProjection(user);
    await persistence.updateAuthoritativeSnapshot({
      user,
      counter: 3,
      version: 3
    });
    await persistence.recordIncrement({
      userId: user.id,
      commandId: 'pending-command',
      now: 10
    });
    const actor = startCounter({
      persistence,
      user: null,
      counter: null,
      version: null,
      loadErrorMessage: 'network unavailable',
      restoreLocalOnFailure: true,
      fetch: vi.fn(
        () => new Promise<Response>(() => undefined)
      ) as unknown as typeof fetch
    });

    await waitFor(actor, (state) => state.matches('ready'));

    const context = actor.getSnapshot().context;
    expect(context.user).toEqual(user);
    expect(context.acknowledgedCounter).toBe(3);
    expect(context.pendingIncrementCount).toBe(1);
    expect(context.acknowledgedCounter + context.pendingIncrementCount).toBe(4);
    actor.stop();
  });
});