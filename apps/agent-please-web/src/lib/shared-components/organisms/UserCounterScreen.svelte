<script module lang="ts">
  import type { PasskeyUser as PasskeyUserFixture } from '#lib/authTypes.js';

  export const previewUser: PasskeyUserFixture = {
    id: 'preview-user-id',
    name: 'ada@example.com',
    displayName: 'Ada Lovelace'
  };

  export type UserCounterPreviewState =
    | 'ready'
    | 'incrementing'
    | 'failed'
    | 'signingOut'
    | 'signedOut';
</script>

<script lang="ts">
  import { useMachine } from '@xstate/svelte';
  import { untrack } from 'svelte';
  import type { PasskeyUser } from '#lib/authTypes.js';
  import { userCounterMachine } from './UserCounterMachine.js';

  type UserCounterScreenProps = {
    user?: PasskeyUser;
    counter?: number;
    errorMessage?: string | null;
    previewState?: UserCounterPreviewState | null;
  };

  let {
    user = previewUser,
    counter = 42,
    errorMessage = null,
    previewState = null
  }: UserCounterScreenProps = $props();

  const { snapshot, send } = useMachine(userCounterMachine, {
    input: untrack(() => ({ user, counter, errorMessage }))
  });
  const state = $derived(previewState ?? $snapshot.value);
  const currentUser = $derived(previewState === null ? $snapshot.context.user : user);
  const currentCounter = $derived(
    previewState === null ? $snapshot.context.counter : counter
  );
  const currentError = $derived(
    previewState === null
      ? $snapshot.context.errorMessage
      : previewState === 'failed'
        ? errorMessage
        : null
  );
  const isBusy = $derived(state === 'incrementing' || state === 'signingOut');
</script>

<svelte:head>
  <title>Agent Please · Your counter</title>
  <meta name="description" content="Your personal Agent Please counter." />
</svelte:head>

<main class="page-shell">
  <section class="counter-card" aria-labelledby="counter-heading" aria-busy={isBusy}>
    <p class="eyebrow">Agent Please</p>
    <h1 id="counter-heading">Your counter</h1>
    <p class="description">
      Signed in as <strong>{currentUser.displayName}</strong> ({currentUser.name}).
    </p>

    <p class="status" data-testid="user-counter-state" data-state={state}>
      <span class="status-dot" aria-hidden="true"></span>
      {#if state === 'incrementing'}
        Incrementing
      {:else if state === 'signingOut'}
        Signing out
      {:else if state === 'failed'}
        Unavailable
      {:else if state === 'signedOut'}
        Signed out
      {:else}
        Live
      {/if}
    </p>

    <p
      class="counter-value"
      data-testid="user-counter-value"
      aria-live="polite"
      aria-atomic="true"
    >
      {currentCounter}
    </p>

    {#if currentError}
      <p class="error-message" role="alert">{currentError}</p>
    {/if}

    {#if state === 'signedOut'}
      <a class="action-link" href="/login">Sign in again</a>
    {:else}
      <button
        type="button"
        data-testid="user-counter-increment"
        disabled={previewState !== null || isBusy}
        onclick={() => send({ type: 'increment.requested' })}
      >
        {state === 'incrementing' ? 'Incrementing…' : 'Increment counter'}
      </button>
      <button
        type="button"
        class="secondary-button"
        disabled={previewState !== null || isBusy}
        onclick={() => send({ type: 'signout.requested' })}
      >
        {state === 'signingOut' ? 'Signing out…' : 'Sign out'}
      </button>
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

  .counter-card {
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
    margin: 1.5rem 0 0;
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

  .status[data-state='incrementing'] .status-dot,
  .status[data-state='signingOut'] .status-dot {
    animation: pulse 1s ease-in-out infinite alternate;
  }

  .counter-value {
    margin: 0.5rem 0 1.5rem;
    font-size: clamp(4rem, 18vw, 6.5rem);
    font-variant-numeric: tabular-nums;
    font-weight: 750;
    letter-spacing: -0.07em;
    line-height: 1.1;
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
  .action-link {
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

  .secondary-button {
    margin-left: 0.5rem;
    background: transparent;
    color: var(--accent-color);
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }

  button:disabled {
    cursor: wait;
    opacity: 0.65;
  }

  button:focus-visible,
  .action-link:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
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
    .status[data-state='incrementing'] .status-dot,
    .status[data-state='signingOut'] .status-dot {
      animation: none;
    }
  }
</style>
