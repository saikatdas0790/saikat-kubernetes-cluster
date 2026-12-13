<script lang="ts">
  import { agentPArt } from '#lib/agentPArt.js';
  import { investorPage, marketingSite } from '#lib/marketingContent.js';
  import SeoHead from '#lib/shared-components/organisms/SeoHead.svelte';

  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'AboutPage',
    name: investorPage.title,
    description: investorPage.description,
    url: `${marketingSite.url}/investors`,
    dateModified: investorPage.updatedAt,
    isPartOf: { '@id': `${marketingSite.url}/#website` },
    about: { '@id': `${marketingSite.url}/#organization` }
  };
</script>

<SeoHead
  title={investorPage.title}
  description={investorPage.description}
  path="/investors"
  structuredData={structuredData}
/>

<main class="investor-page">
  <header class="investor-hero">
    <div class="hero-copy">
      <p class="eyebrow">Investment overview</p>
      <h1>Personal AI should work for the person.</h1>
      <p class="hero-description">
        Agent Please is building a private, cross-platform personal agent around
        a simple alignment: it serves your interests, not an engagement feed.
        The opportunity is not just a better model. It is a trusted product for
        everyday decisions and actions.
      </p>
      <p class="updated">
        Last updated
        <time datetime={investorPage.updatedAt}>{investorPage.updatedAt}</time>
      </p>
      <div class="hero-actions">
        <a class="primary-link" href="/login">Try Agent Please</a>
        <a class="secondary-link" href="/capabilities">Explore the platform</a>
      </div>
    </div>
    <img
      class="investor-hero-art"
      src={agentPArt.research.src}
      width="320"
      height="320"
      alt={agentPArt.research.alt}
    />
  </header>

  <section class="thesis" aria-labelledby="thesis-heading">
    <p class="eyebrow">The thesis</p>
    <h2 id="thesis-heading">As intelligence becomes abundant, trust becomes scarce.</h2>
    <div class="thesis-grid">
      <article>
        <h3>Alignment is the product</h3>
        <p>
          A personal agent that optimizes for attention cannot also be fully on
          your side. Agent Please starts without an advertising model, so its
          product incentives can stay aligned with useful outcomes.
        </p>
      </article>
      <article>
        <h3>Trust is distribution</h3>
        <p>
          People invite an agent into their lives only when identity, privacy,
          permissions, and failure behavior are understandable. Passkeys and
          visible state turn those requirements into product features rather
          than policy copy.
        </p>
      </article>
      <article>
        <h3>Native reach matters</h3>
        <p>
          Personal assistance has to be present where decisions happen. A
          shared contract across web, iOS, Android, and desktop companions lets
          the product expand without rebuilding its identity and session model
          for every screen.
        </p>
      </article>
    </div>
  </section>

  <section class="proof" aria-labelledby="proof-heading">
    <div class="section-copy">
      <p class="eyebrow">Available today</p>
      <h2 id="proof-heading">A working product foundation, not a concept deck.</h2>
      <p>
        Agent Please already has a working web product and native implementations
        that exercise the same account and conversation contracts.
      </p>
    </div>
    <ul class="proof-list">
      <li>
        <strong>Passkey identity</strong>
        <span>Registration, sign-in, and short-lived device pairing.</span>
      </li>
      <li>
        <strong>Live conversation</strong>
        <span>Full-duplex voice, transcripts, microphone controls, and visible connection states.</span>
      </li>
      <li>
        <strong>Cross-platform implementation</strong>
        <span>Web and installable PWA, plus native iOS and Android apps built on the same API contract.</span>
      </li>
      <li>
        <strong>Desktop companions in development</strong>
        <span>Native macOS, Windows, and Linux apps using the same account contract and browser-based passkey sign-in.</span>
      </li>
      <li>
        <strong>Resilient agent behavior</strong>
        <span>Explicit state machines, provider fallback, reconnection, and regression-tested transitions.</span>
      </li>
    </ul>
  </section>

  <section class="roadmap" aria-labelledby="roadmap-heading">
    <p class="eyebrow">Where the platform goes next</p>
    <h2 id="roadmap-heading">From conversation to useful outcomes.</h2>
    <p class="section-introduction">
      The roadmap is deliberately expressed as product capabilities, not
      unsupported dates or metrics. Each one extends the same user-aligned
      foundation.
    </p>
    <div class="roadmap-grid">
      <article>
        <span class="step">01</span>
        <h3>Permissioned personal context</h3>
        <p>
          Goals, preferences, and memory that are requested at the moment they
          matter and remain visible and changeable by the person.
        </p>
      </article>
      <article>
        <span class="step">02</span>
        <h3>Rich outcomes beyond chat</h3>
        <p>
          Plans, comparisons, and other results that deserve purpose-built
          surfaces instead of a wall of generated text.
        </p>
      </article>
      <article>
        <span class="step">03</span>
        <h3>Proactive, not noisy</h3>
        <p>
          Background help that speaks up only when something is useful,
          meaningfully new, or blocked on an explicit user decision.
        </p>
      </article>
      <article>
        <span class="step">04</span>
        <h3>Visual context, with permission</h3>
        <p>
          Screen sharing starts from an explicit control and the native picker,
          so the agent can understand what you are seeing without taking the
          screen silently.
        </p>
      </article>
    </div>
  </section>

  <section class="closing" aria-labelledby="closing-heading">
    <p class="eyebrow">A focused company thesis</p>
    <h2 id="closing-heading">Build the agent people can trust with the everyday.</h2>
    <p>
      The durable advantage is the combination: aligned incentives, a secure
      identity layer, native reach, and deterministic product behavior. Every
      new feature is expected to strengthen that combination and to update this
      public account of the platform.
    </p>
    <div class="hero-actions">
      <a class="primary-link" href="/capabilities">See the capabilities</a>
      <a class="secondary-link" href="/login">Open Agent Please</a>
    </div>
  </section>
