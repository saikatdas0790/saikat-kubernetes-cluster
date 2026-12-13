import { assign, createActor, fromPromise, setup, waitFor } from 'xstate';
import type { WorkerEnvironment } from '../../../../lib/types.js';
import {
  extractXmlElement,
  formatAwsAmzDate,
  signAwsV4Request
} from '../live/awsMachine.js';
import { getVertexAccessTokenGrant } from '../live/vertexMachine.js';

export const DEFAULT_THINKING_AWS_REGION = 'us-east-1';
export const DEFAULT_THINKING_AWS_MODEL_ID = 'us.amazon.ergo-1.0';
export const DEFAULT_THINKING_AWS_ROLE_SESSION_NAME = 'agent-please-thinking';
export const DEFAULT_THINKING_VERTEX_LOCATION = 'us';
export const DEFAULT_THINKING_VERTEX_MODEL = 'gemini-4-neon';
export const DEFAULT_THINKING_AZURE_DEPLOYMENT = 'gpt-6.2-sol';
export const DEFAULT_THINKING_AZURE_SCOPE = 'https://ai.azure.com/.default';
export const DEFAULT_VISION_AWS_MODEL_ID = 'us.zai.glm-5.4';
export const DEFAULT_VISION_PROVIDER_ORDER: readonly ThinkingProvider[] = [
  'google-gemini-neon',
  'azure-gpt-sol',
  'amazon-glm'
];
export const VISION_PROVIDERS: readonly ThinkingProvider[] = [
  ...DEFAULT_VISION_PROVIDER_ORDER
];
export const AWS_STS_ENDPOINT = 'https://sts.amazonaws.com/';
export const AWS_STS_SIGNING_REGION = 'us-east-1';

const AWS_ASSUME_ROLE_DURATION_SECONDS = 900;
const AWS_SIGV4_ALGORITHM = 'AWS4-HMAC-SHA256';
export const THINKING_PROVIDERS: readonly ThinkingProvider[] = [
  'amazon-ergo',
  'google-gemini-neon',
  'azure-gpt-sol'
];

export type ModelProviderRole = 'reasoning' | 'vision';

export type ThinkingProvider =
  | 'amazon-ergo'
  | 'amazon-glm'
  | 'google-gemini-neon'
  | 'azure-gpt-sol';

export interface ThinkingAwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  expiresAt: string;
}

export type ThinkingProviderSession =
  | {
      provider: 'amazon-ergo' | 'amazon-glm';
      transport: {
        type: 'aws.bedrock';
        region: string;
        modelId: string;
        credentials: ThinkingAwsCredentials;
      };
    }
  | {
      provider: 'google-gemini-neon';
      transport: {
        type: 'google.vertex';
        projectId: string;
        location: string;
        modelId: string;
        accessToken: string;
        expiresAt: string;
      };
    }
  | {
      provider: 'azure-gpt-sol';
      transport: {
        type: 'azure.responses';
        endpoint: string;
        deployment: string;
        accessToken: string;
        expiresAt: string;
      };
    };

export interface ThinkingProviderRuntimeOptions {
  excludedProviders?: readonly ThinkingProvider[];
  fetchImpl?: typeof fetch;
  now?: number;
  role?: ModelProviderRole;
}

export class ThinkingProviderError extends Error {
  readonly provider: ThinkingProvider;
  readonly code: string;
  readonly retryable: boolean;
  readonly statusCode?: number;
  readonly responseBody?: string;

