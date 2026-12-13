import { assign, createActor, fromPromise, setup, waitFor } from 'xstate';
import type { WorkerEnvironment } from '../../../../lib/types.js';
import type { PasskeyUser } from '../userMachine.js';
import { createAzureLiveSession } from './azureMachine.js';
import { createAwsLiveTransport } from './awsMachine.js';
import {
  LiveProviderError,
  type LiveProvider,
  type LiveProviderRuntimeOptions,
  type LiveProviderSession,
  type LiveTransport
} from './protocolMachine.js';
import { createVertexRelaySession } from './vertexMachine.js';

export interface ProviderSelectionInput extends LiveProviderRuntimeOptions {
  sdpOffer?: string;
  excludedProviders?: readonly LiveProvider[];
  requiresVideo?: boolean;
}

export function liveProviderSupportsVideo(
  provider: LiveProvider
): boolean {
  return provider === 'vertex-gemini';
}

export interface CreateLiveProviderSessionOptions
  extends ProviderSelectionInput {}

export const DEFAULT_LIVE_PROVIDER_ORDER: readonly LiveProvider[] = [
  'vertex-gemini',
  'azure-gpt-live',
  'amazon-nova-sonic'
];

const LIVE_PROVIDERS: readonly LiveProvider[] = [
  'vertex-gemini',
  'amazon-nova-sonic',
  'azure-gpt-live'
];

type ProviderConfiguration = {
  order: LiveProvider[];
  configured: Record<LiveProvider, boolean>;
  providers: LiveProvider[];
};

type ProviderConfigurationInput = {
  environment: WorkerEnvironment;
  excludedProviders: readonly LiveProvider[];
};

export function isLiveProvider(value: string): value is LiveProvider {
  return (LIVE_PROVIDERS as readonly string[]).includes(value);
}

const providerConfigurationMachine = setup({
  types: {
    context: {} as ProviderConfigurationInput & ProviderConfiguration,
    input: {} as ProviderConfigurationInput
  },
  actions: {
    resolve: assign(({ context }) => {
      const environment = context.environment;
      const order: LiveProvider[] = [];
      const rawOrder =
        typeof environment.LIVE_PROVIDER_ORDER === 'string'
          ? environment.LIVE_PROVIDER_ORDER
          : '';
      if (rawOrder.trim().length === 0) {
        order.push(...DEFAULT_LIVE_PROVIDER_ORDER);
      } else {
        const seen = new Set<LiveProvider>();
        for (const entry of rawOrder.split(',')) {
          const provider = entry.trim();
          if (
            !(LIVE_PROVIDERS as readonly string[]).includes(provider) ||
            seen.has(provider as LiveProvider)
          ) {
            continue;
          }
          seen.add(provider as LiveProvider);
          order.push(provider as LiveProvider);
        }
      }

      const configured: Record<LiveProvider, boolean> = {
        'vertex-gemini':
          typeof environment.VERTEX_PROJECT_ID === 'string' &&
          environment.VERTEX_PROJECT_ID.trim().length > 0 &&
          ((typeof environment.VERTEX_SERVICE_ACCOUNT_JSON === 'string' &&
            environment.VERTEX_SERVICE_ACCOUNT_JSON.trim().length > 0) ||
            (typeof environment.VERTEX_ACCESS_TOKEN === 'string' &&
              environment.VERTEX_ACCESS_TOKEN.trim().length > 0)),
        'amazon-nova-sonic':
          typeof environment.LIVE_AWS_ROLE_ARN === 'string' &&
          environment.LIVE_AWS_ROLE_ARN.trim().length > 0 &&
          typeof environment.LIVE_AWS_ACCESS_KEY_ID === 'string' &&
          environment.LIVE_AWS_ACCESS_KEY_ID.trim().length > 0 &&
          typeof environment.LIVE_AWS_SECRET_ACCESS_KEY === 'string' &&
          environment.LIVE_AWS_SECRET_ACCESS_KEY.trim().length > 0,
        'azure-gpt-live':
          typeof environment.LIVE_AZURE_ENDPOINT === 'string' &&
          environment.LIVE_AZURE_ENDPOINT.trim().length > 0 &&
          ((typeof environment.LIVE_AZURE_API_KEY === 'string' &&
            environment.LIVE_AZURE_API_KEY.trim().length > 0) ||
            (typeof environment.LIVE_AZURE_ACCESS_TOKEN === 'string' &&
              environment.LIVE_AZURE_ACCESS_TOKEN.trim().length > 0))
      };
      const excluded = new Set(context.excludedProviders);
      return {
        order,
        configured,
        providers: order.filter(
          (provider) => !excluded.has(provider) && configured[provider]
        )
      };
    })
  }
}).createMachine({
  context: ({ input }) => ({
    environment: input.environment,
    excludedProviders: input.excludedProviders,
    order: [],
    configured: {
      'vertex-gemini': false,
      'amazon-nova-sonic': false,
      'azure-gpt-live': false
    },
    providers: []
  }),
  initial: 'resolving',
  states: {
    resolving: {
      entry: { type: 'resolve' },
      always: 'done'
    },
    done: { type: 'final' }
  }
});

