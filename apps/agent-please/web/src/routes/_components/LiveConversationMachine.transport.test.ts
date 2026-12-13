import { describe, expect, test, vi } from 'vitest';
import {
  createAwsWebSocketTransport,
  createRelayWebSocketTransport,
  prepareWebRtcSession,
  type AwsBedrockRuntimeSdk,
  type AwsBidirectionalInput,
  type AwsBidirectionalOutput
} from './LiveConversationMachine.js';
import type {
  LiveSessionResponse,
  LiveTransport,
  LiveTransportEvent
} from './LiveConversationMachine.js';

function relaySession(): LiveSessionResponse {
  return {
    sessionId: 'session-1',
    provider: 'vertex-gemini',
    transport: { type: 'relay.websocket', url: 'wss://relay.example.com' }
  };
}

function awsTransport(): Extract<LiveTransport, { type: 'aws.websocket' }> {
  return {
    type: 'aws.websocket',
    region: 'us-east-1',
    modelId: 'amazon.nova-2-5-sonic',
    systemInstructions: 'You are a test assistant.',
    credentials: {
      accessKeyId: 'access',
      secretAccessKey: 'secret',
      sessionToken: 'token',
      expiresAt: '2026-01-01T00:00:00.000Z'
    }
  };
}

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  readyState = 0;
  binaryType = 'blob';
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { reason: string }) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close(_code?: number, reason?: string) {
    this.readyState = 3;
    this.onclose?.({ reason: reason ?? '' });
  }

  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  message(data: unknown) {
    this.onmessage?.({ data });
  }
}

function relayInput(onEvent: (event: LiveTransportEvent) => void) {
  return {
    session: relaySession(),
    mediaStream: {} as MediaStream,
    audioContext: {} as AudioContext,
    webRtcPreparation: null,
    onEvent
  };
}

describe('relay websocket transport', () => {
  test('emits raw events and encodes outbound audio', async () => {
    FakeWebSocket.instances = [];
    const events: LiveTransportEvent[] = [];
    const transport = createRelayWebSocketTransport({
      webSocketFactory: (url) =>
        new FakeWebSocket(url) as unknown as WebSocket
    });
    const connection = await transport.open(
      relayInput((event) => events.push(event))
    );

    expect(connection.provider).toBe('vertex-gemini');
    expect(connection.usesPcmAudio).toBe(true);

    await connection.connect();
    const socket = FakeWebSocket.instances[0];
    if (!socket) throw new Error('Expected a WebSocket.');
    socket.open();
    expect(events).toContainEqual({ type: 'opened' });

    socket.message(JSON.stringify({ type: 'audio', audio: 'AQID' }));
    const message = events.find((event) => event.type === 'message');
    expect(message).toBeDefined();
    if (message?.type === 'message') {
      expect(JSON.parse(new TextDecoder().decode(message.payload))).toEqual({
        type: 'audio',
        audio: 'AQID'
      });
    }

    connection.sendAudio(new Uint8Array([1, 2, 3]));
    connection.sendVideo?.(new Uint8Array([4, 5, 6]), 'image/jpeg');
    connection.sendText('Hello');
    await connection.interrupt();
    await connection.end();

    expect(socket.sent.map((value) => JSON.parse(value))).toEqual([
      { type: 'input_audio', audio: 'AQID' },
      { type: 'input_video', video: 'BAUG', mimeType: 'image/jpeg' },
      { type: 'input_text', text: 'Hello' },
      { type: 'interrupt' },
      { type: 'end' }
    ]);
  });

  test('reports connection failures as raw events', async () => {
    FakeWebSocket.instances = [];
    const events: LiveTransportEvent[] = [];
    const transport = createRelayWebSocketTransport({
      webSocketFactory: (url) =>
        new FakeWebSocket(url) as unknown as WebSocket
    });
    const connection = await transport.open(
      relayInput((event) => events.push(event))
    );
    await connection.connect();
    const socket = FakeWebSocket.instances[0];
    if (!socket) throw new Error('Expected a WebSocket.');

    socket.onerror?.();

    expect(events).toContainEqual({
      type: 'failed',
      message: 'The live relay connection failed.',
      statusCode: null
    });
  });

  test('ends once and drops an in-flight message after disposal', async () => {
    const socket = new FakeWebSocket('ws://localhost');
    const events: LiveTransportEvent[] = [];
    const webSocketFactory = vi.fn(() => socket as unknown as WebSocket);
    const connection = await createRelayWebSocketTransport({ webSocketFactory })
      .open(relayInput((event) => events.push(event)));
    await connection.connect();
    socket.open();
    const payload = Promise.withResolvers<ArrayBuffer>();
    const blob = new Blob();
    vi.spyOn(blob, 'arrayBuffer').mockReturnValue(payload.promise);
    socket.message(blob);

    connection.close();
    connection.close();
    await connection.end();
    await connection.connect();
    payload.resolve(new ArrayBuffer(1));
    await payload.promise;

    expect(socket.sent.map((frame) => JSON.parse(frame))).toEqual([{ type: 'end' }]);
    expect(events).toEqual([{ type: 'opened' }]);
    expect(webSocketFactory).toHaveBeenCalledTimes(1);
  });
});

