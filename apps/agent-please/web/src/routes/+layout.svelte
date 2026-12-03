<script lang="ts">
  import favicon from '#lib/assets/favicon.svg';
  import '../../style/app.css';
  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<svelte:head>
  <link rel="icon" href={favicon} />
  <meta name="color-scheme" content="light dark" />
  <meta name="theme-color" content="#eaf2ec" media="(prefers-color-scheme: light)" />
  <meta name="theme-color" content="#141414" media="(prefers-color-scheme: dark)" />
</svelte:head>

{@render children()}