export function parseLiveProviderOrder(
  value: string | undefined
): LiveProvider[] {
  const actor = createActor(providerConfigurationMachine, {
    input: {
      environment: { LIVE_PROVIDER_ORDER: value } as WorkerEnvironment,
      excludedProviders: []
    }
  }).start();
  const order = actor.getSnapshot().context.order;
  actor.stop();
  return order;
}

export function isVertexConfigured(
  environment: WorkerEnvironment
): boolean {
  const actor = createActor(providerConfigurationMachine, {
    input: { environment, excludedProviders: [] }
  }).start();
  const configured = actor.getSnapshot().context.configured['vertex-gemini'];
  actor.stop();
  return configured;
}

export function isAmazonNovaSonicConfigured(
  environment: WorkerEnvironment
): boolean {
  const actor = createActor(providerConfigurationMachine, {
    input: { environment, excludedProviders: [] }
  }).start();
  const configured =
    actor.getSnapshot().context.configured['amazon-nova-sonic'];
  actor.stop();
  return configured;
}

export function isAzureGptLiveConfigured(
  environment: WorkerEnvironment
): boolean {
  const actor = createActor(providerConfigurationMachine, {
    input: { environment, excludedProviders: [] }
  }).start();
  const configured =
    actor.getSnapshot().context.configured['azure-gpt-live'];
  actor.stop();
  return configured;
}

export function isLiveProviderConfigured(
  environment: WorkerEnvironment,
  provider: LiveProvider
): boolean {
  const actor = createActor(providerConfigurationMachine, {
    input: { environment, excludedProviders: [] }
  }).start();
  const configured = actor.getSnapshot().context.configured[provider];
  actor.stop();
  return configured;
}

export function configuredLiveProviders(
  environment: WorkerEnvironment,
  excludedProviders: readonly LiveProvider[] = []
): LiveProvider[] {
  const actor = createActor(providerConfigurationMachine, {
    input: { environment, excludedProviders }
  }).start();
  const providers = actor.getSnapshot().context.providers;
  actor.stop();
  return providers;
}

type ProviderSelectionResult =
  | { ok: true; session: LiveProviderSession }
  | { ok: false; error: LiveProviderError };

type ProviderSelectionContext = {
  environment: WorkerEnvironment;
  user: PasskeyUser;
  options: ProviderSelectionInput;
  providers: LiveProvider[];
  providerIndex: number;
  errors: LiveProviderError[];
  result: ProviderSelectionResult | null;
};

export async function createLiveProviderSession(
  environment: WorkerEnvironment,
  user: PasskeyUser,
  options: CreateLiveProviderSessionOptions = {}
): Promise<LiveProviderSession> {
  const providers = configuredLiveProviders(
    environment,
    options.excludedProviders ?? []
  ).filter(
    (provider) =>
      !options.requiresVideo || liveProviderSupportsVideo(provider)
  );

  if (providers.length === 0) {
    const fallbackProvider =
      parseLiveProviderOrder(environment.LIVE_PROVIDER_ORDER)[0] ??
      'vertex-gemini';
    throw new LiveProviderError({
      provider: fallbackProvider,
      code: 'not_configured',
      message: options.requiresVideo
        ? 'No configured live provider supports camera or screen input.'
        : 'No live provider is configured for this user.',
      retryable: false
    });
  }

  const actor = createActor(providerSelectionMachine, {
    input: { environment, user, options, providers }
  }).start();
  const snapshot = await waitFor(
    actor,
    (current) => current.status === 'done',
    { timeout: 30_000 }
  );
  actor.stop();
  const result = snapshot.output;
  if (!result) {
    throw new LiveProviderError({
      provider: providers[providers.length - 1],
      code: 'provider_unavailable',
      message: 'Provider selection did not produce a result.',
      retryable: true
    });
  }
  if (!result.ok) throw result.error;
  return result.session;
}

