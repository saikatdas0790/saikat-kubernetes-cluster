import { assign, createActor, fromPromise, setup, waitFor } from 'xstate';
import type { WorkerEnvironment } from '../../../../lib/types.js';

export const DECISION_PROVIDERS: readonly DecisionProvider[] = [
  'google-gemini-decision',
  'microsoft-decision',
  'alibaba-decision'
];
export const DEFAULT_DECISION_PROVIDER_ORDER: readonly DecisionProvider[] = [
  ...DECISION_PROVIDERS
];
export const GOOGLE_DECISION_MODEL = 'gemini-decision-1';
export const DEFAULT_MICROSOFT_DECISION_DEPLOYMENT = 'Decision-1.1';
export const ALIBABA_DECISION_MODEL = 'decision-model';

const GOOGLE_DECISIONS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/decisions';

export type DecisionProvider =
  | 'google-gemini-decision'
  | 'microsoft-decision'
  | 'alibaba-decision';

export type DecisionJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly DecisionJsonValue[]
  | { readonly [key: string]: DecisionJsonValue };

export type DecisionQuestion =
  | {
      type: 'noul';
      instructions: string;
      criteria?:
        | {
            true?: string;
            false?: string;
            true_description?: string;
            false_description?: string;
          }
        | Record<string, unknown>;
    }
  | {
      type: 'choice';
      instructions: string;
      criteria: Record<string, string>;
    }
  | {
      type: 'score';
      instructions: string;
      criteria: readonly string[];
    };

export type DecisionQuestions = Record<string, DecisionQuestion>;

export interface DecisionRequest {
  state: DecisionJsonValue;
  questions: DecisionQuestions;
}

export interface DecisionNoulAnswer {
  type: 'noul';
  noul: number;
  confidence?: number | null;
}

export interface DecisionChoiceAnswer {
  type: 'choice';
  choice: string;
  probabilities: Record<string, number>;
  confidence?: number | null;
}

export interface DecisionScoreAnswer {
  type: 'score';
  score: number;
  probabilities: Record<string, number>;
  legend?: Record<string, string>;
  confidence?: number | null;
}

export type DecisionAnswer =
  | DecisionNoulAnswer
  | DecisionChoiceAnswer
  | DecisionScoreAnswer;

export type DecisionAnswers = Record<string, DecisionAnswer>;
export type DecisionProbabilities = Record<
  string,
  number | Record<string, number>
>;
export type DecisionConfidence = Record<string, number>;
export type DecisionUsage = Record<string, unknown>;

export interface DecisionResult {
  provider: DecisionProvider;
  model: string;
  answers: DecisionAnswers;
  probabilities: DecisionProbabilities;
  confidence: DecisionConfidence;
  usage?: DecisionUsage;
}

export interface DecisionRuntimeOptions {
  fetchImpl?: typeof fetch;
  fetch?: typeof fetch;
}

export class DecisionProviderError extends Error {
  readonly provider: DecisionProvider;
  readonly code: string;
  readonly retryable: boolean;
  readonly statusCode?: number;
  readonly responseBody?: string;

  get status(): number | undefined {
    return this.statusCode;
  }

  get body(): string | undefined {
    return this.responseBody;
  }

