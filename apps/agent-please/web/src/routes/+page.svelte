<script lang="ts">
  import { useMachine } from "@xstate/svelte";
  import { untrack } from "svelte";
  import agentPConcept from "#lib/assets/agent-p-concept.svg";
  import brandMark from "#lib/assets/agent-please-mark.svg";
  import AppShell from "#lib/shared-components/organisms/AppShell.svelte";
  import { homeSessionMachine } from "./_components/HomeSessionMachine.js";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();

  const { snapshot, send } = useMachine(homeSessionMachine, {
    input: untrack(() => ({
      user: data.user ?? {
        id: "signed-out",
        name: "signed-out",
        displayName: "Agent Please user",
      },
    })),
  });
  const currentUser = $derived($snapshot.context.user);
  const isSigningOut = $derived($snapshot.matches("signingOut"));
  const isSignedOut = $derived($snapshot.matches("signedOut"));
  const currentError = $derived(
    $snapshot.context.errorMessage ?? data.loadErrorMessage,
  );
  const showHome = $derived(data.authenticated && !isSignedOut);
  const showSignedOut = $derived(isSignedOut);
  const currentState = $derived(
    isSigningOut ? "signingOut" : isSignedOut ? "signedOut" : "ready",
  );
  const isBusy = $derived(isSigningOut);
</script>

<svelte:head>
  <title>Agent Please</title>
</svelte:head>

