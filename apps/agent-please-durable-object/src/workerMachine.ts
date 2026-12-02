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
import type {
  LoginChallenge,
  PasskeyUser,
  RegistrationChallenge,
  SessionCookie,
  UserResult,
  WorkerEnvironment
} from './types.js';

const challengeLifetimeMilliseconds = 5 * 60 * 1000;
const sessionLifetimeMilliseconds = 30 * 24 * 60 * 60 * 1000;
const registrationCookieName = 'agent_please_registration';
const loginCookieName = 'agent_please_login';
const sessionCookieName = 'agent_please_session';
const registrationCookieContext = 'agent-please-registration-v1';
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
      payload: { name: string; displayName: string };
    }
  | {
      type: 'registration.submitted';
      payload: { credential: RegistrationResponseJSON };
    }
  | { type: 'login.options.requested'; payload: Record<string, unknown> }
  | { type: 'login.submitted'; payload: { credential: AuthenticationResponseJSON } }
  | { type: 'counter.read'; payload: Record<string, unknown> }
  | { type: 'counter.increment'; payload: Record<string, unknown> }
  | { type: 'session.ended'; payload: Record<string, unknown> };

type WorkerContext = {
  request: Request;
  environment: WorkerEnvironment;
  pathname: string;
  method: string;
  userId: string | null;
  cookieHeader: string | null;
  currentTime: number;
  transition: TransitionRequest | null;
  cookieValue: unknown;
  registrationOptions: PublicKeyCredentialCreationOptionsJSON | null;
  registrationChallenge: RegistrationChallenge | null;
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
  currentTime: number;
};

type IssueLoginOptionsInput = {
  environment: WorkerEnvironment;
  currentTime: number;
};

type VerifyRegistrationInput = {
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
};

type SessionInput = {
  environment: WorkerEnvironment;
  userId: string;
  sessionId: string;
};

function cookieIsSecure(environment: WorkerEnvironment): boolean {
  return new URL(environment.WEBAUTHN_ORIGIN).protocol === 'https:';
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
          if (
            typeof payload.name !== 'string' ||
            payload.name.trim().length === 0 ||
            payload.name.length > 200 ||
            typeof payload.displayName !== 'string' ||
            payload.displayName.trim().length === 0 ||
            payload.displayName.length > 200
          ) {
            return null;
          }
          return {
            type: 'registration.options.requested',
            payload: {
              name: payload.name.trim(),
              displayName: payload.displayName.trim()
            }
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

        if (
          candidate.type === 'counter.read' ||
          candidate.type === 'counter.increment' ||
          candidate.type === 'session.ended'
        ) {
          return { type: candidate.type, payload: {} };
        }

        return null;
      }
    ),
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
          expectedOrigin: input.environment.WEBAUTHN_ORIGIN,
          expectedRpId: input.environment.WEBAUTHN_RP_ID,
          credential: input.credential
        });
      }
    ),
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
        expectedOrigin: input.environment.WEBAUTHN_ORIGIN,
        expectedRpId: input.environment.WEBAUTHN_RP_ID,
        credential: input.credential
      });
    }),
    readCounter: fromPromise<UserResult, CounterInput>(async ({ input }) => {
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'counter.read',
        commandId: crypto.randomUUID(),
        userId: input.userId,
        sessionId: input.sessionId
      });
    }),
    incrementCounter: fromPromise<UserResult, CounterInput>(async ({ input }) => {
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'counter.increment',
        commandId: crypto.randomUUID(),
        userId: input.userId,
        sessionId: input.sessionId
      });
    }),
    revokeSession: fromPromise<UserResult, SessionInput>(async ({ input }) => {
      const user = input.environment.USER.getByName(input.userId);
      return user.transition({
        type: 'session.revoke',
        commandId: crypto.randomUUID(),
        userId: input.userId,
        sessionId: input.sessionId
      });
    })
  }
}).createMachine({
  id: 'worker',
  initial: 'routing',
  context: ({ input }) => {
    const pathname = new URL(input.request.url).pathname;
    const userTransition = /^\/user\/([^/]{1,200})\/transition$/.exec(pathname);
    return {
      request: input.request,
      environment: input.environment,
      pathname,
      method: input.request.method,
      userId: userTransition?.[1] ?? null,
      cookieHeader: input.request.headers.get('cookie'),
      currentTime: input.currentTime,
      transition: null,
      cookieValue: null,
      registrationOptions: null,
      registrationChallenge: null,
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
            (context.transition?.type === 'counter.read' ||
              context.transition?.type === 'counter.increment' ||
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
            name: context.transition.payload.name,
            displayName: context.transition.payload.displayName,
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
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ context, event }) => {
              const result = event.output;
              if (result.ok && result.kind === 'registration') {
                const secureAttribute = cookieIsSecure(context.environment)
                  ? '; Secure'
                  : '';
                return Response.json(
                  {
                    type: 'registration.completed',
                    payload: { user: result.user }
                  },
                  {
                    headers: {
                      ...jsonHeaders,
                      'Set-Cookie': `${registrationCookieName}=; Path=/; HttpOnly${secureAttribute}; SameSite=Lax; Max-Age=0`
                    }
                  }
                );
              }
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
          guard: ({ context }) => context.transition?.type === 'session.ended',
          target: 'revokingSession'
        }
      ]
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
            sessionId: context.sessionCookie.sessionId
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
                    payload: { user: result.user, counter: result.counter }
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
              if (result.ok && result.kind === 'counter') {
                return Response.json(
                  {
                    type: 'counter.incremented',
                    payload: { user: result.user, counter: result.counter }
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