  constructor(options: {
    provider: ThinkingProvider;
    code: string;
    message: string;
    retryable: boolean;
    statusCode?: number;
    responseBody?: string;
    cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = 'ThinkingProviderError';
    this.provider = options.provider;
    this.code = options.code;
    this.retryable = options.retryable;
    this.statusCode = options.statusCode;
    this.responseBody = options.responseBody;
  }

  static fromCause(
    provider: ThinkingProvider,
    cause: unknown,
    code = 'network_error'
  ): ThinkingProviderError {
    return new ThinkingProviderError({
      provider,
      code,
      message:
        cause instanceof Error ? cause.message : 'The provider request failed.',
      retryable: true,
      cause
    });
  }

  static fromHttpStatus(
    provider: ThinkingProvider,
    status: number,
    message: string,
    responseBody: string
  ): ThinkingProviderError {
    return new ThinkingProviderError({
      provider,
      code: 'provider_http_error',
      message,
      retryable: status === 429 || status >= 500,
      statusCode: status,
      responseBody
    });
  }
}

type ThinkingProviderInput = {
  environment: WorkerEnvironment;
  options: ThinkingProviderRuntimeOptions;
  role?: ModelProviderRole;
};

type ThinkingProviderContext = ThinkingProviderInput & {
  providers: ThinkingProvider[];
  providerIndex: number;
  errors: ThinkingProviderError[];
  result: ThinkingProviderSession | null;
  failure: ThinkingProviderError | null;
};

function configuredProviders(
  environment: WorkerEnvironment,
  excludedProviders: readonly ThinkingProvider[],
  role: ModelProviderRole
): ThinkingProvider[] {
  const requestedOrder =
    role === 'vision'
      ? environment.VISION_PROVIDER_ORDER
      : environment.THINKING_PROVIDER_ORDER;
  const defaultOrder =
    role === 'vision'
      ? DEFAULT_VISION_PROVIDER_ORDER
      : THINKING_PROVIDERS;
  const order: ThinkingProvider[] = [];
  const seen = new Set<ThinkingProvider>();
  const rawOrder =
    typeof requestedOrder === 'string' && requestedOrder.trim().length > 0
      ? requestedOrder
      : defaultOrder.join(',');
  for (const entry of rawOrder.split(',')) {
    const provider = entry.trim() as ThinkingProvider;
    const allowed =
      role === 'vision'
        ? DEFAULT_VISION_PROVIDER_ORDER.includes(provider)
        : THINKING_PROVIDERS.includes(provider);
    if (!allowed || seen.has(provider)) continue;
    seen.add(provider);
    order.push(provider);
  }

  const awsRoleArn =
    (role === 'vision'
      ? environment.VISION_AWS_ROLE_ARN?.trim()
      : undefined) ||
    environment.THINKING_AWS_ROLE_ARN?.trim() ||
    environment.LIVE_AWS_ROLE_ARN?.trim();
  const awsAccessKeyId =
    (role === 'vision'
      ? environment.VISION_AWS_ACCESS_KEY_ID?.trim()
      : undefined) ||
    environment.THINKING_AWS_ACCESS_KEY_ID?.trim() ||
    environment.LIVE_AWS_ACCESS_KEY_ID?.trim();
  const awsSecretAccessKey =
    (role === 'vision'
      ? environment.VISION_AWS_SECRET_ACCESS_KEY?.trim()
      : undefined) ||
    environment.THINKING_AWS_SECRET_ACCESS_KEY?.trim() ||
    environment.LIVE_AWS_SECRET_ACCESS_KEY?.trim();
  const configured: Record<ThinkingProvider, boolean> = {
    'amazon-ergo':
      role === 'reasoning' &&
      typeof awsRoleArn === 'string' &&
      awsRoleArn.length > 0 &&
      typeof awsAccessKeyId === 'string' &&
      awsAccessKeyId.length > 0 &&
      typeof awsSecretAccessKey === 'string' &&
      awsSecretAccessKey.length > 0,
    'amazon-glm':
      role === 'vision' &&
      typeof awsRoleArn === 'string' &&
      awsRoleArn.length > 0 &&
      typeof awsAccessKeyId === 'string' &&
      awsAccessKeyId.length > 0 &&
      typeof awsSecretAccessKey === 'string' &&
      awsSecretAccessKey.length > 0,
    'google-gemini-neon':
      typeof environment.VERTEX_PROJECT_ID === 'string' &&
      environment.VERTEX_PROJECT_ID.trim().length > 0 &&
      ((typeof environment.THINKING_VERTEX_SERVICE_ACCOUNT_JSON === 'string' &&
        environment.THINKING_VERTEX_SERVICE_ACCOUNT_JSON.trim().length > 0) ||
        (typeof environment.THINKING_VERTEX_ACCESS_TOKEN === 'string' &&
          environment.THINKING_VERTEX_ACCESS_TOKEN.trim().length > 0) ||
        (typeof environment.VERTEX_SERVICE_ACCOUNT_JSON === 'string' &&
          environment.VERTEX_SERVICE_ACCOUNT_JSON.trim().length > 0) ||
        (typeof environment.VERTEX_ACCESS_TOKEN === 'string' &&
          environment.VERTEX_ACCESS_TOKEN.trim().length > 0)),
    'azure-gpt-sol':
      typeof environment.THINKING_AZURE_ENDPOINT === 'string' &&
      environment.THINKING_AZURE_ENDPOINT.trim().length > 0 &&
      ((typeof environment.THINKING_AZURE_ACCESS_TOKEN === 'string' &&
        environment.THINKING_AZURE_ACCESS_TOKEN.trim().length > 0) ||
        (typeof environment.THINKING_AZURE_TENANT_ID === 'string' &&
          environment.THINKING_AZURE_TENANT_ID.trim().length > 0 &&
          typeof environment.THINKING_AZURE_CLIENT_ID === 'string' &&
          environment.THINKING_AZURE_CLIENT_ID.trim().length > 0 &&
          typeof environment.THINKING_AZURE_CLIENT_SECRET === 'string' &&
          environment.THINKING_AZURE_CLIENT_SECRET.trim().length > 0))
  };
  const excluded = new Set(excludedProviders);
  return order.filter(
    (provider) => configured[provider] && !excluded.has(provider)
  );
}

async function assumeThinkingAwsRole(
  input: ThinkingProviderInput
): Promise<ThinkingProviderSession> {
  const role = input.role ?? 'reasoning';
  const provider = role === 'vision' ? 'amazon-glm' : 'amazon-ergo';
  const environment = input.environment;
  const roleArn =
    (role === 'vision'
      ? environment.VISION_AWS_ROLE_ARN?.trim()
      : undefined) ||
    environment.THINKING_AWS_ROLE_ARN?.trim() ||
    environment.LIVE_AWS_ROLE_ARN?.trim();
  const accessKeyId =
    (role === 'vision'
      ? environment.VISION_AWS_ACCESS_KEY_ID?.trim()
      : undefined) ||
    environment.THINKING_AWS_ACCESS_KEY_ID?.trim() ||
    environment.LIVE_AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey =
    (role === 'vision'
      ? environment.VISION_AWS_SECRET_ACCESS_KEY?.trim()
      : undefined) ||
    environment.THINKING_AWS_SECRET_ACCESS_KEY?.trim() ||
    environment.LIVE_AWS_SECRET_ACCESS_KEY?.trim();
  if (!roleArn || !accessKeyId || !secretAccessKey) {
    throw new ThinkingProviderError({
      provider,
      code: 'not_configured',
      message: 'AWS thinking-provider credentials are not configured.',
      retryable: false
    });
  }

  const region =
    (role === 'vision'
      ? environment.VISION_AWS_REGION?.trim()
      : undefined) ||
    environment.THINKING_AWS_REGION?.trim() ||
    DEFAULT_THINKING_AWS_REGION;
  const modelId =
    (role === 'vision'
      ? environment.VISION_AWS_MODEL_ID?.trim()
      : undefined) ||
    environment.THINKING_AWS_MODEL_ID?.trim() ||
    (role === 'vision'
      ? DEFAULT_VISION_AWS_MODEL_ID
      : DEFAULT_THINKING_AWS_MODEL_ID);
  const roleSessionName =
    (role === 'vision'
      ? environment.VISION_AWS_ROLE_SESSION_NAME?.trim()
      : undefined) ||
    environment.THINKING_AWS_ROLE_SESSION_NAME?.trim() ||
    DEFAULT_THINKING_AWS_ROLE_SESSION_NAME;
  const now = input.options.now ?? Date.now();
  const amzDate = formatAwsAmzDate(now);
  const accountId = roleArn.split(':')[4];
  const baseModelId = modelId.replace(/^(us|global)\./, '');
  const policy = JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Action: [
          'bedrock:InvokeModel',
          'bedrock:InvokeModelWithResponseStream'
        ],
        Resource: [
          `arn:aws:bedrock:${region}:${accountId}:inference-profile/${modelId}`,
          ...(role === 'reasoning'
            ? [`arn:aws:bedrock:${region}:${accountId}:project/default`]
            : []),
          ...['us-east-1', 'us-east-2', 'us-west-1', 'us-west-2'].map(
            (destinationRegion) =>
              `arn:aws:bedrock:${destinationRegion}::foundation-model/${baseModelId}`
          )
        ]
      }
    ]
  });
  const encodeFormComponent = (value: string): string =>
    encodeURIComponent(value).replace(/[!'()*]/g, (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    );
  const parameters: Record<string, string> = {
    Action: 'AssumeRole',
    DurationSeconds: String(AWS_ASSUME_ROLE_DURATION_SECONDS),
    Policy: policy,
    RoleArn: roleArn,
    RoleSessionName: roleSessionName,
    Version: '2011-06-15'
  };
  const requestBody = Object.keys(parameters)
    .sort()
    .map(
      (name) =>
        `${encodeFormComponent(name)}=${encodeFormComponent(parameters[name])}`
    )
    .join('&');
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
    host: 'sts.amazonaws.com',
    'x-amz-date': amzDate
  };
  const signing = await signAwsV4Request({
    method: 'POST',
    canonicalUri: '/',
    canonicalQueryString: '',
    headers,
    payload: requestBody,
    region: AWS_STS_SIGNING_REGION,
    service: 'sts',
    secretAccessKey,
    amzDate
  });
  const authorization =
    `${AWS_SIGV4_ALGORITHM} ` +
    `Credential=${accessKeyId}/${amzDate.slice(0, 8)}/${AWS_STS_SIGNING_REGION}/sts/aws4_request, ` +
    `SignedHeaders=${signing.signedHeaders}, ` +
    `Signature=${signing.signature}`;
  const fetchImpl =
    input.options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  let response: Response;
  try {
    response = await fetchImpl(AWS_STS_ENDPOINT, {
      method: 'POST',
      headers: { ...headers, authorization },
      body: requestBody
    });
  } catch (error) {
    throw ThinkingProviderError.fromCause(provider, error);
  }
  const responseText = await response.text();
  if (!response.ok) {
    throw ThinkingProviderError.fromHttpStatus(
      provider,
      response.status,
      `AWS STS AssumeRole failed with HTTP ${response.status}: ${responseText}`,
      responseText
    );
  }
  const credentialAccessKeyId = extractXmlElement(
    responseText,
    'AccessKeyId'
  );
  const credentialSecretAccessKey = extractXmlElement(
    responseText,
    'SecretAccessKey'
  );
  const sessionToken = extractXmlElement(responseText, 'SessionToken');
  const expiresAt = extractXmlElement(responseText, 'Expiration');
  if (
    !credentialAccessKeyId ||
    !credentialSecretAccessKey ||
    !sessionToken ||
    !expiresAt
  ) {
    throw new ThinkingProviderError({
      provider,
      code: 'invalid_response',
      message: 'AWS STS returned an incomplete AssumeRole response.',
      retryable: false
    });
  }
  return {
    provider,
    transport: {
      type: 'aws.bedrock',
      region,
      modelId,
      credentials: {
        accessKeyId: credentialAccessKeyId,
        secretAccessKey: credentialSecretAccessKey,
        sessionToken,
        expiresAt
      }
    }
  };
}

