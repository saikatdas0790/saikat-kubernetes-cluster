import {
  assign,
  createActor,
  fromCallback,
  fromPromise,
  initialTransition,
  setup,
  transition,
  waitFor
} from 'xstate';
import type { WorkerEnvironment } from '../../../../lib/types.js';
import type { PasskeyUser } from '../userMachine.js';
import {
  LiveProviderError,
  protocolTransition,
  type LiveProvider,
  type LiveProviderRuntimeOptions,
  type LiveTransport,
  type LiveWebSocketConnectOptions,
  type NormalizedClientMessage,
  type NormalizedServerMessage
} from './protocolMachine.js';
export const DEFAULT_VERTEX_LOCATION = 'eu';
export const DEFAULT_VERTEX_LIVE_MODEL = 'gemini-3.8-live';
export const DEFAULT_LIVE_RELAY_BASE_URL = 'wss://api.agentp.lease';
export const VERTEX_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';

const VERTEX_PROVIDER: LiveProvider = 'vertex-gemini';
const VERTEX_WEBSOCKET_PATH =
  '/ws/google.cloud.aiplatform.v1.LlmBidiService/BidiGenerateContent';
const VERTEX_CLOUD_PLATFORM_SCOPE =
  'https://www.googleapis.com/auth/cloud-platform';
const TOKEN_EXPIRY_SKEW_MILLISECONDS = 60_000;

interface VertexServiceAccount {
  clientEmail: string;
  privateKey: string;
}

interface VertexAccessTokenCacheEntry {
  cacheKey: string;
  accessToken: string;
  expiresAt: number;
}

let vertexAccessTokenCache: VertexAccessTokenCacheEntry | null = null;

export function clearVertexAccessTokenCache(): void {
  vertexAccessTokenCache = null;
}

export function vertexWebSocketEndpoint(location: string): string {
  const [state] = transition(vertexMachine, vertexInitialState, {
    type: 'endpoint.resolve',
    location
  });
  const result = state.context.result;
  if (result?.type !== 'endpoint') {
    throw new Error('The Vertex endpoint operation returned an invalid result.');
  }
  return result.endpoint;
}

export function vertexModelPath(
  projectId: string,
  location: string,
  model: string
): string {
  const [state] = transition(vertexMachine, vertexInitialState, {
    type: 'modelPath.resolve',
    projectId,
    location,
    model
  });
  const result = state.context.result;
  if (result?.type !== 'modelPath') {
    throw new Error('The Vertex model-path operation returned an invalid result.');
  }
  return result.modelPath;
}

export interface VertexSetupOptions {
  projectId: string;
  location: string;
  model: string;
  systemInstructions?: string;
}

export function buildVertexSetup(options: VertexSetupOptions): {
  setup: Record<string, unknown>;
} {
  const [state] = transition(vertexMachine, vertexInitialState, {
    type: 'setup.build',
    options
  });
  const result = state.context.result;
  if (result?.type !== 'setup') {
    throw new Error('The Vertex setup operation returned an invalid result.');
  }
  return { setup: result.setup };
}

