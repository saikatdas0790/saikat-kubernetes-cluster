<script lang="ts">
  import { useMachine } from '@xstate/svelte';
  import { goto } from '$app/navigation';
  import { browser } from '$app/env';
  import { page } from '$app/state';
  import { onMount, untrack, type Snippet } from 'svelte';
  import type { SnapshotFrom } from 'xstate';
  import brandMark from '#lib/assets/agent-please-mark.svg';
  import { agentPArt } from '#lib/agentPArt.js';
  import { passkeyMachine } from './_components/PasskeyMachine.js';
  import { desktopHandoffMachine } from './_components/DesktopHandoffMachine.js';

  type AuthLayoutProps = {
    initialSnapshot?: SnapshotFrom<typeof passkeyMachine>;
    interactive?: boolean;
    children?: Snippet;
  };

  let {
    initialSnapshot,
    interactive = true,
    children
  }: AuthLayoutProps = $props();
  const headingIdentifier = $props.id();

  const isLinkRoute = untrack(
    () => interactive && page.url.pathname === '/link'
  );
  const initialLinkCode = untrack(() =>
    isLinkRoute && browser
      ? (new URLSearchParams(window.location.hash.slice(1)).get('code') ?? undefined)
      : undefined
  );
  const { snapshot, send } = useMachine(passkeyMachine, {
    input: { autoLink: isLinkRoute, initialLinkCode },
    snapshot: untrack(() => initialSnapshot)
  });

  const isDesktopRoute = untrack(
    () => interactive && page.url.pathname === '/desktop/sign-in'
  );
  const { snapshot: handoffSnapshot, send: sendHandoff } = useMachine(
    desktopHandoffMachine,
    {
      input: untrack(() => ({
        state: page.url.searchParams.get('state'),
        codeChallenge: page.url.searchParams.get('code_challenge'),
        codeChallengeMethod: page.url.searchParams.get('code_challenge_method'),
        redirectUri: page.url.searchParams.get('redirect_uri'),
        fetch: globalThis.fetch.bind(globalThis)
      }))
    }
  );

  function startScanner(node: HTMLVideoElement) {
    send({ type: 'scanner.ready', videoElement: node });
    return {};
  }

  onMount(() => {
    if (!interactive) return;
    if (isDesktopRoute) {
      sendHandoff({ type: 'handoff.started' });
      return;
    }
    if (page.url.pathname !== '/link') return;
    if (window.location.hash.length > 0) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  });

  $effect(() => {
    if (!interactive || isDesktopRoute) return;
    if ($snapshot.matches('authenticated')) {
      void goto('/', { replaceState: true });
    }
  });

  $effect(() => {
    if (!interactive || !isDesktopRoute) return;
    if (
      $snapshot.matches('authenticated') &&
      $handoffSnapshot.matches('awaitingAuthentication')
    ) {
      sendHandoff({ type: 'authentication.completed' });
    }
  });

  $effect(() => {
    if (!interactive || !isDesktopRoute) return;
    if ($handoffSnapshot.matches('redirecting')) {
      const callbackUrl = $handoffSnapshot.context.callbackUrl;
      if (callbackUrl) {
        window.location.href = callbackUrl;
      }
    }
  });

  function submitCode(event: SubmitEvent) {
    event.preventDefault();
    send({ type: 'code.submitted' });
  }
</script>

<svelte:head>
  <title>Agent Please · Continue with passkey</title>
  <meta
    name="description"
    content="Sign in, create an account, or link this device with a passkey."
  />
</svelte:head>

