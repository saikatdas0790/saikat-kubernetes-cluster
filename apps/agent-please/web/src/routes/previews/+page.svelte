<script lang="ts">
  import DeviceEnrollmentScreen from '../_components/DeviceEnrollmentScreen.svelte';
  import LiveConversationScreen from '../_components/LiveConversationScreen.svelte';
  import {
    createInitialLiveConversationContext,
    liveConversationMachine,
    type LiveConversationContext
  } from '../_components/LiveConversationMachine.js';
  import type { LiveConversationPorts } from '../_components/LiveConversationMachine.js';
  import AuthLayout from '../(auth)/+layout.svelte';
  import HomePage from '../+page.svelte';
  import AppShell from '#lib/shared-components/organisms/AppShell.svelte';
  import AgentPFace from '#lib/shared-components/atoms/AgentPFace.svelte';
  import { agentPArt } from '#lib/agentPArt.js';
  import {
    createInitialPasskeyContext,
    passkeyMachine
  } from '../(auth)/_components/PasskeyMachine.js';
  import RiggedAgentPFace from './_components/RiggedAgentPFace.svelte';
  import TrueThreeDAgentPFace from './_components/TrueThreeDAgentPFace.svelte';

  let speaking = $state(true);

  const paletteOptions = [
    { name: 'Panda Jade (default)', className: 'panda-jade', description: 'Pale sage in light mode; neutral charcoal with jade accents inspired by P’s eyes in dark mode.' },
    { name: 'Plum', className: 'plum', description: 'Soft lilac in light mode; neutral charcoal with violet accents in dark mode.' }
  ] as const;
  const colorSchemes = ['light', 'dark'] as const;

  const previewUser = {
    id: 'preview-user-id',
    name: 'user-preview-user-id',
    displayName: 'Agent Please user'
  };
  const authenticatedData = {
    authenticated: true as const,
    user: previewUser,
    loadErrorMessage: null,
    serverUnavailable: false as const
  };
  const passkeyContext = (
    overrides: Partial<ReturnType<typeof createInitialPasskeyContext>> = {}
  ) => ({
    ...createInitialPasskeyContext({}),
    ...overrides
  });
  const idleSnapshot = passkeyMachine.resolveState({
    value: 'idle',
    context: passkeyContext()
  });
  const choosingPathSnapshot = passkeyMachine.resolveState({
    value: 'choosingPath',
    context: passkeyContext()
  });
  const authenticatedSnapshot = passkeyMachine.resolveState({
    value: 'authenticated',
    context: passkeyContext({ user: previewUser })
  });
  const failedSnapshot = passkeyMachine.resolveState({
    value: 'failed',
    context: passkeyContext({
      errorMessage: 'The passkey request could not be completed.'
    })
  });

  const previewLivePorts: LiveConversationPorts = {
    getUserMedia: async () => {
      throw new Error('Preview microphone is unavailable.');
    },
    createAudioContext: () => {
      throw new Error('Preview audio is unavailable.');
    },
    prepareWebRtcSession: async () => {
      throw new Error('Preview WebRTC is unavailable.');
    },
    createLiveSession: async () => {
      throw new Error('Preview live sessions are unavailable.');
    },
    openTransport: async () => {
      throw new Error('Preview transports are unavailable.');
    },
    saveConversation: async () => {},
    now: () => 0
  };
  const liveContext = (
    overrides: Partial<LiveConversationContext> = {}
  ): LiveConversationContext => ({
    ...createInitialLiveConversationContext({
      userId: 'preview-user-id',
      ports: previewLivePorts
    }),
    ...overrides
  });
  type LivePreviewState =
    | 'idle'
    | 'requestingPermission'
    | 'creatingSession'
    | 'connecting'
    | 'listening'
    | 'thinking'
    | 'speaking'
    | 'reconnecting'
    | 'failed'
    | 'ended';
  const liveSnapshot = (
    state: LivePreviewState,
    context: Partial<LiveConversationContext> = {}
  ) =>
    liveConversationMachine.resolveState({
      value: state,
      context: liveContext(context)
    });
  const previewTranscripts = [
    {
      id: 'user-1',
      role: 'user' as const,
      text: 'Can you find a quiet place for dinner?'
    },
    {
      id: 'assistant-1',
      role: 'assistant' as const,
      text: 'I found three calm restaurants nearby.'
    }
  ];
</script>

<h1>Offline fixture previews</h1>

