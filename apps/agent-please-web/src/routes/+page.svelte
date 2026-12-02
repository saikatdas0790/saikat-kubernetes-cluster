<script lang="ts">
  import CounterScreen from '#lib/counter/CounterScreen.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
</script>

<CounterScreen
  counter={data.counter}
  loadErrorMessage={data.loadErrorMessage}
  form={form}
/>
