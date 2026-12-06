import type { PasskeyUser } from '../../lib/authTypes.js';

export interface CounterProjection {
  userId: string;
  user: PasskeyUser;
  counter: number;
  version: number;
  pendingCount: number;
  revision: number;
}

export interface CounterOutboxEntry {
  commandId: string;
  userId: string;
  type: 'counter.increment';
  payload: { commandId: string };
  attempts: number;
  nextAttemptAt: number;
  createdAt: number;
  lastError: string | null;
}

export interface CounterObservation {
  userId: string;
  counter: number;
  version: number;
}

export type CounterSyncSchedule =
  | { kind: 'due' }
  | { kind: 'waiting'; delayMs: number }
  | { kind: 'idle' };

export interface CounterPersistence {
  readLastUserId(): Promise<string | null>;
  setLastUserId(userId: string): Promise<void>;
  clearUser(userId: string): Promise<void>;
  readProjection(userId: string): Promise<CounterProjection | null>;
  readLastUserProjection(): Promise<CounterProjection | null>;
  ensureProjection(
    user: PasskeyUser,
    initialSnapshot?: { counter: number; version: number }
  ): Promise<CounterProjection>;
  updateAuthoritativeSnapshot(snapshot: {
    user: PasskeyUser;
    counter: number;
    version: number;
  }): Promise<CounterProjection | null>;
  recordIncrement(input: {
    userId: string;
    commandId: string;
    now: number;
  }): Promise<CounterProjection>;
  acknowledgeIncrement(input: {
    userId: string;
    commandId: string;
    user: PasskeyUser;
    counter: number;
    version: number;
  }): Promise<CounterProjection | null>;
  scheduleIncrementRetry(input: {
    userId: string;
    commandId: string;
    errorMessage: string | null;
    nextAttemptAt: number;
  }): Promise<{
    projection: CounterProjection | null;
    attempts: number;
    nextAttemptAt: number;
  } | null>;
  rejectIncrement(input: {
    userId: string;
    commandId: string;
  }): Promise<CounterProjection | null>;
  recordRealtimeObservation(input: {
    userId: string;
    counter: number;
    version: number;
  }): Promise<CounterProjection | null>;
  readRealtimeObservation(
    userId: string
  ): Promise<CounterObservation | null>;
  readDueOutbox(userId: string, now: number): Promise<CounterOutboxEntry[]>;
  readSyncSchedule(userId: string, now: number): Promise<CounterSyncSchedule>;
}

type MetaRecord = { key: 'lastUserId'; value: string };
type PendingMutationRecord = {
  commandId: string;
  userId: string;
  delta: number;
  createdAt: number;
};

const databaseVersion = 1;
const metaStore = 'meta';
const projectionStore = 'projections';
const pendingMutationStore = 'pendingMutations';
const outboxStore = 'outbox';
const observationStore = 'observations';

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('The IndexedDB request failed.'));
  });
}

function transactionCompleted(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(
        transaction.error ?? new Error('The IndexedDB transaction aborted.')
      );
  });
}

async function runTransaction<T>(
  database: IDBDatabase,
  storeNames: string[],
  mode: IDBTransactionMode,
  operation: (transaction: IDBTransaction) => Promise<T>
): Promise<T> {
  const transaction = database.transaction(storeNames, mode);
  const completed = transactionCompleted(transaction);
  try {
    const result = await operation(transaction);
    await completed;
    return result;
  } catch (error) {
    try {
      transaction.abort();
    } catch {
      // * The transaction has already completed or aborted.
    }
    await completed.catch(() => undefined);
    throw error;
  }
}

