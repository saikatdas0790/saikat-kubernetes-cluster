<script module lang="ts">
  import type { PasskeyUser as PasskeyUserFixture } from '#lib/authTypes.js';

  export const previewPasskeyUser: PasskeyUserFixture = {
    id: 'preview-user-id',
    name: 'ada@example.com',
    displayName: 'Ada Lovelace'
  };

  export type PasskeyLoginPreviewState =
    | 'checkingSupport'
    | 'unsupported'
    | 'idle'
    | 'requestingOptions'
    | 'awaitingPasskey'
    | 'verifying'
    | 'authenticated'
    | 'failed';
</script>

<script lang="ts">
  import { browserSupportsWebAuthn } from '@simplewebauthn/browser';
  import { useMachine } from '@xstate/svelte';
  import { onMount } from 'svelte';
  import { passkeyLoginMachine } from './PasskeyLoginMachine.js';
  import type { PasskeyUser } from '#lib/authTypes.js';

  type PasskeyLoginScreenProps = {
    previewState?: PasskeyLoginPreviewState | null;
    previewUser?: PasskeyUser;
    previewErrorMessage?: string;
  };

  let {
    previewState = null,
    previewUser = previewPasskeyUser,
    previewErrorMessage = 'Passkey verification request returned HTTP 404: not found'
  }: PasskeyLoginScreenProps = $props();

  const { snapshot, send } = useMachine(passkeyLoginMachine);
  const state = $derived(previewState ?? $snapshot.value);
  const session = $derived(
    previewState === null
      ? $snapshot.context.session
      : previewState === 'authenticated'
        ? { user: previewUser }
        : null
  );
  const errorMessage = $derived(
    previewState === null
      ? $snapshot.context.errorMessage
      : previewState === 'failed'
        ? previewErrorMessage
        : null
  );
  const canSignIn = $derived(state === 'idle' || state === 'failed');
  const isBusy = $derived(
    state === 'requestingOptions' || state === 'awaitingPasskey' || state === 'verifying'
  );

  onMount(() => {
    send({ type: 'support.checked', supported: browserSupportsWebAuthn() });
  });
</script>

<svelte:head>
  <title>Agent Please · Sign in</title>
  <meta
    name="description"
    content="Sign in to Agent Please with a passkey. No password required."
  />
</svelte:head>

<main class="page-shell">
  <section class="login-card" aria-labelledby="login-heading" aria-busy={isBusy}>
    <p class="eyebrow">Agent Please</p>
    <h1 id="login-heading">Sign in with a passkey</h1>
    <p class="description">
      Use your fingerprint, face, screen lock, or security key. No password needed.
    </p>

    <p class="status" data-testid="passkey-state" data-state={state} aria-live="polite">
      <span class="status-dot" aria-hidden="true"></span>
      {#if state === 'checkingSupport'}
        Checking passkey support…
      {:else if state === 'unsupported'}
        Passkeys unavailable
      {:else if state === 'idle'}
        Ready to sign in
      {:else if state === 'requestingOptions'}
        Preparing sign-in…
      {:else if state === 'awaitingPasskey'}
        Waiting for your passkey…
      {:else if state === 'verifying'}
        Verifying your passkey…
      {:else if state === 'authenticated'}
        Signed in
      {:else}
        Sign-in failed
      {/if}
    </p>

    <noscript>
      <p class="message">JavaScript is required to sign in with a passkey.</p>
    </noscript>

    {#if state === 'unsupported'}
      <p class="message">
        This browser does not support passkeys. Try a current version of Chrome, Safari,
        or Edge.
      </p>
    {:else if state === 'authenticated' && session}
      <div class="success-panel">
        <p class="success-title">Welcome, {session.user.displayName}</p>
        <p class="user-name">{session.user.name}</p>
        <a class="continue-link" href="/">Continue to counter</a>
      </div>
    {:else}
      {#if errorMessage}
        <p class="error-message" role="alert">{errorMessage}</p>
      {/if}

      {#if state !== 'checkingSupport'}
        <button
          type="button"
          data-testid="passkey-login-button"
          disabled={previewState !== null || !canSignIn || isBusy}
          onclick={() => send({ type: 'login.requested' })}
        >
          {#if isBusy}
            Waiting…
          {:else if state === 'failed'}
            Try again
          {:else}
            Sign in with passkey
          {/if}
        </button>
      {/if}

      {#if state === 'idle' || state === 'failed'}
        <p class="note">
          New here? <a href="/register">Create an account</a>.
        </p>
      {/if}

      {#if state === 'idle'}
        <p class="note">
          Your browser will ask you to use a passkey on this device or another device.
        </p>
      {/if}
    {/if}
  </section>
</main>

<style>
  .page-shell {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 2rem 1.25rem;
  }

  .login-card {
    width: min(100%, 32rem);
    padding: clamp(1.5rem, 5vw, 3rem);
    border: 1px solid var(--border-color);
    border-radius: 1.5rem;
    background: var(--card-background);
    box-shadow: 0 1.5rem 4rem var(--shadow-color);
    text-align: center;
  }

  .eyebrow {
    margin: 0 0 0.75rem;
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

  .status[data-state='requestingOptions'] .status-dot,
  .status[data-state='awaitingPasskey'] .status-dot,
  .status[data-state='verifying'] .status-dot {
    animation: pulse 1s ease-in-out infinite alternate;
  }

  .message,
  .note {
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .error-message {
    margin: 0 0 1.25rem;
    padding: 0.875rem 1rem;
    border: 1px solid var(--error-border-color);
    border-radius: 0.75rem;
    background: var(--error-background);
    color: var(--error-color);
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  button,
  .continue-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.875rem;
    padding: 0.75rem 1.25rem;
    border: 0;
    border-radius: 999px;
    background: var(--accent-color);
    color: var(--accent-text-color);
    font: inherit;
    font-weight: 700;
    text-decoration: none;
    cursor: pointer;
  }

  button:disabled {
    cursor: wait;
    opacity: 0.65;
  }

  button:focus-visible,
  .continue-link:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  .note {
    margin: 1rem auto 0;
    max-width: 22rem;
    font-size: 0.8125rem;
  }

  .note a {
    color: var(--accent-color);
    font-weight: 700;
    text-underline-offset: 0.2em;
  }

  .success-panel {
    padding: 1.25rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
  }

  .success-title {
    margin: 0;
    font-size: 1.25rem;
    font-weight: 700;
  }

  .user-name {
    margin: 0.5rem 0 1.25rem;
    color: var(--muted-text-color);
    overflow-wrap: anywhere;
  }

  @keyframes pulse {
    from {
      opacity: 0.35;
    }
    to {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .status[data-state='requestingOptions'] .status-dot,
    .status[data-state='awaitingPasskey'] .status-dot,
    .status[data-state='verifying'] .status-dot {
      animation: none;
    }
  }
</style>