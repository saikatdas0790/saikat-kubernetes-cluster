<script lang="ts">
  import AppShell from '#lib/shared-components/organisms/AppShell.svelte';
  import type { LayoutProps } from './$types';

  let { data, children }: LayoutProps = $props();
</script>

<AppShell user={data.user}>
  {@render children()}
</AppShell>