function openDatabase(
  factory: IDBFactory,
  databaseName: string
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(databaseName, databaseVersion);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(metaStore)) {
        database.createObjectStore(metaStore, { keyPath: 'key' });
      }
      if (!database.objectStoreNames.contains(projectionStore)) {
        database.createObjectStore(projectionStore, { keyPath: 'userId' });
      }
      if (!database.objectStoreNames.contains(pendingMutationStore)) {
        const store = database.createObjectStore(pendingMutationStore, {
          keyPath: 'commandId'
        });
        store.createIndex('byUserId', 'userId');
      }
      if (!database.objectStoreNames.contains(outboxStore)) {
        const store = database.createObjectStore(outboxStore, {
          keyPath: 'commandId'
        });
        store.createIndex('byUserId', 'userId');
      }
      if (!database.objectStoreNames.contains(observationStore)) {
        database.createObjectStore(observationStore, { keyPath: 'userId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('The IndexedDB database could not open.'));
    request.onblocked = () =>
      reject(new Error('The IndexedDB database upgrade was blocked.'));
  });
}

async function readProjectionFrom(
  transaction: IDBTransaction,
  userId: string
): Promise<CounterProjection | null> {
  const projection = await requestResult<CounterProjection | undefined>(
    transaction.objectStore(projectionStore).get(userId)
  );
  return projection ?? null;
}

async function readObservationFrom(
  transaction: IDBTransaction,
  userId: string
): Promise<CounterObservation | null> {
  const observation = await requestResult<CounterObservation | undefined>(
    transaction.objectStore(observationStore).get(userId)
  );
  return observation ?? null;
}

async function deleteByUserId(
  transaction: IDBTransaction,
  storeName: string,
  userId: string
): Promise<void> {
  const store = transaction.objectStore(storeName);
  const keys = await requestResult(store.index('byUserId').getAllKeys(userId));
  for (const key of keys) {
    await requestResult(store.delete(key));
  }
}

