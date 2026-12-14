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
  let accountName = $state(untrack(() => data.user.name));
  const isSaving = $derived(
    $snapshot.matches('saving') || $snapshot.matches('notifyingProvider')
  );
  const errorMessage = $derived($snapshot.context.errorMessage);
  const isSaved = $derived($snapshot.matches('saved'));
  const isDeleting = $derived($snapshot.matches('deleting'));
  const deletionErrorMessage = $derived(
    $snapshot.context.deletionErrorMessage
  );
  const localDataCleanupFailed = $derived(
    $snapshot.context.localDataCleanupFailed
  );

  $effect(() => {
    if ($snapshot.matches('saved')) {
      accountName = $snapshot.context.user.name;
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
        Set one account name used as both the WebAuthn user.name and displayName
        when you add a passkey. Supported passkey providers may also update the
        sign-in label for your existing passkeys. This changes account-wide
        metadata, not a provider-specific passkey title.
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

  {#if !$snapshot.matches('deleted')}
    <form
      class="settings-form"
      onsubmit={(event) => {
        event.preventDefault();
        send({ type: 'save.requested', accountName });
      }}
    >
    <label>
      <span>Account name <code>user.name + user.displayName</code></span>
      <input
        bind:value={accountName}
        name="accountName"
        autocomplete="username"
        maxlength="200"
        required
        disabled={isSaving}
      />
      <small>
        One friendly name for this account. It is used as both the WebAuthn
        user.name and displayName and does not need to be unique.
      </small>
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
  {/if}

  {#if $snapshot.matches('deleted')}
    <section class="settings-form" aria-live="polite">
      <h2>Account deleted</h2>
      <p>
        Your account and server-side data have been deleted, and this device
        has been signed out.
      </p>
      {#if localDataCleanupFailed}
        <p class="error-message" role="alert">
          Local conversation history could not be removed automatically.
          Clear this site's storage in your browser settings.
        </p>
      {/if}
      <a class="primary-link" href="/">Return to sign in</a>
    </section>
  {:else}
    <section class="danger-zone" aria-labelledby="delete-heading">
      <h2 id="delete-heading">Delete account</h2>
      <p>
        Permanently delete your passkey account, sessions, device links,
        and server-side data. This cannot be undone.
      </p>
      {#if deletionErrorMessage}
        <p class="error-message" role="alert">
          {deletionErrorMessage}
        </p>
      {/if}
      {#if $snapshot.matches('confirmingDeletion')}
        <p><strong>Are you sure?</strong></p>
        <div class="danger-actions">
          <button
            class="danger-button"
            type="button"
            disabled={isDeleting}
            onclick={() => send({ type: 'delete.confirmed' })}
          >
            {isDeleting ? 'Deleting…' : 'Yes, delete my account'}
          </button>
          <button
            class="secondary-button"
            type="button"
            onclick={() => send({ type: 'delete.cancelled' })}
          >
            Cancel
          </button>
        </div>
      {:else}
        <button
          class="danger-button"
          type="button"
          disabled={isSaving}
          onclick={() => send({ type: 'delete.requested' })}
        >
          Delete account
        </button>
      {/if}
    </section>
  {/if}

  <section class="legal-links" aria-labelledby="legal-heading">
    <h2 id="legal-heading">Privacy and legal</h2>
    <a href="/privacy">Privacy policy</a>
    <a href="/terms">Terms of service</a>
    <a href="/account-deletion">Account deletion instructions</a>
    <a href="/support">Support</a>
  </section>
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

  .legal-links {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 1.25rem;
    align-items: center;
    padding: 1.25rem 1.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1.25rem;
    background: var(--card-background);
  }

  .legal-links h2 {
    width: 100%;
    margin: 0 0 0.25rem;
    font-size: 1.1rem;
  }

  .legal-links a {
    color: var(--accent-color);
    font-weight: 700;
    text-underline-offset: 0.2em;
  }

  .danger-zone {
    display: grid;
    gap: 0.9rem;
    padding: 1.5rem;
    border: 1px solid var(--error-color);
    border-radius: 1.25rem;
    background: var(--card-background);
  }

  .danger-zone h2,
  .danger-zone p {
    margin: 0;
  }

  .danger-zone p {
    color: var(--muted-text-color);
    line-height: 1.5;
  }

  .danger-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  .danger-button,
  .secondary-button,
  .primary-link {
    justify-self: start;
    padding: 0.75rem 1rem;
    border-radius: 999px;
    font: inherit;
    font-weight: 800;
    text-decoration: none;
    cursor: pointer;
  }

  .danger-button {
    border: 0;
    background: var(--error-color);
    color: var(--page-background);
  }

  .secondary-button {
    border: 1px solid var(--border-color);
    background: transparent;
    color: var(--text-color);
  }

  .primary-link {
    background: var(--accent-color);
    color: var(--accent-text-color);
  }

  .danger-button:disabled,
  .secondary-button:disabled {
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
    color: var(--error-color);
  }

  .success-message {
    background: color-mix(in srgb, var(--accent-color) 14%, transparent);
    color: var(--text-color);
  }
</style>