  constructor(options: {
    provider: DecisionProvider;
    code: string;
    message: string;
    retryable: boolean;
    statusCode?: number;
    responseBody?: string;
    cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = 'DecisionProviderError';
    this.provider = options.provider;
    this.code = options.code;
    this.retryable = options.retryable;
    this.statusCode = options.statusCode;
    this.responseBody = options.responseBody;
  }

  static fromCause(
    provider: DecisionProvider,
    cause: unknown
  ): DecisionProviderError {
    return new DecisionProviderError({
      provider,
      code: 'network_error',
      message:
        cause instanceof Error
          ? cause.message
          : 'The decision-provider request failed.',
      retryable: true,
      cause
    });
  }

  static fromHttpStatus(
    provider: DecisionProvider,
    statusCode: number,
    responseBody: string
  ): DecisionProviderError {
    return new DecisionProviderError({
      provider,
      code: 'provider_http_error',
      message: `Decision provider failed with HTTP ${statusCode}: ${responseBody}`,
      retryable: statusCode === 429 || statusCode >= 500,
      statusCode,
      responseBody
    });
  }
}

type DecisionProviderInput = {
  environment: WorkerEnvironment;
  request: DecisionRequest;
  options: DecisionRuntimeOptions;
  provider: DecisionProvider;
};

type DecisionProviderContext = {
  environment: WorkerEnvironment;
  request: DecisionRequest;
  options: DecisionRuntimeOptions;
  providerOrder: DecisionProvider[];
  providers: DecisionProvider[];
  providerIndex: number;
  errors: DecisionProviderError[];
  result: DecisionResult | null;
  failure: DecisionProviderError | null;
};

const PROVIDER_ALIASES: Record<string, DecisionProvider> = {
  google: 'google-gemini-decision',
  gemini: 'google-gemini-decision',
  'gemini-decision': 'google-gemini-decision',
  'gemini-decision-1': 'google-gemini-decision',
  'google-gemini': 'google-gemini-decision',
  'google-gemini-decision': 'google-gemini-decision',
  'google-gemini-decision-1': 'google-gemini-decision',
  azure: 'microsoft-decision',
  microsoft: 'microsoft-decision',
  'azure-decision': 'microsoft-decision',
  'microsoft-decision': 'microsoft-decision',
  'microsoft-decision-1': 'microsoft-decision',
  'microsoft-decision-1.1': 'microsoft-decision',
  alibaba: 'alibaba-decision',
  'alibaba-decision': 'alibaba-decision',
  'decision-model': 'alibaba-decision',
  'alibaba-decision-model': 'alibaba-decision'
};

function configuredDecisionProviders(
  environment: WorkerEnvironment
): DecisionProvider[] {
  const requestedOrder =
    typeof environment.DECISION_PROVIDER_ORDER === 'string' &&
    environment.DECISION_PROVIDER_ORDER.trim().length > 0
      ? environment.DECISION_PROVIDER_ORDER
      : DEFAULT_DECISION_PROVIDER_ORDER.join(',');
  const order: DecisionProvider[] = [];
  const seen = new Set<DecisionProvider>();
  for (const entry of requestedOrder.split(',')) {
    const provider = PROVIDER_ALIASES[entry.trim().toLowerCase()];
    if (!provider || seen.has(provider)) continue;
    seen.add(provider);
    order.push(provider);
  }

  const googleConfigured =
    typeof environment.GEMINI_DECISION_API_KEY === 'string' &&
    environment.GEMINI_DECISION_API_KEY.trim().length > 0;
  const azureEndpoint =
    (typeof environment.DECISION_AZURE_ENDPOINT === 'string' &&
      environment.DECISION_AZURE_ENDPOINT.trim().length > 0) ||
    (typeof environment.LIVE_AZURE_ENDPOINT === 'string' &&
      environment.LIVE_AZURE_ENDPOINT.trim().length > 0);
  const azureApiKey =
    (typeof environment.DECISION_AZURE_API_KEY === 'string' &&
      environment.DECISION_AZURE_API_KEY.trim().length > 0) ||
    (typeof environment.LIVE_AZURE_API_KEY === 'string' &&
      environment.LIVE_AZURE_API_KEY.trim().length > 0);
  const azureAccessToken =
    typeof environment.DECISION_AZURE_ACCESS_TOKEN === 'string' &&
    environment.DECISION_AZURE_ACCESS_TOKEN.trim().length > 0;
  const alibabaEndpoint =
    typeof environment.DECISION_ALIBABA_ENDPOINT === 'string' &&
    environment.DECISION_ALIBABA_ENDPOINT.trim().length > 0;
  const alibabaApiKey =
    typeof environment.DECISION_ALIBABA_API_KEY === 'string' &&
    environment.DECISION_ALIBABA_API_KEY.trim().length > 0;

  const configured: Record<DecisionProvider, boolean> = {
    'google-gemini-decision': googleConfigured,
    'microsoft-decision': azureEndpoint && (azureApiKey || azureAccessToken),
    'alibaba-decision': alibabaEndpoint && alibabaApiKey
  };

  return order.filter((provider) => configured[provider]);
}

function requestedDecisionProviderOrder(
  environment: WorkerEnvironment
): DecisionProvider[] {
  const requestedOrder =
    typeof environment.DECISION_PROVIDER_ORDER === 'string' &&
    environment.DECISION_PROVIDER_ORDER.trim().length > 0
      ? environment.DECISION_PROVIDER_ORDER
      : DEFAULT_DECISION_PROVIDER_ORDER.join(',');
  const order: DecisionProvider[] = [];
  const seen = new Set<DecisionProvider>();
  for (const entry of requestedOrder.split(',')) {
    const provider = PROVIDER_ALIASES[entry.trim().toLowerCase()];
    if (!provider || seen.has(provider)) continue;
    seen.add(provider);
    order.push(provider);
  }
  return order;
}

function decisionProviderModel(
  provider: DecisionProvider,
  environment: WorkerEnvironment
): string {
  switch (provider) {
    case 'google-gemini-decision':
      return GOOGLE_DECISION_MODEL;
    case 'microsoft-decision':
      return (
        environment.DECISION_AZURE_DEPLOYMENT?.trim() ||
        DEFAULT_MICROSOFT_DECISION_DEPLOYMENT
      );
    case 'alibaba-decision':
      return ALIBABA_DECISION_MODEL;
  }
}

function invalidDecisionResponse(
  provider: DecisionProvider,
  message: string,
  responseBody: string,
  statusCode: number,
  cause?: unknown
): DecisionProviderError {
  return new DecisionProviderError({
    provider,
    code: 'invalid_response',
    message,
    retryable: false,
    statusCode,
    responseBody,
    cause
  });
}

function parseDecisionAnswer(
  provider: DecisionProvider,
  answer: unknown,
  responseBody: string,
  statusCode: number
): DecisionAnswer {
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    throw invalidDecisionResponse(
      provider,
      'Decision provider returned an invalid answer.',
      responseBody,
      statusCode
    );
  }
  const candidate = answer as Record<string, unknown>;
  if (
    candidate.type === 'noul' &&
    typeof candidate.noul === 'number' &&
    (candidate.confidence === undefined ||
      candidate.confidence === null ||
      typeof candidate.confidence === 'number')
  ) {
    return candidate as unknown as DecisionNoulAnswer;
  }
  if (
    candidate.type === 'choice' &&
    typeof candidate.choice === 'string' &&
    typeof candidate.probabilities === 'object' &&
    candidate.probabilities !== null &&
    !Array.isArray(candidate.probabilities) &&
    (candidate.confidence === undefined ||
      candidate.confidence === null ||
      typeof candidate.confidence === 'number')
  ) {
    return candidate as unknown as DecisionChoiceAnswer;
  }
  if (
    candidate.type === 'score' &&
    typeof candidate.score === 'number' &&
    typeof candidate.probabilities === 'object' &&
    candidate.probabilities !== null &&
    !Array.isArray(candidate.probabilities) &&
    (candidate.confidence === undefined ||
      candidate.confidence === null ||
      typeof candidate.confidence === 'number')
  ) {
    return candidate as unknown as DecisionScoreAnswer;
  }
  throw invalidDecisionResponse(
    provider,
    'Decision provider returned an unsupported answer type.',
    responseBody,
    statusCode
  );
}

