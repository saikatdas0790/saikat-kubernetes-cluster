import {
  assign,
  createActor,
  fromPromise,
  initialTransition,
  setup,
  transition,
  waitFor
} from 'xstate';
import type { WorkerEnvironment } from '../../../../lib/types.js';
import {
  LiveProviderError,
  protocolTransition,
  type LiveProvider,
  type LiveProviderRuntimeOptions,
  type LiveTransport
} from './protocolMachine.js';
export const DEFAULT_LIVE_AWS_REGION = 'us-east-1';
export const DEFAULT_LIVE_AWS_NOVA_MODEL_ID = 'amazon.nova-2-5-sonic';
export const DEFAULT_LIVE_AWS_ROLE_SESSION_NAME = 'agent-please-live';
export const AWS_STS_ENDPOINT = 'https://sts.amazonaws.com/';
export const AWS_STS_SIGNING_REGION = 'us-east-1';

const AWS_PROVIDER: LiveProvider = 'amazon-nova-sonic';
const AWS_SIGV4_ALGORITHM = 'AWS4-HMAC-SHA256';
const AWS_ASSUME_ROLE_ACTION = 'AssumeRole';
const AWS_STS_API_VERSION = '2011-06-15';
const AWS_ASSUME_ROLE_DURATION_SECONDS = 900;

export interface AwsSigV4SigningInput {
  method: string;
  canonicalUri: string;
  canonicalQueryString?: string;
  headers: Record<string, string>;
  payload?: string | Uint8Array;
  region: string;
  service: string;
  secretAccessKey: string;
  amzDate: string;
}

export interface AwsSigV4SigningResult {
  signature: string;
  signedHeaders: string;
  canonicalHeaders: string;
  canonicalRequest: string;
  stringToSign: string;
  payloadHash: string;
  credentialScope: string;
}

export interface AwsAssumeRoleCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  expiresAt: string;
}

type AwsTransport = Extract<LiveTransport, { type: 'aws.websocket' }>;

type AwsOperation =
  | {
      type: 'session.create';
      environment: WorkerEnvironment;
      options: LiveProviderRuntimeOptions;
    }
  | { type: 'request.sign'; input: AwsSigV4SigningInput }
  | { type: 'amzDate.format'; value: number | Date }
  | { type: 'policy.build'; region: string; modelId: string }
  | {
      type: 'assumeRoleRequest.build';
      roleArn: string;
      roleSessionName: string;
      region: string;
      modelId: string;
    }
  | { type: 'xml.decodeEntities'; value: string }
  | { type: 'xml.extractElement'; xml: string; tagName: string }
  | { type: 'credentials.parse'; xml: string };

type AwsResult =
  | { type: 'transport'; transport: AwsTransport }
  | { type: 'signing'; result: AwsSigV4SigningResult }
  | { type: 'amzDate'; value: string }
  | { type: 'policy'; value: string }
  | { type: 'assumeRoleRequest'; value: string }
  | { type: 'xmlText'; value: string }
  | { type: 'xmlElement'; value: string | null }
  | { type: 'credentials'; credentials: AwsAssumeRoleCredentials };

type AwsContext = {
  operation: AwsOperation | null;
  result: AwsResult | null;
  failure: LiveProviderError | null;
};

