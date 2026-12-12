<script lang="ts">
  import { useMachine } from '@xstate/svelte';
  import { untrack } from 'svelte';
  import type { PageProps } from './$types';
  import { conversationHistoryMachine } from './ConversationHistoryMachine.js';

  let { data }: PageProps = $props();

  const { snapshot, send } = useMachine(conversationHistoryMachine, {
    input: untrack(() => ({ userId: data.user.id }))
  });
  const conversations = $derived($snapshot.context.conversations);
  const errorMessage = $derived($snapshot.context.errorMessage);
</script>

<svelte:head>
  <title>Agent Please · Conversation history</title>
</svelte:head>

<section class="history-page" aria-labelledby="history-heading">
  <header class="history-header">
    <p class="eyebrow">History</p>
    <h1 id="history-heading">Conversations</h1>
    <p>Pick up where you left off, or revisit an earlier conversation.</p>
  </header>

  {#if errorMessage}
    <p class="error-message" role="alert">{errorMessage}</p>
  {/if}

  {#if $snapshot.matches('loading')}
    <p class="status-message">Loading conversations…</p>
  {:else if conversations.length === 0}
    <div class="empty-state">
      <h2>No conversations yet</h2>
      <p>Start a live conversation and it will appear here.</p>
      <a class="primary-link" href="/live">Start a conversation</a>
    </div>
  {:else}
    <ul class="conversation-list">
      {#each conversations as conversation (conversation.id)}
        <li>
          <a class="conversation-link" href={`/conversations/${conversation.id}`}>
            <span class="conversation-title">{conversation.title}</span>
            <span class="conversation-meta">
              {new Date(conversation.updatedAt).toLocaleString()} ·
              {conversation.messageCount} messages
            </span>
          </a>
          <button
            type="button"
            class="delete-button"
            aria-label={`Delete ${conversation.title}`}
            onclick={() => {
              if (confirm('Delete this conversation from this device?')) {
                send({
                  type: 'delete',
                  conversationId: conversation.id
                });
              }
            }}
          >
            Delete
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .history-page {
    display: grid;
    gap: 1.5rem;
    max-width: 52rem;
  }

  .history-header {
    display: grid;
    gap: 0.5rem;
  }

  .eyebrow {
    margin: 0;
    color: var(--accent-color);
    font-size: 0.75rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  h1,
  h2,
  p {
    margin: 0;
  }

  h1 {
    font-size: clamp(2rem, 4vw, 3rem);
  }

  .history-header p:last-child,
  .status-message {
    color: var(--muted-text-color);
    line-height: 1.6;
  }

  .conversation-list {
    display: grid;
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .conversation-list li {
    display: flex;
    gap: 0.75rem;
    align-items: stretch;
  }

  .conversation-link {
    display: grid;
    flex: 1;
    gap: 0.25rem;
    padding: 1rem 1.1rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--card-background);
    color: inherit;
    text-decoration: none;
  }

  .conversation-link:hover {
    border-color: var(--accent-color);
  }

  .conversation-title {
    font-weight: 800;
  }

  .conversation-meta {
    color: var(--muted-text-color);
    font-size: 0.875rem;
  }

  .delete-button {
    padding: 0 0.9rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: transparent;
    color: var(--error-color);
    font: inherit;
    cursor: pointer;
  }

  .empty-state {
    display: grid;
    gap: 0.75rem;
    padding: 1.5rem;
    border: 1px solid var(--border-color);
    border-radius: 1rem;
    background: var(--card-background);
  }

  .empty-state p {
    color: var(--muted-text-color);
  }

  .primary-link {
    justify-self: start;
    padding: 0.7rem 1rem;
    border-radius: 999px;
    background: var(--accent-color);
    color: var(--accent-text-color);
    font-weight: 800;
    text-decoration: none;
  }

  .error-message {
    margin: 0;
    padding: 0.875rem 1rem;
    border-radius: 0.75rem;
    background: var(--error-background);
    color: var(--error-color);
  }
</style>