<main class="page-shell">
  <div class="page-content">
    <header class="auth-header">
      <a class="brand-link" href="/">
        <img class="brand-mark" src={brandMark} alt="" />
        <span>Agent Please</span>
      </a>
      <a class="home-link" href="/">Back to home</a>
    </header>
    <section
      class="auth-card"
    aria-labelledby={headingIdentifier}
    aria-busy={$snapshot.hasTag('busy')}
  >
    <img
      class="agent-p-hero"
      src={agentPArt.welcome.src}
      width="160"
      height="160"
      alt={agentPArt.welcome.alt}
    />
    <div class="brand-lockup">
      <img class="brand-mark" src={brandMark} alt="" />
      <p class="eyebrow">Agent Please</p>
    </div>
    <h1 id={headingIdentifier}>Continue with a passkey</h1>
    <p class="description">
      Use your fingerprint, face, screen lock, or security key. No password needed.
    </p>

    <p
      class="status"
      data-testid="passkey-state"
      data-state={typeof $snapshot.value === 'string'
        ? $snapshot.value
        : Object.keys($snapshot.value)[0]}
      data-substate={typeof $snapshot.value === 'string'
        ? undefined
        : Object.values($snapshot.value)[0]}
      aria-live="polite"
    >
      <span class="status-dot" aria-hidden="true"></span>
      {#if $snapshot.matches('checkingSupport')}
        Checking passkey support…
      {:else if $snapshot.matches('unsupported')}
        Passkeys unavailable
      {:else if $snapshot.matches('idle')}
        Ready to continue
      {:else if $snapshot.matches('requestingLoginOptions')}
        Preparing passkey…
      {:else if $snapshot.matches('awaitingLoginPasskey')}
        Waiting for your passkey…
      {:else if $snapshot.matches('verifyingLogin')}
        Verifying your passkey…
      {:else if $snapshot.matches('choosingPath')}
        No passkey was used
      {:else if $snapshot.matches('creatingAccount')}
        Creating your account…
      {:else if $snapshot.matches('linkingDevice')}
        Linking this device…
      {:else if $snapshot.matches('authenticated')}
        Signed in
      {:else}
        Something went wrong
      {/if}
    </p>

    {#if isDesktopRoute}
      <p
        class="status"
        data-testid="desktop-handoff-state"
        data-state={$handoffSnapshot.value}
        aria-live="polite"
      >
        <span class="status-dot" aria-hidden="true"></span>
        {#if $handoffSnapshot.matches('validatingInput')}
          Checking desktop sign-in request…
        {:else if $handoffSnapshot.matches('creatingHandoff')}
          Creating secure desktop handoff…
        {:else if $handoffSnapshot.matches('awaitingAuthentication')}
          Sign in to continue to Agent Please desktop
        {:else if $handoffSnapshot.matches('readyToReturn')}
          Ready to return to Agent Please
        {:else if $handoffSnapshot.matches('redirecting')}
          Returning to Agent Please…
        {:else}
          Desktop sign-in failed
        {/if}
      </p>
    {/if}

    <noscript>
      <p class="message">JavaScript is required to use a passkey.</p>
    </noscript>

    {#if isDesktopRoute && ($handoffSnapshot.matches('validatingInput') || $handoffSnapshot.matches('creatingHandoff'))}
      <p class="message" data-testid="desktop-handoff-progress">
        Preparing your secure return to Agent Please…
      </p>
    {:else if isDesktopRoute && $handoffSnapshot.matches('failed')}
      <p class="error-message" role="alert" data-testid="desktop-handoff-error">
        {$handoffSnapshot.context.errorMessage ??
          'Desktop sign-in could not be started.'}
      </p>
    {:else if isDesktopRoute && $handoffSnapshot.matches('readyToReturn')}
      <div class="success-panel" data-testid="desktop-handoff-ready">
        <p class="success-title">
          Welcome, {$handoffSnapshot.context.user?.displayName}
        </p>
        <p class="message">Your desktop sign-in is ready.</p>
        <button
          type="button"
          class="primary-button"
          data-testid="desktop-return-button"
          disabled={!interactive}
          onclick={() => sendHandoff({ type: 'return.requested' })}
        >
          Return to Agent Please
        </button>
      </div>
    {:else if isDesktopRoute && $handoffSnapshot.matches('redirecting')}
      <p class="message" data-testid="desktop-handoff-redirecting">
        Returning to Agent Please…
      </p>
    {:else if isDesktopRoute && $snapshot.matches('authenticated')}
      <p class="message" data-testid="desktop-handoff-completing">
        Completing desktop sign-in…
      </p>
    {:else if $snapshot.matches('unsupported')}
      <p class="message">
        This browser does not support passkeys. Try a current version of Chrome, Safari,
        or Edge.
      </p>
    {:else if $snapshot.matches('authenticated')}
      <div class="success-panel">
        <p class="success-title">Welcome, {$snapshot.context.user?.displayName}</p>
        <a class="continue-link" href="/">Continue to Agent Please</a>
      </div>
    {:else if $snapshot.matches('choosingPath')}
      <p class="message">
        Create a new account, or link this device to an account that is already signed
        in on another device.
      </p>
      <div class="actions">
        <button
          type="button"
          class="primary-button"
          data-testid="create-account-button"
          disabled={!interactive}
          onclick={() => send({ type: 'create.requested' })}
        >
          Create a new account
        </button>
        <button
          type="button"
          class="secondary-button"
          data-testid="link-device-button"
          disabled={!interactive}
          onclick={() => send({ type: 'link.requested' })}
        >
          Link this device
        </button>
        <button
          type="button"
          class="secondary-button"
          disabled={!interactive}
          onclick={() => send({ type: 'continue.requested' })}
        >
          Try passkey again
        </button>
      </div>
    {:else if $snapshot.matches({ linkingDevice: 'enteringCode' })}
      <form onsubmit={submitCode}>
        <label>
          <span>Pairing words</span>
          <input
            type="text"
            name="code"
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
            required
            value={$snapshot.context.code}
            disabled={!interactive}
            oninput={(event) =>
              send({ type: 'code.changed', code: event.currentTarget.value })}
          />
        </label>
        <div class="actions">
          <button
            type="submit"
            class="primary-button"
            data-testid="link-code-submit"
            disabled={!interactive || $snapshot.context.code.trim().length === 0}
          >
            Link this device
          </button>
          <button
            type="button"
            class="secondary-button"
            data-testid="scan-qr-button"
            disabled={!interactive}
            onclick={() => send({ type: 'scan.requested' })}
          >
            Scan QR code
          </button>
        </div>
      </form>
    {:else if $snapshot.matches({ linkingDevice: 'scanning' }) || $snapshot.matches({ linkingDevice: 'readingQrCode' })}
      <div class="scanner">
        <p class="message">
          {$snapshot.matches({ linkingDevice: 'scanning' }) ||
          $snapshot.context.scannerState === 'requestingPermission'
            ? 'Requesting camera access…'
            : 'Point your camera at the QR code.'}
        </p>
        <!-- svelte-ignore a11y_media_has_caption -->
        <video use:startScanner autoplay playsinline muted></video>
        <button
          type="button"
          class="secondary-button"
          disabled={!interactive}
          onclick={() => send({ type: 'scan.cancelled' })}
        >
          Cancel scan
        </button>
      </div>
    {:else if $snapshot.matches({ linkingDevice: 'scannerFailed' })}
      <div class="scanner">
        <p class="error-message" role="alert">{$snapshot.context.errorMessage}</p>
        <div class="actions">
          <button
            type="button"
            class="primary-button"
            disabled={!interactive}
            onclick={() => send({ type: 'scan.retry' })}
          >
            Try camera again
          </button>
          <button
            type="button"
            class="secondary-button"
            disabled={!interactive}
            onclick={() => send({ type: 'scan.cancelled' })}
          >
            Enter code instead
          </button>
        </div>
      </div>
    {:else if $snapshot.matches('failed')}
      {#if $snapshot.context.errorMessage}
        <p class="error-message" role="alert">{$snapshot.context.errorMessage}</p>
      {/if}
      <button
        type="button"
        class="primary-button"
        data-testid="passkey-retry-button"
        disabled={!interactive}
        onclick={() => send({ type: 'retry.requested' })}
      >
        Try again
      </button>
    {:else if $snapshot.matches('idle')}
      <div class="actions">
        <button
          type="button"
          class="primary-button"
          data-testid="passkey-login-button"
          disabled={!interactive}
          onclick={() => send({ type: 'continue.requested' })}
        >
          Continue with passkey
        </button>
        <button
          type="button"
          class="secondary-button"
          data-testid="create-account-button"
          disabled={!interactive}
          onclick={() => send({ type: 'create.requested' })}
        >
          Create a new account
        </button>
      </div>
    {:else if !$snapshot.matches('checkingSupport')}
      <button
        type="button"
        class="primary-button"
        data-testid="passkey-login-button"
        disabled={!interactive || $snapshot.hasTag('busy')}
        onclick={() => send({ type: 'continue.requested' })}
      >
        {#if $snapshot.hasTag('busy')}
          Waiting…
        {:else}
          Continue with passkey
        {/if}
      </button>
    {/if}

    {#if $snapshot.matches('idle')}
      <p class="note">
        Create an account with a passkey, or link this device from an account that is
        already signed in.
      </p>
    {/if}
  </section>
  </div>
</main>

{@render children?.()}

<style>
  .page-shell {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 2rem 1.25rem;
  }

  .page-content {
    width: min(100%, 34rem);
  }

  .auth-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 1rem;
  }

  .brand-link {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    color: var(--text-color);
    font-weight: 800;
    text-decoration: none;
  }

  .brand-mark {
    width: 2rem;
    height: 2rem;
    border-radius: 0.6rem;
  }

  .home-link {
    color: var(--accent-color);
    font-weight: 600;
    text-decoration: none;
  }

  .brand-link:focus-visible,
  .home-link:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  .auth-card {
    width: min(100%, 32rem);
    padding: clamp(1.5rem, 5vw, 3rem);
    border: 1px solid var(--border-color);
    border-radius: 1.5rem;
    background: var(--card-background);
    box-shadow: 0 1.5rem 4rem var(--shadow-color);
    text-align: center;
  }

  .agent-p-hero {
    display: block;
    width: 10rem;
    height: auto;
    margin: 0 auto 0.75rem;
  }

  .brand-lockup {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
    margin-bottom: 0.75rem;
  }

  .brand-mark {
    width: 2rem;
    height: 2rem;
    border-radius: 0.6rem;
  }

  .eyebrow {
    margin: 0;
    color: var(--accent-color);
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
  }

  h1 {
    margin: 0;
    font-size: clamp(2rem, 7vw, 3rem);
    letter-spacing: -0.04em;
  }

  .description {
    margin: 1rem auto 0;
    max-width: 24rem;
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .status {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    margin: 1.5rem 0;
    color: var(--muted-text-color);
    font-size: 0.875rem;
  }

  .status-dot {
    width: 0.55rem;
    height: 0.55rem;
    border-radius: 999px;
    background: var(--accent-color);
  }

  .status[data-state='failed'] .status-dot,
  .status[data-state='unsupported'] .status-dot {
    background: var(--error-color);
  }

  .status[data-state='validatingInput'] .status-dot,
  .status[data-state='creatingHandoff'] .status-dot,
  .status[data-state='redirecting'] .status-dot {
    animation: pulse 1s ease-in-out infinite alternate;
  }

  .status[data-state='requestingLoginOptions'] .status-dot,
  .status[data-state='awaitingLoginPasskey'] .status-dot,
  .status[data-state='verifyingLogin'] .status-dot,
  .status[data-state='creatingAccount'] .status-dot,
  .status[data-state='linkingDevice'] .status-dot {
    animation: pulse 1s ease-in-out infinite alternate;
  }

  .message,
  .note {
    margin: 1rem auto 0;
    max-width: 24rem;
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .note {
    font-size: 0.8125rem;
  }

  .error-message {
    margin: 1.25rem 0 0;
    padding: 0.875rem 1rem;
    border: 1px solid var(--error-border-color);
    border-radius: 0.75rem;
    background: var(--error-background);
    color: var(--error-color);
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.75rem;
    margin-top: 1.5rem;
  }

  .primary-button,
  .secondary-button,
  .continue-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.875rem;
    padding: 0.75rem 1.25rem;
    border-radius: 999px;
    font-weight: 700;
    text-decoration: none;
    cursor: pointer;
  }

  .primary-button,
  .continue-link {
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
  .secondary-button:focus-visible,
  .continue-link:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  form {
    margin-top: 1.5rem;
  }

  label {
    display: grid;
    gap: 0.5rem;
    text-align: left;
    font-weight: 600;
  }

  input {
    width: 100%;
    min-height: 2.875rem;
    padding: 0.75rem 1rem;
    border: 1px solid var(--border-color);
    border-radius: 0.75rem;
    background: var(--card-background);
    color: inherit;
    font: inherit;
  }

  .scanner {
    display: grid;
    gap: 1rem;
    justify-items: center;
  }

  video {
    width: min(100%, 20rem);
    aspect-ratio: 1;
    border-radius: 1rem;
    background: #000;
    object-fit: cover;
  }

  .success-panel {
    display: grid;
    gap: 1rem;
    justify-items: center;
  }

  .success-title {
    margin: 0;
    font-weight: 700;
  }

  @keyframes pulse {
    from {
      opacity: 0.4;
    }
    to {
      opacity: 1;
    }
  }
</style>