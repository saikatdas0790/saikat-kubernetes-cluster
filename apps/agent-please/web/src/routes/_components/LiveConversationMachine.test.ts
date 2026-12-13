import { createActor, fromCallback, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import { liveConversationMachine } from './LiveConversationMachine.js';
import type { LiveConversationPorts } from './LiveConversationMachine.js';
import {
  LIVE_PROVIDERS,
  type LiveConversationActorCommand,
  type LiveConversationEvent,
  type LiveProvider,
  type LiveSessionResponse
} from './LiveConversationMachine.js';

function relaySession(
  provider: LiveProvider = 'vertex-gemini'
): LiveSessionResponse {
  return {
    sessionId: `${provider}-session`,
    provider,
    transport: {
      type: 'relay.websocket',
      url: 'wss://relay.example.com'
    }
  };
}

function awsSession(): LiveSessionResponse {
  return {
    sessionId: 'aws-session',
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
  };
}

function createHarness(initialContext?: string) {
  let sendToMachine: ((event: LiveConversationEvent) => void) | null = null;
  let stopCount = 0;
  const received: LiveConversationActorCommand[] = [];
  const savedConversations: import('./LiveConversationMachine.js').ConversationRecord[] = [];

  const fakeActor = fromCallback<
    LiveConversationActorCommand,
    { userId: string; ports: LiveConversationPorts },
    LiveConversationEvent
  >(({ sendBack, receive }) => {
    sendToMachine = sendBack;
    receive((event) => {
      received.push(event);
    });
    return () => {
      stopCount += 1;
    };
  });

  const ports: LiveConversationPorts = {
    getUserMedia: async () => {
      throw new Error('Not used by machine tests.');
    },
    createAudioContext: () => {
      throw new Error('Not used by machine tests.');
    },
    prepareWebRtcSession: async () => {
      throw new Error('Not used by machine tests.');
    },
    createLiveSession: async () => {
      throw new Error('Not used by machine tests.');
    },
    openTransport: async () => {
      throw new Error('Not used by machine tests.');
    },
    saveConversation: async (record) => {
      savedConversations.push(record);
    },
    now: () => 1_000
  };

  const actor = createActor(
    liveConversationMachine.provide({
      actors: { liveConversation: fakeActor }
    }),
    { input: { userId: 'user-id', ports, initialContext } }
  ).start();

  return {
    actor,
    received,
    savedConversations,
    emit(event: LiveConversationEvent) {
      sendToMachine?.(event);
    },
    stopCount: () => stopCount
  };
}

async function startToConnecting(
  harness: ReturnType<typeof createHarness>,
  session: LiveSessionResponse = relaySession()
) {
  harness.actor.send({ type: 'conversation.start' });
  await waitFor(harness.actor, (state) =>
    state.matches('requestingPermission')
  );
  await waitFor(harness.actor, () =>
    harness.received.some((event) => event.type === 'requestPermission')
  );

  harness.emit({ type: 'permission.granted' });
  await waitFor(harness.actor, (state) =>
    state.matches('creatingSession')
  );
  await waitFor(harness.actor, () =>
    harness.received.some((event) => event.type === 'createSession')
  );

  harness.emit({ type: 'session.created', session });
  await waitFor(harness.actor, (state) => state.matches('connecting'));
  await waitFor(harness.actor, () =>
    harness.received.some((event) => event.type === 'connectTransport')
  );
}

async function startToListening(
  harness: ReturnType<typeof createHarness>,
  session: LiveSessionResponse = relaySession()
) {
  await startToConnecting(harness, session);
  harness.emit({ type: 'transport.opened' });
  await waitFor(harness.actor, (state) => state.matches('listening'));
}

function textPayload(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

describe('live conversation machine', () => {
  test('starts with one button and requests the microphone', async () => {
    const harness = createHarness();

    harness.actor.send({ type: 'conversation.start' });
    await waitFor(harness.actor, (state) =>
      state.matches('requestingPermission')
    );

    expect(harness.received).toContainEqual({
      type: 'requestPermission'
    });

    harness.emit({ type: 'permission.granted' });
    await waitFor(harness.actor, (state) =>
      state.matches('creatingSession')
    );

    expect(harness.actor.getSnapshot().context.attempt).toBe(1);
    expect(harness.received).toContainEqual({
      type: 'createSession',
      excludedProviders: []
    });
  });

  test('connects the transport and starts the microphone', async () => {
    const harness = createHarness();
    await startToListening(harness);

    expect(harness.actor.getSnapshot().context.provider).toBe(
      'vertex-gemini'
    );
    expect(harness.actor.getSnapshot().context.sessionId).toBe(
      'vertex-gemini-session'
    );
    expect(harness.received).toContainEqual({
      type: 'startMicrophone'
    });
  });

  test('parses relay audio and starts playback', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.emit({
      type: 'transport.message',
      payload: textPayload({ type: 'audio', audio: 'AQID' })
    });
    await waitFor(harness.actor, (state) => state.matches('speaking'));

    expect(
      harness.actor.getSnapshot().context.assistantAudioStarted
    ).toBe(true);
    expect(harness.received).toContainEqual({
      type: 'playAudio',
      audio: new Uint8Array([1, 2, 3])
    });
  });

  test('maps relay transcripts and turn completion', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        type: 'transcript',
        role: 'user',
        text: 'Hello'
      })
    });
    await waitFor(harness.actor, (state) => state.matches('thinking'));
    expect(
      harness.actor.getSnapshot().context.transcripts.map(
        (entry) => entry.text
      )
    ).toEqual(['Hello']);

    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        type: 'transcript',
        role: 'assistant',
        text: 'Hi there'
      })
    });
    await waitFor(harness.actor, (state) => state.matches('speaking'));
    expect(
      harness.actor.getSnapshot().context.transcripts.map(
        (entry) => entry.text
      )
    ).toEqual(['Hello', 'Hi there']);

    harness.emit({
      type: 'transport.message',
      payload: textPayload({ type: 'turn_complete' })
    });
    await waitFor(harness.actor, (state) => state.matches('listening'));
  });

  test('groups transcript fragments into one turn per speaker', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        type: 'transcript',
        role: 'user',
        text: 'Hello'
      })
    });
    await waitFor(harness.actor, (state) => state.matches('thinking'));
    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        type: 'transcript',
        role: 'user',
        text: 'how are you?'
      })
    });
    await waitFor(harness.actor, () =>
      harness.actor
        .getSnapshot()
        .context.transcripts.some(
          (entry) => entry.text === 'Hello how are you?'
        )
    );

    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        type: 'response.audio_transcript.delta',
        delta: 'I am'
      })
    });
    await waitFor(harness.actor, (state) => state.matches('speaking'));
    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        type: 'response.audio_transcript.delta',
        delta: ' well'
      })
    });
    await waitFor(harness.actor, () =>
      harness.actor
        .getSnapshot()
        .context.transcripts.some(
          (entry) => entry.text === 'I am well'
        )
    );

    expect(
      harness.actor
        .getSnapshot()
        .context.transcripts.map((entry) => ({
          role: entry.role,
          text: entry.text
        }))
    ).toEqual([
      { role: 'user', text: 'Hello how are you?' },
      { role: 'assistant', text: 'I am well' }
    ]);
  });

  test('maps OpenAI realtime data-channel events', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        type: 'response.audio_transcript.delta',
        delta: 'Hello'
      })
    });
    await waitFor(harness.actor, (state) => state.matches('speaking'));
    expect(
      harness.actor.getSnapshot().context.transcripts[0]?.text
    ).toBe('Hello');

    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        type: 'conversation.item.input_audio_transcription.completed',
        transcript: 'Hi'
      })
    });
    await waitFor(harness.actor, (state) => state.matches('thinking'));
    expect(
      harness.actor.getSnapshot().context.transcripts.at(-1)?.text
    ).toBe('Hi');

    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        type: 'response.audio.delta',
        delta: 'AQID'
      })
    });
    await waitFor(harness.actor, (state) => state.matches('speaking'));
    expect(
      harness.actor.getSnapshot().context.assistantAudioStarted
    ).toBe(true);

    harness.emit({
      type: 'transport.message',
      payload: textPayload({ type: 'response.done' })
    });
    await waitFor(harness.actor, (state) => state.matches('listening'));
  });

  test('maps AWS events and system-independent audio', async () => {
    const harness = createHarness();
    await startToListening(harness, awsSession());

    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        event: { audioOutput: { content: 'AQID' } }
      })
    });
    await waitFor(harness.actor, (state) => state.matches('speaking'));
    expect(
      harness.actor.getSnapshot().context.assistantAudioStarted
    ).toBe(true);

    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        event: { textOutput: { role: 'ASSISTANT', content: 'Hello' } }
      })
    });
    await waitFor(harness.actor, () =>
      harness.actor
        .getSnapshot()
        .context.transcripts.some((entry) => entry.text === 'Hello')
    );

    harness.emit({
      type: 'transport.message',
      payload: textPayload({ event: { completionEnd: {} } })
    });
    await waitFor(harness.actor, (state) => state.matches('listening'));

    harness.emit({
      type: 'transport.message',
      payload: textPayload({ event: { sessionEnd: {} } })
    });
    await waitFor(harness.actor, (state) => state.matches('ended'));
  });

  test('treats non-JSON transport payloads as audio and ignores malformed JSON', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.emit({
      type: 'transport.message',
      payload: new Uint8Array([1, 2, 3])
    });
    await waitFor(harness.actor, (state) => state.matches('speaking'));

    harness.emit({
      type: 'transport.message',
      payload: new TextEncoder().encode('{not json')
    });
    await waitFor(harness.actor, (state) => state.matches('speaking'));
  });

  test('falls back once per provider before assistant audio', async () => {
    const harness = createHarness();
    await startToConnecting(harness);

    harness.emit({
      type: 'transport.failed',
      message: 'Connection failed.',
      statusCode: null
    });
    await waitFor(harness.actor, (state) => state.matches('reconnecting'));

    expect(
      harness.actor.getSnapshot().context.excludedProviders
    ).toEqual(['vertex-gemini']);
    expect(harness.actor.getSnapshot().context.attempt).toBe(2);
    expect(harness.received).toContainEqual({
      type: 'createSession',
      excludedProviders: ['vertex-gemini']
    });

    harness.emit({
      type: 'session.created',
      session: relaySession('amazon-nova-sonic')
    });
    await waitFor(harness.actor, (state) => state.matches('connecting'));
    harness.emit({ type: 'transport.opened' });
    await waitFor(harness.actor, (state) => state.matches('listening'));

    expect(harness.actor.getSnapshot().context.provider).toBe(
      'amazon-nova-sonic'
    );
  });

  test('does not retry a provider twice', async () => {
    const harness = createHarness();
    await startToConnecting(harness);

    harness.emit({
      type: 'transport.failed',
      message: 'Connection failed.',
      statusCode: null
    });
    await waitFor(harness.actor, (state) => state.matches('reconnecting'));

    harness.emit({
      type: 'session.created',
      session: relaySession('amazon-nova-sonic')
    });
    await waitFor(harness.actor, (state) => state.matches('connecting'));

    harness.emit({
      type: 'transport.failed',
      message: 'Connection failed again.',
      statusCode: null
    });
    await waitFor(harness.actor, (state) => state.matches('reconnecting'));
    expect(
      harness.actor.getSnapshot().context.excludedProviders
    ).toEqual(['vertex-gemini', 'amazon-nova-sonic']);

    harness.emit({
      type: 'session.created',
      session: relaySession('amazon-nova-sonic')
    });
    await waitFor(harness.actor, (state) => state.matches('failed'));
    expect(harness.actor.getSnapshot().context.error?.code).toBe(
      'provider_reused'
    );
  });

  test('rate-limit errors fall back even when retryable is false', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        type: 'error',
        error: {
          code: 'rate_limited',
          message: 'Slow down.',
          retryable: false
        }
      })
    });
    await waitFor(harness.actor, (state) => state.matches('reconnecting'));

    expect(
      harness.actor.getSnapshot().context.excludedProviders
    ).toEqual(['vertex-gemini']);
  });

  test('non-retryable provider errors surface without fallback', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.emit({
      type: 'transport.message',
      payload: textPayload({
        type: 'error',
        error: {
          code: 'invalid_request',
          message: 'Bad request.',
          retryable: false
        }
      })
    });
    await waitFor(harness.actor, (state) => state.matches('failed'));

    expect(harness.actor.getSnapshot().context.error?.message).toBe(
      'Bad request.'
    );
  });

  test('does not switch providers after assistant audio starts', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.emit({
      type: 'transport.message',
      payload: textPayload({ type: 'audio', audio: 'AQID' })
    });
    await waitFor(harness.actor, (state) => state.matches('speaking'));

    harness.emit({
      type: 'transport.error',
      error: {
        code: 'rate_limited',
        message: 'Slow down.',
        retryable: true
      }
    });
    await waitFor(harness.actor, (state) => state.matches('failed'));

    expect(harness.actor.getSnapshot().context.excludedProviders).toEqual(
      []
    );
  });

  test('reconnects the same provider once after a transport failure', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.emit({
      type: 'transport.message',
      payload: textPayload({ type: 'audio', audio: 'AQID' })
    });
    await waitFor(harness.actor, (state) => state.matches('speaking'));

    harness.emit({
      type: 'transport.failed',
      message: 'Connection lost.',
      statusCode: null
    });
    await waitFor(harness.actor, (state) => state.matches('reconnecting'));

    expect(
      harness.actor.getSnapshot().context.reconnectAttempts
    ).toBe(1);
    expect(
      harness.actor.getSnapshot().context.excludedProviders
    ).toEqual(
      LIVE_PROVIDERS.filter((provider) => provider !== 'vertex-gemini')
    );

    harness.emit({
      type: 'session.created',
      session: relaySession('vertex-gemini')
    });
    await waitFor(harness.actor, (state) => state.matches('connecting'));
  });

  test('fails on permission denial', async () => {
    const harness = createHarness();

    harness.actor.send({ type: 'conversation.start' });
    await waitFor(harness.actor, (state) =>
      state.matches('requestingPermission')
    );
    harness.emit({
      type: 'permission.denied',
      message: 'Microphone access was denied.'
    });
    await waitFor(harness.actor, (state) => state.matches('failed'));

    expect(harness.actor.getSnapshot().context.error?.message).toBe(
      'Microphone access was denied.'
    );
    await waitFor(harness.actor, () => harness.stopCount() === 1);
  });

  test('ends the conversation and stops the actor', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.actor.send({ type: 'conversation.end' });
    await waitFor(harness.actor, (state) => state.matches('ended'));
    await waitFor(harness.actor, () => harness.stopCount() === 1);
  });

  test('persists transcripts and passes initial context to new sessions', async () => {
    const harness = createHarness('Earlier conversation context');
    await startToListening(harness);

    const createSession = harness.received.find(
      (event) => event.type === 'createSession'
    );
    expect(createSession).toMatchObject({
      type: 'createSession',
      context: 'Earlier conversation context'
    });

    harness.emit({
      type: 'transport.transcript',
      role: 'user',
      text: 'Hello Agent P'
    });
    await waitFor(
      harness.actor,
      () => harness.savedConversations.length > 0
    );
    expect(harness.savedConversations.at(-1)).toMatchObject({
      id: 'vertex-gemini-session',
      userId: 'user-id',
      title: 'Hello Agent P',
      messageCount: 1,
      messages: [
        {
          role: 'user',
          text: 'Hello Agent P',
          timestamp: 1_000
        }
      ]
    });

    harness.actor.send({ type: 'conversation.end' });
    await waitFor(harness.actor, (state) => state.matches('ended'));
    expect(harness.savedConversations.length).toBeGreaterThan(1);
  });

  test('mutes and unmutes through the machine', async () => {
    const harness = createHarness();
    await startToListening(harness);

    harness.actor.send({ type: 'conversation.muteToggled' });
    await waitFor(harness.actor, () =>
      harness.received.some(
        (event) => event.type === 'setMuted' && event.muted
      )
    );
    expect(harness.actor.getSnapshot().context.muted).toBe(true);

    harness.actor.send({ type: 'conversation.muteToggled' });
    await waitFor(harness.actor, () =>
      harness.received.some(
        (event) => event.type === 'setMuted' && !event.muted
      )
    );
    expect(harness.actor.getSnapshot().context.muted).toBe(false);
  });

  test('starts and stops screen sharing through the actor', async () => {
    const harness = createHarness();
    await startToListening(harness);
    const stream = {
      getTracks: () => [],
      getAudioTracks: () => [],
      getVideoTracks: () => []
    } as unknown as MediaStream;

    harness.actor.send({ type: 'visual.screenStartRequested' });
    await waitFor(harness.actor, () =>
      harness.received.some(
        (event) => event.type === 'startScreenCapture'
      )
    );

    harness.emit({
      type: 'visual.started',
      source: 'screen',
      stream,
      facingMode: 'environment'
    });
    await waitFor(
      harness.actor,
      (state) => state.context.visualSource === 'screen'
    );
    expect(harness.actor.getSnapshot().context.visualStream).toBe(stream);

    harness.actor.send({ type: 'visual.stopRequested' });
    await waitFor(harness.actor, () =>
      harness.received.some(
        (event) => event.type === 'stopVisualCapture'
      )
    );
    harness.emit({ type: 'visual.stopped' });
    await waitFor(
      harness.actor,
      (state) => state.context.visualSource === null
    );
  });

  test('switches cameras only while camera sharing is active', async () => {
    const harness = createHarness();
    await startToListening(harness);
    const stream = {
      getTracks: () => [],
      getAudioTracks: () => [],
      getVideoTracks: () => []
    } as unknown as MediaStream;

    harness.emit({
      type: 'visual.started',
      source: 'camera',
      stream,
      facingMode: 'user'
    });
    await waitFor(
      harness.actor,
      (state) => state.context.visualSource === 'camera'
    );
    expect(harness.actor.getSnapshot().context.cameraFacingMode).toBe(
      'user'
    );

    harness.actor.send({ type: 'visual.switchCameraRequested' });
    await waitFor(harness.actor, () =>
      harness.received.some((event) => event.type === 'switchCamera')
    );
  });
});