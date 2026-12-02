import {
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  type RegistrationResponseJSON
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { assign, fromPromise, setup } from 'xstate';
import type {
  RegistrationChallenge,
  RegistrationResult,
  WorkerEnvironment
} from './types.js';

const challengeLifetimeMilliseconds = 5 * 60 * 1000;
const cookieName = 'agent_please_registration';
const cookieContext = new TextEncoder().encode('agent-please-registration-v1');
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const jsonHeaders = {
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8'
};

export type TransitionRequest =
  | {
      type: 'registration.options.requested';
      payload: { name: string; displayName: string };
    }
  | {
      type: 'registration.submitted';
      payload: { credential: RegistrationResponseJSON };
    };

type WorkerContext = {
  request: Request;
  environment: WorkerEnvironment;
  pathname: string;
  method: string;
  userId: string | null;
  cookieHeader: string | null;
  currentTime: number;
  transition: TransitionRequest | null;
  challenge: RegistrationChallenge | null;
  response: Response | null;
};

type WorkerEvent = { type: 'worker.started' };

type ReadTransitionInput = {
  request: Request;
};

type IssueOptionsInput = {
  environment: WorkerEnvironment;
  userId: string;
  name: string;
  displayName: string;
  currentTime: number;
};

type RestoreChallengeInput = {
  environment: WorkerEnvironment;
  expectedUserId: string;
  cookieHeader: string | null;
};

type VerifyRegistrationInput = {
  environment: WorkerEnvironment;
  userId: string;
  challenge: RegistrationChallenge;
  credential: RegistrationResponseJSON;
};

type RestoreChallengeResult =
  | { status: 'missing' }
  | { status: 'invalid' }
  | { status: 'valid'; challenge: RegistrationChallenge };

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
        if (candidate.type === 'registration.options.requested') {
          if (
            typeof candidate.payload !== 'object' ||
            candidate.payload === null ||
            Array.isArray(candidate.payload)
          ) {
            return null;
          }
          const payload = candidate.payload as Record<string, unknown>;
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
          if (
            typeof candidate.payload !== 'object' ||
            candidate.payload === null ||
            Array.isArray(candidate.payload)
          ) {
            return null;
          }
          const payload = candidate.payload as Record<string, unknown>;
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
        return null;
      }
    ),
    issueOptions: fromPromise<
      {
        options: PublicKeyCredentialCreationOptionsJSON;
        cookie: string;
      },
      IssueOptionsInput
    >(async ({ input }) => {
      const userId = input.userId;
      const userIdBytes = textEncoder.encode(userId);
      const options = await generateRegistrationOptions({
        rpName: input.environment.WEBAUTHN_RP_NAME,
        rpID: input.environment.WEBAUTHN_RP_ID,
        userName: input.name,
        userDisplayName: input.displayName,
        userID: userIdBytes,
        attestationType: 'none',
        authenticatorSelection: {
          residentKey: 'required',
          userVerification: 'required'
        },
        timeout: 60_000
      });
      const challenge: RegistrationChallenge = {
        ceremonyId: crypto.randomUUID(),
        userId,
        userName: input.name,
        displayName: input.displayName,
        challenge: options.challenge,
        expiresAt: input.currentTime + challengeLifetimeMilliseconds
      };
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
          additionalData: cookieContext
        },
        encryptionKey,
        textEncoder.encode(JSON.stringify(challenge))
      );
      const sealedChallenge = `${isoBase64URL.fromBuffer(initializationVector)}.${isoBase64URL.fromBuffer(new Uint8Array(ciphertext))}`;
      const secureAttribute =
        new URL(input.environment.WEBAUTHN_ORIGIN).protocol === 'https:' ? '; Secure' : '';
      return {
        options,
        cookie: `${cookieName}=${sealedChallenge}; Path=/; HttpOnly${secureAttribute}; SameSite=Lax; Max-Age=300`
      };
    }),
    restoreChallenge: fromPromise<RestoreChallengeResult, RestoreChallengeInput>(
      async ({ input }) => {
        let sealedChallenge: string | null = null;
        for (const part of input.cookieHeader?.split(';') ?? []) {
          const separatorIndex = part.indexOf('=');
          if (separatorIndex < 0) continue;
          if (part.slice(0, separatorIndex).trim() !== cookieName) continue;
          sealedChallenge = part.slice(separatorIndex + 1).trim();
          break;
        }
        if (!sealedChallenge) return { status: 'missing' };

        try {
          const parts = sealedChallenge.split('.');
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
              additionalData: cookieContext
            },
            decryptionKey,
            isoBase64URL.toBuffer(parts[1])
          );
          const value: unknown = JSON.parse(textDecoder.decode(plaintext));
          if (typeof value !== 'object' || value === null || Array.isArray(value)) {
            return { status: 'invalid' };
          }
          const candidate = value as Record<string, unknown>;
          if (
            typeof candidate.ceremonyId !== 'string' ||
            typeof candidate.userId !== 'string' ||
            typeof candidate.userName !== 'string' ||
            typeof candidate.displayName !== 'string' ||
            typeof candidate.challenge !== 'string' ||
            typeof candidate.expiresAt !== 'number' ||
            candidate.userId !== input.expectedUserId
          ) {
            return { status: 'invalid' };
          }
          return {
            status: 'valid',
            challenge: {
              ceremonyId: candidate.ceremonyId,
              userId: candidate.userId,
              userName: candidate.userName,
              displayName: candidate.displayName,
              challenge: candidate.challenge,
              expiresAt: candidate.expiresAt
            }
          };
        } catch {
          return { status: 'invalid' };
        }
      }
    ),
    verifyRegistration: fromPromise<RegistrationResult, VerifyRegistrationInput>(
      async ({ input }) => {
        const user = input.environment.USER.getByName(input.userId);
        return user.transition({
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
    )
  }
}).createMachine({
  id: 'worker',
  initial: 'routing',
  context: ({ input }) => {
    const pathname = new URL(input.request.url).pathname;
    const userTransition =
      /^\/user\/([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/transition$/i.exec(
        pathname
      );
    return {
      request: input.request,
      environment: input.environment,
      pathname,
      method: input.request.method,
      userId: userTransition?.[1] ?? null,
      cookieHeader: input.request.headers.get('cookie'),
      currentTime: input.currentTime,
      transition: null,
      challenge: null,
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
            context.transition?.type === 'registration.options.requested',
          target: 'issuingOptions'
        },
        {
          guard: ({ context }) => context.transition?.type === 'registration.submitted',
          target: 'restoringChallenge'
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
                      message: 'The transition cannot be dispatched.'
                    }
                  }
                },
                { status: 400, headers: jsonHeaders }
              )
          })
        }
      ]
    },
    issuingOptions: {
      invoke: {
        src: 'issueOptions',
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
          target: 'responding',
          actions: assign({
            response: ({ event }) =>
              Response.json(
                {
                  type: 'registration.options.issued',
                  payload: { options: event.output.options }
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
    restoringChallenge: {
      invoke: {
        src: 'restoreChallenge',
        input: ({ context }) => ({
          environment: context.environment,
          expectedUserId: context.userId ?? '',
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
            guard: ({ context, event }) =>
              event.output.status === 'valid' &&
              event.output.challenge.expiresAt <= context.currentTime,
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
              challenge: ({ event }) =>
                event.output.status === 'valid' ? event.output.challenge : null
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
    verifyingRegistration: {
      invoke: {
        src: 'verifyRegistration',
        input: ({ context }) => {
          if (
            !context.challenge ||
            context.transition?.type !== 'registration.submitted' ||
            context.userId === null
          ) {
            throw new Error('A user id, registration challenge, and credential are required.');
          }
          return {
            environment: context.environment,
            userId: context.userId,
            challenge: context.challenge,
            credential: context.transition.payload.credential
          };
        },
        onDone: {
          target: 'responding',
          actions: assign({
            response: ({ context, event }) => {
              const result = event.output;
              if (result.ok) {
                const secureAttribute =
                  new URL(context.environment.WEBAUTHN_ORIGIN).protocol === 'https:'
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
                      'Set-Cookie': `${cookieName}=; Path=/; HttpOnly${secureAttribute}; SameSite=Lax; Max-Age=0`
                    }
                  }
                );
              }
              const status =
                result.error.code === 'user_already_exists'
                  ? 409
                  : result.error.retryable
                    ? 500
                    : 400;
              return Response.json(
                {
                  type: 'registration.failed',
                  payload: { error: result.error }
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
    responding: {
      type: 'final'
    }
  }
});
