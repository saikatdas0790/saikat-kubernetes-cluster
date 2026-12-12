<script lang="ts">
  import { page } from '$app/state';
  import type { Snippet } from 'svelte';
  import brandMark from '#lib/assets/agent-please-mark.svg';

  type AppShellProps = {
    user: { displayName: string };
    children: Snippet;
  };

  let { user, children }: AppShellProps = $props();
  const contentIdentifier = $props.id();
  const currentPath = $derived(page.url.pathname);
  const navigationLinks = [
    { href: '/', label: 'Home' },
    { href: '/live', label: 'Live conversation' },
    { href: '/conversations', label: 'History' },
    { href: '/link-device', label: 'Link a device' },
    { href: '/settings', label: 'Settings' }
  ];
</script>

<div class="app-shell">
  <a class="skip-link" href={`#${contentIdentifier}`}>Skip to content</a>
  <header class="app-header">
    <div class="header-inner">
      <a class="brand-link" href="/" aria-label="Agent Please home">
        <img class="brand-mark" src={brandMark} alt="" />
        <span>Agent Please</span>
      </a>
      <nav class="app-nav" aria-label="Primary">
        {#each navigationLinks as link (link.href)}
          <a
            href={link.href}
            aria-current={currentPath === link.href ? 'page' : undefined}
          >
            {link.label}
          </a>
        {/each}
      </nav>
      <p class="user-name" title={user.displayName}>{user.displayName}</p>
    </div>
  </header>
  <main class="app-main" id={contentIdentifier}>
    {@render children()}
  </main>
</div>

<style>
  .app-shell {
    min-height: 100vh;
  }

  .skip-link {
    position: absolute;
    top: 0.5rem;
    left: 0.5rem;
    z-index: 20;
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

  .app-header {
    position: sticky;
    top: 0;
    z-index: 10;
    border-bottom: 1px solid var(--border-color);
    background: var(--card-background);
  }

  .header-inner {
    display: flex;
    align-items: center;
    gap: 1.5rem;
    width: min(72rem, calc(100% - 2.5rem));
    margin: 0 auto;
    padding: 0.75rem 0;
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

  .app-nav {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin-right: auto;
  }

  .app-nav a {
    padding: 0.5rem 0.75rem;
    border-radius: 0.5rem;
    color: var(--muted-text-color);
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
  }

  .app-nav a:hover {
    background: var(--page-background);
    color: var(--text-color);
  }

  .app-nav a[aria-current='page'] {
    background: var(--page-background);
    color: var(--accent-color);
  }

  .app-nav a:focus-visible,
  .brand-link:focus-visible {
    outline: 3px solid var(--focus-color);
    outline-offset: 3px;
  }

  .user-name {
    min-width: 0;
    max-width: 14rem;
    margin: 0;
    overflow: hidden;
    color: var(--muted-text-color);
    font-size: 0.875rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .app-main {
    width: min(72rem, calc(100% - 2.5rem));
    margin: 0 auto;
    padding: 2rem 0 3rem;
  }

  @media (max-width: 48rem) {
    .header-inner {
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
      padding: 0.75rem 0 0;
    }

    .app-nav {
      order: 3;
      width: 100%;
      padding-bottom: 0.5rem;
      overflow-x: auto;
    }

    .user-name {
      margin-left: auto;
    }

    .app-main {
      padding-top: 1.25rem;
    }
  }
</style>