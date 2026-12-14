import { assign, fromPromise, setup } from 'xstate';
import type { PasskeyUser } from '#lib/authTypes.js';
import {
  createIndexedDbConversationStore,
  type ConversationStore
} from '../../_components/LiveConversationMachine.js';

export type AccountSettingsInput = {
  user: PasskeyUser;
  fetch?: typeof fetch;
  signalCurrentUser?: (
    user: PasskeyUser,
    accountName: string
  ) => Promise<void>;
  conversationStore?: ConversationStore;
};

type AccountSettingsContext = {
  user: PasskeyUser;
  fetch: typeof fetch;
  signalCurrentUser: (
    user: PasskeyUser,
    accountName: string
  ) => Promise<void>;
  conversationStore: ConversationStore;
  pendingAccountName: string;
  errorMessage: string | null;
  deletionErrorMessage: string | null;
  localDataCleanupFailed: boolean;
};

type AccountSettingsEvent =
  | {
    type: 'save.requested';
    accountName: string;
  }
  | { type: 'delete.requested' }
  | { type: 'delete.confirmed' }
  | { type: 'delete.cancelled' }
  | { type: 'dismissed' };

type UpdateProfileInput = {
  user: PasskeyUser;
  accountName: string;
  fetch: typeof fetch;
};

type UpdateProfileResult =
  | { ok: true; user: PasskeyUser }
  | { ok: false; message: string };

type DeleteAccountResult =
  | { ok: true; localCleanupFailed: boolean }
  | { ok: false; message: string };

