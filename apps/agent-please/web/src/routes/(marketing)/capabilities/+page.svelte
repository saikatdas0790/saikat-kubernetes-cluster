<script lang="ts">
  import { agentPArt } from '#lib/agentPArt.js';
  import { capabilities, marketingSite } from '#lib/marketingContent.js';
  import SeoHead from '#lib/shared-components/organisms/SeoHead.svelte';

  const pageTitle = 'Platform capabilities — Agent Please';
  const pageDescription =
    'Explore the Agent Please platform: private by design, aligned with your interests, live conversation, passkeys, native apps, and resilient agent behavior.';
  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: pageTitle,
    description: pageDescription,
    url: `${marketingSite.url}/capabilities`,
    isPartOf: { '@id': `${marketingSite.url}/#website` },
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: capabilities.map((capability, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: capability.shortTitle,
        url: `${marketingSite.url}/capabilities/${capability.slug}`
      }))
    }
  };
</script>

<SeoHead
  title={pageTitle}
  description={pageDescription}
  path="/capabilities"
  structuredData={structuredData}
/>

<main class="capabilities-page">
  <header class="page-hero">
    <p class="eyebrow">The platform</p>
    <h1>A personal agent, built around you.</h1>
    <p class="hero-description">
      Every capability has a job: help you get something useful done while
      keeping you informed and in control. Explore what is available today and
      the principles guiding what comes next.
    </p>
  </header>

  <div class="capability-grid">
    {#each capabilities as capability (capability.slug)}
      <article class="capability-card">
        <img
          class="capability-art"
          src={agentPArt[capability.art].src}
          width="160"
          height="160"
          alt={agentPArt[capability.art].alt}
          loading="lazy"
        />
        <p class="card-status">
          {capability.status === 'available'
            ? 'Available today'
            : 'Product principle'}
        </p>
        <h2>{capability.shortTitle}</h2>
        <p>{capability.summary}</p>
        <a href={`/capabilities/${capability.slug}`}>
          Explore {capability.shortTitle}
        </a>
      </article>
    {/each}
  </div>

  <section class="page-cta" aria-labelledby="capabilities-cta-heading">
    <p class="eyebrow">See it for yourself</p>
    <h2 id="capabilities-cta-heading">Start with a passkey.</h2>
    <p>No password, no advertising feed, and no engagement quota.</p>
    <a class="primary-link" href="/login">Continue with passkey</a>
  </section>
</main>

<style>
  .capabilities-page {
    width: min(72rem, calc(100% - 2.5rem));
    margin: 0 auto;
    padding: clamp(3rem, 8vw, 6rem) 0;
  }

  .page-hero {
    max-width: 48rem;
    margin-bottom: 2.5rem;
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
    line-height: 1;
    letter-spacing: -0.05em;
  }

  .hero-description {
    margin: 0;
    color: var(--muted-text-color);
    font-size: 1.125rem;
    line-height: 1.7;
  }

  .capability-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr));
    gap: 1rem;
  }

  .capability-card {
    display: flex;
    flex-direction: column;
    padding: 1.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--card-background);
  }

  .card-status {
    margin: 0 0 0.75rem;
    color: var(--accent-color);
    font-size: 0.75rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .capability-art {
    width: 7.5rem;
    height: 7.5rem;
    margin-bottom: 1rem;
    object-fit: contain;
  }

  .capability-card h2 {
    margin: 0 0 0.75rem;
    font-size: 1.4rem;
  }

  .capability-card p:not(.card-status) {
    color: var(--muted-text-color);
    line-height: 1.65;
  }

  .capability-card a {
    margin-top: auto;
    padding-top: 0.5rem;
    color: var(--accent-color);
    font-weight: 700;
    text-underline-offset: 0.2em;
  }

  .page-cta {
    margin-top: clamp(3rem, 8vw, 5rem);
    padding: clamp(2rem, 6vw, 4rem);
    border-radius: 1.5rem;
    background: var(--accent-color);
    color: var(--accent-text-color);
    text-align: center;
  }

  .page-cta .eyebrow {
    color: inherit;
  }

  .page-cta h2 {
    margin: 0 0 0.75rem;
    font-size: clamp(2rem, 4vw, 3rem);
  }

  .page-cta p:not(.eyebrow) {
    margin: 0 auto 1.5rem;
    line-height: 1.7;
  }

  .primary-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.875rem;
    padding: 0.75rem 1.25rem;
    border-radius: 999px;
    background: var(--accent-text-color);
    color: var(--accent-color);
    font-weight: 700;
    text-decoration: none;
  }

  .primary-link:focus-visible,
  .capability-card a:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }
</style>