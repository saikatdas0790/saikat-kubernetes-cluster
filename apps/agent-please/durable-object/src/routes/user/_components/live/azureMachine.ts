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
  type LiveProvider,
  type LiveProviderRuntimeOptions,
  type LiveTransport,
  type LiveWebSocketConnectOptions
} from './protocolMachine.js';
export const DEFAULT_LIVE_AZURE_DEPLOYMENT = 'gpt-live-1';

const AZURE_PROVIDER: LiveProvider = 'azure-gpt-live';

const azureSidebandSockets = new Map<string, WebSocket>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface AzureLiveSessionResult {
  transport: Extract<LiveTransport, { type: 'webrtc' }>;
  sidebandSessionId: string;
  cleanup: () => void;
}

type AzureOperation =
  | {
      type: 'session.create';
      environment: WorkerEnvironment;
      sdpOffer: string | undefined;
      options: LiveProviderRuntimeOptions;
    }
  | { type: 'sideband.close'; sessionId?: string };

type AzureResult =
  | { type: 'session'; session: AzureLiveSessionResult }
  | { type: 'sidebandClosed' };

type AzureContext = {
  operation: AzureOperation | null;
  result: AzureResult | null;
  failure: LiveProviderError | null;
};

export const azureMachine = setup({
  types: {
    context: {} as AzureContext,
    events: {} as AzureOperation
  },
  actors: {
    createSession: fromPromise<
      AzureLiveSessionResult,
      {
        environment: WorkerEnvironment;
        sdpOffer: string | undefined;
        options: LiveProviderRuntimeOptions;
      }
    >(async ({ input }) => {
      if (typeof input.sdpOffer !== 'string' || input.sdpOffer.length === 0) {
        throw new LiveProviderError({
          provider: AZURE_PROVIDER,
          code: 'missing_sdp_offer',
          message: 'Azure GPT Live requires a WebRTC SDP offer.',
          retryable: true
        });
      }

      const endpoint =
        typeof input.environment.LIVE_AZURE_ENDPOINT === 'string' &&
        input.environment.LIVE_AZURE_ENDPOINT.trim().length > 0
          ? input.environment.LIVE_AZURE_ENDPOINT.trim().replace(/\/+$/, '')
          : '';
      const apiKey =
        typeof input.environment.LIVE_AZURE_API_KEY === 'string' &&
        input.environment.LIVE_AZURE_API_KEY.trim().length > 0
          ? input.environment.LIVE_AZURE_API_KEY.trim()
          : undefined;
      const accessToken =
        typeof input.environment.LIVE_AZURE_ACCESS_TOKEN === 'string' &&
        input.environment.LIVE_AZURE_ACCESS_TOKEN.trim().length > 0
          ? input.environment.LIVE_AZURE_ACCESS_TOKEN.trim()
          : undefined;
      const authHeaders: Record<string, string> = apiKey
        ? { 'api-key': apiKey }
        : accessToken
          ? { authorization: `Bearer ${accessToken}` }
          : {};
      if (!endpoint || Object.keys(authHeaders).length === 0) {
        throw new LiveProviderError({
          provider: AZURE_PROVIDER,
          code: 'not_configured',
          message: 'Azure GPT Live is not configured.',
          retryable: false
        });
      }

      const deployment =
        typeof input.environment.LIVE_AZURE_DEPLOYMENT === 'string' &&
        input.environment.LIVE_AZURE_DEPLOYMENT.trim().length > 0
          ? input.environment.LIVE_AZURE_DEPLOYMENT.trim()
          : DEFAULT_LIVE_AZURE_DEPLOYMENT;
      const session: Record<string, unknown> = {
        model: deployment,
        delegation: { type: 'client' },
        audio: {
          output: {
            voice: 'gleam'
          }
        }
      };
      const instructions = [
        input.environment.LIVE_SYSTEM_INSTRUCTIONS?.trim(),
        input.options.systemInstructions?.trim()
      ]
        .filter((value): value is string => Boolean(value))
        .join('\n\n');
      if (instructions.length > 0) {
        session.instructions = instructions;
      }

      const fetchImpl =
        input.options.fetchImpl ?? globalThis.fetch.bind(globalThis);
      let response: Response;
      try {
        response = await fetchImpl(
          `${endpoint}/openai/v1/live/sessions`,
          {
            method: 'POST',
            headers: {
              accept: 'application/json',
              'content-type': 'application/json',
              ...authHeaders
            },
            body: JSON.stringify({
              session,
              transport: { type: 'webrtc', sdp: input.sdpOffer }
            })
          }
        );
      } catch (error) {
        throw LiveProviderError.fromCause(
          AZURE_PROVIDER,
          error,
          'network_error'
        );
      }

      const responseText = await response.text();
      if (!response.ok) {
        throw LiveProviderError.fromHttpStatus(
          AZURE_PROVIDER,
          response.status,
          `Azure live-session creation failed with HTTP ${response.status}: ${responseText}`,
          response
        );
      }

      let payload: unknown;
      try {
        payload = JSON.parse(responseText);
      } catch (error) {
        throw new LiveProviderError({
          provider: AZURE_PROVIDER,
          code: 'invalid_response',
          message: 'Azure live-session creation returned invalid JSON.',
          retryable: false,
          cause: error
        });
      }
      if (!isRecord(payload)) {
        throw new LiveProviderError({
          provider: AZURE_PROVIDER,
          code: 'invalid_response',
          message: 'Azure live-session creation returned an invalid payload.',
          retryable: false
        });
      }

      const transport = isRecord(payload.transport)
        ? payload.transport
        : null;
      const sdpAnswer = transport?.sdp;
      if (typeof sdpAnswer !== 'string' || sdpAnswer.length === 0) {
        throw new LiveProviderError({
          provider: AZURE_PROVIDER,
          code: 'invalid_response',
          message: 'Azure live-session response did not include an SDP answer.',
          retryable: false
        });
      }

      const nestedSession = isRecord(payload.session)
        ? payload.session
        : null;
      const sessionId =
        (typeof payload.id === 'string' && payload.id) ||
        (typeof payload.sessionId === 'string' && payload.sessionId) ||
        (typeof payload.session_id === 'string' && payload.session_id) ||
        (typeof nestedSession?.id === 'string' && nestedSession.id) ||
        '';
      if (!sessionId) {
        throw new LiveProviderError({
          provider: AZURE_PROVIDER,
          code: 'invalid_response',
          message: 'Azure live-session response did not include a session id.',
          retryable: false
        });
      }

      const attachUrl = new URL(
        `${endpoint}/openai/v1/live/sessions/${encodeURIComponent(sessionId)}/attach`
      );
      if (attachUrl.protocol === 'https:') attachUrl.protocol = 'wss:';
      if (attachUrl.protocol === 'http:') attachUrl.protocol = 'ws:';
      if (authHeaders['api-key']) {
        attachUrl.searchParams.set('api-key', authHeaders['api-key']);
      } else if (authHeaders.authorization) {
        attachUrl.searchParams.set(
          'access_token',
          authHeaders.authorization.replace(/^Bearer\s+/i, '')
        );
      }

      const factory =
        input.options.webSocketFactory ??
        ((url: string, socketOptions?: LiveWebSocketConnectOptions) =>
          socketOptions?.protocols?.length
            ? new WebSocket(url, socketOptions.protocols)
            : new WebSocket(url));
      const socket = factory(attachUrl.toString(), { headers: authHeaders });
      const previous = azureSidebandSockets.get(sessionId);
      if (previous) {
        try {
          previous.close(1000, 'Sideband replaced.');
        } catch {
          // * The previous socket may already be closed.
        }
      }
      azureSidebandSockets.set(sessionId, socket);

      const cleanup = (): void => {
        if (azureSidebandSockets.get(sessionId) !== socket) return;
        azureSidebandSockets.delete(sessionId);
        try {
          socket.close(1000, 'Session ended.');
        } catch {
          // * The socket may already be closed.
        }
      };
      socket.addEventListener?.('close', () => {
        if (azureSidebandSockets.get(sessionId) === socket) {
          azureSidebandSockets.delete(sessionId);
        }
      });

      return {
        transport: { type: 'webrtc', sdpAnswer },
        sidebandSessionId: sessionId,
        cleanup
      };
    })
  },
  actions: {
    closeSideband: assign({
      result: ({ context }): AzureResult => {
        const operation = context.operation;
        if (operation?.type !== 'sideband.close') {
          throw new Error('The Azure sideband operation is invalid.');
        }
        if (operation.sessionId === undefined) {
          const sockets = [...azureSidebandSockets.values()];
          azureSidebandSockets.clear();
          for (const socket of sockets) {
            try {
              socket.close(1000, 'Session ended.');
            } catch {
              // * The socket may already be closed.
            }
          }
        } else {
          const socket = azureSidebandSockets.get(operation.sessionId);
          if (socket) {
            azureSidebandSockets.delete(operation.sessionId);
            try {
              socket.close(1000, 'Session ended.');
            } catch {
              // * The socket may already be closed.
            }
          }
        }
        return { type: 'sidebandClosed' };
      }
    })
  }
}).createMachine({
  id: 'azure',
  context: {
    operation: null,
    result: null,
    failure: null
  },
  initial: 'ready',
  states: {
    ready: {
      on: {
        'session.create': {
          target: 'creatingSession',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        },
        'sideband.close': {
          target: 'closingSideband',
          actions: assign({
            operation: ({ event }) => event,
            result: () => null,
            failure: () => null
          })
        }
      }
    },
    creatingSession: {
      invoke: {
        src: 'createSession',
        input: ({ context }) => {
          const operation = context.operation;
          if (operation?.type !== 'session.create') {
            throw new Error('The Azure session operation is invalid.');
          }
          return {
            environment: operation.environment,
            sdpOffer: operation.sdpOffer,
            options: operation.options
          };
        },
        onDone: {
          target: 'succeeded',
          actions: assign({
            result: ({ event }) => ({
              type: 'session',
              session: event.output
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
                    AZURE_PROVIDER,
                    event.error,
                    'provider_unavailable'
                  )
          })
        }
      }
    },
    closingSideband: {
      entry: { type: 'closeSideband' },
      always: 'succeeded'
    },
    succeeded: { type: 'final' },
    failed: { type: 'final' }
  }
});

const [azureInitialState] = initialTransition(azureMachine);

export async function createAzureLiveSession(
  environment: WorkerEnvironment,
  sdpOffer: string | undefined,
  options: LiveProviderRuntimeOptions = {}
): Promise<AzureLiveSessionResult> {
  const actor = createActor(azureMachine).start();
  actor.send({
    type: 'session.create',
    environment,
    sdpOffer,
    options
  });
  const snapshot = await waitFor(
    actor,
    (state) => state.status === 'done',
    { timeout: 30_000 }
  );
  actor.stop();
  if (snapshot.context.failure) throw snapshot.context.failure;
  const result = snapshot.context.result;
  if (result?.type !== 'session') {
    throw new Error('The Azure session operation returned an invalid result.');
  }
  return result.session;
}

export function closeSideband(sessionId?: string): void {
  const [state] = transition(azureMachine, azureInitialState, {
    type: 'sideband.close',
    sessionId
  });
  const result = state.context.result;
  if (result?.type !== 'sidebandClosed') {
    throw new Error('The Azure sideband operation returned an invalid result.');
  }
}

export const createAzureLiveTransport = createAzureLiveSession;
export const createAzureSession = createAzureLiveSession;