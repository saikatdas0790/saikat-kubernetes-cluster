import {
  assign,
  enqueueActions,
  fromPromise,
  raise,
  setup
} from 'xstate';
import type { PasskeyUser } from '#lib/authTypes.js';
import {
  createCounterPersistence,
  type CounterOutboxEntry,
  type CounterPersistence,
  type CounterProjection,
  type CounterSyncSchedule
} from './counterPersistence.js';
import {
  realtimeMachine,
  type RealtimeServerMessage,
  type RealtimeStatus
} from './RealtimeMachine.js';

export interface UserCounterInput {
  user: PasskeyUser | null;
  counter: number | null;
  version: number | null;
  loadErrorMessage: string | null;
  restoreLocalOnFailure: boolean;
  realtimeTicketUrl: string | null;
  previewMode?: boolean;
  persistence?: CounterPersistence;
  fetch?: typeof fetch;
  now?: () => number;
  randomUUID?: () => string;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
}

export interface UserCounterContext {
  user: PasskeyUser | null;
  acknowledgedCounter: number;
  acknowledgedVersion: number;
  pendingIncrementCount: number;
  projectionRevision: number;
  errorMessage: string | null;
  realtimeStatus: RealtimeStatus;
  realtimeTicketUrl: string | null;
  realtimeMessage: RealtimeServerMessage | null;
  realtimeQueue: RealtimeServerMessage[];
  incrementQueue: string[];
  commandId: string | null;
  retryDelayMs: number;
  persistence: CounterPersistence | null;
  fetch: typeof fetch;
  now: () => number;
  randomUUID: () => string;
  retryBaseDelayMs: number;
  retryMaxDelayMs: number;
  restoreLocalOnFailure: boolean;
  loadErrorMessage: string | null;
  previewMode: boolean;
  syncEnabled: boolean;
  syncAgain: boolean;
  syncRequested: boolean;
}

export type UserCounterEvent =
  | { type: 'increment.requested' }
  | { type: 'signout.requested' }
  | { type: 'realtime.received'; message: RealtimeServerMessage }
  | { type: 'catchup.requested' }
  | { type: 'sync.requested' };

type RestoreInput = {
  persistence: CounterPersistence | null;
  user: PasskeyUser | null;
  counter: number | null;
  version: number | null;
  restoreLocalOnFailure: boolean;
  previewMode: boolean;
};

type SynchronizeResult =
  | {
      kind: 'done';
      projection: CounterProjection | null;
      errorMessage: string | null;
    }
  | {
      kind: 'retry';
      projection: CounterProjection | null;
      retryDelayMs: number;
      errorMessage: string | null;
    };

const retryableStatus = (status: number) =>
  status >= 500 || status === 408 || status === 429;

function parseCounterPayload(
  body: unknown,
  expectedType: 'counter.incremented' | 'counter.read'
): {
  user: PasskeyUser;
  counter: number;
  version: number;
} | null {
  if (typeof body !== 'object' || body === null) return null;
  const candidate = body as {
    type?: unknown;
    payload?: {
      user?: { id?: unknown; name?: unknown; displayName?: unknown };
      counter?: unknown;
      version?: unknown;
    };
  };
  const user = candidate.payload?.user;
  const counter = candidate.payload?.counter;
  const version = candidate.payload?.version;
  if (
    candidate.type !== expectedType ||
    !user ||
    typeof user.id !== 'string' ||
    typeof user.name !== 'string' ||
    typeof user.displayName !== 'string' ||
    typeof counter !== 'number' ||
    !Number.isSafeInteger(counter) ||
    counter < 0 ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 0
  ) {
    return null;
  }
  return {
    user: {
      id: user.id,
      name: user.name,
      displayName: user.displayName
    },
    counter,
    version
  };
}

function responseErrorMessage(body: unknown, status: number): string {
  if (typeof body === 'object' && body !== null) {
    const message = (
      body as { payload?: { error?: { message?: unknown } } }
    ).payload?.error?.message;
    if (typeof message === 'string') return message;
  }
  return `Request returned HTTP ${status}`;
}

function nextRetryDelay(
  attempts: number,
  retryBaseDelayMs: number,
  retryMaxDelayMs: number
): number {
  const exponent = Math.min(Math.max(0, attempts), 10);
  return Math.min(retryMaxDelayMs, retryBaseDelayMs * 2 ** exponent);
}

