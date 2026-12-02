<script lang="ts">
  import PasskeyLoginScreen from '#lib/auth/PasskeyLoginScreen.svelte';
  import CounterScreen, { previewCounter } from '#lib/counter/CounterScreen.svelte';
</script>

<h1>Offline fixture previews</h1>

<h2>Passkey: checking support</h2>
<PasskeyLoginScreen previewState="checkingSupport" />

<h2>Passkey: unsupported</h2>
<PasskeyLoginScreen previewState="unsupported" />

<h2>Passkey: ready</h2>
<PasskeyLoginScreen previewState="idle" />

<h2>Passkey: requesting options</h2>
<PasskeyLoginScreen previewState="requestingOptions" />

<h2>Passkey: awaiting passkey</h2>
<PasskeyLoginScreen previewState="awaitingPasskey" />

<h2>Passkey: verifying</h2>
<PasskeyLoginScreen previewState="verifying" />

<h2>Passkey: authenticated</h2>
<PasskeyLoginScreen previewState="authenticated" />

<h2>Passkey: failed</h2>
<PasskeyLoginScreen previewState="failed" />

<h2>Ready</h2>
<CounterScreen />

<h2>Increment succeeded</h2>
<CounterScreen
  counter={{ ...previewCounter, count: previewCounter.count + 1 }}
  form={{
    ok: true,
    counter: { ...previewCounter, count: previewCounter.count + 1 }
  }}
/>

<h2>Initial load failed</h2>
<CounterScreen
  counter={null}
  loadErrorMessage="Counter API returned HTTP 503: upstream unavailable"
/>

<h2>Increment failed</h2>
<CounterScreen
  counter={previewCounter}
  form={{ ok: false, errorMessage: 'Counter API returned HTTP 502: bad gateway' }}
/>