function parseDecisionResponse(
  provider: DecisionProvider,
  environment: WorkerEnvironment,
  responseBody: string,
  statusCode: number
): DecisionResult {
  let payload: unknown;
  try {
    payload = JSON.parse(responseBody);
  } catch (cause) {
    throw invalidDecisionResponse(
      provider,
      'Decision provider returned invalid JSON.',
      responseBody,
      statusCode,
      cause
    );
  }
  if (
    typeof payload !== 'object' ||
    payload === null ||
    Array.isArray(payload) ||
    typeof (payload as { answers?: unknown }).answers !== 'object' ||
    (payload as { answers?: unknown }).answers === null ||
    Array.isArray((payload as { answers?: unknown }).answers)
  ) {
    throw invalidDecisionResponse(
      provider,
      'Decision provider returned no answers.',
      responseBody,
      statusCode
    );
  }

  const rawAnswers = (payload as { answers: Record<string, unknown> }).answers;
  const answers: DecisionAnswers = {};
  const probabilities: DecisionProbabilities = {};
  const confidence: DecisionConfidence = {};
  for (const [questionName, rawAnswer] of Object.entries(rawAnswers)) {
    const answer = parseDecisionAnswer(
      provider,
      rawAnswer,
      responseBody,
      statusCode
    );
    answers[questionName] = answer;
    if (answer.type === 'noul') {
      probabilities[questionName] = answer.noul;
    } else {
      probabilities[questionName] = answer.probabilities;
    }
    if (typeof answer.confidence === 'number') {
      confidence[questionName] = answer.confidence;
    }
  }

  const responseModel = (payload as { model?: unknown }).model;
  const responseUsage = (payload as { usage?: unknown }).usage;
  return {
    provider,
    model:
      typeof responseModel === 'string' && responseModel.length > 0
        ? responseModel
        : decisionProviderModel(provider, environment),
    answers,
    probabilities,
    confidence,
    ...(typeof responseUsage === 'object' &&
    responseUsage !== null &&
    !Array.isArray(responseUsage)
      ? { usage: responseUsage as DecisionUsage }
      : {})
  };
}