export function signalWebAuthnAccountMetadata(
  user: PasskeyUser,
  accountName: string,
  credential: typeof PublicKeyCredential | undefined = globalThis.PublicKeyCredential
): Promise<void> {
  const signalCapableCredential = credential as
    | (typeof PublicKeyCredential & {
      signalCurrentUserDetails?: (options: {
        rpId: string;
        userId: string;
        name: string;
        displayName: string;
      }) => Promise<void>;
    })
    | undefined;
  if (
    !signalCapableCredential ||
    typeof signalCapableCredential.signalCurrentUserDetails !== 'function'
  ) {
    return Promise.resolve();
  }
  const userId = btoa(String.fromCharCode(...new TextEncoder().encode(user.id)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return signalCapableCredential
    .signalCurrentUserDetails({
      rpId: globalThis.location?.hostname ?? 'agentp.lease',
      userId,
      name: accountName,
      displayName: accountName
    })
    .catch(() => undefined);
}

export const accountSettingsMachine = setup({
  types: {
    context: {} as AccountSettingsContext,
    input: {} as AccountSettingsInput,
    events: {} as AccountSettingsEvent
  },
  actors: {
    updateProfile: fromPromise<UpdateProfileResult, UpdateProfileInput>(
      async ({ input }) => {
        const accountName = input.accountName.trim();
        if (accountName.length === 0 || accountName.length > 200) {
          return {
            ok: false,
            message:
              'The account name must be between 1 and 200 characters.'
          };
        }
        const response = await input.fetch(
          `/user/${encodeURIComponent(input.user.id)}/transition`,
          {
            method: 'POST',
            headers: {
              accept: 'application/json',
              'content-type': 'application/json'
            },
            body: JSON.stringify({
              type: 'account.profile.update',
              payload: {
                name: accountName,
                displayName: accountName
              }
            })
          }
        );
        const body = (await response.json()) as {
          type?: string;
          payload?: {
            user?: PasskeyUser;
            error?: { message?: string };
          };
        };
        if (!response.ok) {
          return {
            ok: false,
            message:
              body.payload?.error?.message ??
              `Account update returned HTTP ${response.status}`
          };
        }
        const user = body.payload?.user;
        if (
          body.type !== 'account.profile.updated' ||
          !user ||
          typeof user.id !== 'string' ||
          typeof user.name !== 'string' ||
          typeof user.displayName !== 'string'
        ) {
          return {
            ok: false,
            message: 'The account update response was invalid.'
          };
        }
        return { ok: true, user };
      }
    ),
    signalCurrentUser: fromPromise<
      void,
      {
        user: PasskeyUser;
        accountName: string;
        signal: AccountSettingsInput['signalCurrentUser'];
      }
    >(async ({ input }) => {
      if (!input.signal) return;
      try {
        await input.signal(input.user, input.accountName);
      } catch {
        // Provider metadata updates are best-effort and never block the save.
      }
    }),
    deleteAccount: fromPromise<
      DeleteAccountResult,
      {
        user: PasskeyUser;
        fetch: typeof fetch;
        conversationStore: ConversationStore;
      }
    >(async ({ input }) => {
      const response = await input.fetch(
        `/user/${encodeURIComponent(input.user.id)}/transition`,
        {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            type: 'account.delete',
            payload: {}
          })
        }
      );
      const body = (await response.json()) as {
        type?: string;
        payload?: { error?: { message?: string } };
      };
      if (!response.ok || body.type !== 'account.deleted') {
        return {
          ok: false,
          message:
            body.payload?.error?.message ??
            `Account deletion returned HTTP ${response.status}`
        };
      }
      let localCleanupFailed = false;
      try {
        await input.conversationStore.deleteAllForUser(input.user.id);
        globalThis.sessionStorage?.removeItem(
          'agent-please:continuation-context'
        );
      } catch {
        localCleanupFailed = true;
      }
      return { ok: true, localCleanupFailed };
    })
  }
}).createMachine({
  id: 'accountSettings',
  context: ({ input }) => ({
    user: input.user,
    fetch: input.fetch ?? globalThis.fetch.bind(globalThis),
    signalCurrentUser:
      input.signalCurrentUser ??
      ((user, accountName) =>
        signalWebAuthnAccountMetadata(user, accountName)),
    conversationStore:
      input.conversationStore ?? createIndexedDbConversationStore(),
    pendingAccountName: input.user.name,
    errorMessage: null,
    deletionErrorMessage: null,
    localDataCleanupFailed: false
  }),
  initial: 'editing',
  states: {
    editing: {
      on: {
        'save.requested': {
          target: 'saving',
          actions: assign({
            pendingAccountName: ({ event }) => event.accountName
          })
        },
        'delete.requested': {
          target: 'confirmingDeletion',
          actions: assign({
            deletionErrorMessage: () => null
          })
        }
      }
    },
    confirmingDeletion: {
      on: {
        'delete.confirmed': 'deleting',
        'delete.cancelled': 'editing'
      }
    },
    deleting: {
      invoke: {
        src: 'deleteAccount',
        input: ({ context }) => ({
          user: context.user,
          fetch: context.fetch,
          conversationStore: context.conversationStore
        }),
        onDone: [
          {
            guard: ({ event }) => event.output.ok,
            target: 'deleted',
            actions: assign({
              localDataCleanupFailed: ({ event }) =>
                event.output.ok
                  ? event.output.localCleanupFailed
                  : false
            })
          },
          {
            target: 'editing',
            actions: assign({
              deletionErrorMessage: ({ event }) =>
                event.output.ok
                  ? null
                  : event.output.message
            })
          }
        ],
        onError: {
          target: 'editing',
          actions: assign({
            deletionErrorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The account could not be deleted.'
          })
        }
      }
    },
    deleted: {
      type: 'final'
    },
    saving: {
      invoke: {
        src: 'updateProfile',
        input: ({ context }) => ({
          user: context.user,
          accountName: context.pendingAccountName,
          fetch: context.fetch
        }),
        onDone: [
          {
            guard: ({ event }) => event.output.ok,
            target: 'notifyingProvider',
            actions: assign({
              user: ({ event }) =>
                event.output.ok ? event.output.user : ({} as PasskeyUser),
              errorMessage: () => null
            })
          },
          {
            target: 'editing',
            actions: assign({
              errorMessage: ({ event }) =>
                event.output.ok ? null : event.output.message
            })
          }
        ],
        onError: {
          target: 'editing',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The account could not be updated.'
          })
        }
      }
    },
    notifyingProvider: {
      invoke: {
        src: 'signalCurrentUser',
        input: ({ context }) => ({
          user: context.user,
          accountName: context.user.name,
          signal: context.signalCurrentUser
        }),
        onDone: 'saved'
      }
    },
    saved: {
      on: {
        'save.requested': {
          target: 'saving',
          actions: assign({
            pendingAccountName: ({ event }) => event.accountName
          })
        },
        'delete.requested': {
          target: 'confirmingDeletion',
          actions: assign({
            deletionErrorMessage: () => null
          })
        },
        dismissed: 'editing'
      }
    }
  }
});