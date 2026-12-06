import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { assign, fromPromise, setup } from 'xstate';
import { pairingCodeMachine } from './routes/pairing/_components/pairingCodeMachine.js';
import type {
  LoginChallenge,
  PairingRegistrationChallenge,
  PairingResult,
  PasskeyUser,
  RegistrationChallenge,
  SessionCookie,
  UserResult,
  WorkerEnvironment
} from './lib/types.js';
import {
  realtimeSessionHeader,
  realtimeUserHeader
} from './lib/types.js';

const challengeLifetimeMilliseconds = 5 * 60 * 1000;
const sessionLifetimeMilliseconds = 30 * 24 * 60 * 60 * 1000;
const registrationCookieName = 'agent_please_registration';
const pairingCookieName = 'agent_please_pairing';
const loginCookieName = 'agent_please_login';
const sessionCookieName = 'agent_please_session';
const registrationCookieContext = 'agent-please-registration-v1';
const pairingCookieContext = 'agent-please-pairing-v1';
const loginCookieContext = 'agent-please-login-v1';
const sessionCookieContext = 'agent-please-session-v1';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const jsonHeaders = {
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8'
};
const userIdentifierPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type TransitionRequest =
  | {
      type: 'registration.options.requested';
      payload: { name?: string; displayName?: string };
    }
  | {
      type: 'registration.submitted';
      payload: { credential: RegistrationResponseJSON };
    }
  | { type: 'login.options.requested'; payload: Record<string, unknown> }
  | { type: 'login.submitted'; payload: { credential: AuthenticationResponseJSON } }
  | { type: 'counter.read'; payload: Record<string, unknown> }
  | {
      type: 'counter.increment';
      payload: { commandId: string };
    }
  | { type: 'realtime.ticket.requested'; payload: Record<string, unknown> }
  | { type: 'session.ended'; payload: Record<string, unknown> }
  | { type: 'pairing.started'; payload: Record<string, unknown> }
  | { type: 'pairing.status.requested'; payload: { pairingId: string } }
  | { type: 'pairing.cancelled'; payload: { pairingId: string } }
  | {
      type: 'pairing.registration.options.requested';
      payload: { pairingId: string; claimId: string; claimSecret: string };
    }
  | {
      type: 'pairing.registration.submitted';
      payload: {
        credential: RegistrationResponseJSON;
        pairingId: string;
        claimId: string;
        claimSecret: string;
      };
    };

export type PairingTransitionRequest = {
  type: 'pairing.claim';
  payload: { code: string };
};

type WorkerContext = {
  request: Request;
  environment: WorkerEnvironment;
  pathname: string;
  method: string;
  userId: string | null;
  realtimeUserId: string | null;
  pairingId: string | null;
  cookieHeader: string | null;
  currentTime: number;
  transition: TransitionRequest | null;
  pairingTransition: PairingTransitionRequest | null;
  cookieValue: unknown;
  registrationOptions: PublicKeyCredentialCreationOptionsJSON | null;
  registrationChallenge: RegistrationChallenge | null;
  pairingRegistrationOptions: PublicKeyCredentialCreationOptionsJSON | null;
  pairingRegistrationChallenge: PairingRegistrationChallenge | null;
  pairingUser: PasskeyUser | null;
  pairingCredentials: { id: string; transports: string[] }[];
  loginOptions: PublicKeyCredentialRequestOptionsJSON | null;
  loginChallenge: LoginChallenge | null;
  sessionCookie: SessionCookie | null;
  loginUser: PasskeyUser | null;
  sessionToSeal: SessionCookie | null;
  response: Response | null;
};

type WorkerEvent = { type: 'worker.started' };

type ReadTransitionInput = {
  request: Request;
};

type SealCookieInput = {
  environment: WorkerEnvironment;
  name: string;
  context: string;
  value: unknown;
  maxAgeSeconds: number;
};

type OpenCookieInput = {
  environment: WorkerEnvironment;
  name: string;
  context: string;
  cookieHeader: string | null;
};

type OpenCookieResult =
  | { status: 'missing' }
  | { status: 'invalid' }
  | { status: 'valid'; value: unknown };

type IssueRegistrationOptionsInput = {
  environment: WorkerEnvironment;
  userId: string;
  name: string;
  displayName: string;
  excludeCredentials?: { id: string; transports: string[] }[];
  currentTime: number;
};

type IssueLoginOptionsInput = {
  environment: WorkerEnvironment;
  currentTime: number;
};

export type VerifyRegistrationInput = {
  environment: WorkerEnvironment;
  userId: string;
  challenge: RegistrationChallenge;
  credential: RegistrationResponseJSON;
};

type VerifyLoginInput = {
  environment: WorkerEnvironment;
  userId: string;
  challenge: LoginChallenge;
  credential: AuthenticationResponseJSON;
};

type CounterInput = {
  environment: WorkerEnvironment;
  userId: string;
  sessionId: string;
  commandId: string;
};

type RealtimeTicketInput = {
  environment: WorkerEnvironment;
  userId: string;
  sessionId: string;
  currentTime: number;
};

type UpgradeRealtimeInput = {
  environment: WorkerEnvironment;
  userId: string;
  request: Request;
  currentTime: number;
};

type SessionInput = {
  environment: WorkerEnvironment;
  userId: string;
  sessionId: string;
};

type PairingStartInput = {
  environment: WorkerEnvironment;
  userId: string;
  sessionId: string;
  currentTime: number;
};

type PairingStatusInput = {
  environment: WorkerEnvironment;
  userId: string;
  sessionId: string;
  pairingId: string;
  currentTime: number;
};

type PairingCancelInput = {
  environment: WorkerEnvironment;
  userId: string;
  sessionId: string;
  pairingId: string;
  currentTime: number;
};

type PairingClaimInput = {
  environment: WorkerEnvironment;
  pairingId: string;
  code: string;
  currentTime: number;
};

type PairingRegistrationOptionsInput = {
  environment: WorkerEnvironment;
  userId: string;
  pairingId: string;
  claimId: string;
  claimSecret: string;
  currentTime: number;
};

type IssuePairingRegistrationOptionsInput = {
  environment: WorkerEnvironment;
  userId: string;
  userName: string;
  displayName: string;
  credentials: { id: string; transports: string[] }[];
  pairingId: string;
  claimId: string;
  currentTime: number;
};

type VerifyPairingRegistrationInput = {
  environment: WorkerEnvironment;
  userId: string;
  challenge: PairingRegistrationChallenge;
  credential: RegistrationResponseJSON;
  claimSecret: string;
  currentTime: number;
};

function cookieIsSecure(environment: WorkerEnvironment): boolean {
  return new URL(environment.WEBAUTHN_ORIGIN).protocol === 'https:';
}

