<script lang="ts">
  import MarketingShell from '#lib/shared-components/organisms/MarketingShell.svelte';
  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<MarketingShell>
  {@render children()}
</MarketingShell>