import { describe, expect, test } from 'vitest';
import type { WorkerEnvironment } from '../../../../lib/types.js';
import { createLiveProviderSession } from './providerSelectionMachine.js';
import { protocolTransition } from './protocolMachine.js';
import {
  attachVertexRelay,
  buildVertexSetup,
  clearVertexAccessTokenCache,
  getVertexAccessToken,
  mapClientMessageToVertex,
  mapVertexServerMessage,
  vertexModelPath,
  vertexWebSocketEndpoint
} from './vertexMachine.js';
import type { LiveWebSocketConnectOptions } from './protocolMachine.js';

function encodePcm16(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < samples.length; index += 1) {
    view.setInt16(index * 2, samples[index], true);
  }
  return protocolTransition({
    type: 'encoding',
    operation: { type: 'base64.encode', value: bytes }
  });
}

function decodePcm16(value: string): Int16Array {
  const bytes = protocolTransition({
    type: 'encoding',
    operation: { type: 'base64.decode', value }
  });
  const view = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength
  );
  const samples = new Int16Array(bytes.length / 2);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = view.getInt16(index * 2, true);
  }
  return samples;
}

function convertVertexAudio(
  audio: string,
  inputSampleRate = 24_000
): string {
  return protocolTransition({
    type: 'audio.convert',
    audio,
    inputSampleRate
  });
}

