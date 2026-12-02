<script lang="ts">
  import CounterScreen, { previewCounter } from '#lib/counter/CounterScreen.svelte';
</script>

<h1>Offline fixture previews</h1>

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