</main>

<style>
  .investor-page {
    width: min(72rem, calc(100% - 2.5rem));
    margin: 0 auto;
    padding: clamp(3rem, 8vw, 6rem) 0;
  }

  .investor-hero {
    display: grid;
    gap: 2rem;
    align-items: center;
  }

  .investor-hero .hero-copy {
    max-width: 52rem;
  }

  .investor-hero-art {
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

  h1,
  h2,
  h3,
  p {
    margin-top: 0;
  }

  h1 {
    margin-bottom: 1.25rem;
    font-size: clamp(2.75rem, 7vw, 5rem);
    line-height: 1;
    letter-spacing: -0.05em;
  }

  h2 {
    margin-bottom: 1rem;
    font-size: clamp(2rem, 4vw, 3rem);
    line-height: 1.1;
    letter-spacing: -0.035em;
  }

  .hero-description {
    margin-bottom: 0;
    color: var(--muted-text-color);
    font-size: clamp(1.05rem, 2vw, 1.25rem);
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
    margin-top: 1.75rem;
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
  .secondary-link:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  .thesis,
  .proof,
  .roadmap,
  .closing {
    margin-top: clamp(3.5rem, 9vw, 7rem);
  }

  .thesis > h2 {
    max-width: 48rem;
  }

  .thesis-grid,
  .roadmap-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
    gap: 1rem;
    margin-top: 1.5rem;
  }

  .thesis-grid article,
  .roadmap-grid article {
    padding: 1.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--card-background);
  }

  .thesis-grid h3,
  .roadmap-grid h3 {
    margin-bottom: 0.75rem;
    font-size: 1.3rem;
  }

  .thesis-grid p,
  .roadmap-grid p {
    margin-bottom: 0;
    color: var(--muted-text-color);
    line-height: 1.7;
  }

  .proof {
    display: grid;
    gap: 2rem;
    padding: clamp(1.5rem, 5vw, 3rem);
    border: 1px solid var(--border-color);
    border-radius: 1.5rem;
    background: var(--card-background);
  }

  .section-copy > p:not(.eyebrow) {
    color: var(--muted-text-color);
    line-height: 1.7;
  }

  .proof-list {
    display: grid;
    gap: 1rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .proof-list li {
    display: grid;
    gap: 0.25rem;
    padding-bottom: 1rem;
    border-bottom: 1px solid var(--border-color);
  }

  .proof-list li:last-child {
    padding-bottom: 0;
    border-bottom: 0;
  }

  .proof-list span {
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .section-introduction {
    max-width: 44rem;
    color: var(--muted-text-color);
    line-height: 1.7;
  }

  .step {
    display: block;
    margin-bottom: 1rem;
    color: var(--accent-color);
    font-size: 0.875rem;
    font-weight: 800;
    letter-spacing: 0.12em;
  }

  .closing {
    padding: clamp(2rem, 6vw, 4rem);
    border-radius: 1.5rem;
    background: var(--accent-color);
    color: var(--accent-text-color);
  }

  .closing .eyebrow {
    color: inherit;
  }

  .closing h2 {
    max-width: 44rem;
  }

  .closing > p:not(.eyebrow) {
    max-width: 46rem;
    line-height: 1.7;
  }

  .closing .primary-link {
    background: var(--accent-text-color);
    color: var(--accent-color);
  }

  .closing .secondary-link {
    border-color: currentcolor;
    color: inherit;
  }

  @media (min-width: 56rem) {
    .investor-hero {
      grid-template-columns: minmax(0, 1fr) minmax(14rem, 0.45fr);
    }

    .proof {
      grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
      align-items: start;
    }
  }
</style>