function canApplyProjection(
  context: UserCounterContext,
  projection: CounterProjection | null
): projection is CounterProjection {
  return (
    projection !== null && projection.revision >= context.projectionRevision
  );
}

export const userCounterMachine = setup({
  types: {
    context: {} as UserCounterContext,
    events: {} as UserCounterEvent,
    input: {} as UserCounterInput
  },
  delays: {
    retryDelay: ({ context }) => context.retryDelayMs
  },
  actors: {
    realtime: realtimeMachine,
    restoreProjection: fromPromise<
      CounterProjection | null,
      RestoreInput
    >(async ({ input }) => {
      if (input.previewMode) {
        if (
          !input.user ||
          input.counter === null ||
          input.version === null
        ) {
          return null;
        }
        return {
          userId: input.user.id,
          user: input.user,
          counter: input.counter,
          version: input.version,
          pendingCount: 0,
          revision: 0
        };
      }

      if (!input.persistence) {
        return null;
      }

      if (input.user) {
        const lastUserId = await input.persistence.readLastUserId();
        if (lastUserId && lastUserId !== input.user.id) {
          await input.persistence.clearUser(lastUserId);
        }
        await input.persistence.setLastUserId(input.user.id);
        return input.persistence.ensureProjection(
          input.user,
          input.counter !== null && input.version !== null
            ? { counter: input.counter, version: input.version }
            : undefined
        );
      }

      if (input.restoreLocalOnFailure) {
        return input.persistence.readLastUserProjection();
      }

      const lastUserId = await input.persistence.readLastUserId();
      if (lastUserId) {
        await input.persistence.clearUser(lastUserId);
      }
      return null;
    }),
    recordIncrement: fromPromise<
      CounterProjection,
      {
        persistence: CounterPersistence;
        userId: string;
        commandId: string;
        now: number;
      }
    >(async ({ input }) =>
      input.persistence.recordIncrement({
        userId: input.userId,
        commandId: input.commandId,
        now: input.now
      })
    ),
    recordRealtimeObservation: fromPromise<
      CounterProjection | null,
      {
        persistence: CounterPersistence;
        userId: string;
        message: RealtimeServerMessage;
      }
    >(async ({ input }) =>
      input.persistence.recordRealtimeObservation({
        userId: input.userId,
        counter: input.message.payload.counter,
        version: input.message.payload.version
      })
    ),
    readSyncSchedule: fromPromise<
      CounterSyncSchedule,
      {
        persistence: CounterPersistence | null;
        userId: string;
        now: number;
      }
    >(async ({ input }) => {
      if (!input.persistence) return { kind: 'idle' };
      return input.persistence.readSyncSchedule(input.userId, input.now);
    }),
    synchronize: fromPromise<
      SynchronizeResult,
      {
        persistence: CounterPersistence;
        userId: string;
        fetch: typeof fetch;
        now: () => number;
        retryBaseDelayMs: number;
        retryMaxDelayMs: number;
      }
    >(async ({ input }) => {
      let rejectionError: string | null = null;

      while (true) {
        const dueEntries = await input.persistence.readDueOutbox(
          input.userId,
          input.now()
        );
        const entry: CounterOutboxEntry | undefined = dueEntries[0];
        if (!entry) break;

        const retry = async (errorMessage: string | null) => {
          const delay = nextRetryDelay(
            entry.attempts,
            input.retryBaseDelayMs,
            input.retryMaxDelayMs
          );
          const nextAttemptAt = input.now() + delay;
          const scheduled = await input.persistence.scheduleIncrementRetry({
            userId: input.userId,
            commandId: entry.commandId,
            errorMessage,
            nextAttemptAt
          });
          return {
            kind: 'retry',
            projection:
              scheduled?.projection ??
              (await input.persistence.readProjection(input.userId)),
            retryDelayMs: Math.max(0, nextAttemptAt - input.now()),
            errorMessage: rejectionError ?? errorMessage
          } satisfies SynchronizeResult;
        };

        let response: Response;
        try {
          response = await input.fetch('/user/anonymous/transition', {
            method: 'POST',
            headers: {
              accept: 'application/json',
              'content-type': 'application/json'
            },
            body: JSON.stringify({
              type: 'counter.increment',
              payload: { commandId: entry.commandId }
            }),
            signal: AbortSignal.timeout(15_000)
          });
        } catch (error) {
          return retry(
            error instanceof Error
              ? error.message
              : 'The network is unavailable.'
          );
        }

        let body: unknown = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }

        if (response.ok) {
          const payload = parseCounterPayload(body, 'counter.incremented');
          if (!payload) {
            return retry('Counter response was invalid.');
          }
          await input.persistence.acknowledgeIncrement({
            userId: input.userId,
            commandId: entry.commandId,
            user: payload.user,
            counter: payload.counter,
            version: payload.version
          });
          continue;
        }

        const errorMessage = responseErrorMessage(body, response.status);
        if (retryableStatus(response.status)) {
          return retry(errorMessage);
        }

        await input.persistence.rejectIncrement({
          userId: input.userId,
          commandId: entry.commandId
        });
        rejectionError = errorMessage;
      }

      let projection = await input.persistence.readProjection(input.userId);
      if (projection && projection.pendingCount > 0) {
        const schedule = await input.persistence.readSyncSchedule(
          input.userId,
          input.now()
        );
        return {
          kind: 'retry',
          projection,
          retryDelayMs:
            schedule.kind === 'waiting'
              ? schedule.delayMs
              : input.retryBaseDelayMs,
          errorMessage: rejectionError
        };
      }

      try {
        const response = await input.fetch('/user/anonymous/transition', {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify({ type: 'counter.read', payload: {} }),
          signal: AbortSignal.timeout(10_000)
        });
        let body: unknown = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }
        if (!response.ok) {
          const errorMessage =
            rejectionError ?? responseErrorMessage(body, response.status);
          if (retryableStatus(response.status)) {
            return {
              kind: 'retry',
              projection,
              retryDelayMs: nextRetryDelay(
                0,
                input.retryBaseDelayMs,
                input.retryMaxDelayMs
              ),
              errorMessage
            };
          }
          return { kind: 'done', projection, errorMessage };
        }
        const payload = parseCounterPayload(body, 'counter.read');
        if (!payload) {
          return {
            kind: 'retry',
            projection,
            retryDelayMs: nextRetryDelay(
              0,
              input.retryBaseDelayMs,
              input.retryMaxDelayMs
            ),
            errorMessage: rejectionError ?? 'Counter response was invalid.'
          };
        }
        projection = await input.persistence.updateAuthoritativeSnapshot({
          user: payload.user,
          counter: payload.counter,
          version: payload.version
        });
        return { kind: 'done', projection, errorMessage: rejectionError };
      } catch (error) {
        return {
          kind: 'retry',
          projection,
          retryDelayMs: nextRetryDelay(
            0,
            input.retryBaseDelayMs,
            input.retryMaxDelayMs
          ),
          errorMessage:
            rejectionError ??
            (error instanceof Error
              ? error.message
              : 'The counter could not be loaded.')
        };
      }
    }),
    endSession: fromPromise<void, { fetch: typeof fetch }>(async ({ input }) => {
      const response = await input.fetch('/user/anonymous/transition', {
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
          body.payload?.error?.message ??
            `Request returned HTTP ${response.status}`
        );
      }
      if (body.type !== 'session.ended') {
        throw new Error('Sign-out response was invalid.');
      }
    }),
    clearLocalUser: fromPromise<
      void,
      { persistence: CounterPersistence; userId: string }
    >(async ({ input }) => input.persistence.clearUser(input.userId))
  },
  actions: {
    applyProjection: assign({
      user: ({ context }, params: { projection: CounterProjection | null }) =>
        canApplyProjection(context, params.projection)
          ? params.projection.user
          : context.user,
      acknowledgedCounter: (
        { context },
        params: { projection: CounterProjection | null }
      ) =>
        canApplyProjection(context, params.projection)
          ? params.projection.counter
          : context.acknowledgedCounter,
      acknowledgedVersion: (
        { context },
        params: { projection: CounterProjection | null }
      ) =>
        canApplyProjection(context, params.projection)
          ? params.projection.version
          : context.acknowledgedVersion,
      pendingIncrementCount: (
        { context },
        params: { projection: CounterProjection | null }
      ) =>
        canApplyProjection(context, params.projection)
          ? params.projection.pendingCount
          : context.pendingIncrementCount,
      projectionRevision: (
        { context },
        params: { projection: CounterProjection | null }
      ) =>
        canApplyProjection(context, params.projection)
          ? params.projection.revision
          : context.projectionRevision
    }),
    clearProjection: assign({
      user: () => null,
      acknowledgedCounter: () => 0,
      acknowledgedVersion: () => 0,
      pendingIncrementCount: () => 0,
      projectionRevision: () => Number.MAX_SAFE_INTEGER,
      commandId: () => null,
      incrementQueue: () => []
    }),
    enqueueRealtime: assign({
      realtimeQueue: ({ context, event }) => [
        ...context.realtimeQueue,
        (event as { message: RealtimeServerMessage }).message
      ]
    }),
    dequeueRealtime: assign({
      realtimeQueue: ({ context }) => context.realtimeQueue.slice(1)
    }),
    enqueueIncrement: assign({
      incrementQueue: ({ context }) => [
        ...context.incrementQueue,
        context.randomUUID()
      ]
    }),
    dequeueIncrement: assign({
      commandId: ({ context }) => context.incrementQueue[0] ?? null,
      incrementQueue: ({ context }) => context.incrementQueue.slice(1)
    }),
    requestSync: raise({ type: 'sync.requested' })
  }
}).createMachine({
  id: 'userCounter',
  initial: 'restoring',
  context: ({ input }) => {
    const persistence =
      input.persistence ??
      (typeof globalThis.indexedDB !== 'undefined'
        ? createCounterPersistence(globalThis.indexedDB)
        : null);
    return {
      user: input.user,
      acknowledgedCounter: input.counter ?? 0,
      acknowledgedVersion: input.version ?? 0,
      pendingIncrementCount: 0,
      projectionRevision: -1,
      errorMessage: input.loadErrorMessage,
      realtimeStatus: input.realtimeTicketUrl ? 'connecting' : 'disabled',
      realtimeTicketUrl: input.realtimeTicketUrl,
      realtimeMessage: null,
      realtimeQueue: [],
      incrementQueue: [],
      commandId: null,
      retryDelayMs: 1000,
      persistence: input.previewMode ? null : persistence,
      fetch: input.fetch ?? globalThis.fetch.bind(globalThis),
      now: input.now ?? (() => Date.now()),
      randomUUID: input.randomUUID ?? (() => globalThis.crypto.randomUUID()),
      retryBaseDelayMs: input.retryBaseDelayMs ?? 1000,
      retryMaxDelayMs: input.retryMaxDelayMs ?? 30_000,
      restoreLocalOnFailure: input.restoreLocalOnFailure,
      loadErrorMessage: input.loadErrorMessage,
      previewMode: input.previewMode ?? false,
      syncEnabled: !(input.previewMode ?? false) && persistence !== null,
      syncAgain: false,
      syncRequested: !(input.previewMode ?? false)
    };
  },
  states: {
    restoring: {
      invoke: {
        src: 'restoreProjection',
        input: ({ context }) => ({
          persistence: context.persistence,
          user: context.user,
          counter: context.acknowledgedCounter,
          version: context.acknowledgedVersion,
          restoreLocalOnFailure: context.restoreLocalOnFailure,
          previewMode: context.previewMode
        }),
        onDone: [
          {
            guard: ({ event }) => event.output !== null,
            target: 'ready',
            actions: {
              type: 'applyProjection',
              params: ({ event }) => ({ projection: event.output })
            }
          },
          {
            guard: ({ context }) => context.loadErrorMessage !== null,
            target: 'unavailable',
            actions: 'clearProjection'
          },
          {
            target: 'signedOut',
            actions: 'clearProjection'
          }
        ],
        onError: {
          target: 'unavailable',
          actions: [
            'clearProjection',
            assign({
              errorMessage: ({ event }) =>
                event.error instanceof Error
                  ? event.error.message
                  : 'The local counter could not be restored.'
            })
          ]
        }
      }
    },
    ready: {
      type: 'parallel',
      invoke: {
        id: 'realtime',
        src: 'realtime',
        input: ({ context }) => ({
          ticketUrl: context.realtimeTicketUrl
        }),
        onSnapshot: {
          actions: enqueueActions(({ context, event, enqueue }) => {
            const nextStatus = event.snapshot.context.status;
            enqueue.assign({
              realtimeStatus: () => nextStatus
            });
            const message = event.snapshot.context.lastMessage;
            if (message !== null && message !== context.realtimeMessage) {
              enqueue.assign({
                realtimeMessage: () => message
              });
              enqueue.raise({ type: 'realtime.received', message });
            }
            if (
              nextStatus === 'live' &&
              context.realtimeStatus !== 'live'
            ) {
              enqueue.raise({ type: 'catchup.requested' });
            }
          })
        }
      },
      on: {
        'signout.requested': {
          target: 'signingOut',
          actions: assign({
            errorMessage: () => null,
            incrementQueue: () => []
          })
        }
      },
      states: {
        writes: {
          type: 'parallel',
          states: {
            local: {
              initial: 'idle',
              states: {
                idle: {
                  on: {
                    'increment.requested': {
                      target: 'persistingIncrement',
                      actions: assign({
                        commandId: ({ context }) => context.randomUUID(),
                        errorMessage: () => null
                      })
                    }
                  }
                },
                persistingIncrement: {
                  on: {
                    'increment.requested': {
                      actions: [
                        'enqueueIncrement',
                        assign({ errorMessage: () => null })
                      ]
                    }
                  },
                  invoke: {
                    src: 'recordIncrement',
                    input: ({ context }) => ({
                      persistence: context.persistence as CounterPersistence,
                      userId: context.user?.id as string,
                      commandId: context.commandId as string,
                      now: context.now()
                    }),
                    onDone: [
                      {
                        guard: ({ context }) =>
                          context.incrementQueue.length > 0,
                        target: 'persistingIncrement',
                        actions: [
                          {
                            type: 'applyProjection',
                            params: ({ event }) => ({
                              projection: event.output
                            })
                          },
                          'dequeueIncrement'
                        ]
                      },
                      {
                        target: 'idle',
                        actions: [
                          {
                            type: 'applyProjection',
                            params: ({ event }) => ({
                              projection: event.output
                            })
                          },
                          'requestSync'
                        ]
                      }
                    ],
                    onError: [
                      {
                        guard: ({ context }) =>
                          context.incrementQueue.length > 0,
                        target: 'persistingIncrement',
                        actions: 'dequeueIncrement'
                      },
                      {
                        target: 'idle',
                        actions: assign({
                          errorMessage: ({ event }) =>
                            event.error instanceof Error
                              ? event.error.message
                              : 'The counter could not be saved on this device.'
                        })
                      }
                    ]
                  }
                }
              }
            },
            realtime: {
              initial: 'idle',
              states: {
                idle: {
                  on: {
                    'realtime.received': {
                      target: 'persistingRealtime',
                      actions: 'enqueueRealtime'
                    }
                  }
                },
                persistingRealtime: {
                  always: {
                    guard: ({ context }) =>
                      context.realtimeQueue.length === 0,
                    target: 'checkingRealtime'
                  },
                  on: {
                    'realtime.received': {
                      actions: 'enqueueRealtime'
                    }
                  },
                  invoke: {
                    src: 'recordRealtimeObservation',
                    input: ({ context }) => ({
                      persistence: context.persistence as CounterPersistence,
                      userId: context.user?.id as string,
                      message: context.realtimeQueue[0]
                    }),
                    onDone: {
                      target: 'checkingRealtime',
                      actions: [
                        {
                          type: 'applyProjection',
                          params: ({ event }) => ({
                            projection: event.output
                          })
                        },
                        'dequeueRealtime'
                      ]
                    },
                    onError: {
                      target: 'checkingRealtime',
                      actions: [
                        'dequeueRealtime',
                        assign({
                          errorMessage: ({ event }) =>
                            event.error instanceof Error
                              ? event.error.message
                              : 'The realtime counter could not be saved.'
                        })
                      ]
                    }
                  }
                },
                checkingRealtime: {
                  on: {
                    'realtime.received': {
                      target: 'persistingRealtime',
                      actions: 'enqueueRealtime'
                    }
                  },
                  always: [
                    {
                      guard: ({ context }) =>
                        context.realtimeQueue.length > 0,
                      target: 'persistingRealtime'
                    },
                    {
                      target: 'idle',
                      actions: 'requestSync'
                    }
                  ]
                }
              }
            }
          }
        },
        sync: {
          initial: 'checkingOutbox',
          states: {
            checkingOutbox: {
              on: {
                'sync.requested': {
                  guard: ({ context }) => context.syncEnabled,
                  actions: assign({ syncRequested: () => true })
                },
                'catchup.requested': {
                  guard: ({ context }) => context.syncEnabled,
                  actions: assign({ syncRequested: () => true })
                }
              },
              invoke: {
                src: 'readSyncSchedule',
                input: ({ context }) => ({
                  persistence: context.persistence,
                  userId: context.user?.id as string,
                  now: context.now()
                }),
                onDone: [
                  {
                    guard: ({ context }) =>
                      context.syncEnabled &&
                      (context.syncAgain || context.syncRequested),
                    target: 'syncing'
                  },
                  {
                    guard: ({ context, event }) =>
                      context.syncEnabled && event.output.kind === 'due',
                    target: 'syncing'
                  },
                  {
                    guard: ({ context, event }) =>
                      context.syncEnabled && event.output.kind === 'waiting',
                    target: 'waiting',
                    actions: assign({
                      retryDelayMs: ({ event }) =>
                        event.output.kind === 'waiting'
                          ? event.output.delayMs
                          : 0
                    })
                  },
                  { target: 'idle' }
                ],
                onError: {
                  target: 'idle',
                  actions: assign({
                    errorMessage: ({ event }) =>
                      event.error instanceof Error
                        ? event.error.message
                        : 'The local outbox could not be read.'
                  })
                }
              }
            },
            idle: {
              on: {
                'sync.requested': {
                  guard: ({ context }) => context.syncEnabled,
                  target: 'syncing'
                },
                'catchup.requested': {
                  guard: ({ context }) => context.syncEnabled,
                  target: 'syncing'
                }
              }
            },
            waiting: {
              on: {
                'sync.requested': {
                  guard: ({ context }) => context.syncEnabled,
                  target: 'syncing'
                },
                'catchup.requested': {
                  guard: ({ context }) => context.syncEnabled,
                  target: 'syncing'
                }
              },
              after: {
                retryDelay: 'syncing'
              }
            },
            syncing: {
              entry: assign({
                syncAgain: () => false,
                syncRequested: () => false
              }),
              on: {
                'sync.requested': {
                  actions: assign({ syncAgain: () => true })
                },
                'catchup.requested': {
                  actions: assign({ syncAgain: () => true })
                }
              },
              invoke: {
                src: 'synchronize',
                input: ({ context }) => ({
                  persistence: context.persistence as CounterPersistence,
                  userId: context.user?.id as string,
                  fetch: context.fetch,
                  now: context.now,
                  retryBaseDelayMs: context.retryBaseDelayMs,
                  retryMaxDelayMs: context.retryMaxDelayMs
                }),
                onDone: [
                  {
                    guard: ({ event }) => event.output.kind === 'retry',
                    target: 'waiting',
                    actions: [
                      {
                        type: 'applyProjection',
                        params: ({ event }) => ({
                          projection: event.output.projection
                        })
                      },
                      assign({
                        retryDelayMs: ({ event }) =>
                          event.output.kind === 'retry'
                            ? event.output.retryDelayMs
                            : 1000,
                        errorMessage: ({ event }) =>
                          event.output.kind === 'retry'
                            ? event.output.errorMessage
                            : null
                      })
                    ]
                  },
                  {
                    target: 'checkingOutbox',
                    actions: [
                      {
                        type: 'applyProjection',
                        params: ({ event }) => ({
                          projection: event.output.projection
                        })
                      },
                      assign({
                        errorMessage: ({ event }) =>
                          event.output.kind === 'done'
                            ? event.output.errorMessage
                            : null
                      })
                    ]
                  }
                ],
                onError: {
                  target: 'waiting',
                  actions: assign({
                    retryDelayMs: ({ context }) => context.retryBaseDelayMs,
                    errorMessage: ({ event }) =>
                      event.error instanceof Error
                        ? event.error.message
                        : 'The counter could not be synchronized.'
                  })
                }
              }
            }
          }
        }
      }
    },
    signingOut: {
      invoke: {
        src: 'endSession',
        input: ({ context }) => ({ fetch: context.fetch }),
        onDone: { target: 'clearingLocal' },
        onError: {
          target: 'ready',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The session could not be ended.'
          })
        }
      }
    },
    clearingLocal: {
      invoke: {
        src: 'clearLocalUser',
        input: ({ context }) => ({
          persistence: context.persistence as CounterPersistence,
          userId: context.user?.id as string
        }),
        onDone: {
          target: 'signedOut',
          actions: 'clearProjection'
        },
        onError: {
          target: 'signedOut',
          actions: [
            'clearProjection',
            assign({
              errorMessage: ({ event }) =>
                event.error instanceof Error
                  ? event.error.message
                  : 'Local counter data could not be cleared.'
            })
          ]
        }
      }
    },
    unavailable: {
      type: 'final'
    },
    signedOut: {
      entry: assign({ realtimeStatus: () => 'disabled' }),
      type: 'final'
    }
  }
});