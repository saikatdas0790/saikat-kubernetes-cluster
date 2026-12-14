import { createActor, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import type {
  ConversationRecord,
  ConversationStore,
  ConversationSummary
} from '../../_components/LiveConversationMachine.js';
import { conversationHistoryMachine } from './ConversationHistoryMachine.js';

function record(
  id: string,
  updatedAt: number,
  text: string
): ConversationRecord {
  return {
    id,
    userId: 'user-id',
    title: text,
    provider: 'vertex-gemini',
    createdAt: 1,
    updatedAt,
    messageCount: 1,
    messages: [
      {
        id: `${id}-message`,
        role: 'user',
        text,
        timestamp: updatedAt
      }
    ]
  };
}

function storeWith(
  records: ConversationRecord[],
  onDelete?: (id: string) => void
): ConversationStore {
  return {
    async list(userId) {
      return records
        .filter((item) => item.userId === userId)
        .map(({ messages: _messages, ...summary }) => summary)
        .sort((left, right) => right.updatedAt - left.updatedAt);
    },
    async load(userId, conversationId) {
      return (
        records.find(
          (item) => item.userId === userId && item.id === conversationId
        ) ?? null
      );
    },
    async save() {},
    async delete(_userId, conversationId) {
      onDelete?.(conversationId);
    },
    async deleteAllForUser() {}
  };
}

describe('conversation history machine', () => {
  test('loads recent conversations newest first', async () => {
    const store = storeWith([
      record('older', 1, 'Older'),
      record('newer', 2, 'Newer')
    ]);
    const actor = createActor(conversationHistoryMachine, {
      input: { userId: 'user-id', store }
    }).start();

    await waitFor(actor, (snapshot) => snapshot.matches('ready'));
    expect(
      actor.getSnapshot().context.conversations.map((item) => item.id)
    ).toEqual(['newer', 'older']);
    actor.stop();
  });

  test('loads and deletes the selected conversation', async () => {
    let deleted = '';
    const store = storeWith(
      [record('conversation', 1, 'Hello')],
      (id) => {
        deleted = id;
      }
    );
    const actor = createActor(conversationHistoryMachine, {
      input: {
        userId: 'user-id',
        conversationId: 'conversation',
        store
      }
    }).start();

    await waitFor(actor, (snapshot) => snapshot.matches('ready'));
    expect(actor.getSnapshot().context.selected?.id).toBe('conversation');

    actor.send({ type: 'delete', conversationId: 'conversation' });
    await waitFor(actor, (snapshot) => snapshot.matches('ready'));
    expect(deleted).toBe('conversation');
    expect(actor.getSnapshot().context.selected).toBeNull();
    actor.stop();
  });

  test('exposes a conversation summary without messages', async () => {
    const store = storeWith([record('conversation', 1, 'Hello')]);
    const actor = createActor(conversationHistoryMachine, {
      input: { userId: 'user-id', store }
    }).start();
    await waitFor(actor, (snapshot) => snapshot.matches('ready'));
    const summary: ConversationSummary =
      actor.getSnapshot().context.conversations[0]!;
    expect(summary).toEqual({
      id: 'conversation',
      userId: 'user-id',
      title: 'Hello',
      provider: 'vertex-gemini',
      createdAt: 1,
      updatedAt: 1,
      messageCount: 1
    });
    actor.stop();
  });
});