<section class="face-variations" aria-labelledby="face-variations-heading">
  <div class="face-variations-header">
    <div>
      <h2 id="face-variations-heading">Agent P speaking-face variations</h2>
      <p>
        Compare the current frame swap, a Rive-style 2.5D rig, and a true 3D
        head. All three are driven by the same speaking toggle.
      </p>
    </div>
    <button type="button" onclick={() => (speaking = !speaking)}>
      {speaking ? 'Stop speaking' : 'Start speaking'}
    </button>
  </div>
  <div class="face-grid">
    <article>
      <div class="face-stage">
        <AgentPFace {speaking} size={192} />
      </div>
      <h3>1. Frame swap</h3>
      <p>Two rendered frames, alternating while speaking.</p>
    </article>
    <article>
      <div class="face-stage">
        <RiggedAgentPFace {speaking} />
      </div>
      <h3>2. Rive-style 2.5D rig</h3>
      <p>Separate head, eye, jaw, and mouth layers with parallax motion.</p>
    </article>
    <article>
      <div class="face-stage">
        <TrueThreeDAgentPFace {speaking} />
      </div>
      <h3>3. 3D-render layered rig</h3>
      <p>
        Nano Banana 3 renders of the reference character. The head sways and
        breathes in 3D perspective; mouth frames are masked to the muzzle so
        the eyes and fur never flicker.
      </p>
    </article>
  </div>
</section>

<h2>App shell: navigation</h2>
<AppShell user={previewUser}>
  <p>Signed-in navigation preview content.</p>
</AppShell>

