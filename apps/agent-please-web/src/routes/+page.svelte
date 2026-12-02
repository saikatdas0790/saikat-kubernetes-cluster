<script lang="ts">
  import UserCounterScreen from '#lib/shared-components/organisms/UserCounterScreen.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
</script>

<svelte:head>
  <title>Agent Please · Your counter</title>
</svelte:head>

{#if data.authenticated && data.user && data.counter !== null}
  <UserCounterScreen user={data.user} counter={data.counter} />
{:else}
  <main class="page-shell">
    <section class="welcome-card" aria-labelledby="welcome-heading">
      <p class="eyebrow">Agent Please</p>
      <h1 id="welcome-heading">Your personal counter</h1>
      <p class="description">
        Sign in with a passkey to view and increment the counter stored in your own
        Durable Object.
      </p>
      {#if data.loadErrorMessage}
        <p class="error-message" role="alert">{data.loadErrorMessage}</p>
        <p class="note">The backend may still be starting. Try again in a moment.</p>
      {/if}
      <div class="actions">
        <a class="primary-link" href="/login">Sign in with a passkey</a>
        <a class="secondary-link" href="/register">Create an account</a>
      </div>
      <p class="note" data-testid="sign-in-prompt">
        No password needed. Your passkey stays on your device or in your password manager.
      </p>
    </section>
  </main>
{/if}

<style>
  .page-shell {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 2rem 1.25rem;
  }

  .welcome-card {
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

  .primary-link,
  .secondary-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.875rem;
    padding: 0.75rem 1.25rem;
    border-radius: 999px;
    font-weight: 700;
    text-decoration: none;
  }

  .primary-link {
    background: var(--accent-color);
    color: var(--accent-text-color);
  }

  .secondary-link {
    border: 1px solid var(--border-color);
    color: var(--accent-color);
  }

  .primary-link:focus-visible,
  .secondary-link:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  .note {
    margin: 1rem auto 0;
    max-width: 24rem;
    color: var(--muted-text-color);
    font-size: 0.8125rem;
    line-height: 1.6;
  }
</style>
