<script lang="ts">
  import { useMachine } from '@xstate/svelte';
  import { tick, untrack } from 'svelte';
  import type { SnapshotFrom } from 'xstate';
  import AgentPFace from '../../lib/shared-components/atoms/AgentPFace.svelte';
  import {
    browserLiveConversationPorts,
    liveConversationMachine,
    unlockSharedAudioContext,
    type LiveConversationPorts
  } from './LiveConversationMachine.js';

  type LiveConversationScreenProps = {
    userId: string;
    initialContext?: string;
    initialSnapshot?: SnapshotFrom<typeof liveConversationMachine>;
    interactive?: boolean;
    ports?: LiveConversationPorts;
  };

  let {
    userId,
    initialContext = '',
    initialSnapshot,
    interactive = true,
    ports = browserLiveConversationPorts
  }: LiveConversationScreenProps = $props();

  const { snapshot, send } = useMachine(liveConversationMachine, {
    input: untrack(() => ({ userId, ports, initialContext })),
    snapshot: untrack(() => initialSnapshot)
  });

  let transcriptElement = $state<HTMLOListElement>();

  // ! A snapshot-wide effect would reassign srcObject on every transcript
  // update and reload the video. Only attach when the stream identity changes.
  function visualStreamPreview(
    node: HTMLVideoElement,
    stream: MediaStream | null
  ) {
    const attach = (nextStream: MediaStream | null) => {
      if (node.srcObject === nextStream) return;
      node.srcObject = nextStream;
      if (nextStream) {
        void node.play().catch(() => undefined);
      }
    };
    attach(stream);
    return {
      update: attach,
      destroy() {
        node.srcObject = null;
      }
    };
  }

  $effect(() => {
    const transcripts = $snapshot.context.transcripts;
    if (!transcriptElement || transcripts.length === 0) return;
    const lastText = transcripts[transcripts.length - 1]?.text;
    if (lastText === undefined) return;
    void tick().then(() => {
      if (transcriptElement) {
        transcriptElement.scrollTop = transcriptElement.scrollHeight;
      }
    });
  });

</script>

<section
  class="live-conversation"
  aria-labelledby="live-conversation-heading"
  aria-busy={$snapshot.hasTag('busy')}
