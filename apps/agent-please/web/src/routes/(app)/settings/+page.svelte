<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { useMachine } from '@xstate/svelte';
  import { untrack } from 'svelte';
  import { agentPArt } from '#lib/agentPArt.js';
  import type { PageProps } from './$types';
  import { accountSettingsMachine } from './AccountSettingsMachine.js';

  let { data }: PageProps = $props();

  const { snapshot, send } = useMachine(accountSettingsMachine, {
    input: untrack(() => ({ user: data.user }))
  });
  let name = $state(untrack(() => data.user.name));
  let displayName = $state(untrack(() => data.user.displayName));
  const isSaving = $derived(
    $snapshot.matches('saving') || $snapshot.matches('notifyingProvider')
  );
  const errorMessage = $derived($snapshot.context.errorMessage);
  const isSaved = $derived($snapshot.matches('saved'));

  $effect(() => {
    if ($snapshot.matches('saved')) {
      name = $snapshot.context.user.name;
      displayName = $snapshot.context.user.displayName;
      void invalidateAll();
    }
  });
</script>

<svelte:head>
  <title>Agent Please · Account settings</title>
</svelte:head>

<section class="settings-page" aria-labelledby="settings-heading">
  <div class="settings-hero">
    <div class="settings-copy">
      <p class="eyebrow">Account</p>
      <h1 id="settings-heading">Passkey account details</h1>
      <p>
        Set the WebAuthn account name and display name used when you add a
        passkey. Supported passkey providers may also update the sign-in label
        for your existing passkeys. This changes account-wide metadata, not a
        provider-specific passkey title.
      </p>
    </div>
    <img
      class="settings-art"
      src={agentPArt.accountSettings.src}
      width="192"
      height="192"
      alt={agentPArt.accountSettings.alt}
    />
  </div>

  <form
    class="settings-form"
    onsubmit={(event) => {
      event.preventDefault();
      send({ type: 'save.requested', name, displayName });
    }}
  >
    <label>
      <span>Account name <code>user.name</code></span>
      <input
        bind:value={name}
        name="name"
        autocomplete="username"
        maxlength="200"
        required
        disabled={isSaving}
      />
      <small>A human-readable account identifier, such as an email address.</small>
    </label>

    <label>
      <span>Display name <code>user.displayName</code></span>
      <input
        bind:value={displayName}
        name="displayName"
        autocomplete="name"
        maxlength="200"
        required
        disabled={isSaving}
      />
      <small>The friendly name a passkey provider may show for this account.</small>
    </label>

    {#if errorMessage}
      <p class="error-message" role="alert">{errorMessage}</p>
    {/if}
    {#if isSaved}
      <p class="success-message" role="status">
        Account details saved. Your passkey provider may apply the updated
        sign-in name where supported.
      </p>
    {/if}

    <button class="primary-button" type="submit" disabled={isSaving}>
      {isSaving ? 'Saving…' : 'Save account details'}
    </button>
  </form>
</section>

<style>
  .settings-page {
    display: grid;
    gap: 1.5rem;
    max-width: 56rem;
  }

  .settings-hero {
    display: grid;
    gap: 1.25rem;
    align-items: center;
  }

  .settings-copy {
    display: grid;
    gap: 0.75rem;
  }

  .settings-art {
    width: min(12rem, 55vw);
    height: auto;
    justify-self: start;
  }

  @media (min-width: 48rem) {
    .settings-hero {
      grid-template-columns: minmax(0, 1fr) 12rem;
    }
  }

  .eyebrow {
    margin: 0;
    color: var(--accent-color);
    font-size: 0.75rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  h1 {
    margin: 0;
    font-size: clamp(2rem, 4vw, 3rem);
  }

  .settings-copy p:last-child {
    margin: 0;
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .settings-form {
    display: grid;
    gap: 1.25rem;
    padding: 1.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1.25rem;
    background: var(--card-background);
  }

  label {
    display: grid;
    gap: 0.5rem;
    font-weight: 700;
  }

  label span {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: baseline;
    justify-content: space-between;
  }

  code {
    color: var(--muted-text-color);
    font-size: 0.8125rem;
    font-weight: 500;
  }

  input {
    width: 100%;
    padding: 0.8rem 0.9rem;
    border: 1px solid var(--border-color);
    border-radius: 0.75rem;
    background: var(--page-background);
    color: var(--text-color);
    font: inherit;
  }

  input:focus-visible,
  .primary-button:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  small {
    color: var(--muted-text-color);
    font-weight: 500;
    line-height: 1.5;
  }

  .primary-button {
    justify-self: start;
    padding: 0.75rem 1rem;
    border: 0;
    border-radius: 999px;
    background: var(--accent-color);
    color: var(--accent-text-color);
    font: inherit;
    font-weight: 800;
    cursor: pointer;
  }

  .primary-button:disabled {
    cursor: progress;
    opacity: 0.7;
  }

  .error-message,
  .success-message {
    margin: 0;
    padding: 0.75rem 0.9rem;
    border-radius: 0.75rem;
    line-height: 1.5;
  }

  .error-message {
    background: var(--error-background);
    color: var(--error-text-color);
  }

  .success-message {
    background: color-mix(in srgb, var(--accent-color) 14%, transparent);
    color: var(--text-color);
  }
</style>