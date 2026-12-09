<script lang="ts">
  import { agentPArt } from '#lib/agentPArt.js';
  import { capabilities, marketingSite } from '#lib/marketingContent.js';
  import SeoHead from '#lib/shared-components/organisms/SeoHead.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const capability = $derived(data.capability);
  const pagePath = $derived(`/capabilities/${capability.slug}`);
  const pageTitle = $derived(`${capability.title} — Agent Please`);
  const relatedCapabilities = $derived(
    capabilities
      .filter((candidate) => candidate.slug !== capability.slug)
      .slice(0, 3)
  );
  const structuredData = $derived({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        name: pageTitle,
        description: capability.metaDescription,
        url: `${marketingSite.url}${pagePath}`,
        dateModified: capability.updatedAt,
        isPartOf: { '@id': `${marketingSite.url}/#website` }
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Capabilities',
            item: `${marketingSite.url}/capabilities`
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: capability.shortTitle,
            item: `${marketingSite.url}${pagePath}`
          }
        ]
      }
    ]
  });
</script>

<SeoHead
  title={pageTitle}
  description={capability.metaDescription}
  path={pagePath}
  type="article"
  structuredData={structuredData}
/>

<main class="capability-page">
  <nav class="breadcrumbs" aria-label="Breadcrumb">
    <a href="/capabilities">Capabilities</a>
    <span aria-hidden="true">/</span>
    <span aria-current="page">{capability.shortTitle}</span>
  </nav>

  <header class="capability-hero">
    <div class="hero-copy">
      <p class="eyebrow">
        {capability.status === 'available'
          ? 'Available today'
          : 'Product principle'}
      </p>
      <h1>{capability.title}</h1>
      <p class="hero-description">{capability.summary}</p>
      <p class="updated">
        Last updated
        <time datetime={capability.updatedAt}>{capability.updatedAt}</time>
      </p>
      <div class="hero-actions">
        <a class="primary-link" href="/login">Continue with passkey</a>
        <a class="secondary-link" href="/capabilities">All capabilities</a>
      </div>
    </div>
    <img
      class="capability-hero-art"
      src={agentPArt[capability.art].src}
      width="320"
      height="320"
      alt={agentPArt[capability.art].alt}
    />
  </header>

  <section class="highlights" aria-label="Highlights">
    {#each capability.highlights as highlight (highlight.title)}
      <article>
        <h2>{highlight.title}</h2>
        <p>{highlight.description}</p>
      </article>
    {/each}
  </section>

  <div class="detail-sections">
    {#each capability.sections as section (section.title)}
      <section>
        <h2>{section.title}</h2>
        <p>{section.body}</p>
      </section>
    {/each}
  </div>

  <section class="related" aria-labelledby="related-heading">
    <div class="section-heading">
      <p class="eyebrow">Keep exploring</p>
      <h2 id="related-heading">More reasons to choose Agent Please.</h2>
    </div>
    <div class="related-grid">
      {#each relatedCapabilities as relatedCapability (relatedCapability.slug)}
        <a href={`/capabilities/${relatedCapability.slug}`}>
          <span>{relatedCapability.shortTitle}</span>
          <span aria-hidden="true">→</span>
        </a>
      {/each}
    </div>
  </section>
</main>

<style>
  .capability-page {
    width: min(64rem, calc(100% - 2.5rem));
    margin: 0 auto;
    padding: 2rem 0 clamp(3rem, 8vw, 6rem);
  }

  .breadcrumbs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-bottom: 2.5rem;
    color: var(--muted-text-color);
    font-size: 0.875rem;
  }

  .breadcrumbs a {
    color: var(--accent-color);
    text-underline-offset: 0.2em;
  }

  .capability-hero {
    display: grid;
    gap: 2rem;
    align-items: center;
  }

  .capability-hero .hero-copy {
    max-width: 48rem;
  }

  .capability-hero-art {
    width: min(100%, 20rem);
    height: auto;
    justify-self: center;
  }

  .eyebrow {
    margin: 0 0 0.75rem;
    color: var(--accent-color);
    font-size: 0.75rem;
    font-weight: 800;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }

  h1 {
    margin: 0 0 1.25rem;
    font-size: clamp(2.5rem, 7vw, 4.5rem);
    line-height: 1.02;
    letter-spacing: -0.05em;
  }

  .hero-description {
    margin: 0;
    color: var(--muted-text-color);
    font-size: 1.125rem;
    line-height: 1.7;
  }

  .updated {
    margin: 1rem 0 0;
    color: var(--muted-text-color);
    font-size: 0.8125rem;
  }

  .hero-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-top: 1.5rem;
  }

  .primary-link,
  .secondary-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.875rem;
    padding: 0.75rem 1.25rem;
    border-radius: 999px;
    font-weight: 700;
    text-decoration: none;
  }

  .primary-link {
    background: var(--accent-color);
    color: var(--accent-text-color);
  }

  .secondary-link {
    border: 1px solid var(--border-color);
    color: var(--accent-color);
  }

  .primary-link:focus-visible,
  .secondary-link:focus-visible,
  .breadcrumbs a:focus-visible,
  .related-grid a:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  .highlights {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
    gap: 1rem;
    margin-top: 3rem;
  }

  .highlights article {
    padding: 1.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--card-background);
  }

  .highlights h2 {
    margin: 0 0 0.75rem;
    font-size: 1.2rem;
  }

  .highlights p {
    margin: 0;
    color: var(--muted-text-color);
    line-height: 1.65;
  }

  .detail-sections {
    display: grid;
    gap: 2rem;
    max-width: 46rem;
    margin-top: 3rem;
  }

  .detail-sections h2 {
    margin: 0 0 0.75rem;
    font-size: 1.6rem;
  }

  .detail-sections p {
    margin: 0;
    color: var(--muted-text-color);
    font-size: 1.0625rem;
    line-height: 1.75;
  }

  .related {
    margin-top: clamp(3rem, 8vw, 5rem);
    padding-top: 2rem;
    border-top: 1px solid var(--border-color);
  }

  .section-heading h2 {
    margin: 0 0 1.5rem;
    font-size: clamp(1.75rem, 4vw, 2.5rem);
  }

  .related-grid {
    display: grid;
    gap: 0.75rem;
  }

  .related-grid a {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1rem 1.25rem;
    border: 1px solid var(--border-color);
    border-radius: 0.75rem;
    color: var(--text-color);
    font-weight: 700;
    text-decoration: none;
  }

  .related-grid a:hover {
    border-color: var(--accent-color);
    color: var(--accent-color);
  }

  @media (min-width: 48rem) {
    .capability-hero {
      grid-template-columns: minmax(0, 1fr) minmax(14rem, 0.45fr);
    }

    .related-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
</style>