import { assign, fromPromise, setup } from 'xstate';

export type ServiceWorkerEvent =
  | { type: 'install' }
  | { type: 'activate' }
  | { type: 'fetch'; request: Request };

export type ServiceWorkerPorts = {
  cacheName: string;
  assetPaths: string[];
  offlinePath: string;
  cacheAssets: (cacheName: string, paths: string[]) => Promise<void>;
  deleteOldCaches: (cacheName: string) => Promise<void>;
  skipWaiting: () => Promise<void>;
  claimClients: () => Promise<void>;
  matchAsset: (path: string) => Promise<Response | undefined>;
  fetch: (request: Request) => Promise<Response>;
  offlineResponse: (path: string) => Promise<Response | undefined>;
};

export type ServiceWorkerOutput =
  | { type: 'response'; response: Response | null }
  | { type: 'error'; error: unknown };

type ServiceWorkerContext = {
  event: ServiceWorkerEvent;
  ports: ServiceWorkerPorts;
  response: Response | null;
  error: unknown;
};

type PortInput = {
  ports: ServiceWorkerPorts;
};

type RequestInput = PortInput & {
  request: Request;
};

type AssetInput = PortInput & {
  path: string;
};

type OfflinePathInput = PortInput & {
  path: string;
};

function requestFrom(event: ServiceWorkerEvent): Request {
  if (event.type !== 'fetch') {
    throw new Error('A fetch event is required.');
  }
  return event.request;
}

