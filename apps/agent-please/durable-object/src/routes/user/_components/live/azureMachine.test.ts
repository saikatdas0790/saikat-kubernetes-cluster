import { describe, expect, test } from 'vitest';
import type { WorkerEnvironment } from '../../../../lib/types.js';
import {
  closeSideband,
  createAzureLiveSession
} from './azureMachine.js';
import { createLiveProviderSession } from './providerSelectionMachine.js';
import { LiveProviderError } from './protocolMachine.js';
import type { LiveWebSocketConnectOptions } from './protocolMachine.js';

type SocketListener = (event: any) => void;

class FakeWebSocket {
  readonly url: string;
  readonly options?: LiveWebSocketConnectOptions;
  readonly sent: string[] = [];
  readonly listeners = new Map<string, SocketListener[]>();
  closed: { code?: number; reason?: string } | null = null;

  constructor(url: string, options?: LiveWebSocketConnectOptions) {
    this.url = url;
    this.options = options;
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
    this.emit('close', { code: code ?? 1000, reason: reason ?? '' });
  }

  addEventListener(type: string, listener: SocketListener): void {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

function createFakeWebSocketFactory(): {
  factory: (
    url: string,
    options?: LiveWebSocketConnectOptions
  ) => WebSocket;
  sockets: FakeWebSocket[];
} {
  const sockets: FakeWebSocket[] = [];
  return {
    sockets,
    factory(url, options) {
      const socket = new FakeWebSocket(url, options);
      sockets.push(socket);
      return socket as unknown as WebSocket;
    }
  };
}

function testEnvironment(
  overrides: Record<string, string | undefined> = {}
): WorkerEnvironment {
  return {
    CHALLENGE_COOKIE_SECRET:
      'test-only-challenge-cookie-secret-at-least-32-bytes',
    ...overrides
  } as unknown as WorkerEnvironment;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

const testUser = {
  id: 'user-1',
  name: 'ada@example.com',
  displayName: 'Ada Lovelace'
};

describe('Azure GPT Live sessions', () => {
  test('requires an SDP offer and marks the error retryable', async () => {
    const environment = testEnvironment({
      LIVE_AZURE_ENDPOINT: 'https://azure.example.com',
      LIVE_AZURE_API_KEY: 'azure-key'
    });

    const error = await createAzureLiveSession(
      environment,
      undefined
    ).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(LiveProviderError);
    expect((error as LiveProviderError).code).toBe('missing_sdp_offer');
    expect((error as LiveProviderError).retryable).toBe(true);
  });

  test('creates a WebRTC session, attaches the sideband, and closes it', async () => {
    const environment = testEnvironment({
      LIVE_AZURE_ENDPOINT: 'https://azure.example.com/',
      LIVE_AZURE_API_KEY: 'azure-key',
      LIVE_SYSTEM_INSTRUCTIONS: 'Be helpful.'
    });
    const { factory, sockets } = createFakeWebSocketFactory();
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const fetchImpl = async (
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> => {
      capturedUrl = String(input);
      capturedInit = init;
      return jsonResponse({
        id: 'session-123',
        transport: { sdp: 'answer-sdp' }
      });
    };

    const result = await createAzureLiveSession(
      environment,
      'offer-sdp',
      { fetchImpl, webSocketFactory: factory }
    );

    expect(capturedUrl).toBe(
      'https://azure.example.com/openai/v1/live/sessions'
    );
    const requestHeaders = capturedInit?.headers as Record<string, string>;
    expect(requestHeaders['api-key']).toBe('azure-key');
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      session: {
        model: 'gpt-live-1',
        delegation: { type: 'client' },
        audio: {
          output: {
            voice: 'gleam'
          }
        },
        instructions: 'Be helpful.'
      },
      transport: { type: 'webrtc', sdp: 'offer-sdp' }
    });

    expect(result.transport).toEqual({
      type: 'webrtc',
      sdpAnswer: 'answer-sdp'
    });
    expect(result.sidebandSessionId).toBe('session-123');
    expect(sockets.length).toBe(1);

    const sidebandUrl = new URL(sockets[0].url);
    expect(sidebandUrl.protocol).toBe('wss:');
    expect(sidebandUrl.pathname).toBe(
      '/openai/v1/live/sessions/session-123/attach'
    );
    expect(sidebandUrl.searchParams.get('api-key')).toBe('azure-key');
    expect(sockets[0].options?.headers).toMatchObject({
      'api-key': 'azure-key'
    });

    closeSideband('session-123');
    expect(sockets[0].closed).toEqual({
      code: 1000,
      reason: 'Session ended.'
    });
  });

  test('uses bearer auth and the configured deployment', async () => {
    const environment = testEnvironment({
      LIVE_AZURE_ENDPOINT: 'https://azure.example.com',
      LIVE_AZURE_ACCESS_TOKEN: 'azure-token',
      LIVE_AZURE_DEPLOYMENT: 'custom-live'
    });
    const { factory, sockets } = createFakeWebSocketFactory();
    let capturedInit: RequestInit | undefined;
    const fetchImpl = async (
      _input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> => {
      capturedInit = init;
      return jsonResponse({
        id: 'session-456',
        transport: { sdp: 'answer-sdp' }
      });
    };

    await createAzureLiveSession(environment, 'offer-sdp', {
      fetchImpl,
      webSocketFactory: factory
    });

    const requestHeaders = capturedInit?.headers as Record<string, string>;
    expect(requestHeaders.authorization).toBe('Bearer azure-token');
    expect(
      JSON.parse(String(capturedInit?.body)).session.model
    ).toBe('custom-live');
    const sidebandUrl = new URL(sockets[0].url);
    expect(sidebandUrl.searchParams.get('access_token')).toBe(
      'azure-token'
    );
    closeSideband();
  });

  test('returns the Azure transport and sideband session from the provider chain', async () => {
    const environment = testEnvironment({
      LIVE_PROVIDER_ORDER: 'azure-gpt-live',
      LIVE_AZURE_ENDPOINT: 'https://azure.example.com',
      LIVE_AZURE_API_KEY: 'azure-key'
    });
    const { factory, sockets } = createFakeWebSocketFactory();
    const fetchImpl = async (): Promise<Response> =>
      jsonResponse({
        id: 'session-789',
        transport: { sdp: 'answer-sdp' }
      });

    const session = await createLiveProviderSession(
      environment,
      testUser,
      { sdpOffer: 'offer-sdp', fetchImpl, webSocketFactory: factory }
    );

    expect(session).toEqual({
      provider: 'azure-gpt-live',
      transport: { type: 'webrtc', sdpAnswer: 'answer-sdp' },
      sidebandSessionId: 'session-789'
    });
    expect(sockets.length).toBe(1);
    closeSideband(session.sidebandSessionId);
    expect(sockets[0].closed).not.toBeNull();
  });

  test('falls through to the next provider when Azure lacks an SDP offer', async () => {
    const environment = testEnvironment({
      LIVE_PROVIDER_ORDER: 'azure-gpt-live,vertex-gemini',
      LIVE_AZURE_ENDPOINT: 'https://azure.example.com',
      LIVE_AZURE_API_KEY: 'azure-key',
      VERTEX_PROJECT_ID: 'project',
      VERTEX_ACCESS_TOKEN: 'vertex-token'
    });

    const session = await createLiveProviderSession(
      environment,
      testUser,
      {}
    );

    expect(session.provider).toBe('vertex-gemini');
    expect(session.transport.type).toBe('relay.websocket');
  });

  test('returns a typed error when every provider fails', async () => {
    const environment = testEnvironment({
      LIVE_PROVIDER_ORDER: 'azure-gpt-live',
      LIVE_AZURE_ENDPOINT: 'https://azure.example.com',
      LIVE_AZURE_API_KEY: 'azure-key'
    });

    const error = await createLiveProviderSession(
      environment,
      testUser,
      {}
    ).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(LiveProviderError);
    expect((error as LiveProviderError).provider).toBe('azure-gpt-live');
    expect((error as LiveProviderError).code).toBe('missing_sdp_offer');
    expect((error as LiveProviderError).retryable).toBe(true);
  });
});