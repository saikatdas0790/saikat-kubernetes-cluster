import {
  base64URLStringToBuffer,
  startAuthentication,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialRequestOptionsJSON
} from '@simplewebauthn/browser';
import { assign, fromPromise, setup } from 'xstate';
import type { PasskeySession } from '#lib/authTypes.js';

export interface PasskeyLoginContext {
  options: PublicKeyCredentialRequestOptionsJSON | null;
  credential: AuthenticationResponseJSON | null;
  session: PasskeySession | null;
  errorMessage: string | null;
}

export type PasskeyLoginEvent =
  | { type: 'support.checked'; supported: boolean }
  | { type: 'login.requested' }
  | { type: 'session.cleared' };

export const passkeyLoginMachine = setup({
  types: {
    context: {} as PasskeyLoginContext,
    events: {} as PasskeyLoginEvent
  },
  actors: {
    requestLoginOptions: fromPromise(async () => {
      const response = await fetch('/user/anonymous/transition', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json'
        },
        body: JSON.stringify({ type: 'login.options.requested', payload: {} }),
        signal: AbortSignal.timeout(15_000)
      });
      const body = (await response.json()) as {
        type?: string;
        payload?: {
          options?: PublicKeyCredentialRequestOptionsJSON;
          error?: { message?: string };
        };
      };
      if (!response.ok) {
        throw new Error(
          body.payload?.error?.message ?? `Request returned HTTP ${response.status}`
        );
      }
      if (body.type !== 'login.options.issued' || !body.payload?.options) {
        throw new Error('Login options response was invalid.');
      }
      return body.payload.options;
    }),
    getPasskeyAssertion: fromPromise(
      async ({ input }: { input: PublicKeyCredentialRequestOptionsJSON }) => {
        try {
          return await startAuthentication({ optionsJSON: input });
        } catch (error) {
          if (error instanceof Error && error.name === 'NotAllowedError') {
            throw new Error(
              'The passkey request was cancelled or timed out. Try again when you are ready.'
            );
          }
          throw error;
        }
      }
    ),
    verifyLogin: fromPromise(
      async ({ input }: { input: AuthenticationResponseJSON }) => {
        const userHandle = input.response.userHandle;
        if (!userHandle) {
          throw new Error('The passkey did not identify a user.');
        }
        const userId = new TextDecoder().decode(
          new Uint8Array(base64URLStringToBuffer(userHandle))
        );
        const response = await fetch(
          `/user/${encodeURIComponent(userId)}/transition`,
          {
            method: 'POST',
            headers: {
              accept: 'application/json',
              'content-type': 'application/json'
            },
            body: JSON.stringify({
              type: 'login.submitted',
              payload: { credential: input }
            }),
            signal: AbortSignal.timeout(15_000)
          }
        );
        const body = (await response.json()) as {
          type?: string;
          payload?: {
            user?: { id?: string; name?: string; displayName?: string };
            error?: { message?: string };
          };
        };
        if (!response.ok) {
          throw new Error(
            body.payload?.error?.message ?? `Request returned HTTP ${response.status}`
          );
        }
        const user = body.payload?.user;
        if (
          body.type !== 'login.completed' ||
          !user ||
          typeof user.id !== 'string' ||
          typeof user.name !== 'string' ||
          typeof user.displayName !== 'string'
        ) {
          throw new Error('Login response was invalid.');
        }
        return {
          user: { id: user.id, name: user.name, displayName: user.displayName }
        };
      }
    )
  }
}).createMachine({
  id: 'passkeyLogin',
  initial: 'checkingSupport',
  context: {
    options: null,
    credential: null,
    session: null,
    errorMessage: null
  },
  states: {
    checkingSupport: {
      on: {
        'support.checked': [
          { guard: ({ event }) => event.supported, target: 'idle' },
          { target: 'unsupported' }
        ]
      }
    },
    unsupported: {},
    idle: {
      on: {
        'login.requested': {
          target: 'requestingOptions',
          actions: assign({
            options: () => null,
            credential: () => null,
            session: () => null,
            errorMessage: () => null
          })
        }
      }
    },
    requestingOptions: {
      invoke: {
        src: 'requestLoginOptions',
        onDone: {
          target: 'awaitingPasskey',
          actions: assign({ options: ({ event }) => event.output })
        },
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'An unexpected passkey error occurred.'
          })
        }
      }
    },
    awaitingPasskey: {
      invoke: {
        src: 'getPasskeyAssertion',
        input: ({ context }) => {
          if (!context.options) {
            throw new Error('Passkey login options are missing.');
          }
          return context.options;
        },
        onDone: {
          target: 'verifying',
          actions: assign({ credential: ({ event }) => event.output })
        },
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'An unexpected passkey error occurred.'
          })
        }
      }
    },
    verifying: {
      invoke: {
        src: 'verifyLogin',
        input: ({ context }) => {
          if (!context.credential) {
            throw new Error('Passkey credential is missing.');
          }
          return context.credential;
        },
        onDone: {
          target: 'authenticated',
          actions: assign({
            session: ({ event }) => event.output,
            errorMessage: () => null
          })
        },
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'An unexpected passkey error occurred.'
          })
        }
      }
    },
    authenticated: {
      on: {
        'session.cleared': {
          target: 'idle',
          actions: assign({
            options: () => null,
            credential: () => null,
            session: () => null,
            errorMessage: () => null
          })
        }
      }
    },
    failed: {
      on: {
        'login.requested': {
          target: 'requestingOptions',
          actions: assign({
            options: () => null,
            credential: () => null,
            session: () => null,
            errorMessage: () => null
          })
        }
      }
    }
  }
});