export const awsMachine = setup({
  types: {
    context: {} as AwsContext,
    events: {} as AwsOperation
  },
  actors: {
    signRequest: fromPromise<
      AwsSigV4SigningResult,
      { input: AwsSigV4SigningInput }
    >(async ({ input: { input } }) => {
      const sha256 = async (value: string | Uint8Array): Promise<string> => {
        const bytes =
          typeof value === 'string'
            ? protocolTransition({
                type: 'encoding',
                operation: { type: 'utf8.encode', value }
              })
            : new Uint8Array(value);
        return protocolTransition({
          type: 'encoding',
          operation: {
            type: 'hex.encode',
            value: await crypto.subtle.digest('SHA-256', bytes)
          }
        });
      };
      const hmacSha256 = async (
        key: ArrayBuffer | Uint8Array,
        value: string
      ): Promise<ArrayBuffer> => {
        const keyBytes =
          key instanceof Uint8Array ? new Uint8Array(key) : new Uint8Array(key);
        const cryptoKey = await crypto.subtle.importKey(
          'raw',
          keyBytes,
          { name: 'HMAC', hash: 'SHA-256' },
          false,
          ['sign']
        );
        return crypto.subtle.sign(
          'HMAC',
          cryptoKey,
          protocolTransition({
            type: 'encoding',
            operation: { type: 'utf8.encode', value }
          })
        );
      };

      const canonicalUri = input.canonicalUri || '/';
      const canonicalQueryString = input.canonicalQueryString ?? '';
      const headerEntries = Object.entries(input.headers)
        .map(([name, value]) => [
          name.toLowerCase(),
          value.trim().replace(/\s+/g, ' ')
        ])
        .sort(([left], [right]) =>
          left < right ? -1 : left > right ? 1 : 0
        );
      const signedHeaders = headerEntries
        .map(([name]) => name)
        .join(';');
      const canonicalHeaders = headerEntries
        .map(([name, value]) => `${name}:${value}\n`)
        .join('');
      const payloadHash = await sha256(input.payload ?? '');
      const canonicalRequest =
        `${input.method.toUpperCase()}\n` +
        `${canonicalUri}\n` +
        `${canonicalQueryString}\n` +
        `${canonicalHeaders}\n` +
        `${signedHeaders}\n` +
        payloadHash;

      const dateStamp = input.amzDate.slice(0, 8);
      const credentialScope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
      const stringToSign =
        `${AWS_SIGV4_ALGORITHM}\n` +
        `${input.amzDate}\n` +
        `${credentialScope}\n` +
        (await sha256(canonicalRequest));

      const dateKey = await hmacSha256(
        protocolTransition({
          type: 'encoding',
          operation: {
            type: 'utf8.encode',
            value: `AWS4${input.secretAccessKey}`
          }
        }),
        dateStamp
      );
      const regionKey = await hmacSha256(dateKey, input.region);
      const serviceKey = await hmacSha256(regionKey, input.service);
      const signingKey = await hmacSha256(serviceKey, 'aws4_request');
      const signature = protocolTransition({
        type: 'encoding',
        operation: {
          type: 'hex.encode',
          value: await hmacSha256(signingKey, stringToSign)
        }
      });

      return {
        signature,
        signedHeaders,
        canonicalHeaders,
        canonicalRequest,
        stringToSign,
        payloadHash,
        credentialScope
      };
    }),
    createTransport: fromPromise<
      AwsTransport,
      {
        environment: WorkerEnvironment;
        options: LiveProviderRuntimeOptions;
      }
    >(async ({ input }) => {
      const environment = input.environment;
      const roleArn = environment.LIVE_AWS_ROLE_ARN?.trim();
      const accessKeyId = environment.LIVE_AWS_ACCESS_KEY_ID?.trim();
      const secretAccessKey = environment.LIVE_AWS_SECRET_ACCESS_KEY?.trim();
      const sessionToken = environment.LIVE_AWS_SESSION_TOKEN?.trim();
      if (!roleArn || !accessKeyId || !secretAccessKey) {
        throw new LiveProviderError({
          provider: AWS_PROVIDER,
          code: 'not_configured',
          message: 'AWS live-provider credentials are not configured.',
          retryable: false
        });
      }

      const region =
        typeof environment.LIVE_AWS_REGION === 'string' &&
        environment.LIVE_AWS_REGION.trim().length > 0
          ? environment.LIVE_AWS_REGION.trim()
          : DEFAULT_LIVE_AWS_REGION;
      const modelId =
        typeof environment.LIVE_AWS_NOVA_MODEL_ID === 'string' &&
        environment.LIVE_AWS_NOVA_MODEL_ID.trim().length > 0
          ? environment.LIVE_AWS_NOVA_MODEL_ID.trim()
          : DEFAULT_LIVE_AWS_NOVA_MODEL_ID;
      const roleSessionName =
        typeof environment.LIVE_AWS_ROLE_SESSION_NAME === 'string' &&
        environment.LIVE_AWS_ROLE_SESSION_NAME.trim().length > 0
          ? environment.LIVE_AWS_ROLE_SESSION_NAME.trim()
          : DEFAULT_LIVE_AWS_ROLE_SESSION_NAME;
      const systemInstructions = [
        environment.LIVE_SYSTEM_INSTRUCTIONS?.trim(),
        input.options.systemInstructions?.trim()
      ]
        .filter((value): value is string => Boolean(value))
        .join('\n\n');
      const amzDateValue =
        typeof input.options.now === 'function'
          ? input.options.now()
          : input.options.now ?? Date.now();
      const amzDate = formatAwsAmzDate(amzDateValue);
      const encodeFormComponent = (value: string): string =>
        encodeURIComponent(value).replace(/[!'()*]/g, (character) =>
          `%${character.charCodeAt(0).toString(16).toUpperCase()}`
        );
      const parameters: Record<string, string> = {
        Action: AWS_ASSUME_ROLE_ACTION,
        DurationSeconds: String(AWS_ASSUME_ROLE_DURATION_SECONDS),
        Policy: JSON.stringify({
          Version: '2012-10-17',
          Statement: [
            {
              Effect: 'Allow',
              Action: 'bedrock:InvokeModel',
              Resource: `arn:aws:bedrock:${region}::foundation-model/${modelId}`
            }
          ]
        }),
        RoleArn: roleArn,
        RoleSessionName: roleSessionName,
        Version: AWS_STS_API_VERSION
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
        'x-amz-date': amzDate,
        ...(sessionToken ? { 'x-amz-security-token': sessionToken } : {})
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
      const dateStamp = amzDate.slice(0, 8);
      const authorization =
        `${AWS_SIGV4_ALGORITHM} ` +
        `Credential=${accessKeyId}/${dateStamp}/${AWS_STS_SIGNING_REGION}/sts/aws4_request, ` +
        `SignedHeaders=${signing.signedHeaders}, ` +
        `Signature=${signing.signature}`;

      const fetchImpl =
        input.options.fetchImpl ?? globalThis.fetch.bind(globalThis);
      let response: Response;
      try {
        response = await fetchImpl(AWS_STS_ENDPOINT, {
          method: 'POST',
          headers: {
            ...headers,
            authorization
          },
          body: requestBody
        });
      } catch (error) {
        throw LiveProviderError.fromCause(
          AWS_PROVIDER,
          error,
          'network_error'
        );
      }

      const responseText = await response.text();
      if (!response.ok) {
        const awsCode = extractXmlElement(responseText, 'Code');
        const awsMessage = extractXmlElement(responseText, 'Message');
        const details = [awsCode, awsMessage].filter(Boolean).join(': ');
        throw LiveProviderError.fromHttpStatus(
          AWS_PROVIDER,
          response.status,
          `AWS STS AssumeRole failed with HTTP ${response.status}${
            details ? `: ${details}` : ''
          }.`,
          response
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
      const credentialSessionToken = extractXmlElement(
        responseText,
        'SessionToken'
      );
      const expiresAt = extractXmlElement(responseText, 'Expiration');
      if (
        !credentialAccessKeyId ||
        !credentialSecretAccessKey ||
        !credentialSessionToken ||
        !expiresAt
      ) {
        throw new LiveProviderError({
          provider: AWS_PROVIDER,
          code: 'invalid_response',
          message: 'AWS STS returned an incomplete AssumeRole response.',
          retryable: false
        });
      }

      return {
        type: 'aws.websocket',
        region,
        modelId,
        ...(systemInstructions ? { systemInstructions } : {}),
        credentials: {
          accessKeyId: credentialAccessKeyId,
          secretAccessKey: credentialSecretAccessKey,
          sessionToken: credentialSessionToken,
          expiresAt
        }
      };
    })
  },
  actions: {
    formatAmzDate: assign({
      result: ({ context }): AwsResult => {
        const operation = context.operation;
        if (operation?.type !== 'amzDate.format') {
          throw new Error('The AWS date operation is invalid.');
        }
        const date =
          typeof operation.value === 'number'
            ? new Date(operation.value)
            : operation.value;
        const iso = date.toISOString();
        return {
          type: 'amzDate',
          value:
            `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}` +
            `T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`
        };
      }
    }),
    buildPolicy: assign({
      result: ({ context }): AwsResult => {
        const operation = context.operation;
        if (operation?.type !== 'policy.build') {
          throw new Error('The AWS policy operation is invalid.');
        }
        return {
          type: 'policy',
          value: JSON.stringify({
            Version: '2012-10-17',
            Statement: [
              {
                Effect: 'Allow',
                Action: 'bedrock:InvokeModel',
                Resource: `arn:aws:bedrock:${operation.region}::foundation-model/${operation.modelId}`
              }
            ]
          })
        };
      }
    }),
    buildAssumeRoleRequest: assign({
      result: ({ context }): AwsResult => {
        const operation = context.operation;
        if (operation?.type !== 'assumeRoleRequest.build') {
          throw new Error('The AWS request-body operation is invalid.');
        }
        const encodeFormComponent = (value: string): string =>
          encodeURIComponent(value).replace(/[!'()*]/g, (character) =>
            `%${character.charCodeAt(0).toString(16).toUpperCase()}`
          );
        const parameters: Record<string, string> = {
          Action: AWS_ASSUME_ROLE_ACTION,
          DurationSeconds: String(AWS_ASSUME_ROLE_DURATION_SECONDS),
          Policy: JSON.stringify({
            Version: '2012-10-17',
            Statement: [
              {
                Effect: 'Allow',
                Action: 'bedrock:InvokeModel',
                Resource: `arn:aws:bedrock:${operation.region}::foundation-model/${operation.modelId}`
              }
            ]
          }),
          RoleArn: operation.roleArn,
          RoleSessionName: operation.roleSessionName,
          Version: AWS_STS_API_VERSION
        };
        return {
          type: 'assumeRoleRequest',
          value: Object.keys(parameters)
            .sort()
            .map(
              (name) =>
                `${encodeFormComponent(name)}=${encodeFormComponent(parameters[name])}`
            )
            .join('&')
        };
      }
    }),
    decodeXmlEntities: assign({
      result: ({ context }): AwsResult => {
        const operation = context.operation;
        if (operation?.type !== 'xml.decodeEntities') {
          throw new Error('The AWS XML operation is invalid.');
        }
        return {
          type: 'xmlText',
          value: operation.value.replace(
            /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
            (entity, code: string) => {
              const normalized = code.toLowerCase();
              if (normalized === 'amp') return '&';
              if (normalized === 'lt') return '<';
              if (normalized === 'gt') return '>';
              if (normalized === 'quot') return '"';
              if (normalized === 'apos') return "'";
              if (normalized.startsWith('#x')) {
                return String.fromCodePoint(
                  Number.parseInt(normalized.slice(2), 16)
                );
              }
              if (normalized.startsWith('#')) {
                return String.fromCodePoint(
                  Number.parseInt(normalized.slice(1), 10)
                );
              }
              return entity;
            }
          )
        };
      }
    }),
    extractXmlElement: assign({
      result: ({ context }): AwsResult => {
        const operation = context.operation;
        if (operation?.type !== 'xml.extractElement') {
          throw new Error('The AWS XML operation is invalid.');
        }
        const match = new RegExp(
          `<${operation.tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${operation.tagName}>`,
          'i'
        ).exec(operation.xml);
        if (!match) return { type: 'xmlElement', value: null };
        const content = match[1].trim();
        const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(content);
        const rawValue = cdata ? cdata[1] : content;
        return {
          type: 'xmlElement',
          value: rawValue.replace(
            /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
            (entity, code: string) => {
              const normalized = code.toLowerCase();
              if (normalized === 'amp') return '&';
              if (normalized === 'lt') return '<';
              if (normalized === 'gt') return '>';
              if (normalized === 'quot') return '"';
              if (normalized === 'apos') return "'";
              if (normalized.startsWith('#x')) {
                return String.fromCodePoint(
                  Number.parseInt(normalized.slice(2), 16)
                );
              }
              if (normalized.startsWith('#')) {
                return String.fromCodePoint(
                  Number.parseInt(normalized.slice(1), 10)
                );
              }
              return entity;
            }
          )
        };
      }
    }),
    parseCredentials: assign({
      result: ({ context }): AwsResult => {
        const operation = context.operation;
        if (operation?.type !== 'credentials.parse') {
          throw new Error('The AWS credentials operation is invalid.');
        }
        const accessKeyId = extractXmlElement(
          operation.xml,
          'AccessKeyId'
        );
        const secretAccessKey = extractXmlElement(
          operation.xml,
          'SecretAccessKey'
        );
        const sessionToken = extractXmlElement(
          operation.xml,
          'SessionToken'
        );
        const expiresAt = extractXmlElement(operation.xml, 'Expiration');
        if (
          !accessKeyId ||
          !secretAccessKey ||
          !sessionToken ||
          !expiresAt
        ) {
          throw new LiveProviderError({
            provider: AWS_PROVIDER,
            code: 'invalid_response',
            message: 'AWS STS returned an incomplete AssumeRole response.',
            retryable: false
          });
        }
        return {
          type: 'credentials',
          credentials: {
            accessKeyId,
            secretAccessKey,
            sessionToken,
            expiresAt
          }
        };
      }
    })
  }
}).createMachine({
  id: 'aws',
  context: {
    operation: null,
    result: null,
    failure: null
  },
  initial: 'ready',
  states: {
    ready: {
      on: {
        'amzDate.format': {
          target: 'formattingDate',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'policy.build': {
          target: 'buildingPolicy',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'assumeRoleRequest.build': {
          target: 'buildingRequest',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'xml.decodeEntities': {
          target: 'decodingXml',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'xml.extractElement': {
          target: 'extractingXml',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'credentials.parse': {
          target: 'parsingCredentials',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'request.sign': {
          target: 'signing',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'session.create': {
          target: 'creatingTransport',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        }
      }
    },
    formattingDate: {
      entry: { type: 'formatAmzDate' },
      always: 'succeeded'
    },
    buildingPolicy: {
      entry: { type: 'buildPolicy' },
      always: 'succeeded'
    },
    buildingRequest: {
      entry: { type: 'buildAssumeRoleRequest' },
      always: 'succeeded'
    },
    decodingXml: {
      entry: { type: 'decodeXmlEntities' },
      always: 'succeeded'
    },
    extractingXml: {
      entry: { type: 'extractXmlElement' },
      always: 'succeeded'
    },
    parsingCredentials: {
      entry: { type: 'parseCredentials' },
      always: 'succeeded'
    },
    signing: {
      invoke: {
        src: 'signRequest',
        input: ({ context }) => {
          const operation = context.operation;
          if (operation?.type !== 'request.sign') {
            throw new Error('The AWS signing operation is invalid.');
          }
          return { input: operation.input };
        },
        onDone: {
          target: 'succeeded',
          actions: assign({
            result: ({ event }) => ({
              type: 'signing',
              result: event.output
            })
          })
        },
        onError: {
          target: 'failed',
          actions: assign({
            failure: ({ event }) =>
              event.error instanceof LiveProviderError
                ? event.error
                : LiveProviderError.fromCause(
                    AWS_PROVIDER,
                    event.error,
                    'provider_unavailable'
                  )
          })
        }
      }
    },
    creatingTransport: {
      invoke: {
        src: 'createTransport',
        input: ({ context }) => {
          const operation = context.operation;
          if (operation?.type !== 'session.create') {
            throw new Error('The AWS session operation is invalid.');
          }
          return {
            environment: operation.environment,
            options: operation.options
          };
        },
        onDone: {
          target: 'succeeded',
          actions: assign({
            result: ({ event }) => ({
              type: 'transport',
              transport: event.output
            })
          })
        },
        onError: {
          target: 'failed',
          actions: assign({
            failure: ({ event }) =>
              event.error instanceof LiveProviderError
                ? event.error
                : LiveProviderError.fromCause(
                    AWS_PROVIDER,
                    event.error,
                    'provider_unavailable'
                  )
          })
        }
      }
    },
    succeeded: { type: 'final' },
    failed: { type: 'final' }
  }
});

const [awsInitialState] = initialTransition(awsMachine);

export function formatAwsAmzDate(value: number | Date): string {
  const [state] = transition(awsMachine, awsInitialState, {
    type: 'amzDate.format',
    value
  });
  const result = state.context.result;
  if (result?.type !== 'amzDate') {
    throw new Error('The AWS date operation returned an invalid result.');
  }
  return result.value;
}

export async function signAwsV4Request(
  input: AwsSigV4SigningInput
): Promise<AwsSigV4SigningResult> {
  const actor = createActor(awsMachine).start();
  actor.send({ type: 'request.sign', input });
  const snapshot = await waitFor(
    actor,
    (state) => state.status === 'done',
    { timeout: 30_000 }
  );
  actor.stop();
  if (snapshot.context.failure) throw snapshot.context.failure;
  const result = snapshot.context.result;
  if (result?.type !== 'signing') {
    throw new Error('The AWS signing operation returned an invalid result.');
  }
  return result.result;
}

export const signAwsRequest = signAwsV4Request;

export function buildBedrockInvokeModelPolicy(
  region: string,
  modelId: string
): string {
  const [state] = transition(awsMachine, awsInitialState, {
    type: 'policy.build',
    region,
    modelId
  });
  const result = state.context.result;
  if (result?.type !== 'policy') {
    throw new Error('The AWS policy operation returned an invalid result.');
  }
  return result.value;
}

export function buildAssumeRoleRequestBody(options: {
  roleArn: string;
  roleSessionName: string;
  region: string;
  modelId: string;
}): string {
  const [state] = transition(awsMachine, awsInitialState, {
    type: 'assumeRoleRequest.build',
    ...options
  });
  const result = state.context.result;
  if (result?.type !== 'assumeRoleRequest') {
    throw new Error('The AWS request-body operation returned an invalid result.');
  }
  return result.value;
}

export function decodeXmlEntities(value: string): string {
  const [state] = transition(awsMachine, awsInitialState, {
    type: 'xml.decodeEntities',
    value
  });
  const result = state.context.result;
  if (result?.type !== 'xmlText') {
    throw new Error('The AWS XML operation returned an invalid result.');
  }
  return result.value;
}

export function extractXmlElement(
  xml: string,
  tagName: string
): string | null {
  const [state] = transition(awsMachine, awsInitialState, {
    type: 'xml.extractElement',
    xml,
    tagName
  });
  const result = state.context.result;
  if (result?.type !== 'xmlElement') {
    throw new Error('The AWS XML operation returned an invalid result.');
  }
  return result.value;
}

export async function createAwsLiveTransport(
  environment: WorkerEnvironment,
  options: LiveProviderRuntimeOptions = {}
): Promise<AwsTransport> {
  const actor = createActor(awsMachine).start();
  actor.send({ type: 'session.create', environment, options });
  const snapshot = await waitFor(
    actor,
    (state) => state.status === 'done',
    { timeout: 30_000 }
  );
  actor.stop();
  if (snapshot.context.failure) throw snapshot.context.failure;
  const result = snapshot.context.result;
  if (result?.type !== 'transport') {
    throw new Error('The AWS session operation returned an invalid result.');
  }
  return result.transport;
}