{#if showHome}
  <AppShell user={currentUser}>
    <section class="home-hero" aria-labelledby="home-heading">
      <div>
        <p class="eyebrow">Home</p>
        <h1 id="home-heading">Welcome, {currentUser.displayName}</h1>
        <p class="description">
          Start a conversation, link another device, or manage this session.
        </p>
        {#if currentError}
          <p class="error-message" role="alert">{currentError}</p>
        {/if}
      </div>
      <img
        class="agent-p-hero"
        src={agentPConcept}
        width="176"
        height="176"
        alt="Agent P the panda"
      />
    </section>

    <div class="home-grid">
      <section class="action-card" aria-labelledby="live-heading">
        <p class="card-eyebrow">Talk</p>
        <h2 id="live-heading">Live conversation</h2>
        <p>
          Speak with Agent P in a full-duplex conversation, with live
          transcripts and provider fallback.
        </p>
        <a class="primary-link" href="/live">Start live conversation</a>
      </section>

      <section class="action-card" aria-labelledby="device-heading">
        <p class="card-eyebrow">Devices</p>
        <h2 id="device-heading">Link a device</h2>
        <p>
          Add a phone, tablet, or another browser to this account with a
          one-time code.
        </p>
        <a class="secondary-link" href="/link-device">Add a device</a>
      </section>

      <section
        class="account-card"
        aria-labelledby="account-heading"
        aria-busy={isBusy}
      >
        <h2 id="account-heading">Account</h2>
        <p class="account-name">{currentUser.displayName}</p>
        <p class="account-note">Signed in with your passkey.</p>
        <button
          type="button"
          class="secondary-button"
          disabled={isBusy}
          onclick={() => send({ type: "signout.requested" })}
        >
          {isSigningOut ? "Signing out…" : "Sign out"}
        </button>
      </section>
    </div>
  </AppShell>
{:else if showSignedOut}
  <main class="landing-shell">
    <section class="landing-panel" aria-labelledby="signed-out-heading">
      <div class="landing-copy">
        <div class="brand-lockup">
          <img class="brand-mark" src={brandMark} alt="" />
          <p class="eyebrow">Agent Please</p>
        </div>
        <h1 id="signed-out-heading">Signed out</h1>
        <p class="description">Your session has ended on this device.</p>
        <div class="actions">
          <a class="primary-link" href="/login">Sign in again</a>
        </div>
      </div>
      <img
        class="agent-p-hero"
        src={agentPConcept}
        width="176"
        height="176"
        alt="Agent P the panda"
      />
    </section>
  </main>
{:else}
  <main class="landing-shell">
    <section class="landing-panel" aria-labelledby="welcome-heading">
      <div class="landing-copy">
        <div class="brand-lockup">
          <img class="brand-mark" src={brandMark} alt="" />
          <p class="eyebrow">Agent Please</p>
        </div>
        <h1 id="welcome-heading">Your personal agent</h1>
        <p class="description">
          Continue with a passkey to start a conversation with Agent Please.
        </p>
        {#if currentError}
          <p class="error-message" role="alert">{currentError}</p>
        {/if}
        <div class="actions">
          <a class="primary-link" href="/login">Continue with passkey</a>
          <a class="secondary-link" href="/link">Link this device</a>
        </div>
        <p class="note" data-testid="sign-in-prompt">
          No password needed. Your passkey stays on your device or in your
          password manager.
        </p>
      </div>
      <img
        class="agent-p-hero"
        src={agentPConcept}
        width="176"
        height="176"
        alt="Agent P the panda"
      />
    </section>
  </main>
{/if}

<style>
  .landing-shell {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 2rem 1.25rem;
  }

  .landing-panel {
    display: grid;
    gap: 2rem;
    align-items: center;
    width: min(100%, 64rem);
    padding: clamp(1.5rem, 5vw, 3.5rem);
    border: 1px solid var(--border-color);
    border-radius: 1.5rem;
    background: var(--card-background);
    box-shadow: 0 1.5rem 4rem var(--shadow-color);
  }

  .landing-copy {
    min-width: 0;
  }

  .brand-lockup {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin-bottom: 0.75rem;
  }

  .brand-mark {
    width: 2rem;
    height: 2rem;
    border-radius: 0.6rem;
  }

  .eyebrow,
  .card-eyebrow {
    margin: 0;
    color: var(--accent-color);
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
  }

  h1 {
    margin: 0;
    font-size: clamp(2rem, 5vw, 3.25rem);
    letter-spacing: -0.04em;
  }

  .description {
    margin: 1rem 0 0;
    max-width: 34rem;
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .agent-p-hero {
    display: block;
    width: min(100%, 18rem);
    height: auto;
    justify-self: center;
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
    margin: 1rem 0 0;
    max-width: 34rem;
    color: var(--muted-text-color);
    font-size: 0.8125rem;
    line-height: 1.6;
  }

  .home-hero {
    display: grid;
    gap: 1.5rem;
    align-items: center;
    margin-bottom: 1.5rem;
  }

  .home-hero .agent-p-hero {
    width: min(100%, 11rem);
  }

  .home-hero h1 {
    font-size: clamp(2rem, 4vw, 2.75rem);
  }

  .home-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
    gap: 1rem;
  }

  .action-card,
  .account-card {
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 1.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--card-background);
  }

  .card-eyebrow {
    margin-bottom: 0.5rem;
  }

  .action-card h2,
  .account-card h2 {
    margin: 0;
    font-size: 1.35rem;
  }

  .action-card p,
  .account-card p {
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .action-card .card-eyebrow {
    color: var(--accent-color);
  }

  .action-card .primary-link,
  .action-card .secondary-link,
  .account-card .secondary-button {
    align-self: flex-start;
    margin-top: auto;
  }

  .account-name {
    margin: 1rem 0 0;
    color: var(--text-color);
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .account-note {
    margin: 0.25rem 0 1.5rem;
  }

  button {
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
    border: 1px solid var(--border-color);
    background: transparent;
    color: var(--accent-color);
  }

  button:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  button:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  @media (min-width: 48rem) {
    .landing-panel {
      grid-template-columns: minmax(0, 1.2fr) minmax(12rem, 0.8fr);
      padding: clamp(2rem, 5vw, 4rem);
    }

    .home-hero {
      grid-template-columns: minmax(0, 1fr) auto;
    }
  }
</style>
