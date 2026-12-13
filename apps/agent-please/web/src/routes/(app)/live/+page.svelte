<script lang="ts">
  import { browser } from '$app/env';
  import LiveConversationScreen from '../../_components/LiveConversationScreen.svelte';
  import { continuationContextStorageKey } from '../conversations/ConversationHistoryMachine.js';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const initialContext = browser
    ? sessionStorage.getItem(continuationContextStorageKey) ?? ''
    : '';
  if (browser) {
    sessionStorage.removeItem(continuationContextStorageKey);
  }
</script>

<svelte:head>
  <title>Agent Please · Live conversation</title>
</svelte:head>

<div class="live-layout">
  <h1 class="visually-hidden">Live conversation</h1>
  {#if initialContext}
    <p class="context-note">
      Continuing from an earlier conversation. The previous transcript is
      included as context for this session.
    </p>
  {/if}
  <section class="live-card" aria-label="Live conversation">
    <LiveConversationScreen
      userId={data.user.id}
      {initialContext}
    />
  </section>
</div>

<style>
  .live-layout {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    height: calc(100dvh - 4rem);
    min-height: 0;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .context-note {
    flex-shrink: 0;
    margin: 0;
    padding: 0.875rem 1rem;
    border: 1px solid var(--border-color);
    border-radius: 0.75rem;
    background: var(--card-background);
    color: var(--muted-text-color);
    line-height: 1.5;
  }

  .live-card {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    padding: clamp(1rem, 2vw, 1.5rem);
    overflow: hidden;
    border: 1px solid var(--border-color);
    border-radius: 1.25rem;
    background: var(--card-background);
    box-shadow: 0 1rem 3rem var(--shadow-color);
  }
</style>