describe('Vertex PCM16 audio conversion', () => {
  test('round-trips little-endian PCM16 samples through base64', () => {
    const samples = new Int16Array([-32768, -1, 0, 1, 32767]);
    const converted = convertVertexAudio(encodePcm16(samples), 16_000);
    expect(Array.from(decodePcm16(converted))).toEqual(Array.from(samples));
  });

  test('rejects PCM16 payloads with an odd byte count', () => {
    expect(() => convertVertexAudio(btoa('a'))).toThrow(
      'even number of bytes'
    );
  });

  test('resamples 24 kHz audio to 16 kHz with linear interpolation', () => {
    const output = decodePcm16(
      convertVertexAudio(encodePcm16(new Int16Array(24).fill(1000)))
    );
    expect(output.length).toBe(16);
    expect(new Set(output)).toEqual(new Set([1000]));
  });

  test('resamples a full second of 24 kHz base64 audio to 16 kHz', () => {
    const output = decodePcm16(
      convertVertexAudio(encodePcm16(new Int16Array(24_000).fill(500)))
    );
    expect(output.length).toBe(16_000);
    expect(new Set(output)).toEqual(new Set([500]));
  });

  test('copies samples when the rates already match', () => {
    const input = new Int16Array([1, 2, 3]);
    const output = decodePcm16(convertVertexAudio(encodePcm16(input), 16_000));
    expect(Array.from(output)).toEqual(Array.from(input));
  });

  test('returns an empty buffer for empty input', () => {
    expect(convertVertexAudio('')).toBe('');
  });

  test('rejects invalid sample rates', () => {
    expect(() => convertVertexAudio(encodePcm16(new Int16Array([1])), 0)).toThrow(
      RangeError
    );
    expect(() =>
      convertVertexAudio(encodePcm16(new Int16Array([1])), Number.NaN)
    ).toThrow(RangeError);
  });
});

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

  open(): void {
    this.emit('open', {});
  }

  message(data: unknown): void {
    this.emit('message', { data });
  }

  json(value: unknown): void {
    this.message(JSON.stringify(value));
  }

  sentJson(): unknown[] {
    return this.sent.map((value) => JSON.parse(value));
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

async function flushAsync(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const testUser = {
  id: 'user-1',
  name: 'ada@example.com',
  displayName: 'Ada Lovelace'
};

function pemFromPkcs8(der: ArrayBuffer): string {
  const base64 = protocolTransition({
    type: 'encoding',
    operation: {
      type: 'base64.encode',
      value: new Uint8Array(der)
    }
  });
  const lines = base64.match(/.{1,64}/g)?.join('\n') ?? base64;
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----\n`;
}

function decodeBase64UrlBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(
    base64.length + ((4 - (base64.length % 4)) % 4),
    '='
  );
  return Uint8Array.from(atob(padded), (character) =>
    character.charCodeAt(0)
  );
}

function decodeBase64UrlJson(value: string): Record<string, unknown> {
  return JSON.parse(
    new TextDecoder().decode(decodeBase64UrlBytes(value))
  );
}

describe('Vertex endpoints and setup', () => {
  test('maps the EU and US rep endpoints', () => {
    expect(vertexWebSocketEndpoint('eu')).toBe(
      'wss://aiplatform.eu.rep.googleapis.com/ws/google.cloud.aiplatform.v1.LlmBidiService/BidiGenerateContent'
    );
    expect(vertexWebSocketEndpoint('us')).toBe(
      'wss://aiplatform.us.rep.googleapis.com/ws/google.cloud.aiplatform.v1.LlmBidiService/BidiGenerateContent'
    );
  });

  test('maps other locations to the regional endpoint', () => {
    expect(vertexWebSocketEndpoint('europe-west4')).toBe(
      'wss://europe-west4-aiplatform.googleapis.com/ws/google.cloud.aiplatform.v1.LlmBidiService/BidiGenerateContent'
    );
  });

  test('builds the model path and setup with transcription enabled', () => {
    expect(
      vertexModelPath('project', 'eu', 'gemini-3.8-live')
    ).toBe(
      'projects/project/locations/eu/publishers/google/models/gemini-3.8-live'
    );

    const { setup } = buildVertexSetup({
      projectId: 'project',
      location: 'eu',
      model: 'gemini-3.8-live',
      systemInstructions: 'Be helpful.'
    });
    expect(setup.model).toBe(
      'projects/project/locations/eu/publishers/google/models/gemini-3.8-live'
    );
    expect(setup.generationConfig).toEqual({
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: 'Kore'
          }
        },
        languageCode: 'en-US'
      }
    });
    expect(setup.systemInstruction).toEqual({
      parts: [{ text: 'Be helpful.' }]
    });
    expect(setup.inputAudioTranscription).toEqual({});
    expect(setup.outputAudioTranscription).toEqual({});
  });

  test('omits system instructions when none are configured', () => {
    const { setup } = buildVertexSetup({
      projectId: 'project',
      location: 'us',
      model: 'gemini-3.8-live'
    });
    expect('systemInstruction' in setup).toBe(false);
  });
});

describe('Vertex relay session creation', () => {
  test('returns a relay URL and URL-safe ticket without opening a socket', async () => {
    const environment = testEnvironment({
      VERTEX_PROJECT_ID: 'project',
      VERTEX_ACCESS_TOKEN: 'token',
      LIVE_RELAY_BASE_URL: 'wss://relay.example.com/'
    });

    const session = await createLiveProviderSession(
      environment,
      testUser,
      {}
    );

    expect(session.provider).toBe('vertex-gemini');
    expect(session.transport.type).toBe('relay.websocket');
    if (session.transport.type !== 'relay.websocket') return;
    expect(session.relayTicket).toMatch(/^[0-9a-f]{32}$/);
    expect(session.transport.url).toBe(
      `wss://relay.example.com/user/user-1/ws?ticket=${session.relayTicket}`
    );
  });

  test('uses the default relay base URL', async () => {
    const environment = testEnvironment({
      VERTEX_PROJECT_ID: 'project',
      VERTEX_ACCESS_TOKEN: 'token'
    });
    const session = await createLiveProviderSession(
      environment,
      testUser,
      {}
    );
    if (session.transport.type !== 'relay.websocket') {
      throw new Error('Expected a relay transport.');
    }
    expect(session.transport.url.startsWith(
      'wss://api.agentp.lease/user/user-1/ws?ticket='
    )).toBe(true);
  });
});