export function webAuthnOrigins(environment: {
  WEBAUTHN_ORIGIN: string;
  WEBAUTHN_ANDROID_ORIGINS?: string;
}): string[] {
  const androidOrigins = (environment.WEBAUTHN_ANDROID_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
  return [environment.WEBAUTHN_ORIGIN, ...androidOrigins];
}

export const workerMachine = setup({
  types: {
    context: {} as WorkerContext,
    events: {} as WorkerEvent,
    input: {} as {
      request: Request;
      environment: WorkerEnvironment;
      currentTime: number;
    },
    output: {} as Response
  },
  actors: {
    pairingCode: pairingCodeMachine,
    readTransition: fromPromise<TransitionRequest | null, ReadTransitionInput>(
      async ({ input }) => {
        let body: unknown;
        try {
          body = await input.request.json();
        } catch {
          return null;
        }
        if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
        const candidate = body as { type?: unknown; payload?: unknown };
        if (typeof candidate.payload !== 'object' || candidate.payload === null) {
          return null;
        }
        const payload = candidate.payload as Record<string, unknown>;

        if (candidate.type === 'registration.options.requested') {
          const name =
            typeof payload.name === 'string' && payload.name.trim().length > 0
              ? payload.name.trim()
              : undefined;
          const displayName =
            typeof payload.displayName === 'string' &&
            payload.displayName.trim().length > 0
              ? payload.displayName.trim()
              : undefined;
          if (
            (name !== undefined && name.length > 200) ||
            (displayName !== undefined && displayName.length > 200)
          ) {
            return null;
          }
          return {
            type: 'registration.options.requested',
            payload: { name, displayName }
          };
        }

        if (candidate.type === 'registration.submitted') {
          const credential = payload.credential as
            | Partial<RegistrationResponseJSON>
            | undefined;
          if (
            !credential ||
            typeof credential.id !== 'string' ||
            typeof credential.rawId !== 'string' ||
            credential.type !== 'public-key' ||
            typeof credential.response !== 'object' ||
            credential.response === null ||
            typeof credential.response.clientDataJSON !== 'string' ||
            typeof credential.response.attestationObject !== 'string'
          ) {
            return null;
          }
          return {
            type: 'registration.submitted',
            payload: { credential: credential as RegistrationResponseJSON }
          };
        }

        if (candidate.type === 'login.options.requested') {
          return { type: 'login.options.requested', payload: {} };
        }

        if (candidate.type === 'login.submitted') {
          const credential = payload.credential as
            | Partial<AuthenticationResponseJSON>
            | undefined;
          if (
            !credential ||
            typeof credential.id !== 'string' ||
            typeof credential.rawId !== 'string' ||
            credential.type !== 'public-key' ||
            typeof credential.response !== 'object' ||
            credential.response === null ||
            typeof credential.response.clientDataJSON !== 'string' ||
            typeof credential.response.authenticatorData !== 'string' ||
            typeof credential.response.signature !== 'string'
          ) {
            return null;
          }
          return {
            type: 'login.submitted',
            payload: { credential: credential as AuthenticationResponseJSON }
          };
        }

        if (candidate.type === 'counter.read') {
          return { type: candidate.type, payload: {} };
        }

        if (
          candidate.type === 'counter.increment' &&
          typeof payload.commandId === 'string' &&
          userIdentifierPattern.test(payload.commandId)
        ) {
          return {
            type: candidate.type,
            payload: { commandId: payload.commandId }
          };
        }

        if (
          candidate.type === 'realtime.ticket.requested' ||
          candidate.type === 'session.ended' ||
          candidate.type === 'pairing.started'
        ) {
          return { type: candidate.type, payload: {} };
        }

        if (
          (candidate.type === 'pairing.status.requested' ||
            candidate.type === 'pairing.cancelled') &&
          typeof payload.pairingId === 'string' &&
          payload.pairingId.length > 0 &&
          payload.pairingId.length <= 200
        ) {
          return {
            type: candidate.type,
            payload: { pairingId: payload.pairingId }
          };
        }

        if (
          candidate.type === 'pairing.registration.options.requested' &&
          typeof payload.pairingId === 'string' &&
          typeof payload.claimId === 'string' &&
          typeof payload.claimSecret === 'string'
        ) {
          return {
            type: 'pairing.registration.options.requested',
            payload: {
              pairingId: payload.pairingId,
              claimId: payload.claimId,
              claimSecret: payload.claimSecret
            }
          };
        }

        if (candidate.type === 'pairing.registration.submitted') {
          const credential = payload.credential as
            | Partial<RegistrationResponseJSON>
            | undefined;
          if (
            !credential ||
            typeof credential.id !== 'string' ||
            typeof credential.rawId !== 'string' ||
            credential.type !== 'public-key' ||
            typeof credential.response !== 'object' ||
            credential.response === null ||
            typeof credential.response.clientDataJSON !== 'string' ||
            typeof credential.response.attestationObject !== 'string' ||
            typeof payload.pairingId !== 'string' ||
            typeof payload.claimId !== 'string' ||
            typeof payload.claimSecret !== 'string'
          ) {
            return null;
          }
          return {
            type: 'pairing.registration.submitted',
            payload: {
              credential: credential as RegistrationResponseJSON,
              pairingId: payload.pairingId,
              claimId: payload.claimId,
              claimSecret: payload.claimSecret
            }
          };
        }

        return null;
      }
    ),
    readPairingTransition: fromPromise<
      PairingTransitionRequest | null,
      ReadTransitionInput
    >(async ({ input }) => {
      let body: unknown;
      try {
        body = await input.request.json();
      } catch {
        return null;
      }
      if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
      const candidate = body as { type?: unknown; payload?: unknown };
      if (typeof candidate.payload !== 'object' || candidate.payload === null) {
        return null;
      }
      const payload = candidate.payload as Record<string, unknown>;
      if (
        candidate.type !== 'pairing.claim' ||
        typeof payload.code !== 'string' ||
        payload.code.trim().length === 0 ||
        payload.code.length > 500
      ) {
        return null;
      }
      return {
        type: 'pairing.claim',
        payload: { code: payload.code.trim() }
      };
    }),
    sealCookie: fromPromise<string, SealCookieInput>(async ({ input }) => {
      if (input.environment.CHALLENGE_COOKIE_SECRET.length < 32) {
        throw new Error('CHALLENGE_COOKIE_SECRET must contain at least 32 characters.');
      }
      const keyDigest = await crypto.subtle.digest(
        'SHA-256',
        textEncoder.encode(input.environment.CHALLENGE_COOKIE_SECRET)
      );
      const encryptionKey = await crypto.subtle.importKey(
        'raw',
        keyDigest,
        { name: 'AES-GCM' },
        false,
        ['encrypt']
      );
      const initializationVector = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv: initializationVector,
          additionalData: textEncoder.encode(input.context)
        },
        encryptionKey,
        textEncoder.encode(JSON.stringify(input.value))
      );
      const sealedValue = `${isoBase64URL.fromBuffer(initializationVector)}.${isoBase64URL.fromBuffer(new Uint8Array(ciphertext))}`;
      const secureAttribute = cookieIsSecure(input.environment) ? '; Secure' : '';
      return `${input.name}=${sealedValue}; Path=/; HttpOnly${secureAttribute}; SameSite=Lax; Max-Age=${input.maxAgeSeconds}`;
    }),
    openCookie: fromPromise<OpenCookieResult, OpenCookieInput>(async ({ input }) => {
      let sealedValue: string | null = null;
      for (const part of input.cookieHeader?.split(';') ?? []) {
        const separatorIndex = part.indexOf('=');
        if (separatorIndex < 0) continue;
        if (part.slice(0, separatorIndex).trim() !== input.name) continue;
        sealedValue = part.slice(separatorIndex + 1).trim();
        break;
      }
      if (!sealedValue) return { status: 'missing' };

      try {
        const parts = sealedValue.split('.');
        if (parts.length !== 2) return { status: 'invalid' };
        if (input.environment.CHALLENGE_COOKIE_SECRET.length < 32) {
          throw new Error('CHALLENGE_COOKIE_SECRET must contain at least 32 characters.');
        }
        const keyDigest = await crypto.subtle.digest(
          'SHA-256',
          textEncoder.encode(input.environment.CHALLENGE_COOKIE_SECRET)
        );
        const decryptionKey = await crypto.subtle.importKey(
          'raw',
          keyDigest,
          { name: 'AES-GCM' },
          false,
          ['decrypt']
        );
        const plaintext = await crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: isoBase64URL.toBuffer(parts[0]),
            additionalData: textEncoder.encode(input.context)
          },
          decryptionKey,
          isoBase64URL.toBuffer(parts[1])
        );
        return {
          status: 'valid',
          value: JSON.parse(textDecoder.decode(plaintext)) as unknown
        };
      } catch {
        return { status: 'invalid' };
      }
    }),
    issueRegistrationOptions: fromPromise<
      {
        options: PublicKeyCredentialCreationOptionsJSON;
        challenge: RegistrationChallenge;
      },
      IssueRegistrationOptionsInput
    >(async ({ input }) => {
      const options = await generateRegistrationOptions({
        rpName: input.environment.WEBAUTHN_RP_NAME,
        rpID: input.environment.WEBAUTHN_RP_ID,
        userName: input.name,
        userDisplayName: input.displayName,
        userID: textEncoder.encode(input.userId),
        attestationType: 'none',
        authenticatorSelection: {
          residentKey: 'required',
          userVerification: 'required'
        },
        excludeCredentials: input.excludeCredentials?.map((credential) => ({
          id: credential.id,
          transports: credential.transports as (
            | 'ble'
            | 'cable'
            | 'hybrid'
            | 'internal'
            | 'nfc'
            | 'smart-card'
            | 'usb'
          )[]
        })),
        timeout: 60_000
      });
      return {
        options,
        challenge: {
          ceremonyId: crypto.randomUUID(),
          userId: input.userId,
          userName: input.name,
          displayName: input.displayName,
          challenge: options.challenge,
          expiresAt: input.currentTime + challengeLifetimeMilliseconds
        }
      };
    }),
    readPairingRegistrationOptions: fromPromise<
      UserResult,
      PairingRegistrationOptionsInput
    >(async ({ input }) => {
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'pairing.registration.options',
        commandId: `pairing-options:${input.claimId}`,
        userId: input.userId,
        pairingId: input.pairingId,
        claimId: input.claimId,
        claimSecret: input.claimSecret,
        currentTime: input.currentTime
      });
    }),
    issuePairingRegistrationOptions: fromPromise<
      {
        options: PublicKeyCredentialCreationOptionsJSON;
        challenge: PairingRegistrationChallenge;
      },
      IssuePairingRegistrationOptionsInput
    >(async ({ input }) => {
      const options = await generateRegistrationOptions({
        rpName: input.environment.WEBAUTHN_RP_NAME,
        rpID: input.environment.WEBAUTHN_RP_ID,
        userName: input.userName,
        userDisplayName: input.displayName,
        userID: textEncoder.encode(input.userId),
        attestationType: 'none',
        authenticatorSelection: {
          residentKey: 'required',
          userVerification: 'required'
        },
        excludeCredentials: input.credentials.map((credential) => ({
          id: credential.id,
          transports: credential.transports as (
            | 'ble'
            | 'cable'
            | 'hybrid'
            | 'internal'
            | 'nfc'
            | 'smart-card'
            | 'usb'
          )[]
        })),
        timeout: 60_000
      });
      return {
        options,
        challenge: {
          ceremonyId: crypto.randomUUID(),
          userId: input.userId,
          pairingId: input.pairingId,
          claimId: input.claimId,
          challenge: options.challenge,
          expiresAt: input.currentTime + challengeLifetimeMilliseconds
        }
      };
    }),
    issueLoginOptions: fromPromise<
      {
        options: PublicKeyCredentialRequestOptionsJSON;
        challenge: LoginChallenge;
      },
      IssueLoginOptionsInput
    >(async ({ input }) => {
      const options = await generateAuthenticationOptions({
        rpID: input.environment.WEBAUTHN_RP_ID,
        userVerification: 'required',
        allowCredentials: []
      });
      return {
        options,
        challenge: {
          ceremonyId: crypto.randomUUID(),
          challenge: options.challenge,
          expiresAt: input.currentTime + challengeLifetimeMilliseconds
        }
      };
    }),
    verifyRegistration: fromPromise<UserResult, VerifyRegistrationInput>(
      async ({ input }) => {
        const user = input.environment.USER.getByName(input.userId);
        return user.transition({
          type: 'registration.verify',
          commandId: `registration:${input.challenge.ceremonyId}`,
          userId: input.userId,
          userName: input.challenge.userName,
          displayName: input.challenge.displayName,
          challenge: input.challenge.challenge,
          expectedOrigin: webAuthnOrigins(input.environment),
          expectedRpId: input.environment.WEBAUTHN_RP_ID,
          credential: input.credential
        });
      }
    ),
    verifyPairingRegistration: fromPromise<
      UserResult,
      VerifyPairingRegistrationInput
    >(async ({ input }) => {
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'pairing.complete',
        commandId: `pairing:${input.challenge.ceremonyId}`,
        userId: input.userId,
        pairingId: input.challenge.pairingId,
        claimId: input.challenge.claimId,
        claimSecret: input.claimSecret,
        challenge: input.challenge.challenge,
        expectedOrigin: webAuthnOrigins(input.environment),
        expectedRpId: input.environment.WEBAUTHN_RP_ID,
        credential: input.credential,
        currentTime: input.currentTime
      });
    }),
    verifyLogin: fromPromise<UserResult, VerifyLoginInput>(async ({ input }) => {
      const userHandle = input.credential.response.userHandle;
      if (!userHandle) {
        throw new Error('The passkey did not identify a user.');
      }
      const assertedUserId = textDecoder.decode(isoBase64URL.toBuffer(userHandle));
      if (assertedUserId !== input.userId) {
        throw new Error('The passkey belongs to a different user.');
      }
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'login.verify',
        commandId: `login:${input.challenge.ceremonyId}`,
        userId: input.userId,
        challenge: input.challenge.challenge,
        expectedOrigin: webAuthnOrigins(input.environment),
        expectedRpId: input.environment.WEBAUTHN_RP_ID,
        credential: input.credential
      });
    }),
    readCounter: fromPromise<UserResult, CounterInput>(async ({ input }) => {
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'counter.read',
        commandId: input.commandId,
        userId: input.userId,
        sessionId: input.sessionId
      });
    }),
    incrementCounter: fromPromise<UserResult, CounterInput>(async ({ input }) => {
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'counter.increment',
        commandId: input.commandId,
        userId: input.userId,
        sessionId: input.sessionId
      });
    }),
    requestRealtimeTicket: fromPromise<UserResult, RealtimeTicketInput>(
      async ({ input }) => {
        const user = input.environment.USER.getByName(input.userId);
        return user.transition({
          type: 'realtime.ticket',
          commandId: `realtime-ticket:${crypto.randomUUID()}`,
          userId: input.userId,
          sessionId: input.sessionId,
          currentTime: input.currentTime
        });
      }
    ),
    upgradeRealtime: fromPromise<Response, UpgradeRealtimeInput>(
      async ({ input }) => {
        if (input.request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
          return Response.json(
            {
              type: 'realtime.failed',
              payload: {
                error: {
                  code: 'upgrade_required',
                  message: 'Use a WebSocket upgrade.',
                  retryable: false
                }
              }
            },
            { status: 426, headers: jsonHeaders }
          );
        }
        const origin = input.request.headers.get('origin');
        if (origin !== null && origin !== input.environment.WEBAUTHN_ORIGIN) {
          return Response.json(
            {
              type: 'realtime.failed',
              payload: {
                error: {
                  code: 'origin_not_allowed',
                  message: 'The realtime origin is not allowed.',
                  retryable: false
                }
              }
            },
            { status: 403, headers: jsonHeaders }
          );
        }
        const ticket = new URL(input.request.url).searchParams.get('ticket');
        if (!ticket) {
          return Response.json(
            {
              type: 'realtime.failed',
              payload: {
                error: {
                  code: 'realtime_ticket_missing',
                  message: 'A realtime ticket is required.',
                  retryable: false
                }
              }
            },
            { status: 401, headers: jsonHeaders }
          );
        }
        const user = input.environment.USER.getByName(input.userId);
        const result = await user.transition({
          type: 'realtime.ticket.consume',
          commandId: `realtime-connect:${crypto.randomUUID()}`,
          userId: input.userId,
          ticket,
          currentTime: input.currentTime
        });
        if (!result.ok || result.kind !== 'realtimeTicketConsumed') {
          const error = result.ok
            ? {
                code: 'realtime_ticket_invalid',
                message: 'The realtime ticket is invalid.',
                retryable: false
              }
            : result.error;
          return Response.json(
            { type: 'realtime.failed', payload: { error } },
            { status: 401, headers: jsonHeaders }
          );
        }
        const headers = new Headers(input.request.headers);
        headers.set(realtimeUserHeader, result.userId);
        headers.set(realtimeSessionHeader, result.sessionId);
        return user.fetch(new Request(input.request, { headers }));
      }
    ),
    revokeSession: fromPromise<UserResult, SessionInput>(async ({ input }) => {
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'session.revoke',
        commandId: crypto.randomUUID(),
        userId: input.userId,
        sessionId: input.sessionId
      });
    }),
    startPairing: fromPromise<UserResult, PairingStartInput>(async ({ input }) => {
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'pairing.start',
        commandId: crypto.randomUUID(),
        userId: input.userId,
        sessionId: input.sessionId,
        currentTime: input.currentTime
      });
    }),
    readPairingStatus: fromPromise<UserResult, PairingStatusInput>(
      async ({ input }) => {
        const user = input.environment.USER.getByName(input.userId);
        return user.transition({
          type: 'pairing.status',
          commandId: crypto.randomUUID(),
          userId: input.userId,
          sessionId: input.sessionId,
          pairingId: input.pairingId,
          currentTime: input.currentTime
        });
      }
    ),
    cancelPairing: fromPromise<UserResult, PairingCancelInput>(
      async ({ input }) => {
        const user = input.environment.USER.getByName(input.userId);
        return user.transition({
          type: 'pairing.cancel',
          commandId: crypto.randomUUID(),
          userId: input.userId,
          sessionId: input.sessionId,
          pairingId: input.pairingId,
          currentTime: input.currentTime
        });
      }
    ),
    claimPairing: fromPromise<PairingResult, PairingClaimInput>(
      async ({ input }) => {
        const pairing = input.environment.PAIRING.getByName(input.pairingId);
        return pairing.transition({
          type: 'pairing.claim',
          commandId: crypto.randomUUID(),
          pairingId: input.pairingId,
          codeHash: input.pairingId,
          currentTime: input.currentTime
        });
      }
    )
  }
}).createMachine({
  id: 'worker',
  initial: 'routing',
  context: ({ input }) => {
    const pathname = new URL(input.request.url).pathname;
    const userTransition = /^\/user\/([^/]{1,200})\/transition$/.exec(pathname);
    const realtimeUser = /^\/user\/([^/]{1,200})\/ws$/.exec(pathname);
    const pairingTransition = /^\/pairing\/([^/]{1,200})\/transition$/.exec(
      pathname
    );
    return {
      request: input.request,
      environment: input.environment,
      pathname,
      method: input.request.method,
      userId: userTransition?.[1] ?? null,
      realtimeUserId: realtimeUser?.[1] ?? null,
      pairingId: pairingTransition?.[1] ?? null,
      cookieHeader: input.request.headers.get('cookie'),
      currentTime: input.currentTime,
      transition: null,
      pairingTransition: null,
      cookieValue: null,
      registrationOptions: null,
      registrationChallenge: null,
      pairingRegistrationOptions: null,
      pairingRegistrationChallenge: null,
      pairingUser: null,
      pairingCredentials: [],
      loginOptions: null,
      loginChallenge: null,
      sessionCookie: null,
      loginUser: null,
      sessionToSeal: null,
      response: null
    };
  },
  output: ({ context }) =>
    context.response ??
    Response.json(
      {
        type: 'worker.failed',
        payload: {
          error: {
            code: 'worker_no_response',
            message: 'The worker did not produce a response.'
          }
        }
      },
      { status: 500, headers: jsonHeaders }
    ),
  states: {
    routing: {
      always: [
        {
          guard: ({ context }) =>
            context.pathname === '/healthz' && context.method === 'GET',
          target: 'responding',
          actions: assign({
            response: () => Response.json({ status: 'ok' }, { headers: jsonHeaders })
          })
        },
        {
          guard: ({ context }) => context.pathname === '/healthz',
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'worker.method_not_allowed',
                  payload: { error: { code: 'method_not_allowed', message: 'Use GET.' } }
                },
                { status: 405, headers: { ...jsonHeaders, Allow: 'GET' } }
              )
          })
        },
        {
          guard: ({ context }) =>
            context.realtimeUserId !== null && context.method === 'GET',
          target: 'upgradingRealtime'
        },
        {
          guard: ({ context }) => context.realtimeUserId !== null,
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'worker.method_not_allowed',
                  payload: {
                    error: { code: 'method_not_allowed', message: 'Use GET.' }
                  }
                },
                { status: 405, headers: { ...jsonHeaders, Allow: 'GET' } }
              )
          })
        },
        {
          guard: ({ context }) =>
            context.pairingId !== null && context.method === 'POST',
          target: 'readingPairingTransition'
        },
        {
          guard: ({ context }) => context.pairingId !== null,
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'worker.method_not_allowed',
                  payload: { error: { code: 'method_not_allowed', message: 'Use POST.' } }
                },
                { status: 405, headers: { ...jsonHeaders, Allow: 'POST' } }
              )
          })
        },
        {
          guard: ({ context }) => context.userId !== null && context.method === 'POST',
          target: 'readingTransition'
        },
        {
          guard: ({ context }) => context.userId !== null,
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'worker.method_not_allowed',
                  payload: { error: { code: 'method_not_allowed', message: 'Use POST.' } }
                },
                { status: 405, headers: { ...jsonHeaders, Allow: 'POST' } }
              )
          })
        },
        {
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'worker.not_found',
                  payload: { error: { code: 'not_found', message: 'Not found.' } }
                },
                { status: 404, headers: jsonHeaders }
              )
          })
        }
      ]
    },
    upgradingRealtime: {
      invoke: {
        src: 'upgradeRealtime',
        input: ({ context }) => {
          if (!context.realtimeUserId) {
            throw new Error('A realtime user id is required.');
          }
          return {
            environment: context.environment,
            userId: context.realtimeUserId,
            request: context.request,
            currentTime: context.currentTime
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({ response: ({ event }) => event.output })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'realtime.failed',
                  payload: {
                    error: {
                      code: 'realtime_upgrade_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The realtime connection could not be established.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    readingTransition: {
      invoke: {
        src: 'readTransition',
        input: ({ context }) => ({ request: context.request }),
        onDone: [
          {
            guard: ({ event }) => event.output === null,
            target: 'responding',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    type: 'worker.invalid_transition',
                    payload: {
                      error: {
                        code: 'invalid_transition',
                        message: 'The transition must be a known type with a valid payload.'
                      }
                    }
                  },
                  { status: 400, headers: jsonHeaders }
                )
            })
          },
          {
            target: 'dispatching',
            actions: assign({ transition: ({ event }) => event.output })
          }
        ],
        onError: {
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'worker.invalid_transition',
                  payload: {
                    error: {
                      code: 'invalid_transition',
                      message: 'The transition body could not be read.'
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        }
      }
    },
    readingPairingTransition: {
      invoke: {
        src: 'readPairingTransition',
        input: ({ context }) => ({ request: context.request }),
        onDone: [
          {
            guard: ({ event }) => event.output === null,
            target: 'responding',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    type: 'pairing.failed',
                    payload: {
                      error: {
                        code: 'invalid_transition',
                        message: 'The pairing code is missing or invalid.'
                      }
                    }
                  },
                  { status: 400, headers: jsonHeaders }
                )
            })
          },
          {
            target: 'resolvingPairingClaim',
            actions: assign({ pairingTransition: ({ event }) => event.output })
          }
        ],
        onError: {
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'invalid_transition',
                      message: 'The pairing request could not be read.'
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        }
      }
    },
    resolvingPairingClaim: {
      invoke: {
        src: 'pairingCode',
        input: ({ context }) => {
          if (!context.pairingTransition) {
            throw new Error('A pairing code is required.');
          }
          return { mode: 'derive', code: context.pairingTransition.payload.code };
        },
        onDone: {
          target: 'validatingPairingClaim',
          actions: assign({
            pairingId: ({ event }) => event.output?.pairingId ?? null
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'invalid_transition',
                      message: 'The pairing code could not be read.'
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        }
      }
    },
    validatingPairingClaim: {
      always: [
        {
          guard: ({ context }) =>
            context.pairingId === null ||
            context.pairingId !==
              /^\/pairing\/([^/]{1,200})\/transition$/.exec(context.pathname)?.[1],
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'pairing_not_found',
                      message: 'This pairing code is not valid.'
                    }
                  }
                },
                { status: 404, headers: jsonHeaders }
              )
          })
        },
        {
          target: 'claimingPairing'
        }
      ]
    },
    claimingPairing: {
      invoke: {
        src: 'claimPairing',
        input: ({ context }) => {
          if (!context.pairingId || !context.pairingTransition) {
            throw new Error('A pairing code is required.');
          }
          return {
            environment: context.environment,
            pairingId: context.pairingId,
            code: context.pairingTransition.payload.code,
            currentTime: context.currentTime
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'pairingClaim') {
                return Response.json(
                  {
                    type: 'pairing.claimed',
                    payload: {
                      userId: result.userId,
                      pairingId: result.pairingId,
                      claimId: result.claimId,
                      claimSecret: result.claimSecret,
                      expiresAt: result.expiresAt
                    }
                  },
                  { headers: jsonHeaders }
                );
              }
              const error = result.ok
                ? {
                    code: 'pairing_claim_failed',
                    message: 'The device could not be linked.',
                    retryable: false
                  }
                : result.error;
              const status =
                !result.ok && result.error.code === 'pairing_not_found' ? 404 : 400;
              return Response.json(
                { type: 'pairing.failed', payload: { error } },
                { status, headers: jsonHeaders }
              );
            }
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'pairing_unavailable',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The pairing service is unavailable.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    dispatching: {
      always: [
        {
          guard: ({ context }) =>
            context.transition?.type === 'registration.options.requested' &&
            context.userId !== null &&
            userIdentifierPattern.test(context.userId),
          target: 'issuingRegistrationOptions'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'registration.submitted' &&
            context.userId !== null &&
            userIdentifierPattern.test(context.userId),
          target: 'restoringRegistrationCookie'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'login.options.requested' &&
            context.userId === 'anonymous',
          target: 'issuingLoginOptions'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'login.submitted' &&
            context.userId !== null &&
            userIdentifierPattern.test(context.userId),
          target: 'restoringLoginCookie'
        },
        {
          guard: ({ context }) =>
            (context.transition?.type === 'pairing.started' ||
              context.transition?.type === 'pairing.status.requested' ||
              context.transition?.type === 'pairing.cancelled') &&
            context.userId !== null &&
            userIdentifierPattern.test(context.userId),
          target: 'restoringSessionCookie'
        },
        {
          guard: ({ context }) =>
            context.transition?.type ===
              'pairing.registration.options.requested' &&
            context.userId !== null &&
            userIdentifierPattern.test(context.userId),
          target: 'readingPairingOptions'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'pairing.registration.submitted' &&
            context.userId !== null &&
            userIdentifierPattern.test(context.userId),
          target: 'restoringPairingRegistrationCookie'
        },
        {
          guard: ({ context }) =>
            (context.transition?.type === 'counter.read' ||
              context.transition?.type === 'counter.increment' ||
              context.transition?.type === 'realtime.ticket.requested' ||
              context.transition?.type === 'session.ended') &&
            context.userId === 'anonymous',
          target: 'restoringSessionCookie'
        },
        {
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'worker.invalid_transition',
                  payload: {
                    error: {
                      code: 'invalid_transition',
                      message: 'The transition cannot be dispatched to this user.'
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        }
      ]
    },
    issuingRegistrationOptions: {
      invoke: {
        src: 'issueRegistrationOptions',
        input: ({ context }) => {
          if (
            context.transition?.type !== 'registration.options.requested' ||
            context.userId === null
          ) {
            throw new Error('A user id and registration options transition are required.');
          }
          return {
            environment: context.environment,
            userId: context.userId,
            name: context.transition.payload.name ?? `user-${context.userId}`,
            displayName:
              context.transition.payload.displayName ?? 'Agent Please user',
            currentTime: context.currentTime
          };
        },
        onDone: {
          target: 'sealingRegistrationCookie',
          actions: assign({
            registrationOptions: ({ event }) => event.output.options,
            registrationChallenge: ({ event }) => event.output.challenge
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'registration.failed',
                  payload: {
                    error: {
                      code: 'registration_options_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'Registration options could not be created.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    sealingRegistrationCookie: {
      invoke: {
        src: 'sealCookie',
        input: ({ context }) => {
          if (!context.registrationChallenge) {
            throw new Error('A registration challenge is required.');
          }
          return {
            environment: context.environment,
            name: registrationCookieName,
            context: registrationCookieContext,
            value: context.registrationChallenge,
            maxAgeSeconds: 300
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ context, event }) =>
              Response.json(
                {
                  type: 'registration.options.issued',
                  payload: { options: context.registrationOptions }
                },
                {
                  headers: {
                    ...jsonHeaders,
                    'Set-Cookie': event.output
                  }
                }
              )
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'registration.failed',
                  payload: {
                    error: {
                      code: 'registration_options_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The registration challenge could not be sealed.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    restoringRegistrationCookie: {
      invoke: {
        src: 'openCookie',
        input: ({ context }) => ({
          environment: context.environment,
          name: registrationCookieName,
          context: registrationCookieContext,
          cookieHeader: context.cookieHeader
        }),
        onDone: [
          {
            guard: ({ event }) => event.output.status === 'missing',
            target: 'responding',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    type: 'registration.failed',
                    payload: {
                      error: {
                        code: 'registration_challenge_missing',
                        message: 'The registration challenge is missing. Start registration again.',
                        retryable: false
                      }
                    }
                  },
                  { status: 400, headers: jsonHeaders }
                )
            })
          },
          {
            guard: ({ event }) => event.output.status === 'invalid',
            target: 'responding',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    type: 'registration.failed',
                    payload: {
                      error: {
                        code: 'registration_challenge_invalid',
                        message: 'The registration challenge is invalid. Start registration again.',
                        retryable: false
                      }
                    }
                  },
                  { status: 400, headers: jsonHeaders }
                )
            })
          },
          {
            target: 'validatingRegistrationCookie',
            actions: assign({
              cookieValue: ({ event }) =>
                event.output.status === 'valid' ? event.output.value : null
            })
          }
        ],
        onError: {
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'registration.failed',
                  payload: {
                    error: {
                      code: 'registration_challenge_invalid',
                      message: 'The registration challenge could not be read.',
                      retryable: false
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        }
      }
    },
    validatingRegistrationCookie: {
      always: [
        {
          guard: ({ context }) => {
            const value = context.cookieValue as Record<string, unknown> | null;
            return (
              typeof value !== 'object' ||
              value === null ||
              Array.isArray(value) ||
              typeof value.ceremonyId !== 'string' ||
              typeof value.userId !== 'string' ||
              typeof value.userName !== 'string' ||
              typeof value.displayName !== 'string' ||
              typeof value.challenge !== 'string' ||
              typeof value.expiresAt !== 'number' ||
              value.userId !== context.userId
            );
          },
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'registration.failed',
                  payload: {
                    error: {
                      code: 'registration_challenge_invalid',
                      message: 'The registration challenge is invalid. Start registration again.',
                      retryable: false
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        },
        {
          guard: ({ context }) =>
            (context.cookieValue as RegistrationChallenge).expiresAt <= context.currentTime,
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'registration.failed',
                  payload: {
                    error: {
                      code: 'registration_challenge_expired',
                      message: 'The registration challenge has expired. Start registration again.',
                      retryable: false
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        },
        {
          target: 'verifyingRegistration',
          actions: assign({
            registrationChallenge: ({ context }) =>
              context.cookieValue as RegistrationChallenge
          })
        }
      ]
    },
    verifyingRegistration: {
      invoke: {
        src: 'verifyRegistration',
        input: ({ context }) => {
          if (
            !context.registrationChallenge ||
            context.transition?.type !== 'registration.submitted' ||
            context.userId === null
          ) {
            throw new Error('A user id, registration challenge, and credential are required.');
          }
          return {
            environment: context.environment,
            userId: context.userId,
            challenge: context.registrationChallenge,
            credential: context.transition.payload.credential
          };
        },
        onDone: [
          {
            guard: ({ event }) =>
              event.output.ok && event.output.kind === 'registration',
            target: 'sealingRegistrationSessionCookie',
            actions: assign({
              loginUser: ({ event }) =>
                event.output.ok && event.output.kind === 'registration'
                  ? event.output.user
                  : null,
              sessionToSeal: ({ event }) =>
                event.output.ok && event.output.kind === 'registration'
                  ? {
                      sessionId: event.output.sessionId,
                      userId: event.output.user.id,
                      expiresAt: event.output.sessionExpiresAt
                    }
                  : null
            })
          },
          {
            target: 'responding',
            actions: assign({
              response: ({ event }) => {
                const result = event.output;
                const error = result.ok
                  ? {
                      code: 'unexpected_result',
                      message: 'Registration returned an unexpected result.',
                      retryable: false
                    }
                  : result.error;
                const status = result.ok
                  ? 500
                  : result.error.code === 'user_already_exists'
                    ? 409
                    : result.error.retryable
                      ? 500
                      : 400;
                return Response.json(
                  {
                    type: 'registration.failed',
                    payload: { error }
                  },
                  { status, headers: jsonHeaders }
                );
              }
            })
          }
        ],
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'registration.failed',
                  payload: {
                    error: {
                      code: 'registration_verification_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'Registration could not be verified.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    sealingRegistrationSessionCookie: {
      invoke: {
        src: 'sealCookie',
        input: ({ context }) => {
          if (!context.sessionToSeal) {
            throw new Error('A session is required.');
          }
          return {
            environment: context.environment,
            name: sessionCookieName,
            context: sessionCookieContext,
            value: context.sessionToSeal,
            maxAgeSeconds: Math.floor(sessionLifetimeMilliseconds / 1000)
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ context, event }) => {
              const headers = new Headers(jsonHeaders);
              headers.append('Set-Cookie', event.output);
              return Response.json(
                {
                  type: 'registration.completed',
                  payload: { user: context.loginUser }
                },
                { headers }
              );
            }
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'registration.failed',
                  payload: {
                    error: {
                      code: 'session_cookie_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The session cookie could not be created.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    readingPairingOptions: {
      invoke: {
        src: 'readPairingRegistrationOptions',
        input: ({ context }) => {
          if (
            context.transition?.type !==
              'pairing.registration.options.requested' ||
            context.userId === null
          ) {
            throw new Error('A pairing registration options request is required.');
          }
          return {
            environment: context.environment,
            userId: context.userId,
            pairingId: context.transition.payload.pairingId,
            claimId: context.transition.payload.claimId,
            claimSecret: context.transition.payload.claimSecret,
            currentTime: context.currentTime
          };
        },
        onDone: [
          {
            guard: ({ event }) =>
              event.output.ok && event.output.kind === 'pairingOptions',
            target: 'issuingPairingRegistrationOptions',
            actions: assign({
              pairingUser: ({ event }) =>
                event.output.ok && event.output.kind === 'pairingOptions'
                  ? event.output.user
                  : null,
              pairingCredentials: ({ event }) =>
                event.output.ok && event.output.kind === 'pairingOptions'
                  ? event.output.credentials
                  : []
            })
          },
          {
            target: 'responding',
            actions: assign({
              response: ({ event }) => {
                const error = event.output.ok
                  ? {
                      code: 'pairing_options_failed',
                      message: 'The passkey options could not be created.',
                      retryable: false
                    }
                  : event.output.error;
                return Response.json(
                  { type: 'pairing.failed', payload: { error } },
                  { status: 400, headers: jsonHeaders }
                );
              }
            })
          }
        ],
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'pairing_options_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The passkey options could not be created.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    issuingPairingRegistrationOptions: {
      invoke: {
        src: 'issuePairingRegistrationOptions',
        input: ({ context }) => {
          if (
            !context.pairingUser ||
            context.transition?.type !==
              'pairing.registration.options.requested'
          ) {
            throw new Error('Pairing user data is required.');
          }
          return {
            environment: context.environment,
            userId: context.pairingUser.id,
            userName: context.pairingUser.name,
            displayName: context.pairingUser.displayName,
            credentials: context.pairingCredentials,
            pairingId: context.transition.payload.pairingId,
            claimId: context.transition.payload.claimId,
            currentTime: context.currentTime
          };
        },
        onDone: {
          target: 'sealingPairingRegistrationCookie',
          actions: assign({
            pairingRegistrationOptions: ({ event }) => event.output.options,
            pairingRegistrationChallenge: ({ event }) => event.output.challenge
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'pairing_options_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The passkey options could not be created.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    sealingPairingRegistrationCookie: {
      invoke: {
        src: 'sealCookie',
        input: ({ context }) => {
          if (!context.pairingRegistrationChallenge) {
            throw new Error('A pairing challenge is required.');
          }
          return {
            environment: context.environment,
            name: pairingCookieName,
            context: pairingCookieContext,
            value: context.pairingRegistrationChallenge,
            maxAgeSeconds: 300
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ context, event }) =>
              Response.json(
                {
                  type: 'pairing.registration.options.issued',
                  payload: { options: context.pairingRegistrationOptions }
                },
                {
                  headers: {
                    ...jsonHeaders,
                    'Set-Cookie': event.output
                  }
                }
              )
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'pairing_options_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The pairing challenge could not be sealed.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    restoringPairingRegistrationCookie: {
      invoke: {
        src: 'openCookie',
        input: ({ context }) => ({
          environment: context.environment,
          name: pairingCookieName,
          context: pairingCookieContext,
          cookieHeader: context.cookieHeader
        }),
        onDone: [
          {
            guard: ({ event }) => event.output.status === 'missing',
            target: 'responding',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    type: 'pairing.failed',
                    payload: {
                      error: {
                        code: 'pairing_challenge_missing',
                        message: 'The device link is missing. Start again.',
                        retryable: false
                      }
                    }
                  },
                  { status: 400, headers: jsonHeaders }
                )
            })
          },
          {
            guard: ({ event }) => event.output.status === 'invalid',
            target: 'responding',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    type: 'pairing.failed',
                    payload: {
                      error: {
                        code: 'pairing_challenge_invalid',
                        message: 'The device link is invalid. Start again.',
                        retryable: false
                      }
                    }
                  },
                  { status: 400, headers: jsonHeaders }
                )
            })
          },
          {
            target: 'validatingPairingRegistrationCookie',
            actions: assign({
              cookieValue: ({ event }) =>
                event.output.status === 'valid' ? event.output.value : null
            })
          }
        ],
        onError: {
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'pairing_challenge_invalid',
                      message: 'The device link could not be read.',
                      retryable: false
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        }
      }
    },
    validatingPairingRegistrationCookie: {
      always: [
        {
          guard: ({ context }) => {
            const value = context.cookieValue as Record<string, unknown> | null;
            return (
              typeof value !== 'object' ||
              value === null ||
              Array.isArray(value) ||
              typeof value.ceremonyId !== 'string' ||
              typeof value.userId !== 'string' ||
              typeof value.pairingId !== 'string' ||
              typeof value.claimId !== 'string' ||
              typeof value.challenge !== 'string' ||
              typeof value.expiresAt !== 'number' ||
              value.userId !== context.userId ||
              context.transition?.type !== 'pairing.registration.submitted' ||
              value.pairingId !== context.transition.payload.pairingId ||
              value.claimId !== context.transition.payload.claimId
            );
          },
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'pairing_challenge_invalid',
                      message: 'The device link is invalid. Start again.',
                      retryable: false
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        },
        {
          guard: ({ context }) =>
            (context.cookieValue as PairingRegistrationChallenge).expiresAt <=
            context.currentTime,
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'pairing_challenge_expired',
                      message: 'The device link has expired. Start again.',
                      retryable: false
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        },
        {
          target: 'verifyingPairingRegistration',
          actions: assign({
            pairingRegistrationChallenge: ({ context }) =>
              context.cookieValue as PairingRegistrationChallenge
          })
        }
      ]
    },
    verifyingPairingRegistration: {
      invoke: {
        src: 'verifyPairingRegistration',
        input: ({ context }) => {
          if (
            !context.pairingRegistrationChallenge ||
            context.transition?.type !== 'pairing.registration.submitted' ||
            context.userId === null
          ) {
            throw new Error('A pairing credential and challenge are required.');
          }
          return {
            environment: context.environment,
            userId: context.userId,
            challenge: context.pairingRegistrationChallenge,
            credential: context.transition.payload.credential,
            claimSecret: context.transition.payload.claimSecret,
            currentTime: context.currentTime
          };
        },
        onDone: [
          {
            guard: ({ event }) => event.output.ok && event.output.kind === 'login',
            target: 'sealingPairingSessionCookie',
            actions: assign({
              loginUser: ({ event }) =>
                event.output.ok && event.output.kind === 'login'
                  ? event.output.user
                  : null,
              sessionToSeal: ({ event }) =>
                event.output.ok && event.output.kind === 'login'
                  ? {
                      sessionId: event.output.sessionId,
                      userId: event.output.user.id,
                      expiresAt: event.output.sessionExpiresAt
                    }
                  : null
            })
          },
          {
            target: 'responding',
            actions: assign({
              response: ({ event }) => {
                const error = event.output.ok
                  ? {
                      code: 'pairing_failed',
                      message: 'The device could not be linked.',
                      retryable: false
                    }
                  : event.output.error;
                return Response.json(
                  { type: 'pairing.failed', payload: { error } },
                  { status: 400, headers: jsonHeaders }
                );
              }
            })
          }
        ],
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'pairing_verification_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The passkey could not be verified.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    sealingPairingSessionCookie: {
      invoke: {
        src: 'sealCookie',
        input: ({ context }) => {
          if (!context.sessionToSeal) {
            throw new Error('A session is required.');
          }
          return {
            environment: context.environment,
            name: sessionCookieName,
            context: sessionCookieContext,
            value: context.sessionToSeal,
            maxAgeSeconds: Math.floor(sessionLifetimeMilliseconds / 1000)
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ context, event }) => {
              const headers = new Headers(jsonHeaders);
              headers.append('Set-Cookie', event.output);
              return Response.json(
                {
                  type: 'pairing.completed',
                  payload: { user: context.loginUser }
                },
                { headers }
              );
            }
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'session_cookie_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The session cookie could not be created.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    issuingLoginOptions: {
      invoke: {
        src: 'issueLoginOptions',
        input: ({ context }) => ({
          environment: context.environment,
          currentTime: context.currentTime
        }),
        onDone: {
          target: 'sealingLoginCookie',
          actions: assign({
            loginOptions: ({ event }) => event.output.options,
            loginChallenge: ({ event }) => event.output.challenge
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'login.failed',
                  payload: {
                    error: {
                      code: 'login_options_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'Login options could not be created.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    sealingLoginCookie: {
      invoke: {
        src: 'sealCookie',
        input: ({ context }) => {
          if (!context.loginChallenge) {
            throw new Error('A login challenge is required.');
          }
          return {
            environment: context.environment,
            name: loginCookieName,
            context: loginCookieContext,
            value: context.loginChallenge,
            maxAgeSeconds: 300
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ context, event }) =>
              Response.json(
                {
                  type: 'login.options.issued',
                  payload: { options: context.loginOptions }
                },
                {
                  headers: {
                    ...jsonHeaders,
                    'Set-Cookie': event.output
                  }
                }
              )
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'login.failed',
                  payload: {
                    error: {
                      code: 'login_options_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The login challenge could not be sealed.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    restoringLoginCookie: {
      invoke: {
        src: 'openCookie',
        input: ({ context }) => ({
          environment: context.environment,
          name: loginCookieName,
          context: loginCookieContext,
          cookieHeader: context.cookieHeader
        }),
        onDone: [
          {
            guard: ({ event }) => event.output.status === 'missing',
            target: 'responding',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    type: 'login.failed',
                    payload: {
                      error: {
                        code: 'login_challenge_missing',
                        message: 'The login challenge is missing. Start sign-in again.',
                        retryable: false
                      }
                    }
                  },
                  { status: 400, headers: jsonHeaders }
                )
            })
          },
          {
            guard: ({ event }) => event.output.status === 'invalid',
            target: 'responding',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    type: 'login.failed',
                    payload: {
                      error: {
                        code: 'login_challenge_invalid',
                        message: 'The login challenge is invalid. Start sign-in again.',
                        retryable: false
                      }
                    }
                  },
                  { status: 400, headers: jsonHeaders }
                )
            })
          },
          {
            target: 'validatingLoginCookie',
            actions: assign({
              cookieValue: ({ event }) =>
                event.output.status === 'valid' ? event.output.value : null
            })
          }
        ],
        onError: {
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'login.failed',
                  payload: {
                    error: {
                      code: 'login_challenge_invalid',
                      message: 'The login challenge could not be read.',
                      retryable: false
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        }
      }
    },
    validatingLoginCookie: {
      always: [
        {
          guard: ({ context }) => {
            const value = context.cookieValue as Record<string, unknown> | null;
            return (
              typeof value !== 'object' ||
              value === null ||
              Array.isArray(value) ||
              typeof value.ceremonyId !== 'string' ||
              typeof value.challenge !== 'string' ||
              typeof value.expiresAt !== 'number'
            );
          },
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'login.failed',
                  payload: {
                    error: {
                      code: 'login_challenge_invalid',
                      message: 'The login challenge is invalid. Start sign-in again.',
                      retryable: false
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        },
        {
          guard: ({ context }) =>
            (context.cookieValue as LoginChallenge).expiresAt <= context.currentTime,
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'login.failed',
                  payload: {
                    error: {
                      code: 'login_challenge_expired',
                      message: 'The login challenge has expired. Start sign-in again.',
                      retryable: false
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        },
        {
          target: 'verifyingLogin',
          actions: assign({
            loginChallenge: ({ context }) => context.cookieValue as LoginChallenge
          })
        }
      ]
    },
    verifyingLogin: {
      invoke: {
        src: 'verifyLogin',
        input: ({ context }) => {
          if (
            !context.loginChallenge ||
            context.transition?.type !== 'login.submitted' ||
            context.userId === null
          ) {
            throw new Error('A user id, login challenge, and credential are required.');
          }
          return {
            environment: context.environment,
            userId: context.userId,
            challenge: context.loginChallenge,
            credential: context.transition.payload.credential
          };
        },
        onDone: [
          {
            guard: ({ event }) => event.output.ok && event.output.kind === 'login',
            target: 'sealingSessionCookie',
            actions: assign({
              loginUser: ({ event }) =>
                event.output.ok && event.output.kind === 'login'
                  ? event.output.user
                  : null,
              sessionToSeal: ({ event }) =>
                event.output.ok && event.output.kind === 'login'
                  ? {
                      sessionId: event.output.sessionId,
                      userId: event.output.user.id,
                      expiresAt: event.output.sessionExpiresAt
                    }
                  : null
            })
          },
          {
            target: 'responding',
            actions: assign({
              response: ({ event }) => {
                const error = event.output.ok
                  ? {
                      code: 'unexpected_result',
                      message: 'Login returned an unexpected result.',
                      retryable: false
                    }
                  : event.output.error;
                return Response.json(
                  {
                    type: 'login.failed',
                    payload: { error }
                  },
                  { status: 400, headers: jsonHeaders }
                );
              }
            })
          }
        ],
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'login.failed',
                  payload: {
                    error: {
                      code: 'login_verification_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The passkey assertion could not be verified.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    sealingSessionCookie: {
      invoke: {
        src: 'sealCookie',
        input: ({ context }) => {
          if (!context.sessionToSeal) {
            throw new Error('A session is required.');
          }
          return {
            environment: context.environment,
            name: sessionCookieName,
            context: sessionCookieContext,
            value: context.sessionToSeal,
            maxAgeSeconds: Math.floor(sessionLifetimeMilliseconds / 1000)
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ context, event }) =>
              Response.json(
                {
                  type: 'login.completed',
                  payload: { user: context.loginUser }
                },
                {
                  headers: {
                    ...jsonHeaders,
                    'Set-Cookie': event.output
                  }
                }
              )
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'login.failed',
                  payload: {
                    error: {
                      code: 'session_cookie_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The session cookie could not be created.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    restoringSessionCookie: {
      invoke: {
        src: 'openCookie',
        input: ({ context }) => ({
          environment: context.environment,
          name: sessionCookieName,
          context: sessionCookieContext,
          cookieHeader: context.cookieHeader
        }),
        onDone: [
          {
            guard: ({ event }) => event.output.status === 'missing',
            target: 'responding',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    type: 'session.invalid',
                    payload: {
                      error: {
                        code: 'session_missing',
                        message: 'Sign in to continue.',
                        retryable: false
                      }
                    }
                  },
                  { status: 401, headers: jsonHeaders }
                )
            })
          },
          {
            guard: ({ event }) => event.output.status === 'invalid',
            target: 'responding',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    type: 'session.invalid',
                    payload: {
                      error: {
                        code: 'session_invalid',
                        message: 'The session is invalid. Sign in again.',
                        retryable: false
                      }
                    }
                  },
                  { status: 401, headers: jsonHeaders }
                )
            })
          },
          {
            target: 'validatingSessionCookie',
            actions: assign({
              cookieValue: ({ event }) =>
                event.output.status === 'valid' ? event.output.value : null
            })
          }
        ],
        onError: {
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'session.invalid',
                  payload: {
                    error: {
                      code: 'session_invalid',
                      message: 'The session could not be read. Sign in again.',
                      retryable: false
                    }
                  }
                },
                { status: 401, headers: jsonHeaders }
              )
          })
        }
      }
    },
    validatingSessionCookie: {
      always: [
        {
          guard: ({ context }) => {
            const value = context.cookieValue as Record<string, unknown> | null;
            return (
              typeof value !== 'object' ||
              value === null ||
              Array.isArray(value) ||
              typeof value.sessionId !== 'string' ||
              typeof value.userId !== 'string' ||
              typeof value.expiresAt !== 'number' ||
              value.expiresAt <= context.currentTime ||
              !userIdentifierPattern.test(value.userId)
            );
          },
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'session.invalid',
                  payload: {
                    error: {
                      code: 'session_invalid',
                      message: 'The session is invalid or has expired. Sign in again.',
                      retryable: false
                    }
                  }
                },
                { status: 401, headers: jsonHeaders }
              )
          })
        },
        {
          target: 'dispatchingSession',
          actions: assign({
            sessionCookie: ({ context }) => context.cookieValue as SessionCookie
          })
        }
      ]
    },
    dispatchingSession: {
      always: [
        {
          guard: ({ context }) => context.transition?.type === 'counter.read',
          target: 'readingCounter'
        },
        {
          guard: ({ context }) => context.transition?.type === 'counter.increment',
          target: 'incrementingCounter'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'realtime.ticket.requested',
          target: 'requestingRealtimeTicket'
        },
        {
          guard: ({ context }) => context.transition?.type === 'session.ended',
          target: 'revokingSession'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'pairing.started' &&
            context.userId === context.sessionCookie?.userId,
          target: 'startingPairing'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'pairing.status.requested' &&
            context.userId === context.sessionCookie?.userId,
          target: 'readingPairingStatus'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'pairing.cancelled' &&
            context.userId === context.sessionCookie?.userId,
          target: 'cancellingPairing'
        }
      ]
    },
    startingPairing: {
      invoke: {
        src: 'startPairing',
        input: ({ context }) => {
          if (!context.sessionCookie) {
            throw new Error('A session is required.');
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            sessionId: context.sessionCookie.sessionId,
            currentTime: context.currentTime
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'pairingStarted') {
                return Response.json(
                  {
                    type: 'pairing.started',
                    payload: {
                      pairingId: result.pairingId,
                      code: result.code,
                      expiresAt: result.expiresAt
                    }
                  },
                  { headers: jsonHeaders }
                );
              }
              const error = result.ok
                ? {
                    code: 'pairing_start_failed',
                    message: 'The pairing code could not be created.',
                    retryable: false
                  }
                : result.error;
              return Response.json(
                { type: 'pairing.failed', payload: { error } },
                {
                  status: result.ok ? 500 : result.error.retryable ? 500 : 401,
                  headers: jsonHeaders
                }
              );
            }
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'pairing_start_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The pairing code could not be created.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    readingPairingStatus: {
      invoke: {
        src: 'readPairingStatus',
        input: ({ context }) => {
          if (
            !context.sessionCookie ||
            context.transition?.type !== 'pairing.status.requested'
          ) {
            throw new Error('A pairing status request is required.');
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            sessionId: context.sessionCookie.sessionId,
            pairingId: context.transition.payload.pairingId,
            currentTime: context.currentTime
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'pairingStatus') {
                return Response.json(
                  {
                    type: 'pairing.status',
                    payload: {
                      status: result.status,
                      expiresAt: result.expiresAt
                    }
                  },
                  { headers: jsonHeaders }
                );
              }
              const error = result.ok
                ? {
                    code: 'pairing_status_failed',
                    message: 'The pairing status could not be read.',
                    retryable: false
                  }
                : result.error;
              return Response.json(
                { type: 'pairing.failed', payload: { error } },
                { status: 400, headers: jsonHeaders }
              );
            }
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'pairing_status_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The pairing status could not be read.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    cancellingPairing: {
      invoke: {
        src: 'cancelPairing',
        input: ({ context }) => {
          if (
            !context.sessionCookie ||
            context.transition?.type !== 'pairing.cancelled'
          ) {
            throw new Error('A pairing cancellation is required.');
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            sessionId: context.sessionCookie.sessionId,
            pairingId: context.transition.payload.pairingId,
            currentTime: context.currentTime
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'pairingCancelled') {
                return Response.json(
                  {
                    type: 'pairing.cancelled',
                    payload: { status: result.status }
                  },
                  { headers: jsonHeaders }
                );
              }
              const error = result.ok
                ? {
                    code: 'pairing_cancel_failed',
                    message: 'The pairing could not be cancelled.',
                    retryable: false
                  }
                : result.error;
              return Response.json(
                { type: 'pairing.failed', payload: { error } },
                { status: 400, headers: jsonHeaders }
              );
            }
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'pairing.failed',
                  payload: {
                    error: {
                      code: 'pairing_cancel_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The pairing could not be cancelled.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    readingCounter: {
      invoke: {
        src: 'readCounter',
        input: ({ context }) => {
          if (!context.sessionCookie) {
            throw new Error('A session is required.');
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            sessionId: context.sessionCookie.sessionId,
            commandId: crypto.randomUUID()
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'counter') {
                return Response.json(
                  {
                    type: 'counter.read',
                    payload: {
                      user: result.user,
                      counter: result.counter,
                      version: result.version
                    }
                  },
                  { headers: jsonHeaders }
                );
              }
              const error = result.ok
                ? {
                    code: 'unexpected_result',
                    message: 'The counter read returned an unexpected result.',
                    retryable: false
                  }
                : result.error;
              return Response.json(
                {
                  type: 'counter.failed',
                  payload: { error }
                },
                {
                  status: result.ok ? 500 : result.error.retryable ? 500 : 401,
                  headers: jsonHeaders
                }
              );
            }
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'counter.failed',
                  payload: {
                    error: {
                      code: 'counter_read_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The counter could not be read.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    incrementingCounter: {
      invoke: {
        src: 'incrementCounter',
        input: ({ context }) => {
          if (
            !context.sessionCookie ||
            context.transition?.type !== 'counter.increment'
          ) {
            throw new Error('A session and counter increment command are required.');
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            sessionId: context.sessionCookie.sessionId,
            commandId: context.transition.payload.commandId
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'counter') {
                return Response.json(
                  {
                    type: 'counter.incremented',
                    payload: {
                      user: result.user,
                      counter: result.counter,
                      version: result.version
                    }
                  },
                  { headers: jsonHeaders }
                );
              }
              const error = result.ok
                ? {
                    code: 'unexpected_result',
                    message: 'The counter increment returned an unexpected result.',
                    retryable: false
                  }
                : result.error;
              return Response.json(
                {
                  type: 'counter.failed',
                  payload: { error }
                },
                {
                  status: result.ok ? 500 : result.error.retryable ? 500 : 401,
                  headers: jsonHeaders
                }
              );
            }
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'counter.failed',
                  payload: {
                    error: {
                      code: 'counter_increment_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The counter could not be incremented.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    requestingRealtimeTicket: {
      invoke: {
        src: 'requestRealtimeTicket',
        input: ({ context }) => {
          if (!context.sessionCookie) {
            throw new Error('A session is required.');
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            sessionId: context.sessionCookie.sessionId,
            currentTime: context.currentTime
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'realtimeTicket') {
                return Response.json(
                  {
                    type: 'realtime.ticket.issued',
                    payload: {
                      ticket: result.ticket,
                      userId: result.userId,
                      expiresAt: result.expiresAt
                    }
                  },
                  { headers: jsonHeaders }
                );
              }
              const error = result.ok
                ? {
                    code: 'unexpected_result',
                    message: 'The realtime ticket request returned an unexpected result.',
                    retryable: false
                  }
                : result.error;
              return Response.json(
                { type: 'realtime.failed', payload: { error } },
                {
                  status: result.ok ? 500 : result.error.retryable ? 500 : 401,
                  headers: jsonHeaders
                }
              );
            }
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'realtime.failed',
                  payload: {
                    error: {
                      code: 'realtime_ticket_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The realtime ticket could not be created.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    revokingSession: {
      invoke: {
        src: 'revokeSession',
        input: ({ context }) => {
          if (!context.sessionCookie) {
            throw new Error('A session is required.');
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            sessionId: context.sessionCookie.sessionId
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ context }) => {
              const secureAttribute = cookieIsSecure(context.environment)
                ? '; Secure'
                : '';
              return Response.json(
                {
                  type: 'session.ended',
                  payload: {}
                },
                {
                  headers: {
                    ...jsonHeaders,
                    'Set-Cookie': `${sessionCookieName}=; Path=/; HttpOnly${secureAttribute}; SameSite=Lax; Max-Age=0`
                  }
                }
              );
            }
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'session.failed',
                  payload: {
                    error: {
                      code: 'session_revoke_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The session could not be revoked.',
                      retryable: true
                    }
                  }
                },
                { status: 500, headers: jsonHeaders }
              )
          })
        }
      }
    },
    responding: {
      type: 'final'
    }
  }
});
