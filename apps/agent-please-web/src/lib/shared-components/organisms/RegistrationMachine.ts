import {
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type RegistrationResponseJSON
} from '@simplewebauthn/browser';
import { assign, fromPromise, setup } from 'xstate';
import type { PasskeyUser } from '#lib/authTypes.js';

export interface RegistrationContext {
  userId: string | null;
  name: string;
  displayName: string;
  options: PublicKeyCredentialCreationOptionsJSON | null;
  credential: RegistrationResponseJSON | null;
  user: PasskeyUser | null;
  errorMessage: string | null;
}

export type RegistrationEvent =
  | { type: 'registration.started'; name: string; displayName: string }
  | { type: 'registration.reset' };

export const registrationMachine = setup({
  types: {
    context: {} as RegistrationContext,
    events: {} as RegistrationEvent
  },
  actors: {
    requestOptions: fromPromise<
      PublicKeyCredentialCreationOptionsJSON,
      { userId: string; name: string; displayName: string }
    >(async ({ input }) => {
      const response = await fetch(
        `/user/${encodeURIComponent(input.userId)}/transition`,
        {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            type: 'registration.options.requested',
            payload: { name: input.name, displayName: input.displayName }
          }),
          signal: AbortSignal.timeout(15_000)
        }
      );
      const body = (await response.json()) as {
        type?: string;
        payload?: {
          options?: PublicKeyCredentialCreationOptionsJSON;
          error?: { message?: string };
        };
      };
      if (!response.ok) {
        throw new Error(
          body.payload?.error?.message ?? `Request returned HTTP ${response.status}`
        );
      }
      if (body.type !== 'registration.options.issued' || !body.payload?.options) {
        throw new Error('Registration options response was invalid.');
      }
      return body.payload.options;
    }),
    createPasskey: fromPromise<
      RegistrationResponseJSON,
      PublicKeyCredentialCreationOptionsJSON
    >(async ({ input }) => {
      try {
        return await startRegistration({ optionsJSON: input });
      } catch (error) {
        if (error instanceof Error && error.name === 'NotAllowedError') {
          throw new Error(
            'The passkey request was cancelled or timed out. Try again when you are ready.'
          );
        }
        throw error;
      }
    }),
    submitRegistration: fromPromise<
      PasskeyUser,
      { userId: string; credential: RegistrationResponseJSON }
    >(async ({ input }) => {
      const response = await fetch(
        `/user/${encodeURIComponent(input.userId)}/transition`,
        {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            type: 'registration.submitted',
            payload: { credential: input.credential }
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
        body.type !== 'registration.completed' ||
        !user ||
        typeof user.id !== 'string' ||
        typeof user.name !== 'string' ||
        typeof user.displayName !== 'string'
      ) {
        throw new Error('Registration response was invalid.');
      }
      return { id: user.id, name: user.name, displayName: user.displayName };
    })
  }
}).createMachine({
  id: 'registration',
  initial: 'idle',
  context: {
    userId: null,
    name: '',
    displayName: '',
    options: null,
    credential: null,
    user: null,
    errorMessage: null
  },
  states: {
    idle: {
      on: {
        'registration.started': {
          target: 'requestingOptions',
          actions: assign({
            userId: () => crypto.randomUUID(),
            name: ({ event }) => event.name,
            displayName: ({ event }) => event.displayName,
            options: () => null,
            credential: () => null,
            user: () => null,
            errorMessage: () => null
          })
        }
      }
    },
    requestingOptions: {
      invoke: {
        src: 'requestOptions',
        input: ({ context }) => {
          if (!context.userId) {
            throw new Error('A user id is required.');
          }
          return {
            userId: context.userId,
            name: context.name,
            displayName: context.displayName
          };
        },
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
                : 'An unexpected registration error occurred.'
          })
        }
      }
    },
    awaitingPasskey: {
      invoke: {
        src: 'createPasskey',
        input: ({ context }) => {
          if (!context.options) {
            throw new Error('Registration options are missing.');
          }
          return context.options;
        },
        onDone: {
          target: 'submitting',
          actions: assign({ credential: ({ event }) => event.output })
        },
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'An unexpected registration error occurred.'
          })
        }
      }
    },
    submitting: {
      invoke: {
        src: 'submitRegistration',
        input: ({ context }) => {
          if (!context.userId || !context.credential) {
            throw new Error('Registration data is missing.');
          }
          return { userId: context.userId, credential: context.credential };
        },
        onDone: {
          target: 'registered',
          actions: assign({
            user: ({ event }) => event.output,
            errorMessage: () => null
          })
        },
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'An unexpected registration error occurred.'
          })
        }
      }
    },
    registered: {
      on: {
        'registration.reset': {
          target: 'idle',
          actions: assign({
            userId: () => null,
            name: () => '',
            displayName: () => '',
            options: () => null,
            credential: () => null,
            user: () => null,
            errorMessage: () => null
          })
        }
      }
    },
    failed: {
      on: {
        'registration.started': {
          target: 'requestingOptions',
          actions: assign({
            userId: () => crypto.randomUUID(),
            name: ({ event }) => event.name,
            displayName: ({ event }) => event.displayName,
            options: () => null,
            credential: () => null,
            user: () => null,
            errorMessage: () => null
          })
        }
      }
    }
  }
});
