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
  PairingResult
} from './routes/pairing/_components/pairingMachine.js';
import type {
  PasskeyUser,
  UserResult
} from './routes/user/_components/userMachine.js';
import type { ThinkingProvider } from './routes/user/_components/thinking/thinkingProviderMachine.js';
import {
  createDecision,
  type DecisionRequest
} from './routes/user/_components/thinking/decisionProviderMachine.js';
import type { WorkerEnvironment } from './lib/types.js';
import {
  pairingTransitionRequestMachine,
  transitionRequestMachine,
  type PairingTransitionRequest,
  type TransitionRequest
} from './transitionRequestMachine.js';

export type {
  PairingTransitionRequest,
  TransitionRequest
} from './transitionRequestMachine.js';

export interface RegistrationChallenge {
  ceremonyId: string;
  userId: string;
  userName: string;
  displayName: string;
  challenge: string;
  expiresAt: number;
}

export interface PairingRegistrationChallenge {
  ceremonyId: string;
  userId: string;
  pairingId: string;
  claimId: string;
  challenge: string;
  expiresAt: number;
}

export interface LoginChallenge {
  ceremonyId: string;
  challenge: string;
  expiresAt: number;
}

export interface SessionCookie {
  sessionId: string;
  userId: string;
  expiresAt: number;
}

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
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const base64Url256Pattern = /^[A-Za-z0-9_-]{43}$/;
const pkceVerifierPattern = /^[A-Za-z0-9._~-]{43,128}$/;
const desktopRedirectUriPattern =
  /^http:\/\/(?:127\.0\.0\.1|\[::1\]):([1-9]\d{0,4})\/callback$/;

function isAllowedDesktopRedirectUri(value: unknown): value is string {
  if (value === 'agentplease://auth/callback') return true;
  if (typeof value !== 'string') return false;
  const match = desktopRedirectUriPattern.exec(value);
  if (!match) return false;
  const port = Number(match[1]);
  return port >= 1024 && port <= 65535;
}

type WorkerContext = {
  request: Request;
  environment: WorkerEnvironment;
  pathname: string;
  method: string;
  userId: string | null;
  liveSocketUserId: string | null;
  signalingUserId: string | null;
  pairingId: string | null;
  desktopRoute: 'handoff' | 'exchange' | null;
  cookieHeader: string | null;
  currentTime: number;
  desktopRequestBody: unknown;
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
  desktopHandoffRequest: {
    codeChallenge: string;
    redirectUri: string;
  } | null;
  desktopExchangeRequest: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    userId: string;
  } | null;
  desktopUser: PasskeyUser | null;
  response: Response | null;
};

type WorkerEvent = { type: 'worker.started' };

type SealCookieInput = {
  environment: WorkerEnvironment;
  name: string;
  context: string;
  value: unknown;
  maxAgeSeconds: number;
};

type SealCookieResult = {
  cookie: string;
  value: string;
};

type ReadDesktopRequestResult =
  | { status: 'valid'; value: unknown }
  | { status: 'invalid' };

type CreateDesktopHandoffInput = {
  environment: WorkerEnvironment;
  userId: string;
  sessionId: string;
  codeChallenge: string;
  redirectUri: string;
  currentTime: number;
};

type CreateDesktopHandoffOutput = {
  result: UserResult;
  code: string;
};

type ExchangeDesktopSessionInput = {
  environment: WorkerEnvironment;
  userId: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  currentTime: number;
};

type OpenLiveSocketInput = {
  environment: WorkerEnvironment;
  userId: string;
  request: Request;
};

