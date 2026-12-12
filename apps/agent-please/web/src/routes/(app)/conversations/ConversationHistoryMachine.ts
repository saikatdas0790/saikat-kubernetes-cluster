import { assign, fromPromise, setup } from 'xstate';
import {
  createIndexedDbConversationStore,
  type ConversationRecord,
  type ConversationStore,
  type ConversationSummary
} from '../../_components/LiveConversationMachine.js';

export const continuationContextStorageKey =
  'agent-please:continuation-context';

export type ConversationHistoryInput = {
  userId: string;
  conversationId?: string;
  store?: ConversationStore;
};

type ConversationHistoryContext = {
  userId: string;
  store: ConversationStore;
  selectedId: string | null;
  conversations: ConversationSummary[];
  selected: ConversationRecord | null;
  errorMessage: string | null;
};

type ConversationHistoryEvent =
  | { type: 'refresh' }
  | { type: 'open'; conversationId: string }
  | { type: 'back' }
  | { type: 'delete'; conversationId: string };

type LoadResult = {
  conversations: ConversationSummary[];
  selected: ConversationRecord | null;
};

export const conversationHistoryMachine = setup({
  types: {
    context: {} as ConversationHistoryContext,
    input: {} as ConversationHistoryInput,
    events: {} as ConversationHistoryEvent
  },
  actors: {
    load: fromPromise<LoadResult, ConversationHistoryContext>(
      async ({ input }) => {
        const [conversations, selected] = await Promise.all([
          input.store.list(input.userId),
          input.selectedId
            ? input.store.load(input.userId, input.selectedId)
            : Promise.resolve(null)
        ]);
        return { conversations, selected };
      }
    ),
    loadOne: fromPromise<
      ConversationRecord | null,
      { store: ConversationStore; userId: string; conversationId: string }
    >(async ({ input }) =>
      input.store.load(input.userId, input.conversationId)
    ),
    delete: fromPromise<
      void,
      { store: ConversationStore; userId: string; conversationId: string }
    >(async ({ input }) => {
      await input.store.delete(input.userId, input.conversationId);
    })
  }
}).createMachine({
  id: 'conversationHistory',
  context: ({ input }) => ({
    userId: input.userId,
    store: input.store ?? createIndexedDbConversationStore(),
    selectedId: input.conversationId ?? null,
    conversations: [],
    selected: null,
    errorMessage: null
  }),
  initial: 'loading',
  states: {
    loading: {
      invoke: {
        src: 'load',
        input: ({ context }) => context,
        onDone: {
          target: 'ready',
          actions: assign({
            conversations: ({ event }) => event.output.conversations,
            selected: ({ event }) => event.output.selected,
            errorMessage: () => null
          })
        },
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The conversations could not be loaded.'
          })
        }
      }
    },
    ready: {
      on: {
        refresh: 'loading',
        open: {
          target: 'loadingDetail',
          actions: assign({
            selectedId: ({ event }) => event.conversationId,
            errorMessage: () => null
          })
        },
        delete: {
          target: 'deleting',
          actions: assign({
            selectedId: ({ event }) => event.conversationId
          })
        }
      }
    },
    loadingDetail: {
      invoke: {
        src: 'loadOne',
        input: ({ context }) => ({
          store: context.store,
          userId: context.userId,
          conversationId: context.selectedId ?? ''
        }),
        onDone: {
          target: 'ready',
          actions: assign({
            selected: ({ event }) => event.output,
            errorMessage: () => null
          })
        },
        onError: {
          target: 'ready',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The conversation could not be loaded.'
          })
        }
      }
    },
    deleting: {
      invoke: {
        src: 'delete',
        input: ({ context }) => ({
          store: context.store,
          userId: context.userId,
          conversationId: context.selectedId ?? ''
        }),
        onDone: {
          target: 'loading',
          actions: assign({
            selected: () => null,
            selectedId: () => null
          })
        },
        onError: {
          target: 'ready',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The conversation could not be deleted.'
          })
        }
      }
    },
    failed: {
      on: {
        refresh: 'loading'
      }
    }
  }
});