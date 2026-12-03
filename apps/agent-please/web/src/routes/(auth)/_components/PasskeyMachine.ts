import {
  base64URLStringToBuffer,
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON
} from '@simplewebauthn/browser';
import { assign, fromPromise, setup } from 'xstate';
import type { PasskeyUser } from '#lib/authTypes.js';
import { qrScannerMachine } from './QrScannerMachine.js';

class PasskeyPromptCancelled extends Error {
  constructor() {
    super('The passkey request was cancelled or timed out.');
    this.name = 'PasskeyPromptCancelled';
  }
}

type PairingClaim = {
  userId: string;
  pairingId: string;
  claimId: string;
  claimSecret: string;
  expiresAt: number;
};

export type PasskeyContext = {
  userId: string | null;
  options: PublicKeyCredentialRequestOptionsJSON | null;
  registrationOptions: PublicKeyCredentialCreationOptionsJSON | null;
  credential: AuthenticationResponseJSON | null;
  registrationCredential: RegistrationResponseJSON | null;
  user: PasskeyUser | null;
  code: string;
  autoLink: boolean;
  autoSubmitCode: boolean;
  pairing: PairingClaim | null;
  videoElement: HTMLVideoElement | null;
  scannerState: 'requestingPermission' | 'scanning';
  errorMessage: string | null;
};

export type PasskeyInput = {
  autoLink?: boolean;
  initialLinkCode?: string;
};

export function createInitialPasskeyContext(input: PasskeyInput): PasskeyContext {
  return {
    userId: null,
    options: null,
    registrationOptions: null,
    credential: null,
    registrationCredential: null,
    user: null,
    code: input.initialLinkCode ?? '',
    autoLink: input.autoLink ?? false,
    autoSubmitCode: Boolean(input.initialLinkCode),
    pairing: null,
    videoElement: null,
    scannerState: 'requestingPermission',
    errorMessage: null
  };
}

export type PasskeyEvent =
  | { type: 'continue.requested' }
  | { type: 'create.requested' }
  | { type: 'link.requested'; code?: string }
  | { type: 'code.changed'; code: string }
  | { type: 'code.submitted' }
  | { type: 'scan.requested' }
  | { type: 'scan.cancelled' }
  | { type: 'scanner.ready'; videoElement: HTMLVideoElement }
  | { type: 'scan.retry' }
  | { type: 'retry.requested' }
  | { type: 'session.cleared' };

