<script module lang="ts">
  import type { Counter } from './counter.js';

  export const previewCounter: Counter = {
    count: 42,
    objectPod: 'preview-object-pod',
    requestPod: 'preview-request-pod'
  };
</script>

<script lang="ts">
  import { enhance, type SubmitFunction } from '$app/forms';
  import { onMount } from 'svelte';
  import {
    canIncrementCounter,
    counterForState,
    stateForServerSnapshot,
    transitionCounter,
    type CounterEvent,
    type CounterState
  } from './CounterMachine.js';
  import {
    describeCounterError,
    parseCounterActionData,
    type CounterActionData
  } from './counter.js';

  type CounterScreenProps = {
    counter?: Counter | null;
    loadErrorMessage?: string | null;
    form?: CounterActionData | null;
  };

  let {
    counter = previewCounter,
    loadErrorMessage = null,
    form = null
  }: CounterScreenProps = $props();

  let stateOverride = $state<CounterState | null>(null);
  const counterState = $derived(
    stateOverride ??
      stateForServerSnapshot(
        form?.ok ? form.counter : counter,
        form && !form.ok ? form.errorMessage : loadErrorMessage
      )
  );
  const currentCounter = $derived(counterForState(counterState));
  const canIncrement = $derived(canIncrementCounter(counterState));
  const isIncrementing = $derived(counterState.status === 'incrementing');
  const errorMessage = $derived(
    counterState.status === 'failed' ? counterState.errorMessage : null
  );

  function sendCounterEvent(event: CounterEvent) {
    stateOverride = transitionCounter(counterState, event);
  }

  onMount(() => {
    sendCounterEvent({
      type: 'component.mounted',
      counter: form?.ok ? form.counter : counter,
      errorMessage: form && !form.ok ? form.errorMessage : loadErrorMessage
    });
  });

  const submitIncrement: SubmitFunction = ({ cancel }) => {
    if (!canIncrement || isIncrementing) {
      cancel();
      return;
    }
    sendCounterEvent({ type: 'increment.requested' });

    return async ({ result, update }) => {
      if (result.type === 'success') {
        try {
          const actionData = parseCounterActionData(result.data);
          sendCounterEvent(
            actionData.ok
              ? { type: 'increment.succeeded', counter: actionData.counter }
              : { type: 'increment.failed', errorMessage: actionData.errorMessage }
          );
        } catch (error) {
          sendCounterEvent({
            type: 'increment.failed',
            errorMessage: describeCounterError(error)
          });
        }
      } else if (result.type === 'failure') {
        let failureMessage = 'Counter increment failed.';
        try {
          const actionData = parseCounterActionData(result.data);
          if (!actionData.ok) failureMessage = actionData.errorMessage;
        } catch {
          // Keep the fallback when the action response cannot be parsed.
        }
        sendCounterEvent({ type: 'increment.failed', errorMessage: failureMessage });
      } else if (result.type === 'error') {
        sendCounterEvent({
          type: 'increment.failed',
          errorMessage: describeCounterError(result.error)
        });
      } else {
        sendCounterEvent({
          type: 'increment.failed',
          errorMessage: 'Counter increment returned an unexpected response.'
        });
      }
      await update({ reset: false, refreshAll: false });
    };
  };
</script>

<svelte:head>
  <title>Agent Please · Counter</title>
  <meta
    name="description"
    content="View and increment the Agent Please durable counter."
  />
</svelte:head>

<main class="page-shell">
  <section class="counter-card" aria-labelledby="counter-heading">
    <p class="eyebrow">Agent Please</p>
    <h1 id="counter-heading">Durable counter</h1>
    <p class="description">
      A small window into the workerd counter running on the cluster.
    </p>

    <p class="status" data-status={counterState.status}>
      <span class="status-dot" aria-hidden="true"></span>
      {#if counterState.status === 'initializing'}
        Connecting
      {:else if counterState.status === 'incrementing'}
        Incrementing
      {:else if counterState.status === 'failed'}
        Unavailable
      {:else}
        Live
      {/if}
    </p>

    <p class="counter-value" data-testid="counter-value" aria-live="polite" aria-atomic="true">
      {currentCounter ? currentCounter.count : '—'}
    </p>

    {#if errorMessage}
      <p class="error-message" role="alert">{errorMessage}</p>
    {/if}

    <form method="POST" action="?/increment" use:enhance={submitIncrement}>
      <button type="submit" disabled={isIncrementing}>
        {isIncrementing ? 'Incrementing…' : 'Increment counter'}
      </button>
    </form>

    {#if counterState.status === 'failed' && !currentCounter}
      <a class="reload-link" href="/">Reload counter</a>
    {/if}

    {#if currentCounter}
      <details class="response-details">
        <summary>Response details</summary>
        <dl>
          <div>
            <dt>Counter owner</dt>
            <dd>{currentCounter.objectPod}</dd>
          </div>
          <div>
            <dt>Request served by</dt>
            <dd>{currentCounter.requestPod}</dd>
          </div>
        </dl>
      </details>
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

  .status[data-status='failed'] .status-dot {
    background: var(--error-color);
  }

  .status[data-status='incrementing'] .status-dot {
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
  .reload-link {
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
  .reload-link:focus-visible,
  summary:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  .reload-link {
    margin-top: 0.75rem;
    background: transparent;
    color: var(--accent-color);
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }

  .response-details {
    margin-top: 1.75rem;
    color: var(--muted-text-color);
    font-size: 0.8125rem;
    text-align: left;
  }

  summary {
    cursor: pointer;
    text-align: center;
  }

  dl {
    margin: 1rem 0 0;
  }

  dl div {
    padding: 0.625rem 0;
    border-top: 1px solid var(--border-color);
  }

  dt {
    font-weight: 700;
  }

  dd {
    margin: 0.25rem 0 0;
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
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
    .status[data-status='incrementing'] .status-dot {
      animation: none;
    }
  }
</style>