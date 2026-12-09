<script lang="ts">
  import { useMachine } from "@xstate/svelte";
  import { untrack } from "svelte";
  import agentPConcept from "#lib/assets/agent-p-concept.svg";
  import brandMark from "#lib/assets/agent-please-mark.svg";
  import DeviceEnrollmentScreen from "./_components/DeviceEnrollmentScreen.svelte";
  import LiveConversationScreen from "./_components/LiveConversationScreen.svelte";
  import { homeSessionMachine } from "./_components/HomeSessionMachine.js";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  let showEnrollment = $state(false);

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
  <main class="page-shell">
    <section
      class="home-card"
      aria-labelledby="home-heading"
      aria-busy={isBusy}
    >
      <div class="brand-lockup">
        <img class="brand-mark" src={brandMark} alt="" />
        <p class="eyebrow">Agent Please</p>
      </div>
      <h1 id="home-heading">Welcome, {currentUser.displayName}</h1>
      <p class="description">Signed in with your passkey.</p>

      <LiveConversationScreen userId={currentUser.id} />

      {#if currentError}
        <p class="error-message" role="alert">{currentError}</p>
      {/if}

      <button
        type="button"
        class="secondary-button"
        disabled={isBusy}
        onclick={() => send({ type: "signout.requested" })}
      >
        {isSigningOut ? "Signing out…" : "Sign out"}
      </button>
      <button
        type="button"
        class="secondary-button"
        disabled={isBusy}
        onclick={() => (showEnrollment = !showEnrollment)}
      >
        {showEnrollment ? "Hide device linking" : "Add a device"}
      </button>
      {#if showEnrollment && currentUser}
        <DeviceEnrollmentScreen
          userId={currentUser.id}
          onClose={() => (showEnrollment = false)}
        />
      {/if}
    </section>
  </main>
{:else if showSignedOut}
  <main class="page-shell">
    <section class="welcome-card" aria-labelledby="signed-out-heading">
      <div class="brand-lockup">
        <img class="brand-mark" src={brandMark} alt="" />
        <p class="eyebrow">Agent Please</p>
      </div>
      <h1 id="signed-out-heading">Signed out</h1>
      <p class="description">Your session has ended on this device.</p>
      <div class="actions">
        <a class="primary-link" href="/login">Sign in again</a>
      </div>
    </section>
  </main>
{:else}
  <main class="page-shell">
    <section class="welcome-card" aria-labelledby="welcome-heading">
      <img
        class="agent-p-hero"
        src={agentPConcept}
        width="176"
        height="176"
        alt="Agent P the panda"
      />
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

  .welcome-card,
  .home-card {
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
    width: 11rem;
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

  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.875rem;
    margin: 0.25rem;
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

  </style>