async function invokeDecisionProvider(
  input: DecisionProviderInput
): Promise<DecisionResult> {
  const { environment, provider, request } = input;
  const fetchImpl =
    input.options.fetchImpl ??
    input.options.fetch ??
    globalThis.fetch.bind(globalThis);
  let url: string;
  let headers: Record<string, string>;
  let body: Record<string, unknown>;

  switch (provider) {
    case 'google-gemini-decision': {
      const apiKey = environment.GEMINI_DECISION_API_KEY?.trim();
      if (!apiKey) {
        throw new DecisionProviderError({
          provider,
          code: 'not_configured',
          message: 'Gemini Decision credentials are not configured.',
          retryable: false
        });
      }
      url = GOOGLE_DECISIONS_ENDPOINT;
      headers = {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey
      };
      body = {
        model: GOOGLE_DECISION_MODEL,
        input:
          typeof request.state === 'string'
            ? request.state
            : JSON.stringify(request.state),
        questions: request.questions
      };
      break;
    }
    case 'microsoft-decision': {
      const endpoint = (
        environment.DECISION_AZURE_ENDPOINT?.trim() ||
        environment.LIVE_AZURE_ENDPOINT?.trim()
      )?.replace(/\/+$/, '');
      const apiKey =
        environment.DECISION_AZURE_API_KEY?.trim() ||
        environment.LIVE_AZURE_API_KEY?.trim();
      const accessToken = environment.DECISION_AZURE_ACCESS_TOKEN?.trim();
      if (!endpoint || (!apiKey && !accessToken)) {
        throw new DecisionProviderError({
          provider,
          code: 'not_configured',
          message: 'Microsoft Decision credentials are not configured.',
          retryable: false
        });
      }
      url = `${endpoint}/providers/microsoft/v1/systemone`;
      headers = {
        'content-type': 'application/json',
        ...(apiKey
          ? { 'api-key': apiKey }
          : { authorization: `Bearer ${accessToken}` })
      };
      body = {
        model: decisionProviderModel(provider, environment),
        state: request.state,
        questions: request.questions
      };
      break;
    }
    case 'alibaba-decision': {
      const endpoint = environment.DECISION_ALIBABA_ENDPOINT?.trim().replace(
        /\/+$/,
        ''
      );
      const apiKey = environment.DECISION_ALIBABA_API_KEY?.trim();
      if (!endpoint || !apiKey) {
        throw new DecisionProviderError({
          provider,
          code: 'not_configured',
          message: 'Alibaba Decision credentials are not configured.',
          retryable: false
        });
      }
      url = `${endpoint}/compatible-mode/v1/systemone`;
      headers = {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`
      };
      body = {
        model: ALIBABA_DECISION_MODEL,
        state: request.state,
        questions: request.questions
      };
      break;
    }
  }

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });
  } catch (cause) {
    throw DecisionProviderError.fromCause(provider, cause);
  }

  let responseBody: string;
  try {
    responseBody = await response.text();
  } catch (cause) {
    throw DecisionProviderError.fromCause(provider, cause);
  }
  if (!response.ok) {
    throw DecisionProviderError.fromHttpStatus(
      provider,
      response.status,
      responseBody
    );
  }
  return parseDecisionResponse(
    provider,
    environment,
    responseBody,
    response.status
  );
}

const decisionProviderMachine = setup({
  types: {
    context: {} as DecisionProviderContext,
    input: {} as {
      environment: WorkerEnvironment;
      request: DecisionRequest;
      options: DecisionRuntimeOptions;
    },
    output: {} as DecisionResult | null
  },
  actors: {
    invokeProvider: fromPromise<DecisionResult, DecisionProviderInput>(
      async ({ input }) => invokeDecisionProvider(input)
    )
  }
}).createMachine({
  id: 'decisionProvider',
  context: ({ input }) => ({
    environment: input.environment,
    request: input.request,
    options: input.options,
    providerOrder: [],
    providers: [],
    providerIndex: 0,
    errors: [],
    result: null,
    failure: null
  }),
  output: ({ context }) => context.result,
  initial: 'resolving',
  states: {
    resolving: {
      entry: assign({
        providerOrder: ({ context }) =>
          requestedDecisionProviderOrder(context.environment),
        providers: ({ context }) =>
          configuredDecisionProviders(context.environment)
      }),
      always: [
        {
          guard: ({ context }) => context.providers.length === 0,
          target: 'failed'
        },
        { target: 'selecting' }
      ]
    },
    selecting: {
      always: [
        {
          guard: ({ context }) =>
            context.providerIndex >= context.providers.length,
          target: 'failed'
        },
        { target: 'invoking' }
      ]
    },
    invoking: {
      invoke: {
        src: 'invokeProvider',
        input: ({ context }) => ({
          environment: context.environment,
          request: context.request,
          options: context.options,
          provider: context.providers[context.providerIndex]
        }),
        onDone: {
          target: 'succeeded',
          actions: assign({
            result: ({ event }) => event.output
          })
        },
        onError: {
          target: 'advancing',
          actions: assign({
            errors: ({ context, event }) => [
              ...context.errors,
              event.error instanceof DecisionProviderError
                ? event.error
                : DecisionProviderError.fromCause(
                    context.providers[context.providerIndex],
                    event.error
                  )
            ]
          })
        }
      }
    },
    advancing: {
      entry: assign({
        providerIndex: ({ context }) => context.providerIndex + 1
      }),
      always: [
        {
          guard: ({ context }) =>
            context.providerIndex >= context.providers.length,
          target: 'failed'
        },
        { target: 'selecting' }
      ]
    },
    succeeded: { type: 'final' },
    failed: {
      type: 'final',
      entry: assign({
        failure: ({ context }) =>
          context.errors[context.errors.length - 1] ??
          new DecisionProviderError({
            provider:
              context.providerOrder[0] ??
              DEFAULT_DECISION_PROVIDER_ORDER[0],
            code: 'not_configured',
            message: 'No decision provider is configured for this user.',
            retryable: false
          })
      })
    }
  }
});

export async function createDecision(
  environment: WorkerEnvironment,
  request: DecisionRequest,
  options: DecisionRuntimeOptions = {}
): Promise<DecisionResult> {
  const actor = createActor(decisionProviderMachine, {
    input: { environment, request, options }
  }).start();
  try {
    const snapshot = await waitFor(
      actor,
      (state) => state.status === 'done',
      { timeout: 30_000 }
    );
    if (snapshot.context.failure) {
      throw snapshot.context.failure;
    }
    if (!snapshot.output) {
      throw new DecisionProviderError({
        provider:
          snapshot.context.providerOrder[0] ??
          DEFAULT_DECISION_PROVIDER_ORDER[0],
        code: 'provider_unavailable',
        message: 'Decision provider selection did not produce a result.',
        retryable: true
      });
    }
    return snapshot.output;
  } catch (cause) {
    if (cause instanceof DecisionProviderError) {
      throw cause;
    }
    throw DecisionProviderError.fromCause(
      DEFAULT_DECISION_PROVIDER_ORDER[0],
      cause
    );
  } finally {
    actor.stop();
  }
}