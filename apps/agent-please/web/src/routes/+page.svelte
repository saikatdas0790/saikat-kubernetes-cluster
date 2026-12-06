<script module lang="ts">
  export type UserCounterPreviewState =
    | "ready"
    | "incrementing"
    | "failed"
    | "signingOut"
    | "signedOut";
</script>

<script lang="ts">
  import { browser } from "$app/env";
  import { useMachine } from "@xstate/svelte";
  import { untrack } from "svelte";
  import type { PasskeyUser } from "#lib/authTypes.js";
  import agentPConcept from "#lib/assets/agent-p-concept.svg";
  import brandMark from "#lib/assets/agent-please-mark.svg";
  import DeviceEnrollmentScreen from "./_components/DeviceEnrollmentScreen.svelte";
  import { userCounterMachine } from "./_components/UserCounterMachine.js";
  import type { PageProps } from "./$types";

  type HomePageProps = PageProps & {
    previewState?: UserCounterPreviewState | null;
    previewUser?: PasskeyUser;
    previewCounter?: number;
    previewErrorMessage?: string | null;
  };

  let {
    data,
    previewState = null,
    previewUser = {
      id: "preview-user-id",
      name: "user-preview-user-id",
      displayName: "Agent Please user",
    },
    previewCounter = 42,
    previewErrorMessage = null,
  }: HomePageProps = $props();

  const isPreview = $derived(previewState !== null);
  const { snapshot, send } = useMachine(userCounterMachine, {
    input: untrack(() => ({
      user: isPreview ? previewUser : data.user,
      counter: isPreview ? previewCounter : data.counter,
      version: isPreview ? 0 : data.version,
      loadErrorMessage: isPreview
        ? previewErrorMessage
        : data.loadErrorMessage,
      restoreLocalOnFailure:
        !isPreview && !data.authenticated && data.serverUnavailable,
      realtimeTicketUrl:
        browser && !isPreview && data.authenticated
          ? "/realtime/ticket"
          : null,
      previewMode: isPreview,
    })),
  });
  const currentState = $derived(
    previewState ??
      ($snapshot.matches("restoring")
        ? "restoring"
        : $snapshot.matches("signingOut")
          ? "signingOut"
          : $snapshot.matches("signedOut")
            ? "signedOut"
            : $snapshot.matches("unavailable")
              ? "failed"
              : $snapshot.matches({
                    ready: { writes: { local: "persistingIncrement" } },
                  })
                ? "incrementing"
                : "ready"),
  );
  const realtimeStatus = $derived(
    isPreview ? "disabled" : $snapshot.context.realtimeStatus,
  );
  const currentUser = $derived(
    isPreview ? previewUser : $snapshot.context.user,
  );
  const currentCounter = $derived(
    isPreview
      ? previewCounter
      : $snapshot.context.acknowledgedCounter +
          $snapshot.context.pendingIncrementCount,
  );
  const currentError = $derived(
    isPreview
      ? previewState === "failed"
        ? previewErrorMessage
        : null
      : $snapshot.context.errorMessage,
  );
  const isBusy = $derived(
    currentState === "incrementing" ||
      currentState === "signingOut" ||
      currentState === "restoring",
  );
  const showCounter = $derived(
    isPreview ||
      (!$snapshot.matches("restoring") &&
        currentUser !== null &&
        !$snapshot.matches("signedOut")),
  );
  const showSignedOut = $derived(
    !isPreview &&
      currentUser === null &&
      $snapshot.matches("signedOut") &&
      data.authenticated,
  );
  let showEnrollment = $state(false);

  $effect(() => {
    if (!browser || isPreview) return;
    const requestCatchUp = () => {
      if (document.visibilityState === "visible") {
        send({ type: "catchup.requested" });
      }
    };
    window.addEventListener("focus", requestCatchUp);
    document.addEventListener("visibilitychange", requestCatchUp);
    return () => {
      window.removeEventListener("focus", requestCatchUp);
      document.removeEventListener("visibilitychange", requestCatchUp);
    };
  });
</script>

<svelte:head>
  <title>Agent Please · Your counter</title>
</svelte:head>

{#if showCounter}
  <main class="page-shell">
    <section
      class="counter-card"
      aria-labelledby="counter-heading"
      aria-busy={isBusy}
    >
      <div class="brand-lockup">
        <img class="brand-mark" src={brandMark} alt="" />
        <p class="eyebrow">Agent Please</p>
      </div>
      <h1 id="counter-heading">Your counter</h1>
      <p class="description">Signed in with your passkey.</p>

      <p
        class="status"
        data-testid="user-counter-state"
        data-state={currentState}
        data-realtime-state={realtimeStatus}
        data-pending-count={isPreview
          ? 0
          : $snapshot.context.pendingIncrementCount}
      >
        <span class="status-dot" aria-hidden="true"></span>
        {#if currentState === "incrementing"}
          Saving
        {:else if currentState === "signingOut"}
          Signing out
        {:else if currentState === "failed"}
          Unavailable
        {:else if currentState === "signedOut"}
          Signed out
        {:else if !isPreview && $snapshot.context.pendingIncrementCount > 0}
          Saved locally
        {:else if realtimeStatus === "live" || realtimeStatus === "disabled"}
          Live
        {:else if realtimeStatus === "retrying"}
          Reconnecting
        {:else}
          Connecting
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

      {#if currentState === "signedOut"}
        <a class="action-link" href="/login">Sign in again</a>
      {:else}
        <button
          type="button"
          data-testid="user-counter-increment"
          disabled={previewState !== null || isBusy}
          onclick={() => send({ type: "increment.requested" })}
        >
          {currentState === "incrementing"
            ? "Incrementing…"
            : "Increment counter"}
        </button>
        <button
          type="button"
          class="secondary-button"
          disabled={previewState !== null || isBusy}
          onclick={() => send({ type: "signout.requested" })}
        >
          {currentState === "signingOut" ? "Signing out…" : "Sign out"}
        </button>
        <button
          type="button"
          class="secondary-button"
          disabled={previewState !== null || isBusy}
          onclick={() => (showEnrollment = !showEnrollment)}
        >
          {showEnrollment ? "Hide device linking" : "Add a device"}
        </button>
      {/if}
      {#if showEnrollment && currentUser}
        <DeviceEnrollmentScreen
          userId={currentUser.id}
          onClose={() => (showEnrollment = false)}
        />
      {/if}
    </section>
  </main>
{:else if currentState === "restoring"}
  <main class="page-shell">
    <section class="welcome-card" aria-labelledby="loading-heading">
      <div class="brand-lockup">
        <img class="brand-mark" src={brandMark} alt="" />
        <p class="eyebrow">Agent Please</p>
      </div>
      <h1 id="loading-heading">Restoring your counter</h1>
      <p class="description">Reading the counter saved on this device.</p>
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
      <p class="description">
        Your local counter data has been removed from this device.
      </p>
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
      <h1 id="welcome-heading">Your personal counter</h1>
      <p class="description">
        Continue with a passkey to view and increment the counter stored in your
        own Durable Object.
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
  .counter-card {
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

  .status[data-state="failed"] .status-dot {
    background: var(--error-color);
  }

  .status[data-state="incrementing"] .status-dot,
  .status[data-state="signingOut"] .status-dot {
    animation: pulse 1s ease-in-out infinite alternate;
  }

  .counter-value {
    margin: 1.5rem 0;
    font-size: clamp(4rem, 20vw, 7rem);
    font-weight: 800;
    line-height: 1;
    letter-spacing: -0.08em;
  }

  button,
  .action-link {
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

  button:focus-visible,
  .action-link:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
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