export const serviceWorkerMachine = setup({
  types: {
    context: {} as ServiceWorkerContext,
    input: {} as { event: ServiceWorkerEvent; ports: ServiceWorkerPorts },
    output: {} as ServiceWorkerOutput
  },
  guards: {
    isInstall: ({ context }) => context.event.type === 'install',
    isActivate: ({ context }) => context.event.type === 'activate',
    isFetch: ({ context }) => context.event.type === 'fetch',
    isAssetRequest: ({ context }) => {
      if (context.event.type !== 'fetch') return false;
      const url = new URL(context.event.request.url);
      return context.ports.assetPaths.includes(url.pathname);
    },
    isNavigationRequest: ({ context }) =>
      context.event.type === 'fetch' &&
      context.event.request.mode === 'navigate',
    hasResponse: ({ context }) => context.response !== null
  },
  actors: {
    cacheAssets: fromPromise<void, PortInput>(async ({ input }) => {
      await input.ports.cacheAssets(
        input.ports.cacheName,
        input.ports.assetPaths
      );
    }),
    deleteOldCaches: fromPromise<void, PortInput>(async ({ input }) => {
      await input.ports.deleteOldCaches(input.ports.cacheName);
    }),
    skipWaiting: fromPromise<void, PortInput>(async ({ input }) => {
      await input.ports.skipWaiting();
    }),
    claimClients: fromPromise<void, PortInput>(async ({ input }) => {
      await input.ports.claimClients();
    }),
    matchAsset: fromPromise<Response | undefined, AssetInput>(
      async ({ input }) => input.ports.matchAsset(input.path)
    ),
    fetchRequest: fromPromise<Response, RequestInput>(async ({ input }) =>
      input.ports.fetch(input.request)
    ),
    offlineResponse: fromPromise<Response | undefined, OfflinePathInput>(
      async ({ input }) => input.ports.offlineResponse(input.path)
    )
  },
  actions: {
    setResponse: assign({
      response: (_, params: { response: Response | null }) => params.response
    }),
    setError: assign({
      error: (_, params: { error: unknown }) => params.error
    })
  }
}).createMachine({
  id: 'serviceWorker',
  context: ({ input }) => ({
    event: input.event,
    ports: input.ports,
    response: null,
    error: null
  }),
  initial: 'routing',
  output: ({ context }): ServiceWorkerOutput =>
    context.error !== null
      ? { type: 'error', error: context.error }
      : { type: 'response', response: context.response },
  states: {
    routing: {
      always: [
        { guard: 'isInstall', target: 'installing' },
        { guard: 'isActivate', target: 'activating' },
        { guard: 'isFetch', target: 'routingFetch' },
        { target: 'done' }
      ]
    },
    installing: {
      invoke: {
        src: 'cacheAssets',
        input: ({ context }) => ({ ports: context.ports }),
        onDone: { target: 'skippingWaiting' },
        onError: {
          target: 'failed',
          actions: {
            type: 'setError',
            params: ({ event }) => ({ error: event.error })
          }
        }
      }
    },
    skippingWaiting: {
      invoke: {
        src: 'skipWaiting',
        input: ({ context }) => ({ ports: context.ports }),
        onDone: { target: 'done' },
        onError: {
          target: 'failed',
          actions: {
            type: 'setError',
            params: ({ event }) => ({ error: event.error })
          }
        }
      }
    },
    activating: {
      invoke: {
        src: 'deleteOldCaches',
        input: ({ context }) => ({ ports: context.ports }),
        onDone: { target: 'claimingClients' },
        onError: {
          target: 'failed',
          actions: {
            type: 'setError',
            params: ({ event }) => ({ error: event.error })
          }
        }
      }
    },
    claimingClients: {
      invoke: {
        src: 'claimClients',
        input: ({ context }) => ({ ports: context.ports }),
        onDone: { target: 'done' },
        onError: {
          target: 'failed',
          actions: {
            type: 'setError',
            params: ({ event }) => ({ error: event.error })
          }
        }
      }
    },
    routingFetch: {
      always: [
        { guard: 'isAssetRequest', target: 'servingAsset' },
        { guard: 'isNavigationRequest', target: 'servingNavigation' },
        { target: 'done' }
      ]
    },
    servingAsset: {
      invoke: {
        src: 'matchAsset',
        input: ({ context }) => ({
          ports: context.ports,
          path:
            context.event.type === 'fetch'
              ? new URL(context.event.request.url).pathname
              : ''
        }),
        onDone: [
          {
            guard: ({ event }) => event.output !== undefined,
            target: 'done',
            actions: {
              type: 'setResponse',
              params: ({ event }) => ({
                response: event.output ?? null
              })
            }
          },
          { target: 'fetchingAsset' }
        ],
        onError: { target: 'fetchingAsset' }
      }
    },
    fetchingAsset: {
      invoke: {
        src: 'fetchRequest',
        input: ({ context }) => ({
          ports: context.ports,
          request: requestFrom(context.event)
        }),
        onDone: {
          target: 'done',
          actions: {
            type: 'setResponse',
            params: ({ event }) => ({ response: event.output })
          }
        },
        onError: {
          target: 'failed',
          actions: {
            type: 'setError',
            params: ({ event }) => ({ error: event.error })
          }
        }
      }
    },
    servingNavigation: {
      invoke: {
        src: 'fetchRequest',
        input: ({ context }) => ({
          ports: context.ports,
          request: requestFrom(context.event)
        }),
        onDone: {
          target: 'done',
          actions: {
            type: 'setResponse',
            params: ({ event }) => ({ response: event.output })
          }
        },
        onError: { target: 'servingOffline' }
      }
    },
    servingOffline: {
      invoke: {
        src: 'offlineResponse',
        input: ({ context }) => ({
          ports: context.ports,
          path:
            context.event.type === 'fetch'
              ? new URL(context.event.request.url).pathname
              : ''
        }),
        onDone: {
          target: 'done',
          actions: {
            type: 'setResponse',
            params: ({ event }) => ({
              response: event.output ?? Response.error()
            })
          }
        },
        onError: {
          target: 'failed',
          actions: {
            type: 'setError',
            params: ({ event }) => ({ error: event.error })
          }
        }
      }
    },
    done: {
      type: 'final'
    },
    failed: {
      type: 'final'
    }
  }
});