describe('Vertex service-account auth', () => {
  test('signs an RS256 JWT and caches the exchanged token', async () => {
    clearVertexAccessTokenCache();
    const keyPair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256'
      },
      true,
      ['sign', 'verify']
    );
    const privateKey = pemFromPkcs8(
      await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)
    );
    const environment = testEnvironment({
      VERTEX_PROJECT_ID: 'project',
      VERTEX_SERVICE_ACCOUNT_JSON: JSON.stringify({
        client_email: 'agent@example.iam.gserviceaccount.com',
        private_key: privateKey
      })
    });

    const assertions: string[] = [];
    let tokenCalls = 0;
    const fetchImpl = async (
      _input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> => {
      tokenCalls += 1;
      assertions.push(String(init?.body));
      return jsonResponse({
        access_token: `token-${tokenCalls}`,
        expires_in: 3600
      });
    };

    const first = await getVertexAccessToken(environment, {
      fetchImpl,
      now: 1_000_000
    });
    const second = await getVertexAccessToken(environment, {
      fetchImpl,
      now: 1_000_000
    });
    expect(first).toBe('token-1');
    expect(second).toBe('token-1');
    expect(tokenCalls).toBe(1);

    const third = await getVertexAccessToken(environment, {
      fetchImpl,
      now: 1_000_000 + 3_550_000
    });
    expect(third).toBe('token-2');
    expect(tokenCalls).toBe(2);

    const assertion = new URLSearchParams(assertions[0]).get('assertion');
    expect(assertion).toBeTruthy();
    const [encodedHeader, encodedClaims, encodedSignature] =
      assertion!.split('.');
    expect(decodeBase64UrlJson(encodedHeader)).toEqual({
      alg: 'RS256',
      typ: 'JWT'
    });
    expect(decodeBase64UrlJson(encodedClaims)).toMatchObject({
      iss: 'agent@example.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      aud: 'https://oauth2.googleapis.com/token',
      iat: 1000,
      exp: 4600
    });
    expect(encodedSignature.length).toBeGreaterThan(0);
    const signatureValid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      keyPair.publicKey,
      decodeBase64UrlBytes(encodedSignature),
      new TextEncoder().encode(`${encodedHeader}.${encodedClaims}`)
    );
    expect(signatureValid).toBe(true);
  });

  test('prefers the local access-token shortcut', async () => {
    const environment = testEnvironment({
      VERTEX_PROJECT_ID: 'project',
      VERTEX_ACCESS_TOKEN: 'local-token',
      VERTEX_SERVICE_ACCOUNT_JSON: '{not-json'
    });
    await expect(
      getVertexAccessToken(environment, {
        fetchImpl: async () => {
          throw new Error('fetch should not be called');
        }
      })
    ).resolves.toBe('local-token');
  });
});