const encoder = new TextEncoder();

function awsChunk(event: unknown): {
  chunk: { bytes: Uint8Array };
} {
  return {
    chunk: {
      bytes: encoder.encode(JSON.stringify({ event }))
    }
  };
}

async function nextInput(iterator: AsyncIterator<AwsBidirectionalInput>) {
  const result = await iterator.next();
  if (result.done) throw new Error('Expected another input event.');
  return JSON.parse(new TextDecoder().decode(result.value.chunk.bytes));
}

function createAwsSdk(
  output: () => AsyncIterable<AwsBidirectionalOutput>,
  onCommand?: (input: {
    modelId: string;
    body: AsyncIterable<AwsBidirectionalInput>;
  }) => void
) {
  let clientConfig: unknown;
  const sdk: AwsBedrockRuntimeSdk = {
    BedrockRuntimeClient: class {
      constructor(config: unknown) {
        clientConfig = config;
      }
      async send() {
        return { body: output() };
      }
      destroy() {}
    },
    InvokeModelWithBidirectionalStreamCommand: class {
      constructor(input: {
        modelId: string;
        body: AsyncIterable<AwsBidirectionalInput>;
      }) {
        onCommand?.(input);
      }
    }
  };
  return { sdk, clientConfig: () => clientConfig };
}

describe('AWS websocket transport', () => {
  test('sends SYSTEM instructions before audio and emits raw output', async () => {
    const outputFinished = Promise.withResolvers<void>();
    let commandInput:
      | { modelId: string; body: AsyncIterable<AwsBidirectionalInput> }
      | undefined;
    const { sdk, clientConfig } = createAwsSdk(
      () =>
        (async function* () {
          yield awsChunk({ audioOutput: { content: 'AQID' } });
          yield awsChunk({ completionEnd: {} });
          await outputFinished.promise;
        })(),
      (input) => {
        commandInput = input;
      }
    );

    const events: LiveTransportEvent[] = [];
    const transport = createAwsWebSocketTransport({
      loadSdk: async () => sdk,
      createId: (() => {
        let id = 0;
        return () => `id-${(id += 1)}`;
      })()
    });
    const connection = await transport.open({
      session: {
        sessionId: 'session-1',
        provider: 'amazon-nova-sonic',
        transport: awsTransport()
      },
      mediaStream: {} as MediaStream,
      audioContext: {} as AudioContext,
      webRtcPreparation: null,
      onEvent: (event) => events.push(event)
    });

    const streaming = connection.connect();
    expect(clientConfig()).toMatchObject({
      region: 'us-east-1',
      credentials: {
        accessKeyId: 'access',
        secretAccessKey: 'secret',
        sessionToken: 'token',
        expiration: new Date('2026-01-01T00:00:00.000Z')
      }
    });
    expect(commandInput?.modelId).toBe('amazon.nova-2-5-sonic');
    await vi.waitFor(() => {
      expect(events.some((event) => event.type === 'message')).toBe(true);
    });

    const iterator = commandInput?.body[Symbol.asyncIterator]();
    if (!iterator) throw new Error('Expected an input stream.');
    const sessionStart = await nextInput(iterator);
    const promptStart = await nextInput(iterator);
    const systemStart = await nextInput(iterator);
    const systemText = await nextInput(iterator);
    const systemEnd = await nextInput(iterator);
    const audioStart = await nextInput(iterator);

    expect(sessionStart.event.sessionStart).toBeDefined();
    expect(promptStart.event.promptStart).toBeDefined();
    expect(systemStart.event.contentStart).toMatchObject({
      role: 'SYSTEM',
      interactive: false
    });
    expect(systemText.event.textInput).toMatchObject({
      content: 'You are a test assistant.'
    });
    expect(systemEnd.event.contentEnd).toBeDefined();
    expect(audioStart.event.contentStart).toMatchObject({
      type: 'AUDIO',
      audioInputConfiguration: {
        sampleRateHertz: 24_000,
        sampleSizeBits: 16,
        channelCount: 1
      }
    });

    connection.sendAudio(new Uint8Array([1, 2, 3]));
    const audioInput = await nextInput(iterator);
    expect(audioInput.event.audioInput).toMatchObject({
      contentName: audioStart.event.contentStart.contentName,
      content: 'AQID'
    });

    await connection.interrupt();
    connection.sendAudio(new Uint8Array([4, 5, 6]));
    const interruptedContent = await nextInput(iterator);
    const nextAudioStart = await nextInput(iterator);
    const nextAudioInput = await nextInput(iterator);
    expect(interruptedContent.event.contentEnd.contentName).toBe(
      audioStart.event.contentStart.contentName
    );
    expect(nextAudioStart.event.contentStart.contentName).not.toBe(
      audioStart.event.contentStart.contentName
    );
    expect(nextAudioInput.event.audioInput).toMatchObject({
      contentName: nextAudioStart.event.contentStart.contentName,
      content: 'BAUG'
    });

    await connection.end();
    const contentEnd = await nextInput(iterator);
    const promptEnd = await nextInput(iterator);
    const sessionEnd = await nextInput(iterator);
    expect(contentEnd.event.contentEnd.contentName).toBe(
      nextAudioStart.event.contentStart.contentName
    );
    expect(promptEnd.event.promptEnd).toBeDefined();
    expect(sessionEnd.event.sessionEnd).toBeDefined();
    await connection.end();
    connection.sendAudio(new Uint8Array([4, 5, 6]));
    expect(await iterator.next()).toEqual({ done: true, value: undefined });
    outputFinished.resolve();
    await streaming;
    expect(events.filter((event) => event.type === 'closed')).toEqual([
      { type: 'closed', reason: null }
    ]);
  });

  test('maps throttling output to a retryable raw failure event', async () => {
    const { sdk } = createAwsSdk(() =>
      (async function* () {
        yield { throttlingException: { message: 'Too many requests.' } };
      })()
    );
    const events: LiveTransportEvent[] = [];
    const transport = createAwsWebSocketTransport({
      loadSdk: async () => sdk
    });
    const connection = await transport.open({
      session: {
        sessionId: 'session-1',
        provider: 'amazon-nova-sonic',
        transport: awsTransport()
      },
      mediaStream: {} as MediaStream,
      audioContext: {} as AudioContext,
      webRtcPreparation: null,
      onEvent: (event) => events.push(event)
    });

    await connection.connect();

    await vi.waitFor(() =>
      expect(events).toContainEqual({
        type: 'failed',
        message: 'Too many requests.',
        statusCode: 429
      })
    );
  });
});

