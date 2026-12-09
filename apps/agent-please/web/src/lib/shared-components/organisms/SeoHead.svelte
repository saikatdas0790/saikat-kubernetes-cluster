<script lang="ts">
  import { marketingSite } from '#lib/marketingContent.js';

  type SeoHeadProps = {
    title: string;
    description: string;
    path: string;
    imagePath?: string;
    type?: 'website' | 'article';
    structuredData?: Record<string, unknown>;
  };

  let {
    title,
    description,
    path,
    imagePath = '/icons/icon-512.png',
    type = 'website',
    structuredData
  }: SeoHeadProps = $props();

  const canonicalUrl = $derived(new URL(path, marketingSite.url).href);
  const socialImageUrl = $derived(new URL(imagePath, marketingSite.url).href);
  const structuredDataJson = $derived(
    structuredData
      ? JSON.stringify(structuredData).replace(/</g, '\\u003c')
      : null
  );
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <meta name="robots" content="index,follow" />
  <link rel="canonical" href={canonicalUrl} />

  <meta property="og:site_name" content={marketingSite.name} />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:type" content={type} />
  <meta property="og:url" content={canonicalUrl} />
  <meta property="og:image" content={socialImageUrl} />
  <meta property="og:image:alt" content="Agent Please" />

  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content={title} />
  <meta name="twitter:description" content={description} />
  <meta name="twitter:image" content={socialImageUrl} />

  {#if structuredDataJson}
    {@html `<script type="application/ld+json">${structuredDataJson}</script>`}
  {/if}
</svelte:head>