export interface VertexRelaySession {
  transport: Extract<LiveTransport, { type: 'relay.websocket' }>;
  relayTicket: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type VertexOperation =
  | {
      type: 'session.create';
      environment: WorkerEnvironment;
      user: PasskeyUser;
    }
  | { type: 'endpoint.resolve'; location: string }
  | {
      type: 'modelPath.resolve';
      projectId: string;
      location: string;
      model: string;
    }
  | { type: 'setup.build'; options: VertexSetupOptions }
  | {
      type: 'token.get';
      environment: WorkerEnvironment;
      options: LiveProviderRuntimeOptions;
    }
  | { type: 'serverMessage.map'; value: unknown }
  | { type: 'clientMessage.map'; message: NormalizedClientMessage }
  | {
      type: 'relay.attach';
      environment: WorkerEnvironment;
      clientSocket: WebSocket;
      user: PasskeyUser;
      options: LiveProviderRuntimeOptions;
    };

type VertexResult =
  | { type: 'session'; session: VertexRelaySession }
  | { type: 'endpoint'; endpoint: string }
  | { type: 'modelPath'; modelPath: string }
  | { type: 'setup'; setup: Record<string, unknown> }
  | { type: 'token'; token: string; expiresAt: number }
  | { type: 'serverMessages'; messages: NormalizedServerMessage[] }
  | { type: 'clientMessage'; message: Record<string, unknown> | null };

type VertexEvent =
  | VertexOperation
  | { type: 'provider.opened' }
  | { type: 'provider.message'; text: string }
  | { type: 'provider.error'; error: unknown }
  | { type: 'provider.closed'; code: number; reason: string }
  | { type: 'client.message'; text: string }
  | { type: 'client.closed' }
  | { type: 'client.error' }
  | { type: 'relay.failed'; error: unknown }
  | { type: 'relay.ending'; code: number; reason: string };

type VertexContext = {
  operation: VertexOperation | null;
  result: VertexResult | null;
  failure: LiveProviderError | null;
  accessToken: string | null;
  providerSocket: WebSocket | null;
  assistantAudioSent: boolean;
  providerMessageText: string | null;
  providerMessages: NormalizedServerMessage[];
  builtSetup: Record<string, unknown> | null;
  closeCode: number;
  closeReason: string;
};

export const vertexMachine = setup({
  types: {
    context: {} as VertexContext,
    events: {} as VertexEvent
  },
  actors: {
    acquireAccessToken: fromPromise<
      { token: string; expiresAt: number },
      {
        environment: WorkerEnvironment;
        options: LiveProviderRuntimeOptions;
      }
    >(async ({ input }) => {
      const directTokenExpiresAt =
        (typeof input.options.now === 'function'
          ? input.options.now()
          : input.options.now ?? Date.now()) + 3600_000;
      const directToken = input.environment.VERTEX_ACCESS_TOKEN;
      if (typeof directToken === 'string' && directToken.trim().length > 0) {
        return {
          token: directToken.trim(),
          expiresAt: directTokenExpiresAt
        };
      }

      const serviceAccountJson =
        input.environment.VERTEX_SERVICE_ACCOUNT_JSON;
      if (
        typeof serviceAccountJson !== 'string' ||
        serviceAccountJson.trim().length === 0
      ) {
        throw new LiveProviderError({
          provider: VERTEX_PROVIDER,
          code: 'not_configured',
          message: 'Vertex service-account credentials are not configured.',
          retryable: false
        });
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(serviceAccountJson);
      } catch (error) {
        throw new LiveProviderError({
          provider: VERTEX_PROVIDER,
          code: 'authentication_failed',
          message: 'VERTEX_SERVICE_ACCOUNT_JSON is not valid JSON.',
          retryable: false,
          cause: error
        });
      }
      if (!isRecord(parsed)) {
        throw new LiveProviderError({
          provider: VERTEX_PROVIDER,
          code: 'authentication_failed',
          message: 'VERTEX_SERVICE_ACCOUNT_JSON must contain a JSON object.',
          retryable: false
        });
      }
      const clientEmail = parsed.client_email;
      const privateKey = parsed.private_key;
      if (
        typeof clientEmail !== 'string' ||
        clientEmail.length === 0 ||
        typeof privateKey !== 'string' ||
        privateKey.length === 0
      ) {
        throw new LiveProviderError({
          provider: VERTEX_PROVIDER,
          code: 'authentication_failed',
          message:
            'VERTEX_SERVICE_ACCOUNT_JSON is missing client_email or private_key.',
          retryable: false
        });
      }

      const cacheKey = `${clientEmail}\n${privateKey}`;
      const nowMilliseconds =
        typeof input.options.now === 'function'
          ? input.options.now()
          : input.options.now ?? Date.now();
      if (
        vertexAccessTokenCache?.cacheKey === cacheKey &&
        vertexAccessTokenCache.expiresAt >
          nowMilliseconds + TOKEN_EXPIRY_SKEW_MILLISECONDS
      ) {
        return {
          token: vertexAccessTokenCache.accessToken,
          expiresAt: vertexAccessTokenCache.expiresAt
        };
      }

      const issuedAt = Math.floor(nowMilliseconds / 1000);
      const header = protocolTransition({
        type: 'encoding',
        operation: {
          type: 'base64url.encode',
          value: JSON.stringify({ alg: 'RS256', typ: 'JWT' })
        }
      });
      const claims = protocolTransition({
        type: 'encoding',
        operation: {
          type: 'base64url.encode',
          value: JSON.stringify({
            iss: clientEmail,
            scope: VERTEX_CLOUD_PLATFORM_SCOPE,
            aud: VERTEX_OAUTH_TOKEN_URL,
            iat: issuedAt,
            exp: issuedAt + 3600
          })
        }
      });
      const signingInput = `${header}.${claims}`;
      const privateKeyBase64 = privateKey
        .replace(/-----BEGIN [^-]+-----/g, '')
        .replace(/-----END [^-]+-----/g, '')
        .replace(/\s+/g, '');
      const key = await crypto.subtle.importKey(
        'pkcs8',
        protocolTransition({
          type: 'encoding',
          operation: { type: 'base64.decode', value: privateKeyBase64 }
        }),
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['sign']
      );
      const signature = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        key,
        protocolTransition({
          type: 'encoding',
          operation: { type: 'utf8.encode', value: signingInput }
        })
      );
      const assertion = `${signingInput}.${protocolTransition({
        type: 'encoding',
        operation: {
          type: 'base64url.encode',
          value: new Uint8Array(signature)
        }
      })}`;

      const fetchImpl =
        input.options.fetchImpl ?? globalThis.fetch.bind(globalThis);
      let response: Response;
      try {
        response = await fetchImpl(VERTEX_OAUTH_TOKEN_URL, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded'
          },
          body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion
          }).toString()
        });
      } catch (error) {
        throw LiveProviderError.fromCause(
          VERTEX_PROVIDER,
          error,
          'network_error'
        );
      }