class FakeDataChannel {
  readyState = 'open';
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = 'closed';
  }
}

class FakePeerConnection {
  iceGatheringState = 'complete';
  connectionState = 'new';
  localDescription: { sdp: string } | null = null;
  dataChannel = new FakeDataChannel();
  closed = false;
  remoteDescription: unknown = null;
  onconnectionstatechange: (() => void) | null = null;
  ontrack: ((event: RTCTrackEvent) => void) | null = null;

  createDataChannel() {
    return this.dataChannel;
  }

  addTrack() {}

  async createOffer() {
    return { sdp: 'v=0 offer' };
  }

  async setLocalDescription(description: { sdp: string }) {
    this.localDescription = description;
  }

  async setRemoteDescription(description: unknown) {
    this.remoteDescription = description;
  }

  addEventListener() {}
  removeEventListener() {}

  close() {
    this.closed = true;
  }
}

function createFakeAudioElement() {
  return {
    autoplay: false,
    muted: false,
    srcObject: null,
    onplaying: null as (() => void) | null,
    play: vi.fn(async () => undefined),
    pause: vi.fn()
  };
}

describe('WebRTC transport', () => {
  test('applies the answer and emits raw data-channel events', async () => {
    const peerConnection = new FakePeerConnection();
    const audioElement = createFakeAudioElement();
    const preparation = await prepareWebRtcSession(
      {
        getAudioTracks: () => [{ id: 'audio-track' }]
      } as unknown as MediaStream,
      {
        peerConnectionFactory: () =>
          peerConnection as unknown as RTCPeerConnection,
        audioElementFactory: () =>
          audioElement as unknown as HTMLAudioElement
      }
    );

    expect(preparation.offer).toBe('v=0 offer');

    const events: LiveTransportEvent[] = [];
    const connection = await preparation.open({
      sdpAnswer: 'v=0 answer',
      provider: 'azure-gpt-live',
      onEvent: (event) => events.push(event)
    });
    await connection.connect();

    expect(peerConnection.remoteDescription).toEqual({
      type: 'answer',
      sdp: 'v=0 answer'
    });
    expect(connection.provider).toBe('azure-gpt-live');
    expect(connection.usesPcmAudio).toBe(false);
    peerConnection.dataChannel.onopen?.();
    peerConnection.onconnectionstatechange?.();
    expect(events).toEqual([{ type: 'opened' }]);

    peerConnection.dataChannel.onmessage?.({
      data: JSON.stringify({
        type: 'response.audio_transcript.delta',
        delta: 'Hello'
      })
    });
    const message = events.find((event) => event.type === 'message');
    expect(message).toBeDefined();
    if (message?.type === 'message') {
      expect(JSON.parse(new TextDecoder().decode(message.payload))).toEqual({
        type: 'response.audio_transcript.delta',
        delta: 'Hello'
      });
    }

    peerConnection.ontrack?.({
      streams: [{}],
      track: {}
    } as unknown as RTCTrackEvent);
    audioElement.onplaying?.();
    expect(events).toContainEqual({ type: 'audio-started' });

    connection.sendText('Hi');
    await connection.interrupt();
    expect(audioElement.muted).toBe(true);
    await connection.end();
    connection.close();
    expect(audioElement.muted).toBe(false);

    expect(
      peerConnection.dataChannel.sent.map((value) => JSON.parse(value))
    ).toEqual([
      { type: 'input_text', text: 'Hi' },
      { type: 'interrupt' },
      { type: 'end' }
    ]);
    expect(peerConnection.closed).toBe(true);
  });
});