export const providerSelectionMachine = setup({
  types: {
    context: {} as ProviderSelectionContext,
    input: {} as {
      environment: WorkerEnvironment;
      user: PasskeyUser;
      options: ProviderSelectionInput;
      providers: LiveProvider[];
    },
    output: {} as ProviderSelectionResult
  },
  actors: {
    createVertex: fromPromise<
      LiveProviderSession,
      ProviderSelectionContext
    >(async ({ input }) => {
      const session = createVertexRelaySession(
        input.environment,
        input.user
      );
      return {
        provider: 'vertex-gemini',
        transport: session.transport,
        relayTicket: session.relayTicket
      };
    }),
    createAws: fromPromise<
      LiveProviderSession,
      ProviderSelectionContext
    >(async ({ input }) => {
      const transport: LiveTransport = await createAwsLiveTransport(
        input.environment,
        input.options
      );
      return { provider: 'amazon-nova-sonic', transport };
    }),
    createAzure: fromPromise<
      LiveProviderSession,
      ProviderSelectionContext
    >(async ({ input }) => {
      const session = await createAzureLiveSession(
        input.environment,
        input.options.sdpOffer,
        input.options
      );
      return {
        provider: 'azure-gpt-live',
        transport: session.transport,
        sidebandSessionId: session.sidebandSessionId
      };
    })
  }
}).createMachine({
  id: 'providerSelection',
  context: ({ input }) => ({
    environment: input.environment,
    user: input.user,
    options: input.options,
    providers: input.providers,
    providerIndex: 0,
    errors: [],
    result: null
  }),
  output: ({ context }) =>
    context.result ?? {
      ok: false,
      error: new LiveProviderError({
        provider: 'vertex-gemini',
        code: 'provider_unavailable',
        message: 'No live provider was selected.',
        retryable: true
      })
    },
  initial: 'selecting',
  states: {
    selecting: {
      always: [
        {
          guard: ({ context }) =>
            context.providerIndex >= context.providers.length,
          target: 'failed'
        },
        {
          guard: ({ context }) =>
            context.providers[context.providerIndex] === 'vertex-gemini',
          target: 'creatingVertex'
        },
        {
          guard: ({ context }) =>
            context.providers[context.providerIndex] === 'amazon-nova-sonic',
          target: 'creatingAws'
        },
        {
          guard: ({ context }) =>
            context.providers[context.providerIndex] === 'azure-gpt-live',
          target: 'creatingAzure'
        },
        { target: 'recordingFailure' }
      ]
    },
    creatingVertex: {
      invoke: {
        src: 'createVertex',
        input: ({ context }) => context,
        onDone: {
          target: 'succeeded',
          actions: assign({
            result: ({ event }) => ({ ok: true, session: event.output })
          })
        },
        onError: {
          target: 'recordingFailure',
          actions: assign({
            errors: ({ context, event }) => [
              ...context.errors,
              LiveProviderError.fromCause(
                context.providers[context.providerIndex],
                event.error
              )
            ]
          })
        }
      }
    },
    creatingAws: {
      invoke: {
        src: 'createAws',
        input: ({ context }) => context,
        onDone: {
          target: 'succeeded',
          actions: assign({
            result: ({ event }) => ({ ok: true, session: event.output })
          })
        },
        onError: {
          target: 'recordingFailure',
          actions: assign({
            errors: ({ context, event }) => [
              ...context.errors,
              LiveProviderError.fromCause(
                context.providers[context.providerIndex],
                event.error
              )
            ]
          })
        }
      }
    },
    creatingAzure: {
      invoke: {
        src: 'createAzure',
        input: ({ context }) => context,
        onDone: {
          target: 'succeeded',
          actions: assign({
            result: ({ event }) => ({ ok: true, session: event.output })
          })
        },
        onError: {
          target: 'recordingFailure',
          actions: assign({
            errors: ({ context, event }) => [
              ...context.errors,
              LiveProviderError.fromCause(
                context.providers[context.providerIndex],
                event.error
              )
            ]
          })
        }
      }
    },
    recordingFailure: {
      always: {
        target: 'selecting',
        actions: assign({
          providerIndex: ({ context }) => context.providerIndex + 1
        })
      }
    },
    succeeded: { type: 'final' },
    failed: {
      type: 'final',
      entry: assign({
        result: ({ context }): ProviderSelectionResult => {
          const lastError = context.errors[context.errors.length - 1];
          if (!lastError) {
            return {
              ok: false,
              error: new LiveProviderError({
                provider:
                  context.providers[context.providers.length - 1] ??
                  'vertex-gemini',
                code: 'provider_unavailable',
                message: 'All live providers failed.',
                retryable: true
              })
            };
          }
          return {
            ok: false,
            error: new LiveProviderError({
              provider: lastError.provider,
              code: lastError.code,
              message: lastError.message,
              retryable: context.errors.some((error) => error.retryable),
              cause: lastError
            })
          };
        }
      })
    }
  }
});