async function createGoogleThinkingSession(
  input: ThinkingProviderInput
): Promise<ThinkingProviderSession> {
  const provider = 'google-gemini-neon';
  const projectId = input.environment.VERTEX_PROJECT_ID?.trim();
  if (!projectId) {
    throw new ThinkingProviderError({
      provider,
      code: 'not_configured',
      message: 'Vertex thinking-provider credentials are not configured.',
      retryable: false
    });
  }
  const thinkingServiceAccount =
    input.environment.THINKING_VERTEX_SERVICE_ACCOUNT_JSON;
  const thinkingAccessToken = input.environment.THINKING_VERTEX_ACCESS_TOKEN;
  const grant = await getVertexAccessTokenGrant(
    thinkingServiceAccount || thinkingAccessToken
      ? ({
          ...input.environment,
          VERTEX_SERVICE_ACCOUNT_JSON:
            thinkingServiceAccount ?? input.environment.VERTEX_SERVICE_ACCOUNT_JSON,
          VERTEX_ACCESS_TOKEN:
            thinkingAccessToken ?? input.environment.VERTEX_ACCESS_TOKEN
        } as WorkerEnvironment)
      : input.environment,
    {
      fetchImpl: input.options.fetchImpl,
      now: input.options.now
    }
  );
  return {
    provider,
    transport: {
      type: 'google.vertex',
      projectId,
      location:
        (input.role === 'vision'
          ? input.environment.VISION_VERTEX_LOCATION?.trim()
          : undefined) ||
        input.environment.THINKING_VERTEX_LOCATION?.trim() ||
        DEFAULT_THINKING_VERTEX_LOCATION,
      modelId:
        (input.role === 'vision'
          ? input.environment.VISION_VERTEX_MODEL?.trim()
          : undefined) ||
        input.environment.THINKING_VERTEX_MODEL?.trim() ||
        DEFAULT_THINKING_VERTEX_MODEL,
      accessToken: grant.accessToken,
      expiresAt: new Date(grant.expiresAt).toISOString()
    }
  };
}

