<script lang="ts">
  import { useMachine } from "@xstate/svelte";
  import { untrack } from "svelte";
  import brandMark from "#lib/assets/agent-please-mark.svg";
  import { agentPArt } from "#lib/agentPArt.js";
  import AppShell from "#lib/shared-components/organisms/AppShell.svelte";
  import MarketingShell from "#lib/shared-components/organisms/MarketingShell.svelte";
  import SeoHead from "#lib/shared-components/organisms/SeoHead.svelte";
  import {
    agentPStory,
    capabilities,
    capabilityStatusLabels,
    marketingSite,
  } from "#lib/marketingContent.js";
  import { homeSessionMachine } from "./_components/HomeSessionMachine.js";
  import { conversationHistoryMachine } from "./(app)/conversations/ConversationHistoryMachine.js";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();

  const { snapshot, send } = useMachine(homeSessionMachine, {
    input: untrack(() => ({
      user: data.user ?? {
        id: "signed-out",
        name: "signed-out",
        displayName: "Agent Please user",
      },
    })),
  });
  const currentUser = $derived($snapshot.context.user);
  const isSigningOut = $derived($snapshot.matches("signingOut"));
  const isSignedOut = $derived($snapshot.matches("signedOut"));
  const currentError = $derived(
    $snapshot.context.errorMessage ?? data.loadErrorMessage,
  );
  const showHome = $derived(data.authenticated && !isSignedOut);
  const showSignedOut = $derived(isSignedOut);
  const currentState = $derived(
    isSigningOut ? "signingOut" : isSignedOut ? "signedOut" : "ready",
  );
  const isBusy = $derived(isSigningOut);
  const { snapshot: historySnapshot } = useMachine(
    conversationHistoryMachine,
    {
      input: untrack(() => ({
        userId: data.user?.id ?? "signed-out",
      })),
    },
  );
  const recentConversations = $derived(
    $historySnapshot.context.conversations.slice(0, 4),
  );
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${marketingSite.url}/#organization`,
        name: marketingSite.name,
        url: marketingSite.url,
        logo: `${marketingSite.url}/icons/icon-512.png`,
      },
      {
        "@type": "WebSite",
        "@id": `${marketingSite.url}/#website`,
        name: marketingSite.name,
        url: marketingSite.url,
        description: marketingSite.description,
        publisher: { "@id": `${marketingSite.url}/#organization` },
      },
      {
        "@type": "WebPage",
        "@id": `${marketingSite.url}/#webpage`,
        url: marketingSite.url,
        name: marketingSite.title,
        description: marketingSite.description,
        isPartOf: { "@id": `${marketingSite.url}/#website` },
      },
    ],
  };
</script>