<section class="brand-previews" aria-labelledby="palette-heading">
  <h2 id="palette-heading">Agent Please palette options</h2>
  <p>Compare the same passkey screen and native typography in Plum and Panda Jade.</p>
  <div class="palette-grid">
    {#each colorSchemes as colorScheme (colorScheme)}
      {#each paletteOptions as option (option.name)}
        <article class="palette-preview {option.className} {colorScheme}">
          <h3>{option.name} · {colorScheme}</h3>
          <p>{option.description}</p>
          <AuthLayout initialSnapshot={idleSnapshot} interactive={false} />
        </article>
      {/each}
    {/each}
  </div>

  <h2>Agent P 3D pose library</h2>
  <div class="pose-grid">
    {#each Object.entries(agentPArt) as [name, art] (name)}
      <figure>
        <img src={art.src} width="256" height="256" alt={art.alt} />
        <figcaption>{name}</figcaption>
      </figure>
    {/each}
  </div>
</section>

<h2>Passkey: idle</h2>
<AuthLayout initialSnapshot={idleSnapshot} interactive={false} />

<h2>Passkey: choose path</h2>
<AuthLayout initialSnapshot={choosingPathSnapshot} interactive={false} />

<h2>Passkey: authenticated</h2>
<AuthLayout initialSnapshot={authenticatedSnapshot} interactive={false} />

<h2>Passkey: failed</h2>
<AuthLayout initialSnapshot={failedSnapshot} interactive={false} />

<h2>Device enrollment: idle</h2>
<DeviceEnrollmentScreen userId="preview-user-id" previewState="idle" />

<h2>Device enrollment: showing code</h2>
<DeviceEnrollmentScreen userId="preview-user-id" previewState="showing" />

<h2>Device enrollment: linked</h2>
<DeviceEnrollmentScreen userId="preview-user-id" previewState="consumed" />

<h2>Live conversation: idle</h2>
<LiveConversationScreen
  userId="preview-user-id"
  interactive={false}
  initialSnapshot={liveSnapshot('idle')}
/>

<h2>Live conversation: requesting permission</h2>
<LiveConversationScreen
  userId="preview-user-id"
  interactive={false}
  initialSnapshot={liveSnapshot('requestingPermission')}
/>

<h2>Live conversation: creating session</h2>
<LiveConversationScreen
  userId="preview-user-id"
  interactive={false}
  initialSnapshot={liveSnapshot('creatingSession', { attempt: 1 })}
/>

<h2>Live conversation: connecting</h2>
<LiveConversationScreen
  userId="preview-user-id"
  interactive={false}
  initialSnapshot={liveSnapshot('connecting', {
    provider: 'vertex-gemini',
    sessionId: 'preview-session',
    attempt: 1
  })}
/>

<h2>Live conversation: listening</h2>
<LiveConversationScreen
  userId="preview-user-id"
  interactive={false}
  initialSnapshot={liveSnapshot('listening', {
    provider: 'vertex-gemini',
    sessionId: 'preview-session',
    transcripts: previewTranscripts.slice(0, 1),
    muted: true
  })}
/>

<h2>Live conversation: thinking</h2>
<LiveConversationScreen
  userId="preview-user-id"
  interactive={false}
  initialSnapshot={liveSnapshot('thinking', {
    provider: 'amazon-nova-sonic',
    sessionId: 'preview-session',
    transcripts: previewTranscripts.slice(0, 1)
  })}
/>

<h2>Live conversation: speaking</h2>
<LiveConversationScreen
  userId="preview-user-id"
  interactive={false}
  initialSnapshot={liveSnapshot('speaking', {
    provider: 'azure-gpt-live',
    sessionId: 'preview-session',
    transcripts: previewTranscripts,
    assistantAudioStarted: true
  })}
/>

<h2>Live conversation: reconnecting</h2>
<LiveConversationScreen
  userId="preview-user-id"
  interactive={false}
  initialSnapshot={liveSnapshot('reconnecting', {
    provider: 'vertex-gemini',
    sessionId: 'preview-session',
    excludedProviders: ['vertex-gemini'],
    attempt: 2,
    reconnectAttempts: 1
  })}
/>

<h2>Live conversation: failed</h2>
<LiveConversationScreen
  userId="preview-user-id"
  interactive={false}
  initialSnapshot={liveSnapshot('failed', {
    error: {
      code: 'rate_limited',
      message: 'The live provider is at capacity. Try again shortly.',
      retryable: true
    }
  })}
/>

<h2>Live conversation: ended</h2>
<LiveConversationScreen
  userId="preview-user-id"
  interactive={false}
  initialSnapshot={liveSnapshot('ended', {
    provider: 'vertex-gemini',
    transcripts: previewTranscripts
  })}
/>

<h2>Home: signed in</h2>
<HomePage data={authenticatedData} params={{}} form={null} />

<style>
  .brand-previews {
    max-width: 64rem;
    margin-inline: auto;
    padding: 1rem;
  }

  .face-variations {
    max-width: 72rem;
    margin: 2rem auto;
    padding: 1.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1.25rem;
    background: var(--card-background);
  }

  .face-variations-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.5rem;
  }

  .face-variations-header h2 {
    margin: 0;
  }

  .face-variations-header p {
    margin: 0.5rem 0 0;
    color: var(--muted-text-color);
  }

  .face-variations-header button {
    flex-shrink: 0;
    min-height: 2.75rem;
    padding: 0.65rem 1rem;
    border: 1px solid var(--border-color);
    border-radius: 999px;
    background: var(--accent-color);
    color: var(--accent-text-color);
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }

  .face-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
    gap: 1rem;
    margin-top: 1.5rem;
  }

  .face-grid article {
    padding: 1rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--page-background);
  }

  .face-grid h3 {
    margin: 1rem 0 0.35rem;
  }

  .face-grid p {
    margin: 0;
    color: var(--muted-text-color);
    line-height: 1.5;
  }

  .face-stage {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 14rem;
  }

  .palette-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr));
    gap: 1rem;
  }

  .palette-preview {
    background: var(--page-background);
    color: var(--text-color);
    border: 1px solid var(--border-color);
    border-radius: 1rem;
  }

  .palette-preview h3,
  .palette-preview > p {
    margin: 1rem 1rem 0;
  }

  .palette-preview :global(.page-shell) {
    min-height: auto;
    padding: 1rem;
  }

  .palette-preview :global(.primary-button:disabled) {
    opacity: 1;
  }

  .palette-preview.light {
    color-scheme: light;
  }

  .palette-preview.dark {
    color-scheme: dark;
  }

  .plum {
    --page-background: light-dark(#f0eaf5, #141414);
    --card-background: light-dark(#fdf9ff, #212121);
    --text-color: light-dark(#281d31, #f4f4f4);
    --muted-text-color: light-dark(#62536b, #bcbcbc);
    --border-color: light-dark(#dcd0e4, #3b3b3b);
    --accent-color: light-dark(#64388e, #dbb8ff);
    --focus-color: var(--accent-color);
  }

  .pose-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
    gap: 1rem;
  }

  .pose-grid figure {
    margin: 0;
    padding: 0.75rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: #fffaf3;
    text-align: center;
  }

  .pose-grid img {
    width: 100%;
    height: auto;
  }

  .pose-grid figcaption {
    color: var(--muted-text-color);
    font-size: 0.75rem;
  }
</style>
