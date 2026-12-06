import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, test } from 'vitest';
import {
  createCounterPersistence,
  type CounterPersistence
} from './counterPersistence.js';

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
    `counter-test-${databaseSequence}`
  );
}

async function seed(
  persistence: CounterPersistence,
  counter = 0,
  version = 0
) {
  await persistence.setLastUserId(user.id);
  await persistence.ensureProjection(user);
  return persistence.updateAuthoritativeSnapshot({ user, counter, version });
}

describe('counter persistence', () => {
  test('seeds the initial projection without overwriting a pending one', async () => {
    const persistence = createPersistence();

    const initial = await persistence.ensureProjection(user, {
      counter: 42,
      version: 42
    });
    expect(initial).toMatchObject({ counter: 42, version: 42 });

    await persistence.recordIncrement({
      userId: user.id,
      commandId: 'command-1',
      now: 10
    });
    const pending = await persistence.ensureProjection(user, {
      counter: 99,
      version: 99
    });
    expect(pending).toMatchObject({
      counter: 42,
      version: 42,
      pendingCount: 1
    });
  });

  test('records the optimistic mutation and outbox entry together', async () => {
    const persistence = createPersistence();
    await seed(persistence);

    const projection = await persistence.recordIncrement({
      userId: user.id,
      commandId: 'command-1',
      now: 10
    });

    expect(projection).toMatchObject({
      userId: user.id,
      counter: 0,
      pendingCount: 1
    });
    expect(await persistence.readProjection(user.id)).toMatchObject({
      counter: 0,
      pendingCount: 1
    });
    expect(await persistence.readDueOutbox(user.id, 11)).toEqual([
      expect.objectContaining({
        commandId: 'command-1',
        payload: { commandId: 'command-1' },
        attempts: 0
      })
    ]);
  });

  test('rolls back the whole local mutation when the outbox write fails', async () => {
    const persistence = createPersistence();
    await seed(persistence);
    await persistence.recordIncrement({
      userId: user.id,
      commandId: 'duplicate-command',
      now: 10
    });

    await expect(
      persistence.recordIncrement({
        userId: user.id,
        commandId: 'duplicate-command',
        now: 11
      })
    ).rejects.toThrow();

    expect(await persistence.readProjection(user.id)).toMatchObject({
      counter: 0,
      pendingCount: 1
    });
    expect(await persistence.readDueOutbox(user.id, 12)).toHaveLength(1);
  });

  test('acknowledges a command idempotently', async () => {
    const persistence = createPersistence();
    await seed(persistence);
    await persistence.recordIncrement({
      userId: user.id,
      commandId: 'command-1',
      now: 10
    });

    const first = await persistence.acknowledgeIncrement({
      userId: user.id,
      commandId: 'command-1',
      user,
      counter: 1,
      version: 1
    });
    const second = await persistence.acknowledgeIncrement({
      userId: user.id,
      commandId: 'command-1',
      user,
      counter: 1,
      version: 1
    });

    expect(first).toMatchObject({ counter: 1, pendingCount: 0 });
    expect(second).toEqual(first);
    expect(await persistence.readDueOutbox(user.id, 11)).toEqual([]);
  });

  test('persists realtime as a version-gated observation only', async () => {
    const persistence = createPersistence();
    await seed(persistence);

    const newest = await persistence.recordRealtimeObservation({
      userId: user.id,
      counter: 5,
      version: 5
    });
    expect(newest).toMatchObject({ counter: 0, version: 0 });
    expect(await persistence.readRealtimeObservation(user.id)).toMatchObject({
      counter: 5,
      version: 5
    });

    await persistence.recordRealtimeObservation({
      userId: user.id,
      counter: 4,
      version: 4
    });
    expect(await persistence.readRealtimeObservation(user.id)).toMatchObject({
      counter: 5,
      version: 5
    });
    expect(await persistence.readProjection(user.id)).toMatchObject({
      counter: 0,
      version: 0
    });
  });

  test('does not apply realtime observations when pending increments drain', async () => {
    const persistence = createPersistence();
    await seed(persistence);
    await persistence.recordIncrement({
      userId: user.id,
      commandId: 'command-1',
      now: 10
    });

    const observed = await persistence.recordRealtimeObservation({
      userId: user.id,
      counter: 1,
      version: 1
    });
    expect(observed).toMatchObject({
      counter: 0,
      version: 0,
      pendingCount: 1
    });

    const acknowledged = await persistence.acknowledgeIncrement({
      userId: user.id,
      commandId: 'command-1',
      user,
      counter: 1,
      version: 1
    });
    expect(acknowledged).toMatchObject({
      counter: 1,
      version: 1,
      pendingCount: 0
    });
  });

  test('defers authoritative snapshots until pending increments drain', async () => {
    const persistence = createPersistence();
    await seed(persistence);
    await persistence.recordIncrement({
      userId: user.id,
      commandId: 'command-1',
      now: 10
    });

    const observed = await persistence.updateAuthoritativeSnapshot({
      user,
      counter: 7,
      version: 7
    });
    expect(observed).toMatchObject({
      counter: 0,
      version: 0,
      pendingCount: 1
    });

    const acknowledged = await persistence.acknowledgeIncrement({
      userId: user.id,
      commandId: 'command-1',
      user,
      counter: 1,
      version: 1
    });
    expect(acknowledged).toMatchObject({
      counter: 1,
      version: 1,
      pendingCount: 0
    });

    const afterDrain = await persistence.updateAuthoritativeSnapshot({
      user,
      counter: 7,
      version: 7
    });
    expect(afterDrain).toMatchObject({
      counter: 7,
      version: 7,
      pendingCount: 0
    });
  });

  test('removes the pending operation on definitive rejection', async () => {
    const persistence = createPersistence();
    await seed(persistence);
    await persistence.recordIncrement({
      userId: user.id,
      commandId: 'command-1',
      now: 10
    });

    const rejected = await persistence.rejectIncrement({
      userId: user.id,
      commandId: 'command-1'
    });

    expect(rejected).toMatchObject({ counter: 0, pendingCount: 0 });
    expect(await persistence.readDueOutbox(user.id, 11)).toEqual([]);
  });

  test('does not recreate a cleared projection from a late snapshot', async () => {
    const persistence = createPersistence();
    await seed(persistence);
    await persistence.clearUser(user.id);

    const result = await persistence.updateAuthoritativeSnapshot({
      user,
      counter: 5,
      version: 5
    });

    expect(result).toBeNull();
    expect(await persistence.readProjection(user.id)).toBeNull();
  });

  test('clears only the signed-out user local data', async () => {
    const persistence = createPersistence();
    await seed(persistence);
    await persistence.recordIncrement({
      userId: user.id,
      commandId: 'command-1',
      now: 10
    });

    await persistence.clearUser(user.id);

    expect(await persistence.readLastUserId()).toBeNull();
    expect(await persistence.readProjection(user.id)).toBeNull();
    expect(await persistence.readDueOutbox(user.id, 11)).toEqual([]);
  });
});