<svelte:head>
  {#if showHome || showSignedOut}
    <title>Agent Please</title>
  {/if}
</svelte:head>

{#if showHome}
  <AppShell user={currentUser}>
    <section class="home-hero" aria-labelledby="home-heading">
      <div>
        <p class="eyebrow">Home</p>
        <h1 id="home-heading">Welcome, {currentUser.displayName}</h1>
        <p class="description">
          Start a conversation, link another device, or manage this session.
        </p>
        {#if currentError}
          <p class="error-message" role="alert">{currentError}</p>
        {/if}
      </div>
      <img
        class="agent-p-hero"
        src={agentPArt.welcome.src}
        width="176"
        height="176"
        alt={agentPArt.welcome.alt}
      />
    </section>

    <div class="home-grid">
      <section class="action-card" aria-labelledby="live-heading">
        <p class="card-eyebrow">Talk</p>
        <h2 id="live-heading">Live conversation</h2>
        <p>
          Speak with Agent P in a full-duplex conversation, with live
          transcripts and provider fallback.
        </p>
        <a class="primary-link" href="/live">Start live conversation</a>
      </section>

      <section class="action-card" aria-labelledby="device-heading">
        <p class="card-eyebrow">Devices</p>
        <h2 id="device-heading">Link a device</h2>
        <p>
          Add a phone, tablet, or another browser to this account with a
          one-time code.
        </p>
        <a class="secondary-link" href="/link-device">Add a device</a>
      </section>

      <section
        class="account-card"
        aria-labelledby="account-heading"
        aria-busy={isBusy}
      >
        <h2 id="account-heading">Account</h2>
        <p class="account-name">{currentUser.displayName}</p>
        <p class="account-note">Signed in with your passkey.</p>
        <button
          type="button"
          class="secondary-button"
          disabled={isBusy}
          onclick={() => send({ type: "signout.requested" })}
        >
          {isSigningOut ? "Signing out…" : "Sign out"}
        </button>
      </section>
    </div>

    <section class="history-card" aria-labelledby="history-heading">
      <div class="history-heading-row">
        <div>
          <p class="card-eyebrow">Recent</p>
          <h2 id="history-heading">Conversations</h2>
        </div>
        <a class="secondary-link" href="/conversations">View all</a>
      </div>
      {#if $historySnapshot.matches("loading")}
        <p class="history-note">Loading conversations…</p>
      {:else if recentConversations.length === 0}
        <p class="history-note">
          Your conversations will appear here after your first live session.
        </p>
      {:else}
        <ul class="history-list">
          {#each recentConversations as conversation (conversation.id)}
            <li>
              <a href={`/conversations/${conversation.id}`}>
                <span>{conversation.title}</span>
                <small>
                  {new Date(conversation.updatedAt).toLocaleString()} ·
                  {conversation.messageCount} messages
                </small>
              </a>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  </AppShell>
{:else if showSignedOut}
  <main class="landing-shell">
    <section class="landing-panel" aria-labelledby="signed-out-heading">
      <div class="landing-copy">
        <div class="brand-lockup">
          <img class="brand-mark" src={brandMark} alt="" />
          <p class="eyebrow">Agent Please</p>
        </div>
        <h1 id="signed-out-heading">Signed out</h1>
        <p class="description">Your session has ended on this device.</p>
        <div class="actions">
          <a class="primary-link" href="/login">Sign in again</a>
        </div>
      </div>
      <img
        class="agent-p-hero"
        src={agentPArt.welcome.src}
        width="176"
        height="176"
        alt={agentPArt.welcome.alt}
      />
    </section>
  </main>
{:else}
  <SeoHead
    title={marketingSite.title}
    description={marketingSite.description}
    path="/"
    {structuredData}
  />
  <MarketingShell>
    <main class="marketing-home">
      <section class="hero" aria-labelledby="hero-heading">
        <div class="hero-copy">
          <p class="eyebrow">Your personal agent, on your side</p>
          <h1 id="hero-heading">Ask kindly.<br />Get things done.</h1>
          <p class="hero-description">
            Agent Please is a private, cross-platform personal agent for live
            conversation and everyday help—designed around your interests, not
            an engagement feed.
          </p>
          <div class="hero-actions">
            <a class="primary-link" href="/login">Continue with passkey</a>
            <a class="secondary-link" href="/link">Link this device</a>
          </div>
          <p class="sign-in-note" data-testid="sign-in-prompt">
            No password needed. Your passkey stays on your device or in your
            password manager.
          </p>
        </div>
        <div class="hero-art">
          <img
            class="hero-main-art"
            src={agentPArt.welcome.src}
            width="420"
            height="420"
            alt={agentPArt.welcome.alt}
          />
          <div class="hero-satellites" aria-label="Agent P at work and at play">
            <img
              src={agentPArt.fixingServer.src}
              width="112"
              height="112"
              alt={agentPArt.fixingServer.alt}
            />
            <img
              src={agentPArt.playingBots.src}
              width="112"
              height="112"
              alt={agentPArt.playingBots.alt}
            />
            <img
              src={agentPArt.pawsForApproval.src}
              width="112"
              height="112"
              alt={agentPArt.pawsForApproval.alt}
            />
          </div>
          <p class="agent-note">Agent P is ready when you are.</p>
        </div>
      </section>

      <ul class="proof-list" aria-label="Platform highlights">
        <li>Passkey-secured</li>
        <li>Web, iOS, and Android</li>
        <li>Desktop companions in development</li>
        <li>Full-duplex voice</li>
        <li>Visual context in preview</li>
        <li>No advertising feed</li>
      </ul>

      <section class="principles" aria-labelledby="principles-heading">
        <div>
          <p class="eyebrow">Why Agent Please</p>
          <h2 id="principles-heading">The agent works for you.</h2>
          <img
            class="principle-art"
            src={agentPArt.playingBots.src}
            width="320"
            height="320"
            alt={agentPArt.playingBots.alt}
            loading="lazy"
          />
        </div>
        <div class="principle-copy">
          <p>
            AI can be extraordinarily useful without treating your attention as
            the product. Agent Please is designed to help you decide, create,
            and complete something—then get out of the way.
          </p>
          <p>
            That means visible actions, clear permissions, and a personal agent
            whose loyalty is not divided by an advertising model.
          </p>
        </div>
      </section>

      <section class="name-story" aria-labelledby="name-story-heading">
        <img
          class="name-story-art"
          src={agentPArt.bowTieAdjustment.src}
          width="288"
          height="288"
          alt={agentPArt.bowTieAdjustment.alt}
          loading="lazy"
        />
        <div class="name-story-copy">
          <p class="eyebrow">{agentPStory.eyebrow}</p>
          <h2 id="name-story-heading">{agentPStory.title}</h2>
          {#each agentPStory.paragraphs as paragraph (paragraph)}
            <p>{paragraph}</p>
          {/each}
        </div>
      </section>

      <section
        class="capabilities-section"
        aria-labelledby="capabilities-heading"
      >
        <div class="section-heading">
          <div>
            <p class="eyebrow">The platform</p>
            <h2 id="capabilities-heading">
              Built for a useful relationship with AI.
            </h2>
          </div>
          <a class="text-link" href="/capabilities">
            Explore all capabilities
          </a>
        </div>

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
                {capabilityStatusLabels[capability.status]}
              </p>
              <h3>{capability.shortTitle}</h3>
              <p>{capability.summary}</p>
              <a href={`/capabilities/${capability.slug}`}>
                Learn about {capability.shortTitle}
              </a>
            </article>
          {/each}
        </div>
      </section>

      <aside class="investor-banner" aria-labelledby="investor-heading">
        <div class="investor-thesis">
          <p class="eyebrow">The thesis</p>
          <h2 id="investor-heading">As models commoditize, trust becomes the moat.</h2>
          <p>
            Agent Please turns privacy, passkey identity, and dependable agent
            behavior into a cross-platform product thesis.
          </p>
        </div>
        <a class="text-link" href="/investors">
          Read the investment overview
        </a>
      </aside>

      <section class="closing-cta" aria-labelledby="closing-heading">
        <img
          class="closing-art"
          src={agentPArt.success.src}
          width="192"
          height="192"
          alt={agentPArt.success.alt}
          loading="lazy"
        />
        <p class="eyebrow">A little please goes a long way</p>
        <h2 id="closing-heading">Meet the agent on your side.</h2>
        <p>
          Start with a passkey. No password, no advertising feed, and no
          engagement quota.
        </p>
        <a class="primary-link" href="/login">Start with a passkey</a>
      </section>
    </main>
  </MarketingShell>
{/if}

<style>
  .landing-shell {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 2rem 1.25rem;
  }

  .landing-panel {
    display: grid;
    gap: 2rem;
    align-items: center;
    width: min(100%, 64rem);
    padding: clamp(1.5rem, 5vw, 3.5rem);
    border: 1px solid var(--border-color);
    border-radius: 1.5rem;
    background: var(--card-background);
    box-shadow: 0 1.5rem 4rem var(--shadow-color);
  }

  .landing-copy {
    min-width: 0;
  }

  .brand-lockup {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin-bottom: 0.75rem;
  }

  .brand-mark {
    width: 2rem;
    height: 2rem;
    border-radius: 0.6rem;
  }

  .eyebrow,
  .card-eyebrow {
    margin: 0;
    color: var(--accent-color);
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
  }

  h1 {
    margin: 0;
    font-size: clamp(2rem, 5vw, 3.25rem);
    letter-spacing: -0.04em;
  }

  .description {
    margin: 1rem 0 0;
    max-width: 34rem;
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .agent-p-hero {
    display: block;
    width: min(100%, 18rem);
    height: auto;
    justify-self: center;
  }

  .error-message {
    margin: 1.25rem 0 0;
    padding: 0.875rem 1rem;
    border: 1px solid var(--error-border-color);
    border-radius: 0.75rem;
    background: var(--error-background);
    color: var(--error-color);
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .actions {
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
  .secondary-link:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  .home-hero {
    display: grid;
    gap: 1.5rem;
    align-items: center;
    margin-bottom: 1.5rem;
  }

  .home-hero .agent-p-hero {
    width: min(100%, 12rem);
  }

  .home-hero h1 {
    font-size: clamp(2rem, 4vw, 2.75rem);
  }

  .home-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
    gap: 1rem;
  }

  .history-card {
    display: grid;
    gap: 1rem;
    margin-top: 1rem;
    padding: 1.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--card-background);
  }

  .history-heading-row {
    display: flex;
    gap: 1rem;
    align-items: center;
    justify-content: space-between;
  }

  .history-heading-row h2 {
    margin: 0;
    font-size: 1.35rem;
  }

  .history-heading-row .secondary-link {
    flex-shrink: 0;
  }

  .history-note {
    margin: 0;
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .history-list {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .history-list a {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    justify-content: space-between;
    padding: 0.75rem 0.9rem;
    border-radius: 0.75rem;
    background: var(--page-background);
    color: inherit;
    text-decoration: none;
  }

  .history-list a:hover {
    outline: 2px solid var(--accent-color);
  }

  .history-list small {
    flex-shrink: 0;
    color: var(--muted-text-color);
  }

  .action-card,
  .account-card {
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 1.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--card-background);
  }

  .card-eyebrow {
    margin-bottom: 0.5rem;
  }

  .action-card h2,
  .account-card h2 {
    margin: 0;
    font-size: 1.35rem;
  }

  .action-card p,
  .account-card p {
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .action-card .card-eyebrow {
    color: var(--accent-color);
  }

  .action-card .primary-link,
  .action-card .secondary-link,
  .account-card .secondary-button {
    align-self: flex-start;
    margin-top: auto;
  }

  .account-name {
    margin: 1rem 0 0;
    color: var(--text-color);
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .account-note {
    margin: 0.25rem 0 1.5rem;
  }

  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.875rem;
    padding: 0.75rem 1.25rem;
    border: 0;
    border-radius: 999px;
    background: var(--accent-color);
    color: var(--accent-text-color);
    font: inherit;
    font-weight: 700;
    text-decoration: none;
    cursor: pointer;
  }

  .secondary-button {
    border: 1px solid var(--border-color);
    background: transparent;
    color: var(--accent-color);
  }

  button:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  button:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  @media (min-width: 48rem) {
    .landing-panel {
      grid-template-columns: minmax(0, 1.2fr) minmax(12rem, 0.8fr);
      padding: clamp(2rem, 5vw, 4rem);
    }

    .home-hero {
      grid-template-columns: minmax(0, 1fr) minmax(12rem, 0.4fr);
    }
  }

  .marketing-home {
    overflow: hidden;
  }

  .marketing-home .hero,
  .marketing-home .proof-list,
  .marketing-home .principles,
  .marketing-home .name-story,
  .marketing-home .capabilities-section,
  .marketing-home .investor-banner,
  .marketing-home .closing-cta {
    width: min(72rem, calc(100% - 2.5rem));
    margin-inline: auto;
  }

  .marketing-home .hero {
    display: grid;
    gap: 2rem;
    align-items: center;
    padding: clamp(3rem, 8vw, 6rem) 0 2.5rem;
  }

  .marketing-home .eyebrow {
    margin: 0 0 0.75rem;
    color: var(--accent-color);
    font-size: 0.75rem;
    font-weight: 800;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }

  .marketing-home h2,
  .marketing-home h3,
  .marketing-home p {
    margin-top: 0;
  }

  .marketing-home .hero h1 {
    margin: 0 0 1.25rem;
    font-size: clamp(2.75rem, 8vw, 5.5rem);
    line-height: 0.98;
    letter-spacing: -0.055em;
  }

  .marketing-home h2 {
    margin-bottom: 1rem;
    font-size: clamp(2rem, 4vw, 3rem);
    line-height: 1.08;
    letter-spacing: -0.035em;
  }

  .marketing-home .hero-description {
    max-width: 38rem;
    margin-bottom: 0;
    color: var(--muted-text-color);
    font-size: clamp(1.05rem, 2vw, 1.25rem);
    line-height: 1.65;
  }

  .marketing-home .hero-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-top: 1.75rem;
  }

  .marketing-home .sign-in-note {
    max-width: 34rem;
    margin: 1rem 0 0;
    color: var(--muted-text-color);
    font-size: 0.8125rem;
    line-height: 1.6;
  }

  .marketing-home .hero-art {
    display: grid;
    justify-items: center;
    padding: clamp(1rem, 4vw, 2.5rem);
    border: 1px solid var(--border-color);
    border-radius: 2rem;
    background: var(--card-background);
    box-shadow: 0 1.5rem 4rem var(--shadow-color);
  }

  .marketing-home .hero-art .hero-main-art {
    display: block;
    width: min(100%, 24rem);
    height: auto;
  }

  .marketing-home .hero-satellites {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.75rem;
    margin-top: -1rem;
  }

  .marketing-home .hero-satellites img {
    width: 6.5rem;
    height: 6.5rem;
    padding: 0.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1.5rem;
    background: var(--card-background);
    box-shadow: 0 0.75rem 2rem var(--shadow-color);
  }

  .marketing-home .agent-note {
    margin: 0.75rem 0 0;
    color: var(--muted-text-color);
    font-size: 0.875rem;
  }

  .marketing-home .proof-list {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr));
    gap: 1px;
    margin-bottom: clamp(3rem, 8vw, 6rem);
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--border-color);
    list-style: none;
  }

  .marketing-home .proof-list li {
    padding: 1rem;
    background: var(--card-background);
    font-weight: 700;
    text-align: center;
  }

  .marketing-home .principles {
    display: grid;
    gap: 1.5rem;
    margin-bottom: clamp(3rem, 8vw, 6rem);
  }

  .marketing-home .principle-copy {
    color: var(--muted-text-color);
    font-size: 1.0625rem;
    line-height: 1.75;
  }

  .marketing-home .principle-copy p:last-child {
    margin-bottom: 0;
  }

  .marketing-home .principle-art {
    display: block;
    width: min(100%, 18rem);
    height: auto;
    margin-top: 1.5rem;
  }

  .marketing-home .name-story {
    display: grid;
    gap: 1.5rem;
    align-items: center;
    margin-bottom: clamp(3rem, 8vw, 6rem);
    padding: clamp(1.5rem, 5vw, 3rem);
    border: 1px solid var(--border-color);
    border-radius: 1.5rem;
    background: var(--card-background);
  }

  .marketing-home .name-story-art {
    width: min(100%, 18rem);
    height: auto;
    justify-self: center;
  }

  .marketing-home .name-story-copy p:not(.eyebrow) {
    color: var(--muted-text-color);
    font-size: 1.0625rem;
    line-height: 1.75;
  }

  .marketing-home .name-story-copy p:last-child {
    margin-bottom: 0;
  }

  .marketing-home .capabilities-section {
    margin-bottom: clamp(3rem, 8vw, 6rem);
  }

  .marketing-home .section-heading {
    display: flex;
    flex-wrap: wrap;
    gap: 1rem;
    align-items: end;
    justify-content: space-between;
    margin-bottom: 1.5rem;
  }

  .marketing-home .section-heading h2 {
    max-width: 42rem;
    margin-bottom: 0;
  }

  .marketing-home .text-link {
    color: var(--accent-color);
    font-weight: 700;
    text-underline-offset: 0.2em;
  }

  .marketing-home .capability-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
    gap: 1rem;
  }

  .marketing-home .capability-card {
    display: flex;
    flex-direction: column;
    padding: 1.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--card-background);
  }

  .marketing-home .card-status {
    margin-bottom: 0.75rem;
    color: var(--accent-color);
    font-size: 0.75rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .marketing-home .capability-art {
    width: 7.5rem;
    height: 7.5rem;
    margin-bottom: 1rem;
    object-fit: contain;
  }

  .marketing-home .capability-card h3 {
    margin-bottom: 0.75rem;
    font-size: 1.35rem;
  }

  .marketing-home .capability-card p:not(.card-status) {
    color: var(--muted-text-color);
    line-height: 1.65;
  }

  .marketing-home .capability-card a {
    margin-top: auto;
    padding-top: 0.5rem;
    color: var(--accent-color);
    font-weight: 700;
    text-underline-offset: 0.2em;
  }

  .marketing-home .text-link:focus-visible,
  .marketing-home .capability-card a:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  .marketing-home .investor-banner {
    display: grid;
    gap: 1rem;
    align-items: center;
    margin-bottom: clamp(3rem, 8vw, 6rem);
    padding: 1.25rem 0;
    border-top: 1px solid var(--border-color);
    border-bottom: 1px solid var(--border-color);
  }

  .marketing-home .investor-thesis .eyebrow {
    margin-bottom: 0.5rem;
  }

  .marketing-home .investor-banner h2 {
    margin: 0 0 0.35rem;
    font-size: 1.25rem;
    letter-spacing: -0.02em;
  }

  .marketing-home .investor-banner p:not(.eyebrow) {
    max-width: 44rem;
    margin: 0;
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .marketing-home .investor-banner .text-link {
    justify-self: start;
    color: var(--accent-color);
    font-weight: 700;
    text-underline-offset: 0.2em;
    white-space: nowrap;
  }

  .marketing-home .closing-cta {
    margin-bottom: clamp(3rem, 8vw, 6rem);
    padding: clamp(2rem, 6vw, 4rem);
    border-radius: 1.5rem;
    background: var(--accent-color);
    color: var(--accent-text-color);
    text-align: center;
  }

  .marketing-home .closing-cta .eyebrow {
    color: inherit;
  }

  .marketing-home .closing-cta p:not(.eyebrow) {
    max-width: 36rem;
    margin: 0 auto 1.5rem;
    line-height: 1.7;
  }

  .marketing-home .closing-art {
    width: min(100%, 12rem);
    height: auto;
    margin: 0 auto 1rem;
  }

  .marketing-home .closing-cta .primary-link {
    background: var(--accent-text-color);
    color: var(--accent-color);
  }

  @media (min-width: 48rem) {
    .marketing-home .hero {
      grid-template-columns: minmax(0, 1.2fr) minmax(16rem, 0.8fr);
    }

    .marketing-home .principles {
      grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
    }

    .marketing-home .name-story {
      grid-template-columns: minmax(12rem, 0.45fr) minmax(0, 1fr);
    }

    .marketing-home .investor-banner {
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 2rem;
    }
  }
</style>