describe('Vertex protocol mapping', () => {
  test('maps server content to normalized client events', () => {
    expect(
      mapVertexServerMessage({
        serverContent: {
          inputTranscription: { text: 'user words' },
          outputTranscription: { text: 'assistant words' },
          modelTurn: {
            parts: [
              { inlineData: { mimeType: 'audio/pcm', data: 'audio-data' } }
            ]
          },
          interrupted: true,
          turnComplete: true
        }
      })
    ).toEqual([
      { type: 'transcript', role: 'user', text: 'user words' },
      {
        type: 'transcript',
        role: 'assistant',
        text: 'assistant words'
      },
      { type: 'audio', audio: 'audio-data' },
      { type: 'interrupted' },
      { type: 'turn_complete' }
    ]);
  });

  test('maps top-level transcription and completion fields', () => {
    expect(
      mapVertexServerMessage({
        inputTranscription: { text: 'user words' },
        outputTranscription: { text: 'assistant words' },
        turnComplete: true
      })
    ).toEqual([
      { type: 'transcript', role: 'user', text: 'user words' },
      {
        type: 'transcript',
        role: 'assistant',
        text: 'assistant words'
      },
      { type: 'turn_complete' }
    ]);
  });

  test('maps tool calls', () => {
    expect(
      mapVertexServerMessage({
        toolCall: {
          functionCalls: [
            {
              id: 'call-1',
              name: 'lookup',
              args: { query: 'weather' }
            }
          ]
        }
      })
    ).toEqual([
      {
        type: 'tool_call',
        name: 'lookup',
        arguments: { query: 'weather' },
        callId: 'call-1'
      }
    ]);
  });

  test('maps input audio, text, interrupt, and end messages', () => {
    const audio = mapClientMessageToVertex({
      type: 'input_audio',
      audio: protocolTransition({
        type: 'encoding',
        operation: {
          type: 'base64.encode',
          value: new Uint8Array(48)
        }
      })
    });
    expect(audio).toMatchObject({
      realtimeInput: {
        audio: { mimeType: 'audio/pcm;rate=16000' }
      }
    });
    expect(mapClientMessageToVertex({ type: 'input_text', text: 'hi' })).toEqual(
      { realtimeInput: { text: 'hi' } }
    );
    expect(
      mapClientMessageToVertex({
        type: 'input_video',
        video: 'jpeg-data',
        mimeType: 'image/jpeg'
      })
    ).toEqual({
      realtimeInput: {
        video: { data: 'jpeg-data', mimeType: 'image/jpeg' }
      }
    });
    expect(mapClientMessageToVertex({ type: 'interrupt' })).toEqual({
      clientContent: { turnComplete: true }
    });
    expect(mapClientMessageToVertex({ type: 'end' })).toEqual({
      clientContent: { turnComplete: true }
    });
  });

  test('parses bounded video frames and rejects unsupported payloads', () => {
    expect(
      protocolTransition({
        type: 'clientMessage.parse',
        value: {
          type: 'input_video',
          video: 'jpeg-data',
          mimeType: 'image/jpeg'
        }
      })
    ).toEqual({
      type: 'input_video',
      video: 'jpeg-data',
      mimeType: 'image/jpeg'
    });
    expect(
      protocolTransition({
        type: 'clientMessage.parse',
        value: {
          type: 'input_video',
          video: 'x'.repeat(4_000_001),
          mimeType: 'image/jpeg'
        }
      })
    ).toBeNull();
    expect(
      protocolTransition({
        type: 'clientMessage.parse',
        value: {
          type: 'input_video',
          video: 'gif-data',
          mimeType: 'image/gif'
        }
      })
    ).toBeNull();
  });
});