type OpenSignalingSocketInput = {
  environment: WorkerEnvironment;
  userId: string;
  request: Request;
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

type SessionInput = {
  environment: WorkerEnvironment;
  userId: string;
  sessionId: string;
};

type AccountProfileUpdateInput = {
  environment: WorkerEnvironment;
  userId: string;
  name: string;
  displayName: string;
};

type LiveSessionInput = SessionInput & {
  sdpOffer?: string;
  excludedProviders?: ('vertex-gemini' | 'amazon-nova-sonic' | 'azure-gpt-live')[];
  context?: string;
  requiresVideo?: boolean;
};

type ThinkingSessionInput = SessionInput & {
  excludedProviders?: ThinkingProvider[];
};

type DecisionInput = SessionInput & {
  request: DecisionRequest;
};

type VisionSessionInput = SessionInput & {
  excludedProviders?: ThinkingProvider[];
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
    readTransition: transitionRequestMachine,
    readPairingTransition: pairingTransitionRequestMachine,
    sealCookie: fromPromise<SealCookieResult, SealCookieInput>(async ({ input }) => {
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
      const secureAttribute =
        new URL(input.environment.WEBAUTHN_ORIGIN).protocol === 'https:'
          ? '; Secure'
          : '';
      return {
        cookie: `${input.name}=${sealedValue}; Path=/; HttpOnly${secureAttribute}; SameSite=Lax; Max-Age=${input.maxAgeSeconds}`,
        value: sealedValue
      };
    }),
    readDesktopRequest: fromPromise<
      ReadDesktopRequestResult,
      { request: Request }
    >(async ({ input }) => {
      try {
        return { status: 'valid', value: await input.request.json() };
      } catch {
        return { status: 'invalid' };
      }
    }),
    createDesktopHandoff: fromPromise<
      CreateDesktopHandoffOutput,
      CreateDesktopHandoffInput
    >(async ({ input }) => {
      const code = `${input.userId}.${crypto.randomUUID()}.${isoBase64URL.fromBuffer(crypto.getRandomValues(new Uint8Array(32)))}`;
      const codeHash = isoBase64URL.fromBuffer(
        new Uint8Array(
          await crypto.subtle.digest('SHA-256', textEncoder.encode(code))
        )
      );
      const user = input.environment.USER.getByName(input.userId);
      const result = await user.transition({
        type: 'desktop.handoff',
        commandId: `desktop-handoff:${codeHash}`,
        userId: input.userId,
        operation: {
          kind: 'create',
          sessionId: input.sessionId,
          codeHash,
          codeChallenge: input.codeChallenge,
          redirectUri: input.redirectUri
        },
        currentTime: input.currentTime
      });
      return { result, code };
    }),
    exchangeDesktopSession: fromPromise<
      UserResult,
      ExchangeDesktopSessionInput
    >(async ({ input }) => {
      const codeHash = isoBase64URL.fromBuffer(
        new Uint8Array(
          await crypto.subtle.digest('SHA-256', textEncoder.encode(input.code))
        )
      );
      const codeChallenge = isoBase64URL.fromBuffer(
        new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            textEncoder.encode(input.codeVerifier)
          )
        )
      );
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'desktop.handoff',
        commandId: `desktop-exchange:${codeHash}`,
        userId: input.userId,
        operation: {
          kind: 'exchange',
          codeHash,
          codeChallenge,
          redirectUri: input.redirectUri
        },
        currentTime: input.currentTime
      });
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
          expectedOrigin: [
            input.environment.WEBAUTHN_ORIGIN,
            ...(input.environment.WEBAUTHN_ANDROID_ORIGINS ?? '')
              .split(',')
              .map((origin) => origin.trim())
              .filter((origin) => origin.length > 0)
          ],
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
        expectedOrigin: [
          input.environment.WEBAUTHN_ORIGIN,
          ...(input.environment.WEBAUTHN_ANDROID_ORIGINS ?? '')
            .split(',')
            .map((origin) => origin.trim())
            .filter((origin) => origin.length > 0)
        ],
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
        expectedOrigin: [
          input.environment.WEBAUTHN_ORIGIN,
          ...(input.environment.WEBAUTHN_ANDROID_ORIGINS ?? '')
            .split(',')
            .map((origin) => origin.trim())
            .filter((origin) => origin.length > 0)
        ],
        expectedRpId: input.environment.WEBAUTHN_RP_ID,
        credential: input.credential
      });
    }),
    openLiveSocket: fromPromise<Response, OpenLiveSocketInput>(
      async ({ input }) => {
        const ticket = new URL(input.request.url).searchParams.get('ticket');
        if (!ticket) {
          return Response.json(
            {
              type: 'live.ticket.failed',
              payload: {
                error: {
                  code: 'live_ticket_missing',
                  message: 'A live ticket is required.',
                  retryable: false
                }
              }
            },
            { status: 401, headers: jsonHeaders }
          );
        }
        const user = input.environment.USER.getByName(input.userId);
        const result = await user.transition({
          type: 'live.ticket.consume',
          commandId: crypto.randomUUID(),
          userId: input.userId,
          ticket
        });
        if (!result.ok || result.kind !== 'liveTicket') {
          const error = result.ok
            ? {
                code: 'unexpected_result',
                message: 'The live ticket returned an unexpected result.',
                retryable: false
              }
            : result.error;
          return Response.json(
            { type: 'live.ticket.failed', payload: { error } },
            { status: 401, headers: jsonHeaders }
          );
        }
        if (result.provider !== 'vertex-gemini') {
          return Response.json(
            {
              type: 'live.ticket.failed',
              payload: {
                error: {
                  code: 'live_relay_unsupported',
                  message: 'This provider does not use a relay WebSocket.',
                  retryable: false
                }
              }
            },
            { status: 400, headers: jsonHeaders }
          );
        }
        const headers = new Headers(input.request.headers);
        headers.set('x-agent-please-live-provider', result.provider);
        if (result.context) {
          headers.set(
            'x-agent-please-live-context',
            isoBase64URL.fromBuffer(
              textEncoder.encode(result.context)
            )
          );
        }
        return user.fetch(new Request(input.request, { headers }));
      }
    ),
    openSignalingSocket: fromPromise<Response, OpenSignalingSocketInput>(
      async ({ input }) => {
        const headers = new Headers(input.request.headers);
        headers.set(
          'x-agent-please-signaling-user-id',
          input.userId
        );
        const user = input.environment.USER.getByName(input.userId);
        return user.fetch(new Request(input.request, { headers }));
      }
    ),
    readSession: fromPromise<UserResult, SessionInput>(async ({ input }) => {
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'session.read',
        commandId: crypto.randomUUID(),
        userId: input.userId,
        sessionId: input.sessionId
      });
    }),
    requestLiveSession: fromPromise<UserResult, LiveSessionInput>(
      async ({ input }) => {
        const user = input.environment.USER.getByName(input.userId);
        return user.transition({
          type: 'live.session.requested',
          commandId: crypto.randomUUID(),
          userId: input.userId,
          sessionId: input.sessionId,
          ...(input.sdpOffer ? { sdpOffer: input.sdpOffer } : {}),
          ...(input.excludedProviders
            ? { excludedProviders: input.excludedProviders }
            : {}),
          ...(input.context ? { context: input.context } : {}),
          ...(input.requiresVideo ? { requiresVideo: true } : {})
        });
      }
    ),
    requestThinkingSession: fromPromise<UserResult, ThinkingSessionInput>(
      async ({ input }) => {
        const user = input.environment.USER.getByName(input.userId);
        return user.transition({
          type: 'thinking.session.requested',
          commandId: crypto.randomUUID(),
          userId: input.userId,
          sessionId: input.sessionId,
          ...(input.excludedProviders
            ? { excludedProviders: input.excludedProviders }
            : {})
        });
      }
    ),
    requestVisionSession: fromPromise<UserResult, VisionSessionInput>(
      async ({ input }) => {
        const user = input.environment.USER.getByName(input.userId);
        return user.transition({
          type: 'vision.session.requested',
          commandId: crypto.randomUUID(),
          userId: input.userId,
          sessionId: input.sessionId,
          ...(input.excludedProviders
            ? { excludedProviders: input.excludedProviders }
            : {})
        });
      }
    ),
    requestDecision: fromPromise<unknown, DecisionInput>(
      async ({ input }) =>
        createDecision(input.environment, input.request)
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
    updateAccountProfile: fromPromise<
      UserResult,
      AccountProfileUpdateInput
    >(async ({ input }) => {
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'account.profile.update',
        commandId: crypto.randomUUID(),
        userId: input.userId,
        name: input.name,
        displayName: input.displayName
      });
    }),
    deleteAccount: fromPromise<UserResult, SessionInput>(async ({ input }) => {
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'account.delete',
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
    const liveSocket = /^\/user\/([^/]{1,200})\/ws$/.exec(pathname);
    const signalingSocket = /^\/user\/([^/]{1,200})\/signaling$/.exec(
      pathname
    );
    const pairingTransition = /^\/pairing\/([^/]{1,200})\/transition$/.exec(
      pathname
    );
    const cookieHeader = input.request.headers.get('cookie');
    const authorization = input.request.headers.get('authorization');
    const bearerToken = authorization
      ? /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(authorization)?.[1] ??
        null
      : null;
    return {
      request: input.request,
      environment: input.environment,
      pathname,
      method: input.request.method,
      userId: userTransition?.[1] ?? null,
      liveSocketUserId: liveSocket?.[1] ?? null,
      signalingUserId: signalingSocket?.[1] ?? null,
      pairingId: pairingTransition?.[1] ?? null,
      desktopRoute:
        pathname === '/desktop/handoff'
          ? 'handoff'
          : pathname === '/desktop/session/exchange'
            ? 'exchange'
            : null,
      cookieHeader: bearerToken
        ? `${sessionCookieName}=${bearerToken}${cookieHeader ? `; ${cookieHeader}` : ''}`
        : cookieHeader,
      currentTime: input.currentTime,
      desktopRequestBody: null,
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
      desktopHandoffRequest: null,
      desktopExchangeRequest: null,
      desktopUser: null,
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
            context.desktopRoute === 'handoff' && context.method === 'POST',
          target: 'readingDesktopHandoffRequest'
        },
        {
          guard: ({ context }) => context.desktopRoute === 'handoff',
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
          guard: ({ context }) =>
            context.desktopRoute === 'exchange' && context.method === 'POST',
          target: 'readingDesktopExchangeRequest'
        },
        {
          guard: ({ context }) => context.desktopRoute === 'exchange',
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
          guard: ({ context }) =>
            context.signalingUserId !== null && context.method === 'GET',
          target: 'openingSignalingSocket'
        },
        {
          guard: ({ context }) => context.signalingUserId !== null,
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
            context.liveSocketUserId !== null && context.method === 'GET',
          target: 'openingLiveSocket'
        },
        {
          guard: ({ context }) => context.liveSocketUserId !== null,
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
    openingSignalingSocket: {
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
                    type: 'signaling.failed',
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
                    type: 'signaling.failed',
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
            target: 'validatingSignalingCookie',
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
                  type: 'signaling.failed',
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
    validatingSignalingCookie: {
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
              value.userId !== context.signalingUserId ||
              !userIdentifierPattern.test(value.userId)
            );
          },
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'signaling.failed',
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
          target: 'readingSignalingSession',
          actions: assign({
            sessionCookie: ({ context }) => context.cookieValue as SessionCookie
          })
        }
      ]
    },
    readingSignalingSession: {
      invoke: {
        src: 'readSession',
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
        onDone: [
          {
            guard: ({ context, event }) =>
              event.output.ok &&
              event.output.kind === 'session' &&
              event.output.user.id === context.signalingUserId,
            target: 'proxyingSignalingSocket'
          },
          {
            target: 'responding',
            actions: assign({
              response: ({ event }) => {
                const error = event.output.ok
                  ? {
                      code: 'unexpected_result',
                      message: 'The session read returned an unexpected result.',
                      retryable: false
                    }
                  : event.output.error;
                return Response.json(
                  { type: 'signaling.failed', payload: { error } },
                  { status: 401, headers: jsonHeaders }
                );
              }
            })
          }
        ],
        onError: {
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'signaling.failed',
                  payload: {
                    error: {
                      code: 'signaling_unavailable',
                      message: 'The signaling session could not be verified.',
                      retryable: true
                    }
                  }
                },
                { status: 503, headers: jsonHeaders }
              )
          })
        }
      }
    },
    proxyingSignalingSocket: {
      invoke: {
        src: 'openSignalingSocket',
        input: ({ context }) => {
          if (!context.signalingUserId) {
            throw new Error('A signaling user is required.');
          }
          return {
            environment: context.environment,
            userId: context.signalingUserId,
            request: context.request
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
                  type: 'signaling.failed',
                  payload: {
                    error: {
                      code: 'signaling_unavailable',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The signaling socket could not be opened.',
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
    openingLiveSocket: {
      invoke: {
        src: 'openLiveSocket',
        input: ({ context }) => {
          if (!context.liveSocketUserId) {
            throw new Error('A user id is required for the live socket.');
          }
          return {
            environment: context.environment,
            userId: context.liveSocketUserId,
            request: context.request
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
                  type: 'live.ticket.failed',
                  payload: {
                    error: {
                      code: 'live_socket_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The live socket could not be opened.',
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
            (context.transition?.type === 'session.read' ||
              context.transition?.type === 'account.profile.update' ||
              context.transition?.type === 'account.delete' ||
              context.transition?.type === 'live.session.requested' ||
              context.transition?.type === 'thinking.session.requested' ||
              context.transition?.type === 'vision.session.requested' ||
              context.transition?.type === 'decision.requested' ||
              context.transition?.type === 'session.ended') &&
            context.userId !== null &&
            (context.userId === 'anonymous' ||
              userIdentifierPattern.test(context.userId)),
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
                    'Set-Cookie': event.output.cookie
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
              headers.append('Set-Cookie', event.output.cookie);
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
                    'Set-Cookie': event.output.cookie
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
              headers.append('Set-Cookie', event.output.cookie);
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
                    'Set-Cookie': event.output.cookie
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
                    'Set-Cookie': event.output.cookie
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
          guard: ({ context }) => context.transition?.type === 'session.read',
          target: 'readingSession'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'account.profile.update' &&
            context.userId === context.sessionCookie?.userId,
          target: 'updatingAccountProfile'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'account.delete' &&
            context.userId === context.sessionCookie?.userId,
          target: 'deletingAccount'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'live.session.requested',
          target: 'requestingLiveSession'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'thinking.session.requested',
          target: 'requestingThinkingSession'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'vision.session.requested',
          target: 'requestingVisionSession'
        },
        {
          guard: ({ context }) =>
            context.transition?.type === 'decision.requested',
          target: 'requestingDecision'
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
                      message:
                        'The transition cannot be dispatched to this user.'
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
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
    readingSession: {
      invoke: {
        src: 'readSession',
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
            response: ({ event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'session') {
                return Response.json(
                  {
                    type: 'session.read',
                    payload: { user: result.user }
                  },
                  { headers: jsonHeaders }
                );
              }
              const error = result.ok
                ? {
                    code: 'unexpected_result',
                    message: 'The session read returned an unexpected result.',
                    retryable: false
                  }
                : result.error;
              return Response.json(
                {
                  type: 'session.failed',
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
                  type: 'session.failed',
                  payload: {
                    error: {
                      code: 'session_read_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The session could not be read.',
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
    updatingAccountProfile: {
      invoke: {
        src: 'updateAccountProfile',
        input: ({ context }) => {
          if (
            !context.sessionCookie ||
            context.transition?.type !== 'account.profile.update'
          ) {
            throw new Error('An account profile update is required.');
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            name: context.transition.payload.name,
            displayName: context.transition.payload.displayName
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'accountProfile') {
                return Response.json(
                  {
                    type: 'account.profile.updated',
                    payload: { user: result.user }
                  },
                  { headers: jsonHeaders }
                );
              }
              const error = result.ok
                ? {
                    code: 'unexpected_result',
                    message:
                      'The account profile update returned an unexpected result.',
                    retryable: false
                  }
                : result.error;
              return Response.json(
                { type: 'account.profile.update.failed', payload: { error } },
                {
                  status: result.ok ? 500 : result.error.retryable ? 500 : 400,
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
                  type: 'account.profile.update.failed',
                  payload: {
                    error: {
                      code: 'account_profile_update_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The account profile could not be updated.',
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
    deletingAccount: {
      invoke: {
        src: 'deleteAccount',
        input: ({ context }) => {
          if (
            !context.sessionCookie ||
            context.transition?.type !== 'account.delete'
          ) {
            throw new Error('An account deletion request is required.');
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
            response: ({ context, event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'accountDeleted') {
                const headers = new Headers(jsonHeaders);
                const secureAttribute =
                  new URL(context.environment.WEBAUTHN_ORIGIN).protocol ===
                  'https:'
                    ? '; Secure'
                    : '';
                headers.append(
                  'Set-Cookie',
                  `${sessionCookieName}=; Path=/; HttpOnly${secureAttribute}; SameSite=Lax; Max-Age=0`
                );
                return Response.json(
                  { type: 'account.deleted', payload: {} },
                  { headers }
                );
              }
              const error = result.ok
                ? {
                    code: 'unexpected_result',
                    message: 'The account could not be deleted.',
                    retryable: true
                  }
                : result.error;
              return Response.json(
                {
                  type: 'account.delete.failed',
                  payload: { error }
                },
                {
                  status:
                    error.code === 'session_invalid' ? 401 : 500,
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
                  type: 'account.delete.failed',
                  payload: {
                    error: {
                      code: 'account_delete_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The account could not be deleted.',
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
    requestingLiveSession: {
      invoke: {
        src: 'requestLiveSession',
        input: ({ context }) => {
          if (
            !context.sessionCookie ||
            context.transition?.type !== 'live.session.requested'
          ) {
            throw new Error('A session and live session request are required.');
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            sessionId: context.sessionCookie.sessionId,
            sdpOffer: context.transition.payload.sdpOffer,
            excludedProviders: context.transition.payload.excludedProviders,
            context: context.transition.payload.context,
            requiresVideo: context.transition.payload.requiresVideo
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'liveSession') {
                return Response.json(
                  {
                    type: 'live.session.created',
                    payload: {
                      sessionId: result.sessionId,
                      provider: result.provider,
                      transport: result.transport
                    }
                  },
                  { headers: jsonHeaders }
                );
              }
              const error = result.ok
                ? {
                    code: 'unexpected_result',
                    message:
                      'The live session request returned an unexpected result.',
                    retryable: false
                  }
                : result.error;
              return Response.json(
                {
                  type: 'live.session.failed',
                  payload: { error }
                },
                {
                  status: result.ok ? 500 : result.error.retryable ? 503 : 400,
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
                  type: 'live.session.failed',
                  payload: {
                    error: {
                      code: 'live_session_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The live session could not be created.',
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
    requestingThinkingSession: {
      invoke: {
        src: 'requestThinkingSession',
        input: ({ context }) => {
          if (
            !context.sessionCookie ||
            context.transition?.type !== 'thinking.session.requested'
          ) {
            throw new Error(
              'A session and thinking session request are required.'
            );
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            sessionId: context.sessionCookie.sessionId,
            excludedProviders: context.transition.payload.excludedProviders
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'thinkingSession') {
                return Response.json(
                  {
                    type: 'thinking.session.created',
                    payload: {
                      sessionId: result.sessionId,
                      provider: result.provider,
                      transport: result.transport
                    }
                  },
                  { headers: jsonHeaders }
                );
              }
              const error = result.ok
                ? {
                    code: 'unexpected_result',
                    message:
                      'The thinking session request returned an unexpected result.',
                    retryable: false
                  }
                : result.error;
              return Response.json(
                {
                  type: 'thinking.session.failed',
                  payload: { error }
                },
                {
                  status: result.ok ? 500 : result.error.retryable ? 503 : 400,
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
                  type: 'thinking.session.failed',
                  payload: {
                    error: {
                      code: 'thinking_session_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The thinking session could not be created.',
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
    requestingVisionSession: {
      invoke: {
        src: 'requestVisionSession',
        input: ({ context }) => {
          if (
            !context.sessionCookie ||
            context.transition?.type !== 'vision.session.requested'
          ) {
            throw new Error(
              'A session and vision session request are required.'
            );
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            sessionId: context.sessionCookie.sessionId,
            excludedProviders: context.transition.payload.excludedProviders
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'visionSession') {
                return Response.json(
                  {
                    type: 'vision.session.created',
                    payload: {
                      sessionId: result.sessionId,
                      provider: result.provider,
                      transport: result.transport
                    }
                  },
                  { headers: jsonHeaders }
                );
              }
              const error = result.ok
                ? {
                    code: 'unexpected_result',
                    message:
                      'The vision session request returned an unexpected result.',
                    retryable: false
                  }
                : result.error;
              return Response.json(
                {
                  type: 'vision.session.failed',
                  payload: { error }
                },
                {
                  status: result.ok ? 500 : result.error.retryable ? 503 : 400,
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
                  type: 'vision.session.failed',
                  payload: {
                    error: {
                      code: 'vision_session_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The vision session could not be created.',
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
    requestingDecision: {
      invoke: {
        src: 'requestDecision',
        input: ({ context }) => {
          if (
            !context.sessionCookie ||
            context.transition?.type !== 'decision.requested'
          ) {
            throw new Error(
              'A session and decision request are required.'
            );
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            sessionId: context.sessionCookie.sessionId,
            request: {
              state: context.transition.payload.state,
              questions: context.transition.payload.questions
            }
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'decision.created',
                  payload: event.output
                },
                { headers: jsonHeaders }
              )
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) => {
              const error = event.error;
              const statusCode =
                typeof error === 'object' &&
                error !== null &&
                'statusCode' in error &&
                typeof error.statusCode === 'number'
                  ? error.statusCode
                  : 500;
              const retryable =
                typeof error === 'object' &&
                error !== null &&
                'retryable' in error &&
                error.retryable === true;
              return Response.json(
                {
                  type: 'decision.failed',
                  payload: {
                    error: {
                      code:
                        typeof error === 'object' &&
                        error !== null &&
                        'code' in error &&
                        typeof error.code === 'string'
                          ? error.code
                          : 'decision_failed',
                      message:
                        error instanceof Error
                          ? error.message
                          : 'The decision request failed.',
                      retryable
                    }
                  }
                },
                {
                  status:
                    statusCode === 429 || statusCode >= 500
                      ? 503
                      : 502,
                  headers: jsonHeaders
                }
              );
            }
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
              const secureAttribute =
                new URL(context.environment.WEBAUTHN_ORIGIN).protocol ===
                'https:'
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
    readingDesktopHandoffRequest: {
      invoke: {
        src: 'readDesktopRequest',
        input: ({ context }) => ({ request: context.request }),
        onDone: [
          {
            guard: ({ event }) => event.output.status === 'invalid',
            target: 'responding',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    type: 'desktop.handoff.failed',
                    payload: {
                      error: {
                        code: 'invalid_desktop_handoff',
                        message: 'The handoff request body could not be read.',
                        retryable: false
                      }
                    }
                  },
                  { status: 400, headers: jsonHeaders }
                )
            })
          },
          {
            target: 'validatingDesktopHandoffRequest',
            actions: assign({
              desktopRequestBody: ({ event }) =>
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
                  type: 'desktop.handoff.failed',
                  payload: {
                    error: {
                      code: 'invalid_desktop_handoff',
                      message: 'The handoff request body could not be read.',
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
    validatingDesktopHandoffRequest: {
      always: [
        {
          guard: ({ context }) => {
            const body = context.desktopRequestBody;
            if (
              typeof body !== 'object' ||
              body === null ||
              Array.isArray(body)
            ) {
              return false;
            }
            const payload = body as Record<string, unknown>;
            return (
              payload.code_challenge_method === 'S256' &&
              typeof payload.code_challenge === 'string' &&
              base64Url256Pattern.test(payload.code_challenge) &&
              isAllowedDesktopRedirectUri(payload.redirect_uri)
            );
          },
          target: 'restoringDesktopSessionCookie',
          actions: assign({
            desktopHandoffRequest: ({ context }) => {
              const payload = context.desktopRequestBody as {
                code_challenge: string;
                redirect_uri: string;
              };
              return {
                codeChallenge: payload.code_challenge,
                redirectUri: payload.redirect_uri
              };
            }
          })
        },
        {
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'desktop.handoff.failed',
                  payload: {
                    error: {
                      code: 'invalid_desktop_handoff',
                      message:
                        'The handoff request must use S256 PKCE and an allowed redirect URI.',
                      retryable: false
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        }
      ]
    },
    restoringDesktopSessionCookie: {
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
                    type: 'desktop.handoff.failed',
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
                    type: 'desktop.handoff.failed',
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
            target: 'validatingDesktopSessionCookie',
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
                  type: 'desktop.handoff.failed',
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
    validatingDesktopSessionCookie: {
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
                  type: 'desktop.handoff.failed',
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
          target: 'readingDesktopSessionUser',
          actions: assign({
            sessionCookie: ({ context }) => context.cookieValue as SessionCookie
          })
        }
      ]
    },
    readingDesktopSessionUser: {
      invoke: {
        src: 'readSession',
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
        onDone: [
          {
            guard: ({ event }) =>
              event.output.ok && event.output.kind === 'session',
            target: 'creatingDesktopHandoff',
            actions: assign({
              desktopUser: ({ event }) =>
                event.output.ok && event.output.kind === 'session'
                  ? event.output.user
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
                      message: 'The session read returned an unexpected result.',
                      retryable: false
                    }
                  : event.output.error;
                return Response.json(
                  { type: 'desktop.handoff.failed', payload: { error } },
                  {
                    status: event.output.ok
                      ? 500
                      : event.output.error.retryable
                        ? 500
                        : 401,
                    headers: jsonHeaders
                  }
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
                  type: 'desktop.handoff.failed',
                  payload: {
                    error: {
                      code: 'session_read_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The session could not be read.',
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
    creatingDesktopHandoff: {
      invoke: {
        src: 'createDesktopHandoff',
        input: ({ context }) => {
          if (!context.desktopHandoffRequest || !context.sessionCookie) {
            throw new Error('A session and handoff request are required.');
          }
          return {
            environment: context.environment,
            userId: context.sessionCookie.userId,
            sessionId: context.sessionCookie.sessionId,
            codeChallenge: context.desktopHandoffRequest.codeChallenge,
            redirectUri: context.desktopHandoffRequest.redirectUri,
            currentTime: context.currentTime
          };
        },
        onDone: [
          {
            guard: ({ event }) =>
              event.output.result.ok &&
              event.output.result.kind === 'desktopHandoff',
            target: 'responding',
            actions: assign({
              response: ({ event }) => {
                const result = event.output.result;
                if (!result.ok || result.kind !== 'desktopHandoff') {
                  throw new Error('The desktop handoff result is invalid.');
                }
                return Response.json(
                  {
                    type: 'desktop.handoff.created',
                    payload: {
                      code: event.output.code,
                      expiresAt: result.expiresAt,
                      user: result.user
                    }
                  },
                  { headers: jsonHeaders }
                );
              }
            })
          },
          {
            target: 'responding',
            actions: assign({
              response: ({ event }) => {
                const result = event.output.result;
                const error = result.ok
                  ? {
                      code: 'unexpected_result',
                      message: 'The desktop handoff returned an unexpected result.',
                      retryable: false
                    }
                  : result.error;
                return Response.json(
                  { type: 'desktop.handoff.failed', payload: { error } },
                  {
                    status: result.ok
                      ? 500
                      : result.error.retryable
                        ? 500
                        : 400,
                    headers: jsonHeaders
                  }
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
                  type: 'desktop.handoff.failed',
                  payload: {
                    error: {
                      code: 'desktop_handoff_create_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The desktop handoff could not be created.',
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
    readingDesktopExchangeRequest: {
      invoke: {
        src: 'readDesktopRequest',
        input: ({ context }) => ({ request: context.request }),
        onDone: [
          {
            guard: ({ event }) => event.output.status === 'invalid',
            target: 'responding',
            actions: assign({
              response: () =>
                Response.json(
                  {
                    type: 'desktop.session.failed',
                    payload: {
                      error: {
                        code: 'invalid_desktop_exchange',
                        message: 'The session exchange request body could not be read.',
                        retryable: false
                      }
                    }
                  },
                  { status: 400, headers: jsonHeaders }
                )
            })
          },
          {
            target: 'validatingDesktopExchangeRequest',
            actions: assign({
              desktopRequestBody: ({ event }) =>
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
                  type: 'desktop.session.failed',
                  payload: {
                    error: {
                      code: 'invalid_desktop_exchange',
                      message: 'The session exchange request body could not be read.',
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
    validatingDesktopExchangeRequest: {
      always: [
        {
          guard: ({ context }) => {
            const body = context.desktopRequestBody;
            if (
              typeof body !== 'object' ||
              body === null ||
              Array.isArray(body)
            ) {
              return false;
            }
            const payload = body as Record<string, unknown>;
            if (typeof payload.code !== 'string') return false;
            const codeParts = payload.code.split('.');
            return (
              codeParts.length === 3 &&
              userIdentifierPattern.test(codeParts[0]) &&
              uuidPattern.test(codeParts[1]) &&
              base64Url256Pattern.test(codeParts[2]) &&
              typeof payload.code_verifier === 'string' &&
              pkceVerifierPattern.test(payload.code_verifier) &&
              isAllowedDesktopRedirectUri(payload.redirect_uri)
            );
          },
          target: 'exchangingDesktopSession',
          actions: assign({
            desktopExchangeRequest: ({ context }) => {
              const payload = context.desktopRequestBody as {
                code: string;
                code_verifier: string;
                redirect_uri: string;
              };
              return {
                code: payload.code,
                codeVerifier: payload.code_verifier,
                redirectUri: payload.redirect_uri,
                userId: payload.code.split('.')[0]
              };
            }
          })
        },
        {
          target: 'responding',
          actions: assign({
            response: () =>
              Response.json(
                {
                  type: 'desktop.session.failed',
                  payload: {
                    error: {
                      code: 'invalid_desktop_exchange',
                      message:
                        'The session exchange request is invalid or uses a disallowed redirect URI.',
                      retryable: false
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        }
      ]
    },
    exchangingDesktopSession: {
      invoke: {
        src: 'exchangeDesktopSession',
        input: ({ context }) => {
          if (!context.desktopExchangeRequest) {
            throw new Error('A desktop session exchange request is required.');
          }
          return {
            environment: context.environment,
            userId: context.desktopExchangeRequest.userId,
            code: context.desktopExchangeRequest.code,
            codeVerifier: context.desktopExchangeRequest.codeVerifier,
            redirectUri: context.desktopExchangeRequest.redirectUri,
            currentTime: context.currentTime
          };
        },
        onDone: [
          {
            guard: ({ event }) =>
              event.output.ok && event.output.kind === 'desktopSession',
            target: 'sealingDesktopSessionToken',
            actions: assign({
              desktopUser: ({ event }) =>
                event.output.ok && event.output.kind === 'desktopSession'
                  ? event.output.user
                  : null,
              sessionToSeal: ({ event }) =>
                event.output.ok && event.output.kind === 'desktopSession'
                  ? {
                      sessionId: event.output.sessionId,
                      userId: event.output.user.id,
                      expiresAt: event.output.expiresAt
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
                      message: 'The session exchange returned an unexpected result.',
                      retryable: false
                    }
                  : event.output.error;
                return Response.json(
                  { type: 'desktop.session.failed', payload: { error } },
                  {
                    status: event.output.ok
                      ? 500
                      : event.output.error.retryable
                        ? 500
                        : event.output.error.code === 'session_invalid'
                          ? 401
                          : 400,
                    headers: jsonHeaders
                  }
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
                  type: 'desktop.session.failed',
                  payload: {
                    error: {
                      code: 'desktop_session_exchange_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The desktop session could not be created.',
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
    sealingDesktopSessionToken: {
      invoke: {
        src: 'sealCookie',
        input: ({ context }) => {
          if (!context.sessionToSeal) {
            throw new Error('A desktop session is required.');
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
                  type: 'desktop.session.created',
                  payload: {
                    user: context.desktopUser,
                    token: event.output.value,
                    expiresAt: context.sessionToSeal?.expiresAt ?? 0
                  }
                },
                { headers: jsonHeaders }
              )
          })
        },
        onError: {
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'desktop.session.failed',
                  payload: {
                    error: {
                      code: 'desktop_session_token_failed',
                      message:
                        event.error instanceof Error
                          ? event.error.message
                          : 'The desktop session token could not be created.',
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
