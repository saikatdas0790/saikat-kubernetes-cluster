<script lang="ts">
  import { goto } from '$app/navigation';
  import DeviceEnrollmentScreen from '../../_components/DeviceEnrollmentScreen.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
</script>

<svelte:head>
  <title>Agent Please · Link a device</title>
</svelte:head>

<div class="device-layout">
  <DeviceEnrollmentScreen
    userId={data.user.id}
    onClose={() => void goto('/', { replaceState: true })}
  />
  <aside class="device-help" aria-labelledby="device-help-heading">
    <h2 id="device-help-heading">How it works</h2>
    <ol>
      <li>Generate a one-time code on this device.</li>
      <li>Open Agent Please on the new device and choose “Link this device”.</li>
      <li>Scan the QR code or enter the pairing words.</li>
    </ol>
    <p>
      The code expires after five minutes. Keep this page open until the new
      device is linked.
    </p>
  </aside>
</div>

<style>
  .device-layout {
    display: grid;
    gap: 1.5rem;
    align-items: start;
  }

  .device-help {
    padding: 1.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1.25rem;
    background: var(--card-background);
  }

  .device-help h2 {
    margin: 0;
    font-size: 1.25rem;
  }

  .device-help ol {
    display: grid;
    gap: 0.75rem;
    margin: 1rem 0 0;
    padding-left: 1.25rem;
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .device-help p {
    margin: 1rem 0 0;
    color: var(--muted-text-color);
    font-size: 0.875rem;
    line-height: 1.6;
  }

  @media (min-width: 48rem) {
    .device-layout {
      grid-template-columns: minmax(0, 32rem) minmax(16rem, 1fr);
      gap: 2rem;
    }
  }
</style>