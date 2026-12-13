import { createActor, waitFor } from 'xstate';
import { describe, expect, test, vi } from 'vitest';
import {
  liveConversationMachine,
  type LiveConversationPorts,
  type LiveSessionResponse,
  type LiveTransportConnection,
  type LiveTransportOpenInput,
  type PreparedWebRtcSession
} from './LiveConversationMachine.js';

const vertexSession: LiveSessionResponse = {
  sessionId: 'vertex-session',
  provider: 'vertex-gemini',
  transport: {
    type: 'relay.websocket',
    url: 'wss://relay.example.com'
  }
};

function createHarness() {
  const createStream = () => {
    const track = {
      enabled: true,
      stop: vi.fn(),
      addEventListener: vi.fn()
    };
    return {
      stream: {
        getTracks: () => [track],
        getAudioTracks: () => [track],
        getVideoTracks: () => [track]
      } as unknown as MediaStream,
      track
    };
  };
  const audio = createStream();
  const video = {
    muted: false,
    playsInline: false,
    srcObject: null,
    videoWidth: 640,
    videoHeight: 480,
    play: vi.fn(async () => undefined)
  } as unknown as HTMLVideoElement;
  const context = {
    drawImage: vi.fn()
  } as unknown as CanvasRenderingContext2D;
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
    toBlob: vi.fn((callback: BlobCallback) => {
      callback(new Blob([new Uint8Array([1, 2, 3])]));
    })
  } as unknown as HTMLCanvasElement;
  const connection: LiveTransportConnection = {
    provider: 'vertex-gemini',
    usesPcmAudio: false,
    connect: vi.fn(async () => {
      transportInput?.onEvent({ type: 'opened' });
    }),
    sendAudio: vi.fn(),
    sendVideo: vi.fn(),
    sendText: vi.fn(),
    interrupt: vi.fn(async () => undefined),
    end: vi.fn(async () => undefined),
    close: vi.fn()
  };
  const preparation: PreparedWebRtcSession = {
    offer: 'v=0 offer',
    open: vi.fn(async () => connection),
    close: vi.fn()
  };
  let transportInput: LiveTransportOpenInput | null = null;
  const ports: LiveConversationPorts = {
    getUserMedia: vi.fn(async (constraints: MediaStreamConstraints) =>
      constraints.video ? createStream().stream : audio.stream
    ),
    getDisplayMedia: vi.fn(async () => createStream().stream),
    createVideoElement: vi.fn(() => video),
    createCanvasElement: vi.fn(() => canvas),
    createAudioContext: vi.fn(
      () =>
        ({
          state: 'running',
          resume: vi.fn(async () => undefined)
        }) as unknown as AudioContext
    ),
    prepareWebRtcSession: vi.fn(async () => preparation),
    createLiveSession: vi.fn(async () => ({
      kind: 'created' as const,
      session: vertexSession
    })),
    openTransport: vi.fn(async (input: LiveTransportOpenInput) => {
      transportInput = input;
      return connection;
    }),
    saveConversation: vi.fn(async () => {}),
    now: () => 1_000
  };

  const actor = createActor(liveConversationMachine, {
    input: { userId: 'user-id', ports }
  }).start();

  return { actor, connection, ports };
}

async function startToListening(
  harness: ReturnType<typeof createHarness>
) {
  harness.actor.send({ type: 'conversation.start' });
  await waitFor(harness.actor, (state) => state.matches('listening'));
}

describe('live conversation visual capture', () => {
  test('shares the screen and sends sampled JPEG frames', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.actor.send({ type: 'visual.screenStartRequested' });
    await waitFor(
      harness.actor,
      (state) => state.context.visualSource === 'screen',
      { timeout: 2_000 }
    );
    await vi.waitFor(
      () => {
        expect(harness.connection.sendVideo).toHaveBeenCalledWith(
          new Uint8Array([1, 2, 3]),
          'image/jpeg'
        );
      },
      { timeout: 3_000, interval: 100 }
    );

    expect(harness.ports.getDisplayMedia).toHaveBeenCalledWith({
      video: true,
      audio: false
    });
    expect(harness.connection.sendVideo).toHaveBeenCalledWith(
      new Uint8Array([1, 2, 3]),
      'image/jpeg'
    );

    harness.actor.send({ type: 'visual.stopRequested' });
    await waitFor(
      harness.actor,
      (state) => state.context.visualSource === null
    );
  });

  test('switches between front and rear cameras', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.actor.send({ type: 'visual.cameraStartRequested' });
    await waitFor(
      harness.actor,
      (state) => state.context.visualSource === 'camera'
    );
    expect(harness.ports.getUserMedia).toHaveBeenLastCalledWith({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    });

    harness.actor.send({ type: 'visual.switchCameraRequested' });
    await waitFor(
      harness.actor,
      (state) => state.context.cameraFacingMode === 'user'
    );
    expect(harness.ports.getUserMedia).toHaveBeenLastCalledWith({
      video: { facingMode: { ideal: 'user' } },
      audio: false
    });

    harness.actor.send({ type: 'visual.stopRequested' });
    await waitFor(
      harness.actor,
      (state) => state.context.visualSource === null
    );
  });
});