      const responseText = await response.text();
      if (!response.ok) {
        throw LiveProviderError.fromHttpStatus(
          VERTEX_PROVIDER,
          response.status,
          `Vertex access-token exchange failed with HTTP ${response.status}: ${responseText}`,
          response
        );
      }

      let tokenResponse: unknown;
      try {
        tokenResponse = JSON.parse(responseText);
      } catch (error) {
        throw new LiveProviderError({
          provider: VERTEX_PROVIDER,
          code: 'invalid_response',
          message: 'Vertex access-token exchange returned invalid JSON.',
          retryable: false,
          cause: error
        });
      }
      if (!isRecord(tokenResponse)) {
        throw new LiveProviderError({
          provider: VERTEX_PROVIDER,
          code: 'invalid_response',
          message: 'Vertex access-token exchange returned an invalid payload.',
          retryable: false
        });
      }

      const accessToken = tokenResponse.access_token;
      if (typeof accessToken !== 'string' || accessToken.length === 0) {
        throw new LiveProviderError({
          provider: VERTEX_PROVIDER,
          code: 'invalid_response',
          message:
            'Vertex access-token exchange did not return an access token.',
          retryable: false
        });
      }

      const expiresInValue = Number(tokenResponse.expires_in);
      const expiresInSeconds =
        Number.isFinite(expiresInValue) && expiresInValue > 0
          ? expiresInValue
          : 3600;
      const expiresAt = nowMilliseconds + expiresInSeconds * 1000;
      vertexAccessTokenCache = {
        cacheKey,
        accessToken,
        expiresAt
      };
      return { token: accessToken, expiresAt };
    }),
    createSocket: fromPromise<
      WebSocket,
      {
        environment: WorkerEnvironment;
        accessToken: string;
        options: LiveProviderRuntimeOptions;
      }
    >(async ({ input }) => {
      const location =
        typeof input.environment.VERTEX_LOCATION === 'string' &&
        input.environment.VERTEX_LOCATION.trim().length > 0
          ? input.environment.VERTEX_LOCATION.trim()
          : DEFAULT_VERTEX_LOCATION;
      const endpoint = new URL(
        location === 'eu'
          ? `wss://aiplatform.eu.rep.googleapis.com${VERTEX_WEBSOCKET_PATH}`
          : location === 'us'
            ? `wss://aiplatform.us.rep.googleapis.com${VERTEX_WEBSOCKET_PATH}`
            : `wss://${location}-aiplatform.googleapis.com${VERTEX_WEBSOCKET_PATH}`
      );
      endpoint.searchParams.set('access_token', input.accessToken);
      const factory =
        input.options.webSocketFactory ??
        ((url: string, socketOptions?: LiveWebSocketConnectOptions) =>
          socketOptions?.protocols?.length
            ? new WebSocket(url, socketOptions.protocols)
            : new WebSocket(url));
      return factory(endpoint.toString(), {
        headers: { authorization: `Bearer ${input.accessToken}` }
      });
    }),
    relayEvents: fromCallback<
      VertexEvent,
      { providerSocket: WebSocket; clientSocket: WebSocket }
    >(({ input, sendBack }) => {
      const readSocketData = async (data: unknown): Promise<string> => {
        if (typeof data === 'string') return data;
        if (data instanceof ArrayBuffer) {
          return protocolTransition({
            type: 'encoding',
            operation: { type: 'utf8.decode', value: data }
          });
        }
        if (ArrayBuffer.isView(data)) {
          return protocolTransition({
            type: 'encoding',
            operation: {
              type: 'utf8.decode',
              value: new Uint8Array(
                data.buffer,
                data.byteOffset,
                data.byteLength
              )
            }
          });
        }
        if (typeof Blob !== 'undefined' && data instanceof Blob) {
          return data.text();
        }
        return String(data);
      };
      const onProviderOpened = () => sendBack({ type: 'provider.opened' });
      const onProviderMessage = (event: MessageEvent) => {
        void readSocketData(event.data)
          .then((text) => sendBack({ type: 'provider.message', text }))
          .catch((error: unknown) =>
            sendBack({ type: 'provider.error', error })
          );
      };
      const onProviderError = (event: Event) => {
        sendBack({
          type: 'provider.error',
          error:
            (event as Event & { error?: unknown }).error ??
            new Error('Vertex WebSocket error.')
        });
      };
      const onProviderClosed = (event: CloseEvent) => {
        sendBack({
          type: 'provider.closed',
          code: event.code,
          reason: event.reason
        });
      };
      const onClientMessage = (event: MessageEvent) => {
        void readSocketData(event.data)
          .then((text) => sendBack({ type: 'client.message', text }))
          .catch(() => sendBack({ type: 'client.error' }));
      };
      const onClientClosed = () => sendBack({ type: 'client.closed' });
      const onClientError = () => sendBack({ type: 'client.error' });

      input.providerSocket.addEventListener('open', onProviderOpened);
      input.providerSocket.addEventListener('message', onProviderMessage);
      input.providerSocket.addEventListener('error', onProviderError);
      input.providerSocket.addEventListener('close', onProviderClosed);
      input.clientSocket.addEventListener('message', onClientMessage);
      input.clientSocket.addEventListener('close', onClientClosed);
      input.clientSocket.addEventListener('error', onClientError);

      return () => {
        input.providerSocket.removeEventListener('open', onProviderOpened);
        input.providerSocket.removeEventListener(
          'message',
          onProviderMessage
        );
        input.providerSocket.removeEventListener('error', onProviderError);
        input.providerSocket.removeEventListener(
          'close',
          onProviderClosed
        );
        input.clientSocket.removeEventListener('message', onClientMessage);
        input.clientSocket.removeEventListener('close', onClientClosed);
        input.clientSocket.removeEventListener('error', onClientError);
      };
    })
  },
  actions: {
    createSession: assign({
      result: ({ context }): VertexResult => {
        const operation = context.operation;
        if (operation?.type !== 'session.create') {
          throw new Error('The Vertex session operation is invalid.');
        }
        const configuredBaseUrl =
          typeof operation.environment.LIVE_RELAY_BASE_URL === 'string' &&
          operation.environment.LIVE_RELAY_BASE_URL.trim().length > 0
            ? operation.environment.LIVE_RELAY_BASE_URL.trim()
            : DEFAULT_LIVE_RELAY_BASE_URL;
        const relayTicket = crypto.randomUUID().replace(/-/g, '');
        return {
          type: 'session',
          session: {
            transport: {
              type: 'relay.websocket',
              url: `${configuredBaseUrl.replace(/\/+$/, '')}/user/${operation.user.id}/ws?ticket=${encodeURIComponent(relayTicket)}`
            },
            relayTicket
          }
        };
      }
    }),
    resolveEndpoint: assign({
      result: ({ context }): VertexResult => {
        const operation = context.operation;
        if (operation?.type !== 'endpoint.resolve') {
          throw new Error('The Vertex endpoint operation is invalid.');
        }
        const location = operation.location.trim() || DEFAULT_VERTEX_LOCATION;
        const endpoint =
          location === 'eu'
            ? `wss://aiplatform.eu.rep.googleapis.com${VERTEX_WEBSOCKET_PATH}`
            : location === 'us'
              ? `wss://aiplatform.us.rep.googleapis.com${VERTEX_WEBSOCKET_PATH}`
              : `wss://${location}-aiplatform.googleapis.com${VERTEX_WEBSOCKET_PATH}`;
        return { type: 'endpoint', endpoint };
      }
    }),
    resolveModelPath: assign({
      result: ({ context }): VertexResult => {
        const operation = context.operation;
        if (operation?.type !== 'modelPath.resolve') {
          throw new Error('The Vertex model-path operation is invalid.');
        }
        return {
          type: 'modelPath',
          modelPath: `projects/${operation.projectId}/locations/${operation.location}/publishers/google/models/${operation.model}`
        };
      }
    }),
    buildSetup: assign(({ context }) => {
      let options: VertexSetupOptions;
      if (context.operation?.type === 'setup.build') {
        options = context.operation.options;
      } else if (context.operation?.type === 'relay.attach') {
        const environment = context.operation.environment;
        options = {
          projectId:
            typeof environment.VERTEX_PROJECT_ID === 'string'
              ? environment.VERTEX_PROJECT_ID.trim()
              : '',
          location:
            typeof environment.VERTEX_LOCATION === 'string' &&
            environment.VERTEX_LOCATION.trim().length > 0
              ? environment.VERTEX_LOCATION.trim()
              : DEFAULT_VERTEX_LOCATION,
          model:
            typeof environment.VERTEX_LIVE_MODEL === 'string' &&
            environment.VERTEX_LIVE_MODEL.trim().length > 0
              ? environment.VERTEX_LIVE_MODEL.trim()
              : DEFAULT_VERTEX_LIVE_MODEL,
          systemInstructions: [
            environment.LIVE_SYSTEM_INSTRUCTIONS?.trim(),
            context.operation.type === 'relay.attach'
              ? context.operation.options.systemInstructions?.trim()
              : undefined
          ]
            .filter((value): value is string => Boolean(value))
            .join('\n\n')
        };
      } else {
        return {};
      }

      if (context.operation?.type === 'relay.attach' && !options.projectId) {
        return {
          builtSetup: null,
          failure: new LiveProviderError({
            provider: VERTEX_PROVIDER,
            code: 'not_configured',
            message: 'VERTEX_PROJECT_ID is not configured.',
            retryable: false
          })
        };
      }

      const setup: Record<string, unknown> = {
        model: `projects/${options.projectId}/locations/${options.location}/publishers/google/models/${options.model}`,
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: 'Kore'
              }
            },
            languageCode: 'en-US'
          }
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {}
      };
      if (
        typeof options.systemInstructions === 'string' &&
        options.systemInstructions.trim().length > 0
      ) {
        setup.systemInstruction = {
          parts: [{ text: options.systemInstructions }]
        };
      }
      return {
        builtSetup: setup,
        result:
          context.operation?.type === 'setup.build'
            ? { type: 'setup', setup }
            : context.result
      };
    }),
    mapServerMessages: assign(({ context }) => {
      const operation = context.operation;
      let value: unknown;
      if (operation?.type === 'serverMessage.map') {
        value = operation.value;
      } else if (operation?.type === 'relay.attach') {
        try {
          value = JSON.parse(context.providerMessageText ?? '');
        } catch (error) {
          return {
            providerMessages: [
              {
                type: 'error',
                error: {
                  code: 'provider_unavailable',
                  message:
                    error instanceof Error
                      ? error.message
                      : 'The Vertex message could not be processed.',
                  retryable: true
                }
              }
            ]
          };
        }
      } else {
        return {};
      }

      if (!isRecord(value)) {
        return operation?.type === 'serverMessage.map'
          ? { result: { type: 'serverMessages', messages: [] } }
          : { providerMessages: [] };
      }

      const messages: NormalizedServerMessage[] = [];
      const serverContent = value.serverContent ?? value.server_content;
      const content = isRecord(serverContent) ? serverContent : null;

      const inputTranscription = content
        ? content.inputTranscription ?? content.input_transcription
        : value.inputTranscription ?? value.input_transcription;
      if (
        isRecord(inputTranscription) &&
        typeof inputTranscription.text === 'string' &&
        inputTranscription.text.length > 0
      ) {
        messages.push({
          type: 'transcript',
          role: 'user',
          text: inputTranscription.text
        });
      }

      const outputTranscription = content
        ? content.outputTranscription ?? content.output_transcription
        : value.outputTranscription ?? value.output_transcription;
      if (
        isRecord(outputTranscription) &&
        typeof outputTranscription.text === 'string' &&
        outputTranscription.text.length > 0
      ) {
        messages.push({
          type: 'transcript',
          role: 'assistant',
          text: outputTranscription.text
        });
      }

      if (content) {
        const modelTurn = content.modelTurn ?? content.model_turn;
        if (isRecord(modelTurn) && Array.isArray(modelTurn.parts)) {
          for (const part of modelTurn.parts) {
            if (!isRecord(part)) continue;
            const inlineData = part.inlineData ?? part.inline_data;
            if (
              isRecord(inlineData) &&
              typeof inlineData.data === 'string' &&
              inlineData.data.length > 0
            ) {
              messages.push({ type: 'audio', audio: inlineData.data });
            }
          }
        }
      }

      const interrupted = content
        ? content.interrupted
        : value.interrupted;
      if (interrupted === true) {
        messages.push({ type: 'interrupted' });
      }

      const turnComplete = content
        ? content.turnComplete ?? content.turn_complete
        : value.turnComplete ?? value.turn_complete;
      if (turnComplete === true) {
        messages.push({ type: 'turn_complete' });
      }

      const toolCall = value.toolCall ?? value.tool_call;
      if (isRecord(toolCall)) {
        const functionCalls =
          toolCall.functionCalls ?? toolCall.function_calls;
        if (Array.isArray(functionCalls)) {
          for (const call of functionCalls) {
            if (!isRecord(call) || typeof call.name !== 'string') continue;
            const callId =
              typeof call.id === 'string'
                ? call.id
                : typeof call.callId === 'string'
                  ? call.callId
                  : '';
            messages.push({
              type: 'tool_call',
              name: call.name,
              arguments: call.args ?? call.arguments ?? {},
              callId
            });
          }
        }
      }

      if (isRecord(value.error)) {
        const error = value.error;
        messages.push({
          type: 'error',
          error: {
            code:
              typeof error.code === 'string' ? error.code : 'provider_error',
            message:
              typeof error.message === 'string'
                ? error.message
                : 'Vertex reported an error.',
            retryable:
              typeof error.retryable === 'boolean' ? error.retryable : true
          }
        });
      }

      if (operation?.type === 'serverMessage.map') {
        return {
          result: { type: 'serverMessages', messages }
        };
      }
      return {
        providerMessages: messages,
        assistantAudioSent:
          context.assistantAudioSent ||
          messages.some((message) => message.type === 'audio')
      };
    }),
    mapClientMessage: assign({
      result: ({ context }): VertexResult => {
        const operation = context.operation;
        if (operation?.type !== 'clientMessage.map') {
          throw new Error('The Vertex client-message operation is invalid.');
        }
        const message = operation.message;
        if (message.type === 'input_audio') {
          return {
            type: 'clientMessage',
            message: {
              realtimeInput: {
                audio: {
                  data: protocolTransition({
                    type: 'audio.convert',
                    audio: message.audio
                  }),
                  mimeType: 'audio/pcm;rate=16000'
                }
              }
            }
          };
        }
        if (message.type === 'input_text') {
          return {
            type: 'clientMessage',
            message: { realtimeInput: { text: message.text } }
          };
        }
        if (message.type === 'input_video') {
          return {
            type: 'clientMessage',
            message: {
              realtimeInput: {
                video: {
                  data: message.video,
                  mimeType: message.mimeType
                }
              }
            }
          };
        }
        if (message.type === 'interrupt' || message.type === 'end') {
          return {
            type: 'clientMessage',
            message: { clientContent: { turnComplete: true } }
          };
        }
        return { type: 'clientMessage', message: null };
      }
    }),
    sendBuiltSetup: ({ context }) => {
      if (!context.builtSetup) return;
      context.providerSocket?.send(
        JSON.stringify({ setup: context.builtSetup })
      );
    },
    forwardProviderMessages: ({ context }) => {
      const operation = context.operation;
      if (operation?.type !== 'relay.attach') return;
      for (const message of context.providerMessages) {
        try {
          operation.clientSocket.send(
            JSON.stringify(
              message.type === 'error'
                ? {
                    ...message,
                    error: {
                      ...message.error,
                      retryable: !context.assistantAudioSent
                    }
                  }
                : message
            )
          );
        } catch {
          // * The client may already have closed; provider teardown follows.
        }
      }
    },
    sendProviderError: ({ context, event }) => {
      if (event.type !== 'provider.error') return;
      const operation = context.operation;
      if (operation?.type !== 'relay.attach') return;
      const classified =
        event.error instanceof LiveProviderError
          ? event.error
          : LiveProviderError.fromCause(
              VERTEX_PROVIDER,
              event.error,
              'provider_unavailable'
            );
      try {
        operation.clientSocket.send(
          JSON.stringify({
            type: 'error',
            error: {
              code: classified.code,
              message: classified.message,
              retryable: !context.assistantAudioSent
            }
          })
        );
      } catch {
        // * The client may already have closed; provider teardown follows.
      }
    },
    handleProviderClosed: ({ context, event }) => {
      if (event.type !== 'provider.closed') return;
      const operation = context.operation;
      if (operation?.type !== 'relay.attach') return;
      const reason =
        event.reason.length > 0
          ? event.reason
          : event.code === 1000
            ? 'Vertex session closed.'
            : `Vertex connection closed with code ${event.code}.`;
      try {
        operation.clientSocket.send(
          JSON.stringify({ type: 'session_ended', reason })
        );
      } catch {
        // * The client may already have closed; provider teardown follows.
      }
    },
    handleClientMessage: ({ context, event, self }) => {
      if (event.type !== 'client.message') return;
      const operation = context.operation;
      if (operation?.type !== 'relay.attach') return;
      try {
        const message = protocolTransition({
          type: 'clientMessage.parse',
          value: JSON.parse(event.text)
        });
        if (!message) {
          try {
            operation.clientSocket.send(
              JSON.stringify({
                type: 'error',
                error: {
                  code: 'invalid_client_message',
                  message: 'The client sent an invalid live message.',
                  retryable: true
                }
              })
            );
          } catch {
            // * The client may already have closed; provider teardown follows.
          }
          return;
        }

        let providerMessage: Record<string, unknown> | null = null;
        if (message.type === 'input_audio') {
          providerMessage = {
            realtimeInput: {
              audio: {
                data: protocolTransition({
                  type: 'audio.convert',
                  audio: message.audio
                }),
                mimeType: 'audio/pcm;rate=16000'
              }
            }
          };
        } else if (message.type === 'input_text') {
          providerMessage = {
            realtimeInput: { text: message.text }
          };
        } else if (message.type === 'input_video') {
          providerMessage = {
            realtimeInput: {
              video: {
                data: message.video,
                mimeType: message.mimeType
              }
            }
          };
        } else if (
          message.type === 'interrupt' ||
          message.type === 'end'
        ) {
          providerMessage = {
            clientContent: { turnComplete: true }
          };
        }
        if (providerMessage) {
          context.providerSocket?.send(JSON.stringify(providerMessage));
        }
        if (message.type === 'end') {
          try {
            operation.clientSocket.send(
              JSON.stringify({
                type: 'session_ended',
                reason: 'client_end'
              })
            );
          } catch {
            // * The client may already have closed; provider teardown follows.
          }
          self.send({
            type: 'relay.ending',
            code: 1000,
            reason: 'Client ended the session.'
          });
        }
      } catch (error) {
        try {
          operation.clientSocket.send(
            JSON.stringify({
              type: 'error',
              error: {
                code: 'invalid_client_message',
                message:
                  error instanceof Error
                    ? error.message
                    : 'The client live message could not be processed.',
                retryable: true
              }
            })
          );
        } catch {
          // * The client may already have closed; provider teardown follows.
        }
      }
    },
    closeProvider: ({ context }) => {
      try {
        context.providerSocket?.close(
          context.closeCode,
          context.closeReason
        );
      } catch {
        // * The provider socket may already be closed.
      }
    }
  }
}).createMachine({
  id: 'vertex',
  context: {
    operation: null,
    result: null,
    failure: null,
    accessToken: null,
    providerSocket: null,
    assistantAudioSent: false,
    providerMessageText: null,
    providerMessages: [],
    builtSetup: null,
    closeCode: 1000,
    closeReason: 'Vertex relay closed.'
  },
  initial: 'ready',
  states: {
    ready: {
      on: {
        'session.create': {
          target: 'sessionCreating',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'endpoint.resolve': {
          target: 'endpointResolving',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'modelPath.resolve': {
          target: 'modelPathResolving',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'setup.build': {
          target: 'setupBuilding',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'token.get': {
          target: 'tokenResolving',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'serverMessage.map': {
          target: 'serverMapping',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'clientMessage.map': {
          target: 'clientMapping',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'relay.attach': {
          target: 'relayAuthenticating',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        }
      }
    },
    sessionCreating: {
      entry: { type: 'createSession' },
      always: 'succeeded'
    },
    endpointResolving: {
      entry: { type: 'resolveEndpoint' },
      always: 'succeeded'
    },
    modelPathResolving: {
      entry: { type: 'resolveModelPath' },
      always: 'succeeded'
    },
    setupBuilding: {
      entry: { type: 'buildSetup' },
      always: 'succeeded'
    },
    serverMapping: {
      entry: { type: 'mapServerMessages' },
      always: 'succeeded'
    },
    clientMapping: {
      entry: { type: 'mapClientMessage' },
      always: 'succeeded'
    },
    tokenResolving: {
      invoke: {
        src: 'acquireAccessToken',
        input: ({ context }) => {
          const operation = context.operation;
          if (operation?.type !== 'token.get') {
            throw new Error('The Vertex token operation is invalid.');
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
              type: 'token',
              token: event.output.token,
              expiresAt: event.output.expiresAt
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
                    VERTEX_PROVIDER,
                    event.error,
                    'provider_unavailable'
                  )
          })
        }
      }
    },
    relayAuthenticating: {
      invoke: {
        src: 'acquireAccessToken',
        input: ({ context }) => {
          const operation = context.operation;
          if (operation?.type !== 'relay.attach') {
            throw new Error('The Vertex relay operation is invalid.');
          }
          return {
            environment: operation.environment,
            options: operation.options
          };
        },
        onDone: {
          target: 'relayConnecting',
          actions: assign({
            accessToken: ({ event }) => event.output.token
          })
        },
        onError: {
          target: 'failed',
          actions: assign({
            failure: ({ event }) =>
              event.error instanceof LiveProviderError
                ? event.error
                : LiveProviderError.fromCause(
                    VERTEX_PROVIDER,
                    event.error,
                    'provider_unavailable'
                  )
          })
        }
      }
    },
    relayConnecting: {
      invoke: {
        src: 'createSocket',
        input: ({ context }) => {
          const operation = context.operation;
          if (operation?.type !== 'relay.attach') {
            throw new Error('The Vertex relay operation is invalid.');
          }
          return {
            environment: operation.environment,
            accessToken: context.accessToken ?? '',
            options: operation.options
          };
        },
        onDone: {
          target: 'relay',
          actions: assign({
            providerSocket: ({ event }) => event.output
          })
        },
        onError: {
          target: 'failed',
          actions: assign({
            failure: ({ event }) =>
              event.error instanceof LiveProviderError
                ? event.error
                : LiveProviderError.fromCause(
                    VERTEX_PROVIDER,
                    event.error,
                    'provider_unavailable'
                  )
          })
        }
      }
    },
    relay: {
      initial: 'opening',
      invoke: {
        src: 'relayEvents',
        input: ({ context }) => {
          const operation = context.operation;
          if (
            operation?.type !== 'relay.attach' ||
            !context.providerSocket
          ) {
            throw new Error('The Vertex relay socket is unavailable.');
          }
          return {
            providerSocket: context.providerSocket,
            clientSocket: operation.clientSocket
          };
        }
      },
      states: {
        opening: {
          on: {
            'provider.opened': {
              target: 'sendingSetup'
            },
            'provider.error': {
              target: '#vertex.failed',
              actions: assign({
                failure: ({ event }) =>
                  event.error instanceof LiveProviderError
                    ? event.error
                    : LiveProviderError.fromCause(
                        VERTEX_PROVIDER,
                        event.error,
                        'provider_unavailable'
                      )
              })
            },
            'provider.closed': {
              target: '#vertex.failed',
              actions: assign({
                failure: () =>
                  new LiveProviderError({
                    provider: VERTEX_PROVIDER,
                    code: 'provider_unavailable',
                    message:
                      'Vertex closed the connection before setup completed.',
                    retryable: true
                  })
              })
            },
            'client.closed': {
              target: 'ending',
              actions: assign({
                closeCode: () => 1000,
                closeReason: () => 'Client closed the connection.'
              })
            },
            'client.error': {
              target: 'ending',
              actions: assign({
                closeCode: () => 1011,
                closeReason: () => 'Client WebSocket error.'
              })
            }
          }
        },
        sendingSetup: {
          entry: [
            { type: 'buildSetup' },
            { type: 'sendBuiltSetup' }
          ],
          always: [
            {
              guard: ({ context }) => context.builtSetup !== null,
              target: 'open'
            },
            { target: '#vertex.failed' }
          ]
        },
        open: {
          tags: ['open'],
          on: {
            'provider.message': {
              target: 'mappingProviderMessage',
              actions: assign({
                providerMessageText: ({ event }) => event.text
              })
            },
            'provider.error': {
              actions: { type: 'sendProviderError' }
            },
            'provider.closed': {
              target: '#vertex.succeeded',
              actions: { type: 'handleProviderClosed' }
            },
            'client.message': {
              actions: { type: 'handleClientMessage' }
            },
            'client.closed': {
              target: 'ending',
              actions: assign({
                closeCode: () => 1000,
                closeReason: () => 'Client closed the connection.'
              })
            },
            'client.error': {
              target: 'ending',
              actions: assign({
                closeCode: () => 1011,
                closeReason: () => 'Client WebSocket error.'
              })
            },
            'relay.failed': {
              target: '#vertex.failed',
              actions: assign({
                failure: ({ event }) =>
                  event.error instanceof LiveProviderError
                    ? event.error
                    : LiveProviderError.fromCause(
                        VERTEX_PROVIDER,
                        event.error,
                        'provider_unavailable'
                      )
              })
            },
            'relay.ending': {
              target: 'ending',
              actions: assign({
                closeCode: ({ event }) => event.code,
                closeReason: ({ event }) => event.reason
              })
            }
          }
        },
        mappingProviderMessage: {
          entry: [
            { type: 'mapServerMessages' },
            { type: 'forwardProviderMessages' }
          ],
          always: 'open'
        },
        ending: {
          entry: { type: 'closeProvider' },
          always: '#vertex.succeeded'
        }
      }
    },
    succeeded: { type: 'final' },
    failed: { type: 'final' }
  }
});

const [vertexInitialState] = initialTransition(vertexMachine);

export function createVertexRelaySession(
  environment: WorkerEnvironment,
  user: PasskeyUser
): VertexRelaySession {
  const [state] = transition(vertexMachine, vertexInitialState, {
    type: 'session.create',
    environment,
    user
  });
  const result = state.context.result;
  if (result?.type !== 'session') {
    throw new Error('The Vertex session operation returned an invalid result.');
  }
  return result.session;
}

export async function getVertexAccessTokenGrant(
  environment: WorkerEnvironment,
  options: LiveProviderRuntimeOptions = {}
): Promise<{ accessToken: string; expiresAt: number }> {
  const actor = createActor(vertexMachine).start();
  actor.send({ type: 'token.get', environment, options });
  const snapshot = await waitFor(
    actor,
    (state) => state.status === 'done',
    { timeout: 30_000 }
  );
  actor.stop();
  if (snapshot.context.failure) throw snapshot.context.failure;
  const result = snapshot.context.result;
  if (result?.type !== 'token') {
    throw new Error('The Vertex token operation returned an invalid result.');
  }
  return { accessToken: result.token, expiresAt: result.expiresAt };
}

export async function getVertexAccessToken(
  environment: WorkerEnvironment,
  options: LiveProviderRuntimeOptions = {}
): Promise<string> {
  return (await getVertexAccessTokenGrant(environment, options)).accessToken;
}

export function mapVertexServerMessage(
  value: unknown
): NormalizedServerMessage[] {
  const [state] = transition(vertexMachine, vertexInitialState, {
    type: 'serverMessage.map',
    value
  });
  const result = state.context.result;
  if (result?.type !== 'serverMessages') {
    throw new Error('The Vertex server-message operation returned an invalid result.');
  }
  return result.messages;
}

export function mapClientMessageToVertex(
  message: NormalizedClientMessage
): Record<string, unknown> | null {
  const [state] = transition(vertexMachine, vertexInitialState, {
    type: 'clientMessage.map',
    message
  });
  const result = state.context.result;
  if (result?.type !== 'clientMessage') {
    throw new Error('The Vertex client-message operation returned an invalid result.');
  }
  return result.message;
}

export async function attachVertexRelay(
  environment: WorkerEnvironment,
  clientSocket: WebSocket,
  user: PasskeyUser,
  options: LiveProviderRuntimeOptions = {}
): Promise<void> {
  void user;
  const actor = createActor(vertexMachine).start();
  actor.send({
    type: 'relay.attach',
    environment,
    clientSocket,
    user,
    options
  });
  const snapshot = await waitFor(
    actor,
    (state) => state.hasTag('open') || state.status === 'done',
    { timeout: 30_000 }
  );
  if (snapshot.status === 'done') {
    actor.stop();
    throw (
      snapshot.context.failure ??
      new LiveProviderError({
        provider: VERTEX_PROVIDER,
        code: 'provider_unavailable',
        message: 'Vertex closed the connection before setup completed.',
        retryable: true
      })
    );
  }
}

export const VERTEX_DEFAULT_LOCATION = DEFAULT_VERTEX_LOCATION;
export const VERTEX_DEFAULT_MODEL = DEFAULT_VERTEX_LIVE_MODEL;
export const vertexWebSocketUrl = vertexWebSocketEndpoint;
export const vertexEndpointForLocation = vertexWebSocketEndpoint;
export const createVertexSetup = buildVertexSetup;