export function createCounterPersistence(
  factory: IDBFactory,
  databaseName = 'agent-please-counter'
): CounterPersistence {
  let databasePromise: Promise<IDBDatabase> | null = null;
  const database = () => {
    databasePromise ??= openDatabase(factory, databaseName);
    return databasePromise;
  };

  return {
    async readLastUserId() {
      const db = await database();
      return runTransaction(db, [metaStore], 'readonly', async (transaction) => {
        const record = await requestResult<MetaRecord | undefined>(
          transaction.objectStore(metaStore).get('lastUserId')
        );
        return record?.value ?? null;
      });
    },

    async setLastUserId(userId) {
      const db = await database();
      await runTransaction(db, [metaStore], 'readwrite', async (transaction) => {
        await requestResult(
          transaction
            .objectStore(metaStore)
            .put({ key: 'lastUserId', value: userId } satisfies MetaRecord)
        );
      });
    },

    async clearUser(userId) {
      const db = await database();
      await runTransaction(
        db,
        [
          metaStore,
          projectionStore,
          pendingMutationStore,
          outboxStore,
          observationStore
        ],
        'readwrite',
        async (transaction) => {
          const meta = await requestResult<MetaRecord | undefined>(
            transaction.objectStore(metaStore).get('lastUserId')
          );
          if (meta?.value === userId) {
            await requestResult(
              transaction.objectStore(metaStore).delete('lastUserId')
            );
          }
          await requestResult(
            transaction.objectStore(projectionStore).delete(userId)
          );
          await requestResult(
            transaction.objectStore(observationStore).delete(userId)
          );
          await deleteByUserId(transaction, pendingMutationStore, userId);
          await deleteByUserId(transaction, outboxStore, userId);
        }
      );
    },

    async readProjection(userId) {
      const db = await database();
      return runTransaction(
        db,
        [projectionStore],
        'readonly',
        (transaction) => readProjectionFrom(transaction, userId)
      );
    },

    async readLastUserProjection() {
      const userId = await this.readLastUserId();
      if (!userId) return null;
      return this.readProjection(userId);
    },

    async ensureProjection(user, initialSnapshot) {
      const db = await database();
      return runTransaction(
        db,
        [projectionStore, pendingMutationStore],
        'readwrite',
        async (transaction) => {
          const existing = await readProjectionFrom(transaction, user.id);
          if (!existing) {
            const pendingKeys = await requestResult(
              transaction
                .objectStore(pendingMutationStore)
                .index('byUserId')
                .getAllKeys(user.id)
            );
            const pendingCount = pendingKeys.length;
            const created: CounterProjection = {
              userId: user.id,
              user,
              counter:
                pendingCount === 0
                  ? (initialSnapshot?.counter ?? 0)
                  : 0,
              version:
                pendingCount === 0 ? (initialSnapshot?.version ?? 0) : 0,
              pendingCount,
              revision: 1
            };
            await requestResult(
              transaction.objectStore(projectionStore).put(created)
            );
            return created;
          }
          if (
            existing.user.name !== user.name ||
            existing.user.displayName !== user.displayName
          ) {
            const next: CounterProjection = {
              ...existing,
              user,
              revision: existing.revision + 1
            };
            await requestResult(
              transaction.objectStore(projectionStore).put(next)
            );
            return next;
          }
          return existing;
        }
      );
    },

    async updateAuthoritativeSnapshot(snapshot) {
      const db = await database();
      return runTransaction(
        db,
        [projectionStore],
        'readwrite',
        async (transaction) => {
          const existing = await readProjectionFrom(
            transaction,
            snapshot.user.id
          );
          if (!existing) return null;

          let next: CounterProjection = {
            ...existing,
            user: snapshot.user
          };
          if (existing.pendingCount === 0) {
            if (snapshot.version > next.version) {
              next = {
                ...next,
                counter: snapshot.counter,
                version: snapshot.version
              };
            }
            next = { ...next, revision: next.revision + 1 };
            await requestResult(
              transaction.objectStore(projectionStore).put(next)
            );
          }
          return next;
        }
      );
    },

    async recordIncrement({ userId, commandId, now }) {
      const db = await database();
      return runTransaction(
        db,
        [projectionStore, pendingMutationStore, outboxStore],
        'readwrite',
        async (transaction) => {
          const existing = await readProjectionFrom(transaction, userId);
          if (!existing) {
            throw new Error('The local counter is not available.');
          }
          const pendingMutation: PendingMutationRecord = {
            commandId,
            userId,
            delta: 1,
            createdAt: now
          };
          const outboxEntry: CounterOutboxEntry = {
            commandId,
            userId,
            type: 'counter.increment',
            payload: { commandId },
            attempts: 0,
            nextAttemptAt: 0,
            createdAt: now,
            lastError: null
          };
          await requestResult(
            transaction.objectStore(pendingMutationStore).add(pendingMutation)
          );
          await requestResult(
            transaction.objectStore(outboxStore).add(outboxEntry)
          );
          const next: CounterProjection = {
            ...existing,
            pendingCount: existing.pendingCount + 1,
            revision: existing.revision + 1
          };
          await requestResult(
            transaction.objectStore(projectionStore).put(next)
          );
          return next;
        }
      );
    },

    async acknowledgeIncrement({ userId, commandId, user, counter, version }) {
      const db = await database();
      return runTransaction(
        db,
        [
          projectionStore,
          pendingMutationStore,
          outboxStore
        ],
        'readwrite',
        async (transaction) => {
          const entry = await requestResult<
            CounterOutboxEntry | undefined
          >(transaction.objectStore(outboxStore).get(commandId));
          const existing = await readProjectionFrom(transaction, userId);
          if (!entry || entry.userId !== userId) {
            return existing;
          }

          await requestResult(
            transaction.objectStore(outboxStore).delete(commandId)
          );
          await requestResult(
            transaction.objectStore(pendingMutationStore).delete(commandId)
          );
          if (!existing) return null;

          let next: CounterProjection = {
            ...existing,
            user,
            pendingCount: Math.max(0, existing.pendingCount - 1),
            revision: existing.revision + 1
          };
          if (version > next.version) {
            next = { ...next, counter, version };
          }
          await requestResult(
            transaction.objectStore(projectionStore).put(next)
          );
          return next;
        }
      );
    },

    async scheduleIncrementRetry({
      userId,
      commandId,
      errorMessage,
      nextAttemptAt
    }) {
      const db = await database();
      return runTransaction(
        db,
        [projectionStore, outboxStore],
        'readwrite',
        async (transaction) => {
          const entry = await requestResult<
            CounterOutboxEntry | undefined
          >(transaction.objectStore(outboxStore).get(commandId));
          if (!entry || entry.userId !== userId) return null;
          const attempts = entry.attempts + 1;
          await requestResult(
            transaction.objectStore(outboxStore).put({
              ...entry,
              attempts,
              nextAttemptAt,
              lastError: errorMessage
            } satisfies CounterOutboxEntry)
          );
          const projection = await readProjectionFrom(transaction, userId);
          return { projection, attempts, nextAttemptAt };
        }
      );
    },

    async rejectIncrement({ userId, commandId }) {
      const db = await database();
      return runTransaction(
        db,
        [projectionStore, pendingMutationStore, outboxStore],
        'readwrite',
        async (transaction) => {
          const entry = await requestResult<
            CounterOutboxEntry | undefined
          >(transaction.objectStore(outboxStore).get(commandId));
          const existing = await readProjectionFrom(transaction, userId);
          if (!entry || entry.userId !== userId) {
            return existing;
          }

          await requestResult(
            transaction.objectStore(outboxStore).delete(commandId)
          );
          await requestResult(
            transaction.objectStore(pendingMutationStore).delete(commandId)
          );
          if (!existing) return null;

          const next: CounterProjection = {
            ...existing,
            pendingCount: Math.max(0, existing.pendingCount - 1),
            revision: existing.revision + 1
          };
          await requestResult(
            transaction.objectStore(projectionStore).put(next)
          );
          return next;
        }
      );
    },

    async recordRealtimeObservation({ userId, counter, version }) {
      const db = await database();
      return runTransaction(
        db,
        [projectionStore, observationStore],
        'readwrite',
        async (transaction) => {
          const existing = await readProjectionFrom(transaction, userId);
          if (!existing) return null;
          const observation = await readObservationFrom(transaction, userId);
          if (observation === null || version > observation.version) {
            await requestResult(
              transaction.objectStore(observationStore).put({
                userId,
                counter,
                version
              } satisfies CounterObservation)
            );
          }
          return existing;
        }
      );
    },

    async readRealtimeObservation(userId) {
      const db = await database();
      return runTransaction(
        db,
        [observationStore],
        'readonly',
        (transaction) => readObservationFrom(transaction, userId)
      );
    },

    async readDueOutbox(userId, now) {
      const db = await database();
      return runTransaction(db, [outboxStore], 'readonly', async (transaction) => {
        const entries = await requestResult<CounterOutboxEntry[]>(
          transaction.objectStore(outboxStore).index('byUserId').getAll(userId)
        );
        return entries
          .filter((entry) => entry.nextAttemptAt <= now)
          .sort(
            (left, right) =>
              left.createdAt - right.createdAt ||
              left.commandId.localeCompare(right.commandId)
          );
      });
    },

    async readSyncSchedule(userId, now) {
      const db = await database();
      return runTransaction(db, [outboxStore], 'readonly', async (transaction) => {
        const entries = await requestResult<CounterOutboxEntry[]>(
          transaction.objectStore(outboxStore).index('byUserId').getAll(userId)
        );
        if (entries.length === 0) return { kind: 'idle' };
        if (entries.some((entry) => entry.nextAttemptAt <= now)) {
          return { kind: 'due' };
        }
        const nextAttemptAt = Math.min(
          ...entries.map((entry) => entry.nextAttemptAt)
        );
        return {
          kind: 'waiting',
          delayMs: Math.max(0, nextAttemptAt - now)
        };
      });
    }
  };
}