describe('attachVertexRelay', () => {
  test('opens Vertex, sends setup, and relays both directions', async () => {
    const environment = testEnvironment({
      VERTEX_PROJECT_ID: 'project',
      VERTEX_ACCESS_TOKEN: 'vertex-token',
      VERTEX_LOCATION: 'us',
      LIVE_SYSTEM_INSTRUCTIONS: 'Be helpful.'
    });
    const { factory, sockets } = createFakeWebSocketFactory();
    const client = new FakeWebSocket('client');

    const attaching = attachVertexRelay(
      environment,
      client as unknown as WebSocket,
      testUser,
      { webSocketFactory: factory }
    );
    await flushAsync();

    expect(sockets.length).toBe(1);
    const provider = sockets[0];
    const providerUrl = new URL(provider.url);
    expect(providerUrl.origin).toBe(
      'wss://aiplatform.us.rep.googleapis.com'
    );
    expect(providerUrl.searchParams.get('access_token')).toBe(
      'vertex-token'
    );

    provider.open();
    await attaching;

    const setup = JSON.parse(provider.sent[0]);
    expect(setup.setup.model).toBe(
      'projects/project/locations/us/publishers/google/models/gemini-3.8-live'
    );
    expect(setup.setup.systemInstruction).toEqual({
      parts: [{ text: 'Be helpful.' }]
    });

    provider.json({
      serverContent: {
        inputTranscription: { text: 'user words' },
        outputTranscription: { text: 'assistant words' },
        modelTurn: {
          parts: [
            { inlineData: { mimeType: 'audio/pcm', data: 'audio-data' } }
          ]
        },
        interrupted: true,
        turnComplete: true
      }
    });
    await flushAsync();
    expect(client.sentJson()).toEqual([
      { type: 'transcript', role: 'user', text: 'user words' },
      {
        type: 'transcript',
        role: 'assistant',
        text: 'assistant words'
      },
      { type: 'audio', audio: 'audio-data' },
      { type: 'interrupted' },
      { type: 'turn_complete' }
    ]);

    client.json({
      type: 'input_audio',
      audio: protocolTransition({
        type: 'encoding',
        operation: {
          type: 'base64.encode',
          value: new Uint8Array(48)
        }
      })
    });
    await flushAsync();
    const audioMessage = JSON.parse(provider.sent[1]);
    expect(audioMessage.realtimeInput.audio.mimeType).toBe(
      'audio/pcm;rate=16000'
    );

    client.json({ type: 'input_text', text: 'hello' });
    await flushAsync();
    expect(JSON.parse(provider.sent[2])).toEqual({
      realtimeInput: { text: 'hello' }
    });

    client.json({
      type: 'input_video',
      video: 'jpeg-data',
      mimeType: 'image/jpeg'
    });
    await flushAsync();
    expect(JSON.parse(provider.sent[3])).toEqual({
      realtimeInput: {
        video: { data: 'jpeg-data', mimeType: 'image/jpeg' }
      }
    });

    client.json({ type: 'interrupt' });
    await flushAsync();
    expect(JSON.parse(provider.sent[4])).toEqual({
      clientContent: { turnComplete: true }
    });
  });

  test('keeps provider errors retryable until assistant audio is sent', async () => {
    const environment = testEnvironment({
      VERTEX_PROJECT_ID: 'project',
      VERTEX_ACCESS_TOKEN: 'vertex-token'
    });
    const { factory, sockets } = createFakeWebSocketFactory();
    const client = new FakeWebSocket('client');
    const attaching = attachVertexRelay(
      environment,
      client as unknown as WebSocket,
      testUser,
      { webSocketFactory: factory }
    );
    await flushAsync();
    const provider = sockets[0];
    provider.open();
    await attaching;

    provider.emit('error', { error: new Error('early failure') });
    await flushAsync();
    expect(client.sentJson().at(-1)).toMatchObject({
      type: 'error',
      error: { retryable: true }
    });

    provider.json({
      serverContent: {
        modelTurn: {
          parts: [{ inlineData: { data: 'audio-data' } }]
        }
      }
    });
    await flushAsync();

    provider.emit('error', { error: new Error('late failure') });
    await flushAsync();
    expect(client.sentJson().at(-1)).toMatchObject({
      type: 'error',
      error: { retryable: false }
    });
  });

  test('maps provider close to session_ended and client end to teardown', async () => {
    const environment = testEnvironment({
      VERTEX_PROJECT_ID: 'project',
      VERTEX_ACCESS_TOKEN: 'vertex-token'
    });
    const { factory, sockets } = createFakeWebSocketFactory();
    const client = new FakeWebSocket('client');
    const attaching = attachVertexRelay(
      environment,
      client as unknown as WebSocket,
      testUser,
      { webSocketFactory: factory }
    );
    await flushAsync();
    const provider = sockets[0];
    provider.open();
    await attaching;

    provider.emit('close', { code: 1000, reason: 'done' });
    await flushAsync();
    expect(client.sentJson().at(-1)).toEqual({
      type: 'session_ended',
      reason: 'done'
    });

    const second = createFakeWebSocketFactory();
    const secondClient = new FakeWebSocket('client');
    const secondAttach = attachVertexRelay(
      environment,
      secondClient as unknown as WebSocket,
      testUser,
      { webSocketFactory: second.factory }
    );
    await flushAsync();
    const secondProvider = second.sockets[0];
    secondProvider.open();
    await secondAttach;

    secondClient.json({ type: 'end' });
    await flushAsync();
    expect(secondProvider.closed).toEqual({
      code: 1000,
      reason: 'Client ended the session.'
    });
    expect(secondClient.sentJson().at(-1)).toEqual({
      type: 'session_ended',
      reason: 'client_end'
    });
  });
});