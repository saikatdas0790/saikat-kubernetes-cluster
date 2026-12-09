import { describe, expect, test } from 'vitest';
import { createBrowserLiveConversationPorts } from './LiveConversationMachine.js';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

describe('live conversation transition port', () => {
  test('sends live.session.requested and parses the created session', async () => {
    let requestInput: RequestInfo | URL | undefined;
    let requestInit: RequestInit | undefined;
    const ports = createBrowserLiveConversationPorts({
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        requestInput = input;
        requestInit = init;
        return jsonResponse({
          type: 'live.session.created',
          payload: {
            sessionId: 'session-1',
            provider: 'vertex-gemini',
            transport: {
              type: 'relay.websocket',
              url: 'wss://relay.example.com'
            }
          }
        });
      }) as typeof fetch
    });

    const result = await ports.createLiveSession({
      userId: 'user id',
      request: {
        sdpOffer: 'v=0 offer',
        excludedProviders: ['amazon-nova-sonic']
      }
    });

    expect(requestInput).toBe('/user/user%20id/transition');
    expect(requestInit?.method).toBe('POST');
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      type: 'live.session.requested',
      payload: {
        sdpOffer: 'v=0 offer',
        excludedProviders: ['amazon-nova-sonic']
      }
    });
    expect(result).toEqual({
      kind: 'created',
      session: {
        sessionId: 'session-1',
        provider: 'vertex-gemini',
        transport: {
          type: 'relay.websocket',
          url: 'wss://relay.example.com'
        }
      }
    });
  });

  test('parses AWS and WebRTC transports', async () => {
    const awsPorts = createBrowserLiveConversationPorts({
      fetch: (async () =>
        jsonResponse({
          type: 'live.session.created',
          payload: {
            sessionId: 'session-2',
            provider: 'amazon-nova-sonic',
            transport: {
              type: 'aws.websocket',
              region: 'us-east-1',
              modelId: 'amazon.nova-2-5-sonic',
              systemInstructions: 'Be helpful.',
              credentials: {
                accessKeyId: 'access',
                secretAccessKey: 'secret',
                sessionToken: 'token',
                expiresAt: '2026-01-01T00:00:00.000Z'
              }
            }
          }
        })) as typeof fetch
    });
    const awsResult = await awsPorts.createLiveSession({
      userId: 'user-id',
      request: {}
    });
    expect(awsResult.kind).toBe('created');
    if (awsResult.kind === 'created') {
      expect(awsResult.session.transport).toMatchObject({
        type: 'aws.websocket',
        systemInstructions: 'Be helpful.'
      });
    }

    const webRtcPorts = createBrowserLiveConversationPorts({
      fetch: (async () =>
        jsonResponse({
          type: 'live.session.created',
          payload: {
            sessionId: 'session-3',
            provider: 'azure-gpt-live',
            transport: { type: 'webrtc', sdpAnswer: 'v=0 answer' }
          }
        })) as typeof fetch
    });
    const webRtcResult = await webRtcPorts.createLiveSession({
      userId: 'user-id',
      request: {}
    });
    expect(webRtcResult).toEqual({
      kind: 'created',
      session: {
        sessionId: 'session-3',
        provider: 'azure-gpt-live',
        transport: { type: 'webrtc', sdpAnswer: 'v=0 answer' }
      }
    });
  });

  test('surfaces live.session.failed errors verbatim', async () => {
    const ports = createBrowserLiveConversationPorts({
      fetch: (async () =>
        jsonResponse({
          type: 'live.session.failed',
          payload: {
            error: {
              code: 'rate_limited',
              message: 'The provider is at capacity.',
              retryable: true
            }
          }
        })) as typeof fetch
    });

    const result = await ports.createLiveSession({
      userId: 'user-id',
      request: {}
    });

    expect(result).toEqual({
      kind: 'failed',
      error: {
        code: 'rate_limited',
        message: 'The provider is at capacity.',
        retryable: true
      },
      provider: null
    });
  });

  test('preserves HTTP error status and response body', async () => {
    const ports = createBrowserLiveConversationPorts({
      fetch: (async () =>
        new Response('upstream unavailable', {
          status: 503,
          headers: { 'content-type': 'text/plain' }
        })) as typeof fetch
    });

    const result = await ports.createLiveSession({
      userId: 'user-id',
      request: {}
    });

    expect(result.kind).toBe('failed');
    if (result.kind === 'failed') {
      expect(result.error.retryable).toBe(true);
      expect(result.error.message).toContain('503');
      expect(result.error.message).toContain('upstream unavailable');
    }
  });

  test('maps network failures to retryable errors', async () => {
    const ports = createBrowserLiveConversationPorts({
      fetch: (async () => {
        throw new Error('connection refused');
      }) as typeof fetch
    });

    const result = await ports.createLiveSession({
      userId: 'user-id',
      request: {}
    });

    expect(result).toEqual({
      kind: 'failed',
      error: {
        code: 'network_error',
        message: 'connection refused',
        retryable: true
      },
      provider: null
    });
  });
});