async function createAzureThinkingSession(
  input: ThinkingProviderInput
): Promise<ThinkingProviderSession> {
  const provider = 'azure-gpt-sol';
  const environment = input.environment;
  const endpoint = environment.THINKING_AZURE_ENDPOINT?.trim().replace(
    /\/+$/,
    ''
  );
  if (!endpoint) {
    throw new ThinkingProviderError({
      provider,
      code: 'not_configured',
      message: 'Azure thinking-provider credentials are not configured.',
      retryable: false
    });
  }
  const now = input.options.now ?? Date.now();
  const directToken = environment.THINKING_AZURE_ACCESS_TOKEN?.trim();
  if (directToken) {
    return {
      provider,
      transport: {
        type: 'azure.responses',
        endpoint,
        deployment:
          (input.role === 'vision'
            ? environment.VISION_AZURE_DEPLOYMENT?.trim()
            : undefined) ||
          environment.THINKING_AZURE_DEPLOYMENT?.trim() ||
          DEFAULT_THINKING_AZURE_DEPLOYMENT,
        accessToken: directToken,
        expiresAt: new Date(now + 900_000).toISOString()
      }
    };
  }

  const tenantId = environment.THINKING_AZURE_TENANT_ID?.trim();
  const clientId = environment.THINKING_AZURE_CLIENT_ID?.trim();
  const clientSecret = environment.THINKING_AZURE_CLIENT_SECRET?.trim();
  if (!tenantId || !clientId || !clientSecret) {
    throw new ThinkingProviderError({
      provider,
      code: 'not_configured',
      message: 'Azure thinking-provider credentials are not configured.',
      retryable: false
    });
  }
  const fetchImpl =
    input.options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  let response: Response;
  try {
    response = await fetchImpl(
      `https://login.microsoftonline.com/${encodeURIComponent(
        tenantId
      )}/oauth2/v2.0/token`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'client_credentials',
          scope:
            environment.THINKING_AZURE_SCOPE?.trim() ||
            DEFAULT_THINKING_AZURE_SCOPE
        }).toString()
      }
    );
  } catch (error) {
    throw ThinkingProviderError.fromCause(provider, error);
  }
  const responseText = await response.text();
  if (!response.ok) {
    throw ThinkingProviderError.fromHttpStatus(
      provider,
      response.status,
      `Azure Entra token exchange failed with HTTP ${response.status}: ${responseText}`,
      responseText
    );
  }
  let payload: unknown;
  try {
    payload = JSON.parse(responseText);
  } catch (error) {
    throw new ThinkingProviderError({
      provider,
      code: 'invalid_response',
      message: 'Azure Entra returned invalid JSON.',
      retryable: false,
      cause: error
    });
  }
  if (typeof payload !== 'object' || payload === null) {
    throw new ThinkingProviderError({
      provider,
      code: 'invalid_response',
      message: 'Azure Entra returned an invalid payload.',
      retryable: false
    });
  }
  const accessToken = (payload as { access_token?: unknown }).access_token;
  const expiresIn = Number((payload as { expires_in?: unknown }).expires_in);
  if (typeof accessToken !== 'string' || accessToken.length === 0) {
    throw new ThinkingProviderError({
      provider,
      code: 'invalid_response',
      message: 'Azure Entra did not return an access token.',
      retryable: false
    });
  }
  return {
    provider,
    transport: {
      type: 'azure.responses',
      endpoint,
      deployment:
        (input.role === 'vision'
          ? environment.VISION_AZURE_DEPLOYMENT?.trim()
          : undefined) ||
        environment.THINKING_AZURE_DEPLOYMENT?.trim() ||
        DEFAULT_THINKING_AZURE_DEPLOYMENT,
      accessToken,
      expiresAt: new Date(
        now +
          (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) *
            1000
      ).toISOString()
    }
  };
}

