<script module lang="ts">
  export type DeviceEnrollmentPreviewState =
    | 'idle'
    | 'starting'
    | 'showing'
    | 'cancelling'
    | 'consumed'
    | 'cancelled'
    | 'expired'
    | 'failed';
</script>

<script lang="ts">
  import { useMachine } from '@xstate/svelte';
  import { untrack } from 'svelte';
  import { deviceEnrollmentMachine } from './DeviceEnrollmentMachine.js';

  type DeviceEnrollmentScreenProps = {
    userId: string;
    origin?: string;
    onClose?: () => void;
    previewState?: DeviceEnrollmentPreviewState | null;
  };

  let {
    userId,
    origin = globalThis.location?.origin ?? 'https://agentp.lease',
    onClose,
    previewState = null
  }: DeviceEnrollmentScreenProps = $props();

  const { snapshot, send } = useMachine(deviceEnrollmentMachine, {
    input: untrack(() => ({ userId, origin }))
  });
  const state = $derived(previewState ?? $snapshot.value);
  const code = $derived(
    previewState === null ? $snapshot.context.code : 'alpha bravo delta echo fox golf hotel india'
  );
  const qrCodeDataUrl = $derived(
    previewState === null ? $snapshot.context.qrCodeDataUrl : null
  );
  const errorMessage = $derived(
    previewState === null ? $snapshot.context.errorMessage : null
  );
  const isBusy = $derived(state === 'starting' || state === 'cancelling');

  function close() {
    send({ type: 'pairing.dismissed' });
    onClose?.();
  }
</script>

<section class="enrollment-card" aria-labelledby="enrollment-heading" aria-busy={isBusy}>
  <p class="eyebrow">Add a device</p>
  <h2 id="enrollment-heading">Link another device</h2>

  {#if state === 'idle'}
    <p class="description">
      Generate a one-time code, then scan or enter it on the device you want to add.
      The code expires in five minutes.
    </p>
    <button
      type="button"
      class="primary-button"
      disabled={previewState !== null}
      onclick={() => send({ type: 'pairing.requested' })}
    >
      Generate pairing code
    </button>
  {:else if state === 'starting'}
    <p class="status">Creating a one-time code…</p>
  {:else if state === 'showing' || state === 'cancelling'}
    <p class="description">
      On the new device, choose “Link this device” and scan this QR code or enter the
      words.
    </p>
    {#if qrCodeDataUrl}
      <img class="qr-code" src={qrCodeDataUrl} alt="Device pairing QR code" />
    {/if}
    <p class="code" data-testid="pairing-code">{code}</p>
    <p class="status" data-testid="pairing-status" data-status={$snapshot.context.status}>
      Waiting for the new device…
    </p>
    <button
      type="button"
      class="secondary-button"
      disabled={previewState !== null || state === 'cancelling'}
      onclick={() => send({ type: 'pairing.cancelled' })}
    >
      {state === 'cancelling' ? 'Cancelling…' : 'Cancel pairing'}
    </button>
  {:else if state === 'consumed'}
    <p class="success">The new device is linked.</p>
    <button type="button" class="primary-button" onclick={close}>Done</button>
  {:else if state === 'cancelled'}
    <p class="status">Pairing cancelled.</p>
    <button type="button" class="secondary-button" onclick={close}>Close</button>
  {:else if state === 'expired'}
    <p class="status">The pairing code expired.</p>
    <button
      type="button"
      class="primary-button"
      disabled={previewState !== null}
      onclick={() => send({ type: 'pairing.requested' })}
    >
      Generate a new code
    </button>
  {:else if state === 'failed'}
    {#if errorMessage}
      <p class="error-message" role="alert">{errorMessage}</p>
    {/if}
    <button
      type="button"
      class="primary-button"
      disabled={previewState !== null}
      onclick={() => send({ type: 'pairing.requested' })}
    >
      Try again
    </button>
  {/if}
</section>

<style>
  .enrollment-card {
    width: min(100%, 32rem);
    padding: clamp(1.5rem, 5vw, 2.5rem);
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

  h2 {
    margin: 0;
    font-size: clamp(1.5rem, 5vw, 2rem);
    letter-spacing: -0.03em;
  }

  .description,
  .status {
    margin: 1rem auto 0;
    max-width: 24rem;
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .qr-code {
    width: 16rem;
    height: 16rem;
    margin: 1.5rem auto 0;
    border-radius: 0.75rem;
    background: #fff;
  }

  .code {
    margin: 1rem 0 0;
    padding: 0.875rem 1rem;
    border: 1px solid var(--border-color);
    border-radius: 0.75rem;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.95rem;
    line-height: 1.7;
    overflow-wrap: anywhere;
    user-select: all;
  }

  .success {
    margin: 1.5rem 0;
    color: var(--accent-color);
    font-weight: 700;
  }

  .error-message {
    margin: 1.25rem 0;
    padding: 0.875rem 1rem;
    border: 1px solid var(--error-border-color);
    border-radius: 0.75rem;
    background: var(--error-background);
    color: var(--error-color);
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .primary-button,
  .secondary-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.875rem;
    margin-top: 1.5rem;
    padding: 0.75rem 1.25rem;
    border-radius: 999px;
    font-weight: 700;
    cursor: pointer;
  }

  .primary-button {
    border: 0;
    background: var(--accent-color);
    color: var(--accent-text-color);
  }

  .secondary-button {
    border: 1px solid var(--border-color);
    background: transparent;
    color: var(--accent-color);
  }

  .primary-button:disabled,
  .secondary-button:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  .primary-button:focus-visible,
  .secondary-button:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }
</style>