>
  <h2 id="live-conversation-heading" class="visually-hidden">
    Talk with Agent P
  </h2>

  <div class="conversation-header">
    <AgentPFace speaking={$snapshot.matches('speaking')} size={56} />
    <p
      class="status"
      data-testid="live-conversation-state"
      data-state={$snapshot.value}
      aria-live="polite"
    >
      <span class="status-dot" aria-hidden="true"></span>
      {$snapshot.matches('idle')
        ? 'Ready when you are'
        : $snapshot.matches('requestingPermission')
          ? 'Requesting microphone access…'
          : $snapshot.matches('creatingSession')
            ? 'Choosing a live provider…'
            : $snapshot.matches('connecting')
              ? 'Connecting…'
              : $snapshot.matches('listening')
                ? 'Listening'
                : $snapshot.matches('thinking')
                  ? 'Agent P is thinking…'
                  : $snapshot.matches('speaking')
                    ? 'Agent P is speaking'
                    : $snapshot.matches('reconnecting')
                      ? 'Trying another provider…'
                      : $snapshot.matches('failed')
                        ? 'Conversation unavailable'
                        : 'Conversation ended'}
    </p>
  </div>

  {#if $snapshot.context.error || $snapshot.context.visualError}
    <div class="error-stack">
      {#if $snapshot.context.error}
        <p class="error-message" role="alert">
          {$snapshot.context.error.message}
        </p>
      {/if}
      {#if $snapshot.context.visualError}
        <p class="error-message" role="alert">
          {$snapshot.context.visualError}
        </p>
      {/if}
    </div>
  {/if}

  <div class="conversation-body">
    {#if $snapshot.context.visualStream}
      <video
        class="visual-preview"
        use:visualStreamPreview={$snapshot.context.visualStream}
        autoplay
        playsinline
        muted
        aria-label={$snapshot.context.visualSource === 'screen'
          ? 'Shared screen preview'
          : 'Camera preview'}
      ></video>
    {/if}

    {#if $snapshot.context.transcripts.length > 0}
      <ol
        class="transcript"
        aria-label="Conversation transcript"
        aria-live="polite"
        bind:this={transcriptElement}
      >
        {#each $snapshot.context.transcripts as entry (entry.id)}
          <li class:user={entry.role === 'user'} class:assistant={entry.role === 'assistant'}>
            <span class="transcript-role">
              {entry.role === 'user' ? 'You' : 'Agent P'}
            </span>
            <span class="transcript-text">{entry.text}</span>
          </li>
        {/each}
      </ol>
    {:else}
      <p class="empty-transcript">
        Your conversation will appear here.
      </p>
    {/if}
  </div>

  <div class="conversation-controls">
    {#if $snapshot.matches('idle') || $snapshot.matches('failed') || $snapshot.matches('ended')}
      <button
        type="button"
        class="primary-button"
        data-testid="live-start-button"
        disabled={!interactive}
        onclick={() => {
          unlockSharedAudioContext();
          send({ type: 'conversation.start' });
        }}
      >
        {$snapshot.matches('failed')
          ? 'Try again'
          : $snapshot.matches('ended')
            ? 'Start a new conversation'
            : 'Start conversation'}
      </button>
    {:else}
      <div class="controls">
        <button
          type="button"
          class="secondary-button"
          disabled={!interactive}
          onclick={() => send({ type: 'conversation.muteToggled' })}
        >
          {$snapshot.context.muted ? 'Unmute' : 'Mute'}
        </button>
        {#if $snapshot.context.provider === 'vertex-gemini'}
          {#if $snapshot.context.visualSource === 'screen'}
            <button
              type="button"
              class="secondary-button"
              disabled={!interactive}
              onclick={() => send({ type: 'visual.stopRequested' })}
            >
              Stop screen
            </button>
          {:else}
            <button
              type="button"
              class="secondary-button"
              disabled={!interactive}
              onclick={() =>
                send({ type: 'visual.screenStartRequested' })}
            >
              Share screen
            </button>
          {/if}
          {#if $snapshot.context.visualSource === 'camera'}
            <button
              type="button"
              class="secondary-button"
              disabled={!interactive}
              onclick={() =>
                send({ type: 'visual.switchCameraRequested' })}
            >
              Switch camera
            </button>
            <button
              type="button"
              class="secondary-button"
              disabled={!interactive}
              onclick={() => send({ type: 'visual.stopRequested' })}
            >
              Stop camera
            </button>
          {:else}
            <button
              type="button"
              class="secondary-button"
              disabled={!interactive}
              onclick={() =>
                send({ type: 'visual.cameraStartRequested' })}
            >
              Share camera
            </button>
          {/if}
        {/if}
        <button
          type="button"
          class="secondary-button"
          disabled={!interactive}
          onclick={() => send({ type: 'conversation.interrupt' })}
        >
          Interrupt
        </button>
        <button
          type="button"
          class="secondary-button"
          disabled={!interactive}
          onclick={() => send({ type: 'conversation.end' })}
        >
          End
        </button>
      </div>
    {/if}
  </div>
</section>

<style>
  .live-conversation {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.75rem;
    min-height: 0;
    height: 100%;
    text-align: center;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .conversation-header {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.75rem;
    min-height: 3.5rem;
    text-align: left;
  }

  .status {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    color: var(--muted-text-color);
    line-height: 1.5;
  }

  .status-dot {
    width: 0.625rem;
    height: 0.625rem;
    border-radius: 999px;
    background: var(--accent-color);
  }

  .conversation-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.75rem;
    min-height: 0;
  }

  .visual-preview {
    flex-shrink: 0;
    width: 100%;
    max-height: min(40vh, 18rem);
    aspect-ratio: 16 / 9;
    border-radius: 0.875rem;
    background: #000;
    object-fit: contain;
  }

  .empty-transcript {
    margin: auto;
    color: var(--muted-text-color);
    line-height: 1.5;
  }

  .transcript {
    display: grid;
    flex: 1;
    align-content: start;
    gap: 0.625rem;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    list-style: none;
    text-align: left;
  }

  .transcript li {
    display: grid;
    gap: 0.25rem;
    padding: 0.75rem 0.875rem;
    border-radius: 0.875rem;
    background: var(--page-background);
  }

  .transcript li.user {
    border: 1px solid var(--border-color);
  }

  .transcript-role {
    color: var(--muted-text-color);
    font-size: 0.75rem;
    font-weight: 700;
  }

  .transcript-text {
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .error-stack {
    display: grid;
    flex-shrink: 0;
    gap: 0.5rem;
  }

  .error-message {
    margin: 0;
    padding: 0.875rem 1rem;
    border: 1px solid var(--error-border-color);
    border-radius: 0.75rem;
    background: var(--error-background);
    color: var(--error-color);
    line-height: 1.5;
    overflow-wrap: anywhere;
    text-align: left;
  }

  .conversation-controls {
    position: sticky;
    bottom: 0;
    z-index: 1;
    flex-shrink: 0;
    padding-top: 0.75rem;
    border-top: 1px solid var(--border-color);
    background: var(--card-background);
  }

  .controls {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
  }

  .primary-button,
  .secondary-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.875rem;
    padding: 0.75rem 1.25rem;
    border-radius: 999px;
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }

  .primary-button {
    border: 0;
    background: var(--accent-color);
    color: var(--accent-text-color);
  }

  .secondary-button {
    border: 1px solid var(--border-color);
    background: transparent;
    color: var(--accent-color);
  }

  .primary-button:disabled,
  .secondary-button:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  .primary-button:focus-visible,
  .secondary-button:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }
</style>