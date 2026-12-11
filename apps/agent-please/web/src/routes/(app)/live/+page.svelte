<script lang="ts">
  import LiveConversationScreen from '../../_components/LiveConversationScreen.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
</script>

<svelte:head>
  <title>Agent Please · Live conversation</title>
</svelte:head>

<div class="live-layout">
  <header class="page-heading">
    <p class="eyebrow">Conversation</p>
    <h1>Live conversation</h1>
    <p class="description">
      Talk with Agent P using your microphone, or type a message while the
      conversation is active.
    </p>
  </header>
  <section class="live-card" aria-label="Live conversation">
    <LiveConversationScreen userId={data.user.id} />
  </section>
</div>

<style>
  .live-layout {
    display: grid;
    gap: 1.5rem;
  }

  .page-heading {
    max-width: 44rem;
  }

  .eyebrow {
    margin: 0 0 0.5rem;
    color: var(--accent-color);
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
  }

  h1 {
    margin: 0;
    font-size: clamp(2rem, 5vw, 3rem);
    letter-spacing: -0.04em;
  }

  .description {
    margin: 0.75rem 0 0;
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .live-card {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    max-height: calc(100dvh - 18rem);
    padding: clamp(1.25rem, 3vw, 2.5rem);
    overflow: hidden;
    border: 1px solid var(--border-color);
    border-radius: 1.25rem;
    background: var(--card-background);
    box-shadow: 0 1rem 3rem var(--shadow-color);
  }
</style>