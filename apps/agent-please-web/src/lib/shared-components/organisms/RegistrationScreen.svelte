<script module lang="ts">
  import type { PasskeyUser as PasskeyUserFixture } from '#lib/authTypes.js';

  export const previewRegistrationUser: PasskeyUserFixture = {
    id: 'preview-user-id',
    name: 'ada@example.com',
    displayName: 'Ada Lovelace'
  };

  export type RegistrationPreviewState =
    | 'idle'
    | 'requestingOptions'
    | 'awaitingPasskey'
    | 'submitting'
    | 'registered'
    | 'failed';
</script>

<script lang="ts">
  import { useMachine } from '@xstate/svelte';
  import { untrack } from 'svelte';
  import { registrationMachine } from './RegistrationMachine.js';
  import type { PasskeyUser } from '#lib/authTypes.js';

  type RegistrationScreenProps = {
    previewState?: RegistrationPreviewState | null;
    previewUser?: PasskeyUser;
    previewErrorMessage?: string;
  };

  let {
    previewState = null,
    previewUser = previewRegistrationUser,
    previewErrorMessage = 'Passkey registration request returned HTTP 500: registration failed'
  }: RegistrationScreenProps = $props();

  let name = $state(untrack(() => previewUser.name));
  let displayName = $state(untrack(() => previewUser.displayName));
  const { snapshot, send } = useMachine(registrationMachine);
  const currentState = $derived(previewState ?? $snapshot.value);
  const user = $derived(
    previewState === null
      ? $snapshot.context.user
      : previewState === 'registered'
        ? previewUser
        : null
  );
  const errorMessage = $derived(
    previewState === null
      ? $snapshot.context.errorMessage
      : previewState === 'failed'
        ? previewErrorMessage
        : null
  );
  const isBusy = $derived(
    currentState === 'requestingOptions' ||
      currentState === 'awaitingPasskey' ||
      currentState === 'submitting'
  );
  const canSubmit = $derived(
    (currentState === 'idle' || currentState === 'failed') &&
      name.trim().length > 0 &&
      displayName.trim().length > 0
  );

  function submitRegistration(event: SubmitEvent) {
    event.preventDefault();
    if (!canSubmit || isBusy) return;
    send({ type: 'registration.started', name: name.trim(), displayName: displayName.trim() });
  }
</script>

<svelte:head>
  <title>Agent Please · Create account</title>
  <meta
    name="description"
    content="Create an Agent Please account with a passkey. No password required."
  />
</svelte:head>

<main class="page-shell">
  <section class="registration-card" aria-labelledby="registration-heading" aria-busy={isBusy}>
    <p class="eyebrow">Agent Please</p>
    <h1 id="registration-heading">Create your account</h1>
    <p class="description">
      Choose a passkey to sign in with your fingerprint, face, screen lock, or security key.
    </p>

    <p
      class="status"
      data-testid="registration-state"
      data-state={currentState}
      aria-live="polite"
    >
      <span class="status-dot" aria-hidden="true"></span>
      {#if currentState === 'idle'}
        Ready to create your account
      {:else if currentState === 'requestingOptions'}
        Preparing passkey…
      {:else if currentState === 'awaitingPasskey'}
        Waiting for your passkey…
      {:else if currentState === 'submitting'}
        Creating your account…
      {:else if currentState === 'registered'}
        Account created
      {:else}
        Registration failed
      {/if}
    </p>

    {#if currentState === 'registered' && user}
      <div class="success-panel">
        <p class="success-title">Welcome, {user.displayName}</p>
        <p class="user-name">{user.name}</p>
        <a class="continue-link" href="/login">Continue to sign in</a>
      </div>
    {:else}
      {#if errorMessage}
        <p class="error-message" role="alert">{errorMessage}</p>
      {/if}

      <form onsubmit={submitRegistration}>
        <label>
          <span>Email or username</span>
          <input
            type="text"
            name="name"
            autocomplete="username"
            required
            maxlength="200"
            bind:value={name}
            disabled={previewState !== null || isBusy}
          />
        </label>
        <label>
          <span>Display name</span>
          <input
            type="text"
            name="displayName"
            autocomplete="name"
            required
            maxlength="200"
            bind:value={displayName}
            disabled={previewState !== null || isBusy}
          />
        </label>
        <button
          type="submit"
          data-testid="registration-submit-button"
          disabled={previewState !== null || !canSubmit || isBusy}
        >
          {#if isBusy}
            Creating…
          {:else if currentState === 'failed'}
            Try again
          {:else}
            Create account with passkey
          {/if}
        </button>
      </form>

      <p class="note">
        Already have an account? <a href="/login">Sign in</a>.
      </p>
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

  .registration-card {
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

  .status[data-state='failed'] .status-dot {
    background: var(--error-color);
  }

  .status[data-state='requestingOptions'] .status-dot,
  .status[data-state='awaitingPasskey'] .status-dot,
  .status[data-state='submitting'] .status-dot {
    animation: pulse 1s ease-in-out infinite alternate;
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

  form {
    display: grid;
    gap: 1rem;
    text-align: left;
  }

  label {
    display: grid;
    gap: 0.4rem;
    color: var(--muted-text-color);
    font-size: 0.875rem;
  }

  input {
    min-height: 2.75rem;
    padding: 0.65rem 0.8rem;
    border: 1px solid var(--border-color);
    border-radius: 0.65rem;
    background: var(--card-background);
    color: inherit;
    font: inherit;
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
  .continue-link:focus-visible,
  a:focus-visible,
  input:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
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

  .note {
    margin: 1rem auto 0;
    color: var(--muted-text-color);
    font-size: 0.8125rem;
    line-height: 1.6;
  }

  .note a {
    color: var(--accent-color);
    font-weight: 700;
    text-underline-offset: 0.2em;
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
    .status[data-state='submitting'] .status-dot {
      animation: none;
    }
  }
</style>
