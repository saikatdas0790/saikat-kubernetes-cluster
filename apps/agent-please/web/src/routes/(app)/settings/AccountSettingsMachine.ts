import { assign, fromPromise, setup } from 'xstate';
import type { PasskeyUser } from '#lib/authTypes.js';

export type AccountSettingsInput = {
  user: PasskeyUser;
  fetch?: typeof fetch;
  signalCurrentUser?: (
    user: PasskeyUser,
    name: string,
    displayName: string
  ) => Promise<void>;
};

type AccountSettingsContext = {
  user: PasskeyUser;
  fetch: typeof fetch;
  signalCurrentUser: (
    user: PasskeyUser,
    name: string,
    displayName: string
  ) => Promise<void>;
  pendingName: string;
  pendingDisplayName: string;
  errorMessage: string | null;
};

type AccountSettingsEvent =
  | {
      type: 'save.requested';
      name: string;
      displayName: string;
    }
  | { type: 'dismissed' };

type UpdateProfileInput = {
  user: PasskeyUser;
  name: string;
  displayName: string;
  fetch: typeof fetch;
};

type UpdateProfileResult =
  | { ok: true; user: PasskeyUser }
  | { ok: false; message: string };

export function signalWebAuthnAccountMetadata(
  user: PasskeyUser,
  name: string,
  displayName: string,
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
      name,
      displayName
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
        const name = input.name.trim();
        const displayName = input.displayName.trim();
        if (
          name.length === 0 ||
          name.length > 200 ||
          displayName.length === 0 ||
          displayName.length > 200
        ) {
          return {
            ok: false,
            message:
              'The account name and display name must each be between 1 and 200 characters.'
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
              payload: { name, displayName }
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
        name: string;
        displayName: string;
        signal: AccountSettingsInput['signalCurrentUser'];
      }
    >(async ({ input }) => {
      if (!input.signal) return;
      try {
        await input.signal(input.user, input.name, input.displayName);
      } catch {
        // Provider metadata updates are best-effort and never block the save.
      }
    })
  }
}).createMachine({
  id: 'accountSettings',
  context: ({ input }) => ({
    user: input.user,
    fetch: input.fetch ?? globalThis.fetch.bind(globalThis),
    signalCurrentUser:
      input.signalCurrentUser ??
      ((user, name, displayName) =>
        signalWebAuthnAccountMetadata(user, name, displayName)),
    pendingName: input.user.name,
    pendingDisplayName: input.user.displayName,
    errorMessage: null
  }),
  initial: 'editing',
  states: {
    editing: {
      on: {
        'save.requested': {
          target: 'saving',
          actions: assign({
            pendingName: ({ event }) => event.name,
            pendingDisplayName: ({ event }) => event.displayName
          })
        }
      }
    },
    saving: {
      invoke: {
        src: 'updateProfile',
        input: ({ context }) => ({
          user: context.user,
          name: context.pendingName,
          displayName: context.pendingDisplayName,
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
          name: context.user.name,
          displayName: context.user.displayName,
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
            pendingName: ({ event }) => event.name,
            pendingDisplayName: ({ event }) => event.displayName
          })
        },
        dismissed: 'editing'
      }
    }
  }
});