export const passkeyMachine = setup({
  types: {
    context: {} as PasskeyContext,
    events: {} as PasskeyEvent,
    input: {} as PasskeyInput
  },
  actors: {
    checkSupport: fromPromise<boolean, void>(async () => browserSupportsWebAuthn()),
    requestLoginOptions: fromPromise<
      PublicKeyCredentialRequestOptionsJSON,
      void
    >(async () => {
      const response = await fetch('/user/anonymous/transition', {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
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
    getPasskeyAssertion: fromPromise<
      AuthenticationResponseJSON,
      PublicKeyCredentialRequestOptionsJSON
    >(async ({ input }) => {
      try {
        return await startAuthentication({ optionsJSON: input });
      } catch (error) {
        if (error instanceof Error && error.name === 'NotAllowedError') {
          throw new PasskeyPromptCancelled();
        }
        throw error;
      }
    }),
    verifyLogin: fromPromise<PasskeyUser, AuthenticationResponseJSON>(
      async ({ input }) => {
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
        return { id: user.id, name: user.name, displayName: user.displayName };
      }
    ),
    requestRegistrationOptions: fromPromise<
      PublicKeyCredentialCreationOptionsJSON,
      { userId: string }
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
            payload: {}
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
    }),
    claimPairing: fromPromise<PairingClaim, { code: string }>(
      async ({ input }) => {
        let code = input.code.trim();
        try {
          const url = new URL(code);
          code = new URLSearchParams(url.hash.slice(1)).get('code') ?? code;
        } catch {
          // Plain word codes are not URLs.
        }
        code = code.trim().toLowerCase().split(/\s+/).join(' ');
        const digest = await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(`agent-please-pairing-v1:${code}`)
        );
        const bytes = new Uint8Array(digest);
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        const pairingId = btoa(binary)
          .replaceAll('+', '-')
          .replaceAll('/', '_')
          .replace(/=+$/, '');
        const response = await fetch(
          `/pairing/${encodeURIComponent(pairingId)}/transition`,
          {
            method: 'POST',
            headers: {
              accept: 'application/json',
              'content-type': 'application/json'
            },
            body: JSON.stringify({
              type: 'pairing.claim',
              payload: { code }
            }),
            signal: AbortSignal.timeout(15_000)
          }
        );
        const body = (await response.json()) as {
          type?: string;
          payload?: {
            userId?: string;
            pairingId?: string;
            claimId?: string;
            claimSecret?: string;
            expiresAt?: number;
            error?: { message?: string };
          };
        };
        if (!response.ok) {
          throw new Error(
            body.payload?.error?.message ?? `Request returned HTTP ${response.status}`
          );
        }
        const payload = body.payload;
        if (
          body.type !== 'pairing.claimed' ||
          !payload ||
          typeof payload.userId !== 'string' ||
          typeof payload.pairingId !== 'string' ||
          typeof payload.claimId !== 'string' ||
          typeof payload.claimSecret !== 'string' ||
          typeof payload.expiresAt !== 'number'
        ) {
          throw new Error('Pairing response was invalid.');
        }
        return {
          userId: payload.userId,
          pairingId: payload.pairingId,
          claimId: payload.claimId,
          claimSecret: payload.claimSecret,
          expiresAt: payload.expiresAt
        };
      }
    ),
    requestEnrollmentOptions: fromPromise<
      PublicKeyCredentialCreationOptionsJSON,
      PairingClaim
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
            type: 'pairing.registration.options.requested',
            payload: {
              pairingId: input.pairingId,
              claimId: input.claimId,
              claimSecret: input.claimSecret
            }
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
      if (
        body.type !== 'pairing.registration.options.issued' ||
        !body.payload?.options
      ) {
        throw new Error('Pairing options response was invalid.');
      }
      return body.payload.options;
    }),
    submitEnrollment: fromPromise<
      PasskeyUser,
      { pairing: PairingClaim; credential: RegistrationResponseJSON }
    >(async ({ input }) => {
      const response = await fetch(
        `/user/${encodeURIComponent(input.pairing.userId)}/transition`,
        {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            type: 'pairing.registration.submitted',
            payload: {
              credential: input.credential,
              pairingId: input.pairing.pairingId,
              claimId: input.pairing.claimId,
              claimSecret: input.pairing.claimSecret
            }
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
        body.type !== 'pairing.completed' ||
        !user ||
        typeof user.id !== 'string' ||
        typeof user.name !== 'string' ||
        typeof user.displayName !== 'string'
      ) {
        throw new Error('Pairing response was invalid.');
      }
      return { id: user.id, name: user.name, displayName: user.displayName };
    }),
    qrScanner: qrScannerMachine
  }
}).createMachine({
  id: 'passkey',
  initial: 'checkingSupport',
  context: ({ input }) => createInitialPasskeyContext(input),
  states: {
    checkingSupport: {
      on: {
        'link.requested': {
          actions: assign({
            autoLink: () => true,
            code: ({ event }) => event.code ?? '',
            autoSubmitCode: ({ event }) => Boolean(event.code)
          })
        }
      },
      invoke: {
        src: 'checkSupport',
        onDone: [
          {
            guard: ({ event, context }) => event.output && context.autoLink,
            target: 'linkingDevice.enteringCode'
          },
          { guard: ({ event }) => event.output, target: 'idle' },
          { target: 'unsupported' }
        ],
        onError: { target: 'unsupported' }
      }
    },
    unsupported: {},
    idle: {
      on: {
        'continue.requested': { target: 'requestingLoginOptions' },
        'link.requested': {
          target: 'linkingDevice.enteringCode',
          actions: assign({
            autoLink: () => true,
            code: ({ event }) => event.code ?? '',
            autoSubmitCode: ({ event }) => Boolean(event.code)
          })
        },
        'create.requested': {
          target: 'creatingAccount.requestingRegistrationOptions',
          actions: assign({ userId: () => crypto.randomUUID() })
        }
      }
    },
    requestingLoginOptions: {
      tags: ['busy'],
      invoke: {
        src: 'requestLoginOptions',
        onDone: {
          target: 'awaitingLoginPasskey',
          actions: assign({ options: ({ event }) => event.output })
        },
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The passkey options could not be created.'
          })
        }
      }
    },
    awaitingLoginPasskey: {
      tags: ['busy'],
      invoke: {
        src: 'getPasskeyAssertion',
        input: ({ context }) => {
          if (!context.options) throw new Error('Login options are missing.');
          return context.options;
        },
        onDone: {
          target: 'verifyingLogin',
          actions: assign({ credential: ({ event }) => event.output })
        },
        onError: [
          {
            guard: ({ event }) =>
              event.error instanceof Error &&
              event.error.name === 'PasskeyPromptCancelled',
            target: 'choosingPath',
            actions: assign({ errorMessage: () => null })
          },
          {
            target: 'failed',
            actions: assign({
              errorMessage: ({ event }) =>
                event.error instanceof Error
                  ? event.error.message
                  : 'The passkey request failed.'
            })
          }
        ]
      }
    },
    verifyingLogin: {
      tags: ['busy'],
      invoke: {
        src: 'verifyLogin',
        input: ({ context }) => {
          if (!context.credential) throw new Error('A passkey is required.');
          return context.credential;
        },
        onDone: {
          target: 'authenticated',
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
                : 'The passkey could not be verified.'
          })
        }
      }
    },
    choosingPath: {
      on: {
        'create.requested': {
          target: 'creatingAccount.requestingRegistrationOptions',
          actions: assign({
            userId: () => crypto.randomUUID(),
            errorMessage: () => null
          })
        },
        'link.requested': {
          target: 'linkingDevice.enteringCode',
          actions: assign({
            autoLink: () => true,
            code: ({ event }) => event.code ?? '',
            autoSubmitCode: ({ event }) => Boolean(event.code),
            errorMessage: () => null
          })
        },
        'continue.requested': { target: 'requestingLoginOptions' }
      }
    },
    creatingAccount: {
      tags: ['busy'],
      initial: 'requestingRegistrationOptions',
      states: {
        requestingRegistrationOptions: {
          invoke: {
            src: 'requestRegistrationOptions',
            input: ({ context }) => {
              if (!context.userId) throw new Error('A user id is required.');
              return { userId: context.userId };
            },
            onDone: {
              target: 'awaitingRegistrationPasskey',
              actions: assign({
                registrationOptions: ({ event }) => event.output
              })
            },
            onError: {
              target: '#failed',
              actions: assign({
                errorMessage: ({ event }) =>
                  event.error instanceof Error
                    ? event.error.message
                    : 'Registration options could not be created.'
              })
            }
          }
        },
        awaitingRegistrationPasskey: {
          invoke: {
            src: 'createPasskey',
            input: ({ context }) => {
              if (!context.registrationOptions) {
                throw new Error('Registration options are missing.');
              }
              return context.registrationOptions;
            },
            onDone: {
              target: 'submittingRegistration',
              actions: assign({
                registrationCredential: ({ event }) => event.output
              })
            },
            onError: {
              target: '#failed',
              actions: assign({
                errorMessage: ({ event }) =>
                  event.error instanceof Error
                    ? event.error.message
                    : 'The passkey could not be created.'
              })
            }
          }
        },
        submittingRegistration: {
          invoke: {
            src: 'submitRegistration',
            input: ({ context }) => {
              if (!context.userId || !context.registrationCredential) {
                throw new Error('Registration data is missing.');
              }
              return {
                userId: context.userId,
                credential: context.registrationCredential
              };
            },
            onDone: {
              target: '#authenticated',
              actions: assign({
                user: ({ event }) => event.output,
                errorMessage: () => null
              })
            },
            onError: {
              target: '#failed',
              actions: assign({
                errorMessage: ({ event }) =>
                  event.error instanceof Error
                    ? event.error.message
                    : 'The account could not be created.'
              })
            }
          }
        }
      }
    },
    linkingDevice: {
      initial: 'enteringCode',
      states: {
        enteringCode: {
          always: [
            {
              guard: ({ context }) =>
                context.autoSubmitCode && context.code.trim().length > 0,
              target: 'claiming',
              actions: assign({ autoSubmitCode: () => false })
            }
          ],
          on: {
            'code.changed': {
              actions: assign({ code: ({ event }) => event.code })
            },
            'code.submitted': {
              guard: ({ context }) => context.code.trim().length > 0,
              target: 'claiming',
              actions: assign({ autoSubmitCode: () => false })
            },
            'scan.requested': {
              target: 'scanning',
              actions: assign({ scannerState: () => 'requestingPermission' })
            }
          }
        },
        scanning: {
          on: {
            'scanner.ready': {
              target: 'readingQrCode',
              actions: assign({
                videoElement: ({ event }) => event.videoElement,
                scannerState: () => 'requestingPermission'
              })
            },
            'scan.cancelled': {
              target: 'enteringCode',
              actions: assign({ videoElement: () => null })
            }
          }
        },
        readingQrCode: {
          invoke: {
            src: 'qrScanner',
            input: ({ context }) => {
              if (!context.videoElement) {
                throw new Error('A camera preview is required.');
              }
              return { videoElement: context.videoElement };
            },
            onSnapshot: {
              actions: assign({
                scannerState: ({ event }) =>
                  event.snapshot.matches({ active: 'scanning' })
                    ? 'scanning'
                    : 'requestingPermission'
              })
            },
            onDone: [
              {
                guard: ({ event }) => event.output.type === 'detected',
                target: 'claiming',
                actions: assign({
                  code: ({ event }) =>
                    event.output.type === 'detected' ? event.output.code : '',
                  errorMessage: () => null
                })
              },
              {
                target: 'scannerFailed',
                actions: assign({
                  errorMessage: ({ event }) =>
                    event.output.type === 'failed'
                      ? event.output.errorMessage
                      : 'The QR scan could not be completed.'
                })
              }
            ],
            onError: {
              target: 'scannerFailed',
              actions: assign({
                errorMessage: ({ event }) =>
                  event.error instanceof Error
                    ? event.error.message
                    : 'The QR scan could not be started.'
              })
            }
          },
          on: {
            'scan.cancelled': {
              target: 'enteringCode',
              actions: assign({ videoElement: () => null })
            }
          }
        },
        scannerFailed: {
          on: {
            'scan.retry': {
              target: 'scanning',
              actions: assign({
                videoElement: () => null,
                scannerState: () => 'requestingPermission',
                errorMessage: () => null
              })
            },
            'scan.cancelled': {
              target: 'enteringCode',
              actions: assign({
                videoElement: () => null,
                errorMessage: () => null
              })
            }
          }
        },
        claiming: {
          tags: ['busy'],
          invoke: {
            src: 'claimPairing',
            input: ({ context }) => ({ code: context.code }),
            onDone: {
              target: 'requestingEnrollmentOptions',
              actions: assign({
                pairing: ({ event }) => event.output,
                userId: ({ event }) => event.output.userId
              })
            },
            onError: {
              target: '#failed',
              actions: assign({
                errorMessage: ({ event }) =>
                  event.error instanceof Error
                    ? event.error.message
                    : 'The pairing code could not be claimed.'
              })
            }
          }
        },
        requestingEnrollmentOptions: {
          tags: ['busy'],
          invoke: {
            src: 'requestEnrollmentOptions',
            input: ({ context }) => {
              if (!context.pairing) throw new Error('A pairing claim is required.');
              return context.pairing;
            },
            onDone: {
              target: 'awaitingEnrollmentPasskey',
              actions: assign({
                registrationOptions: ({ event }) => event.output
              })
            },
            onError: {
              target: '#failed',
              actions: assign({
                errorMessage: ({ event }) =>
                  event.error instanceof Error
                    ? event.error.message
                    : 'The passkey options could not be created.'
              })
            }
          }
        },
        awaitingEnrollmentPasskey: {
          tags: ['busy'],
          invoke: {
            src: 'createPasskey',
            input: ({ context }) => {
              if (!context.registrationOptions) {
                throw new Error('Registration options are missing.');
              }
              return context.registrationOptions;
            },
            onDone: {
              target: 'completingEnrollment',
              actions: assign({
                registrationCredential: ({ event }) => event.output
              })
            },
            onError: {
              target: '#failed',
              actions: assign({
                errorMessage: ({ event }) =>
                  event.error instanceof Error
                    ? event.error.message
                    : 'The passkey could not be created.'
              })
            }
          }
        },
        completingEnrollment: {
          tags: ['busy'],
          invoke: {
            src: 'submitEnrollment',
            input: ({ context }) => {
              if (!context.pairing || !context.registrationCredential) {
                throw new Error('Pairing data is missing.');
              }
              return {
                pairing: context.pairing,
                credential: context.registrationCredential
              };
            },
            onDone: {
              target: '#authenticated',
              actions: assign({
                user: ({ event }) => event.output,
                errorMessage: () => null
              })
            },
            onError: {
              target: '#failed',
              actions: assign({
                errorMessage: ({ event }) =>
                  event.error instanceof Error
                    ? event.error.message
                    : 'The device could not be linked.'
              })
            }
          }
        }
      }
    },
    authenticated: {
      id: 'authenticated',
      on: {
        'session.cleared': {
          target: 'idle',
          actions: assign({
            user: () => null,
            credential: () => null,
            options: () => null,
            errorMessage: () => null
          })
        }
      }
    },
    failed: {
      id: 'failed',
      on: {
        'retry.requested': {
          target: 'idle',
          actions: assign({ errorMessage: () => null })
        },
        'continue.requested': { target: 'requestingLoginOptions' }
      }
    }
  }
});