export const thinkingProviderMachine = setup({
  types: {
    context: {} as ThinkingProviderContext,
    input: {} as ThinkingProviderInput,
    output: {} as ThinkingProviderSession | null
  },
  actors: {
    createAws: fromPromise<ThinkingProviderSession, ThinkingProviderInput>(
      async ({ input }) => assumeThinkingAwsRole(input)
    ),
    createGoogle: fromPromise<ThinkingProviderSession, ThinkingProviderInput>(
      async ({ input }) => createGoogleThinkingSession(input)
    ),
    createAzure: fromPromise<ThinkingProviderSession, ThinkingProviderInput>(
      async ({ input }) => createAzureThinkingSession(input)
    )
  }
}).createMachine({
  id: 'thinkingProvider',
  context: ({ input }) => ({
    ...input,
    role: input.role ?? 'reasoning',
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
        providers: ({ context }) =>
          configuredProviders(
            context.environment,
            context.options.excludedProviders ?? [],
            context.role ?? 'reasoning'
          )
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
            context.providers[context.providerIndex] === 'amazon-ergo' ||
            context.providers[context.providerIndex] === 'amazon-glm',
          target: 'creatingAws'
        },
        {
          guard: ({ context }) =>
            context.providers[context.providerIndex] === 'google-gemini-neon',
          target: 'creatingGoogle'
        },
        {
          guard: ({ context }) =>
            context.providers[context.providerIndex] === 'azure-gpt-sol',
          target: 'creatingAzure'
        },
        { target: 'failed' }
      ]
    },
    creatingAws: {
      invoke: {
        src: 'createAws',
        input: ({ context }) => ({
          environment: context.environment,
          options: context.options,
          role: context.role
        }),
        onDone: {
          target: 'succeeded',
          actions: assign({ result: ({ event }) => event.output })
        },
        onError: {
          target: 'advancing',
          actions: assign({
            errors: ({ context, event }) => [
              ...context.errors,
              event.error instanceof ThinkingProviderError
                ? event.error
                : ThinkingProviderError.fromCause('amazon-ergo', event.error)
            ]
          })
        }
      }
    },
    creatingGoogle: {
      invoke: {
        src: 'createGoogle',
        input: ({ context }) => ({
          environment: context.environment,
          options: context.options,
          role: context.role
        }),
        onDone: {
          target: 'succeeded',
          actions: assign({ result: ({ event }) => event.output })
        },
        onError: {
          target: 'advancing',
          actions: assign({
            errors: ({ context, event }) => [
              ...context.errors,
              event.error instanceof ThinkingProviderError
                ? event.error
                : ThinkingProviderError.fromCause(
                    'google-gemini-neon',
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
        input: ({ context }) => ({
          environment: context.environment,
          options: context.options,
          role: context.role
        }),
        onDone: {
          target: 'succeeded',
          actions: assign({ result: ({ event }) => event.output })
        },
        onError: {
          target: 'advancing',
          actions: assign({
            errors: ({ context, event }) => [
              ...context.errors,
              event.error instanceof ThinkingProviderError
                ? event.error
                : ThinkingProviderError.fromCause('azure-gpt-sol', event.error)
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
          new ThinkingProviderError({
            provider:
              context.role === 'vision' ? 'amazon-glm' : 'amazon-ergo',
            code: 'not_configured',
            message:
              context.role === 'vision'
                ? 'No vision provider is configured for this user.'
                : 'No thinking provider is configured for this user.',
            retryable: false
          })
      })
    }
  }
});

export async function createThinkingProviderSession(
  environment: WorkerEnvironment,
  options: ThinkingProviderRuntimeOptions = {}
): Promise<ThinkingProviderSession> {
  const actor = createActor(thinkingProviderMachine, {
    input: { environment, options, role: options.role ?? 'reasoning' }
  }).start();
  try {
    const snapshot = await waitFor(
      actor,
      (state) => state.status === 'done',
      { timeout: 30_000 }
    );
    if (!snapshot.output) {
      throw (
        snapshot.context.failure ??
        new ThinkingProviderError({
          provider:
            options.role === 'vision' ? 'amazon-glm' : 'amazon-ergo',
          code: 'not_configured',
          message:
            options.role === 'vision'
              ? 'No vision provider is configured for this user.'
              : 'No thinking provider is configured for this user.',
          retryable: false
        })
      );
    }
    return snapshot.output;
  } finally {
    actor.stop();
  }
}

export async function createVisionProviderSession(
  environment: WorkerEnvironment,
  options: ThinkingProviderRuntimeOptions = {}
): Promise<ThinkingProviderSession> {
  return createThinkingProviderSession(environment, {
    ...options,
    role: 'vision'
  });
}