import { assign, fromPromise, setup } from 'xstate';
import {
  getPasskeyAssertion,
  requestPasskeyLoginOptions,
  verifyPasskeyLogin
} from './passkey.client.js';
import {
  describePasskeyError,
  type AuthenticationResponseJSON,
  type PasskeySession,
  type PublicKeyCredentialRequestOptionsJSON
} from './passkey.js';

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
    requestLoginOptions: fromPromise(async () => requestPasskeyLoginOptions()),
    getPasskeyAssertion: fromPromise(
      async ({ input }: { input: PublicKeyCredentialRequestOptionsJSON }) =>
        getPasskeyAssertion(input)
    ),
    verifyLogin: fromPromise(
      async ({ input }: { input: AuthenticationResponseJSON }) => verifyPasskeyLogin(input)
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
            errorMessage: ({ event }) => describePasskeyError(event.error)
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
            errorMessage: ({ event }) => describePasskeyError(event.error)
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
            errorMessage: ({ event }) => describePasskeyError(event.error)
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