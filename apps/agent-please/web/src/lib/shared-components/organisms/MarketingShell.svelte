<script lang="ts">
  import { page } from '$app/state';
  import type { Snippet } from 'svelte';
  import brandMark from '#lib/assets/agent-please-mark.svg';
  import { capabilities } from '#lib/marketingContent.js';

  type MarketingShellProps = {
    children: Snippet;
  };

  let { children }: MarketingShellProps = $props();
  const contentIdentifier = $props.id();
  const currentPath = $derived(page.url.pathname);
  const navigationLinks = [
    { href: '/capabilities', label: 'Capabilities' },
    { href: '/investors', label: 'Our thesis' }
  ];
</script>

<div class="marketing-shell">
  <a class="skip-link" href={`#${contentIdentifier}`}>Skip to content</a>

  <header class="marketing-header">
    <div class="header-inner">
      <a class="brand-link" href="/" aria-label="Agent Please home">
        <img class="brand-mark" src={brandMark} alt="" />
        <span>Agent Please</span>
      </a>
      <nav class="marketing-nav" aria-label="Primary">
        {#each navigationLinks as link (link.href)}
          <a
            href={link.href}
            aria-current={currentPath === link.href ||
            currentPath.startsWith(`${link.href}/`)
              ? 'page'
              : undefined}
          >
            {link.label}
          </a>
        {/each}
      </nav>
      <a class="sign-in-link" href="/login">Sign in</a>
    </div>
  </header>

  <div id={contentIdentifier}>
    {@render children()}
  </div>

  <footer class="marketing-footer">
    <div class="footer-inner">
      <div class="footer-brand">
        <a class="brand-link" href="/">
          <img class="brand-mark" src={brandMark} alt="" />
          <span>Agent Please</span>
        </a>
        <p>Courtesy is a superpower. Your agent should be on your side.</p>
      </div>
      <nav class="footer-nav" aria-label="Footer">
        <div>
          <h2>Platform</h2>
          <a href="/capabilities">All capabilities</a>
          {#each capabilities as capability (capability.slug)}
            <a href={`/capabilities/${capability.slug}`}>
              {capability.shortTitle}
            </a>
          {/each}
        </div>
        <div>
          <h2>Product</h2>
          <a href="/login">Sign in</a>
          <a href="/link">Link a device</a>
          <a href="/investors">Our thesis</a>
          <a href="/support">Support</a>
        </div>
        <div>
          <h2>Trust</h2>
          <a href="/privacy">Privacy policy</a>
          <a href="/terms">Terms of service</a>
          <a href="/account-deletion">Delete your account</a>
        </div>
      </nav>
    </div>
  </footer>
</div>

<style>
  .marketing-shell {
    min-height: 100vh;
  }

  .skip-link {
    position: absolute;
    top: 0.5rem;
    left: 0.5rem;
    z-index: 30;
    padding: 0.625rem 1rem;
    border-radius: 0.5rem;
    background: var(--accent-color);
    color: var(--accent-text-color);
    font-weight: 700;
    transform: translateY(-200%);
  }

  .skip-link:focus {
    transform: translateY(0);
  }

  .marketing-header {
    position: sticky;
    top: 0;
    z-index: 20;
    border-bottom: 1px solid var(--border-color);
    background: var(--card-background);
  }

  .header-inner {
    display: flex;
    align-items: center;
    gap: 1.5rem;
    width: min(72rem, calc(100% - 2.5rem));
    margin: 0 auto;
    padding: 0.875rem 0;
  }

  .brand-link {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    color: var(--text-color);
    font-weight: 800;
    text-decoration: none;
    white-space: nowrap;
  }

  .brand-mark {
    width: 2rem;
    height: 2rem;
    border-radius: 0.6rem;
  }

  .marketing-nav {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin-right: auto;
  }

  .marketing-nav a {
    padding: 0.5rem 0.75rem;
    border-radius: 0.5rem;
    color: var(--muted-text-color);
    font-weight: 600;
    text-decoration: none;
  }

  .marketing-nav a:hover,
  .marketing-nav a[aria-current='page'] {
    background: var(--page-background);
    color: var(--accent-color);
  }

  .sign-in-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.5rem;
    padding: 0.5rem 1rem;
    border-radius: 999px;
    background: var(--accent-color);
    color: var(--accent-text-color);
    font-weight: 700;
    text-decoration: none;
    white-space: nowrap;
  }

  .brand-link:focus-visible,
  .marketing-nav a:focus-visible,
  .sign-in-link:focus-visible,
  .footer-nav a:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  .marketing-footer {
    border-top: 1px solid var(--border-color);
    background: var(--card-background);
  }

  .footer-inner {
    display: grid;
    gap: 2rem;
    width: min(72rem, calc(100% - 2.5rem));
    margin: 0 auto;
    padding: 2.5rem 0;
  }

  .footer-brand p {
    max-width: 28rem;
    margin: 0.75rem 0 0;
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .footer-nav {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
    gap: 2rem;
  }

  .footer-nav div {
    display: grid;
    align-content: start;
    gap: 0.5rem;
  }

  .footer-nav h2 {
    margin: 0 0 0.25rem;
    font-size: 0.875rem;
  }

  .footer-nav a {
    color: var(--muted-text-color);
    font-size: 0.875rem;
    line-height: 1.5;
    text-decoration: none;
  }

  .footer-nav a:hover {
    color: var(--accent-color);
  }

  @media (min-width: 48rem) {
    .footer-inner {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
    }
  }

  @media (max-width: 40rem) {
    .header-inner {
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
    }

    .marketing-nav {
      order: 3;
      width: 100%;
      overflow-x: auto;
    }

    .sign-in-link {
      margin-left: auto;
    }
  }
</style>