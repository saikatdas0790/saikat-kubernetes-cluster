<script module lang="ts">
  export type LegalSection = {
    title: string;
    paragraphs?: string[];
    bullets?: string[];
    links?: {
      label: string;
      href: string;
      external?: boolean;
    }[];
  };
</script>

<script lang="ts">
  import { marketingSite } from '#lib/marketingContent.js';
  import SeoHead from '#lib/shared-components/organisms/SeoHead.svelte';
  import type { Snippet } from 'svelte';

  type LegalDocumentProps = {
    title: string;
    description: string;
    path: string;
    heading: string;
    eyebrow: string;
    introduction: string;
    updatedAt: string;
    sections: LegalSection[];
    content?: Snippet;
  };

  let {
    title,
    description,
    path,
    heading,
    eyebrow,
    introduction,
    updatedAt,
    sections,
    content
  }: LegalDocumentProps = $props();

  const structuredData = $derived({
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    description,
    url: `${marketingSite.url}${path}`,
    dateModified: updatedAt,
    isPartOf: { '@id': `${marketingSite.url}/#website` },
    about: { '@id': `${marketingSite.url}/#organization` }
  });
</script>

<SeoHead
  {title}
  {description}
  {path}
  structuredData={structuredData}
/>

<main class="legal-page">
  <header class="page-hero">
    <p class="eyebrow">{eyebrow}</p>
    <h1>{heading}</h1>
    <p class="hero-description">{introduction}</p>
    <p class="updated">
      Last updated
      <time datetime={updatedAt}>{updatedAt}</time>
    </p>
  </header>

  <div class="document-layout">
    <nav class="document-toc" aria-label="On this page">
      <p>On this page</p>
      {#each sections as section, index (section.title)}
        <a href={`#section-${index + 1}`}>{section.title}</a>
      {/each}
    </nav>

    <div class="document-body">
      {#each sections as section, index (section.title)}
        <section id={`section-${index + 1}`} aria-labelledby={`section-${index + 1}-heading`}>
          <h2 id={`section-${index + 1}-heading`}>{section.title}</h2>
          {#each section.paragraphs ?? [] as paragraph (paragraph)}
            <p>{paragraph}</p>
          {/each}
          {#if section.bullets}
            <ul>
              {#each section.bullets as bullet (bullet)}
                <li>{bullet}</li>
              {/each}
            </ul>
          {/if}
          {#if section.links}
            <ul class="resource-links">
              {#each section.links as link (link.href)}
                <li>
                  <a
                    href={link.href}
                    target={link.external ? '_blank' : undefined}
                    rel={link.external ? 'noreferrer' : undefined}
                  >
                    {link.label}
                  </a>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      {/each}
      {#if content}
        {@render content()}
      {/if}
    </div>
  </div>
</main>

<style>
  .legal-page {
    width: min(72rem, calc(100% - 2.5rem));
    margin: 0 auto;
    padding: clamp(3rem, 8vw, 6rem) 0;
  }

  .page-hero {
    max-width: 50rem;
    margin-bottom: 3rem;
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

  .updated {
    margin: 1.25rem 0 0;
    color: var(--muted-text-color);
    font-size: 0.875rem;
  }

  .document-layout {
    display: grid;
    gap: 2rem;
    align-items: start;
  }

  .document-toc {
    position: sticky;
    top: 6rem;
    display: grid;
    gap: 0.5rem;
    padding: 1.25rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--card-background);
  }

  .document-toc p {
    margin: 0 0 0.25rem;
    font-size: 0.875rem;
    font-weight: 800;
  }

  .document-toc a {
    color: var(--muted-text-color);
    font-size: 0.875rem;
    line-height: 1.45;
    text-decoration: none;
  }

  .document-toc a:hover {
    color: var(--accent-color);
  }

  .document-body {
    display: grid;
    gap: 1rem;
    min-width: 0;
  }

  .document-body section {
    padding: clamp(1.5rem, 4vw, 2.25rem);
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--card-background);
    scroll-margin-top: 6rem;
  }

  h2 {
    margin: 0 0 1rem;
    font-size: clamp(1.4rem, 3vw, 1.8rem);
  }

  p,
  li {
    color: var(--muted-text-color);
    line-height: 1.75;
  }

  p {
    margin: 0 0 1rem;
  }

  p:last-child,
  ul:last-child {
    margin-bottom: 0;
  }

  ul {
    display: grid;
    gap: 0.65rem;
    margin: 0 0 1rem;
    padding-left: 1.25rem;
  }

  a {
    color: var(--accent-color);
    font-weight: 650;
    text-underline-offset: 0.2em;
  }

  .resource-links {
    padding-left: 0;
    list-style: none;
  }

  .resource-links li::before {
    content: '↗';
    margin-right: 0.5rem;
    color: var(--accent-color);
  }

  .document-toc a:focus-visible,
  .document-body a:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  @media (min-width: 56rem) {
    .document-layout {
      grid-template-columns: minmax(13rem, 0.32fr) minmax(0, 1fr);
      gap: 2.5rem;
    }
  }
</style>