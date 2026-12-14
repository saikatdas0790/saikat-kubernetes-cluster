import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON
} from '@simplewebauthn/server';
import { assign, fromPromise, setup } from 'xstate';
import type { LiveProvider } from './routes/user/_components/live/protocolMachine.js';
import {
  THINKING_PROVIDERS,
  VISION_PROVIDERS,
  type ThinkingProvider
} from './routes/user/_components/thinking/thinkingProviderMachine.js';
import type {
  DecisionJsonValue,
  DecisionQuestions
} from './routes/user/_components/thinking/decisionProviderMachine.js';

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
  | { type: 'session.read'; payload: Record<string, unknown> }
  | {
      type: 'account.profile.update';
      payload: { name: string; displayName: string };
    }
  | { type: 'account.delete'; payload: Record<string, never> }
  | {
      type: 'live.session.requested';
      payload: {
        sdpOffer?: string;
        excludedProviders?: LiveProvider[];
        context?: string;
        requiresVideo?: boolean;
      };
    }
  | {
      type: 'thinking.session.requested';
      payload: {
        excludedProviders?: ThinkingProvider[];
      };
    }
  | {
      type: 'vision.session.requested';
      payload: {
        excludedProviders?: ThinkingProvider[];
      };
    }
  | {
      type: 'decision.requested';
      payload: {
        state: DecisionJsonValue;
        questions: DecisionQuestions;
      };
    }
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

type JsonReadResult =
  | { status: 'valid'; value: unknown }
  | { status: 'invalid' };

type TransitionEnvelope = {
  type: unknown;
  payload: Record<string, unknown>;
};

type TransitionRequestContext = {
  request: Request;
  body: unknown;
  envelope: TransitionEnvelope | null;
  result: TransitionRequest | null;
};

type PairingTransitionRequestContext = {
  request: Request;
  body: unknown;
  envelope: TransitionEnvelope | null;
  result: PairingTransitionRequest | null;
};

const readRequestJson = fromPromise<
  JsonReadResult,
  { request: Request }
>(async ({ input }) => {
  try {
    return { status: 'valid', value: await input.request.json() };
  } catch {
    return { status: 'invalid' };
  }
});

export const transitionRequestMachine = setup({
  types: {
    context: {} as TransitionRequestContext,
    input: {} as { request: Request },
    output: {} as TransitionRequest | null
  },
  actors: {
    readRequestJson
  }
}).createMachine({
  id: 'transitionRequest',
  context: ({ input }) => ({
    request: input.request,
    body: null,
    envelope: null,
    result: null
  }),
  output: ({ context }) => context.result,
  initial: 'readingBody',
  states: {
    readingBody: {
      invoke: {
        src: 'readRequestJson',
        input: ({ context }) => ({ request: context.request }),
        onDone: [
          {
            guard: ({ event }) => event.output.status === 'valid',
            target: 'checkingEnvelope',
            actions: assign({
              body: ({ event }) =>
                event.output.status === 'valid' ? event.output.value : null
            })
          },
          { target: 'invalid' }
        ],
        onError: { target: 'invalid' }
      }
    },
    checkingEnvelope: {
      always: [
        {
          guard: ({ context }) => {
            if (
              typeof context.body !== 'object' ||
              context.body === null ||
              Array.isArray(context.body)
            ) {
              return false;
            }
            const candidate = context.body as { payload?: unknown };
            return (
              typeof candidate.payload === 'object' &&
              candidate.payload !== null
            );
          },
          target: 'routing',
          actions: assign({
            envelope: ({ context }) => {
              const candidate = context.body as {
                type?: unknown;
                payload: Record<string, unknown>;
              };
              return {
                type: candidate.type,
                payload: candidate.payload
              };
            }
          })
        },
        { target: 'invalid' }
      ]
    },
    routing: {
      always: [
        {
          guard: ({ context }) =>
            context.envelope?.type === 'registration.options.requested',
          target: 'validatingRegistrationOptions'
        },
        {
          guard: ({ context }) =>
            context.envelope?.type === 'registration.submitted',
          target: 'validatingRegistrationSubmission'
        },
        {
          guard: ({ context }) =>
            context.envelope?.type === 'login.options.requested',
          target: 'valid',
          actions: assign({
            result: () => ({ type: 'login.options.requested', payload: {} })
          })
        },
        {
          guard: ({ context }) =>
            context.envelope?.type === 'login.submitted',
          target: 'validatingLoginSubmission'
        },
        {
          guard: ({ context }) =>
            context.envelope?.type === 'live.session.requested',
          target: 'validatingLiveSession'
        },
        {
          guard: ({ context }) =>
            context.envelope?.type === 'thinking.session.requested',
          target: 'validatingThinkingSession'
        },
        {
          guard: ({ context }) =>
            context.envelope?.type === 'vision.session.requested',
          target: 'validatingVisionSession'
        },
        {
          guard: ({ context }) =>
            context.envelope?.type === 'decision.requested',
          target: 'validatingDecision'
        },
        {
          guard: ({ context }) => context.envelope?.type === 'session.read',
          target: 'valid',
          actions: assign({
            result: () => ({ type: 'session.read', payload: {} })
          })
        },
        {
          guard: ({ context }) =>
            context.envelope?.type === 'account.profile.update',
          target: 'validatingAccountProfileUpdate'
        },
        {
          guard: ({ context }) =>
            context.envelope?.type === 'account.delete',
          target: 'valid',
          actions: assign({
            result: () => ({ type: 'account.delete', payload: {} })
          })
        },
        {
          guard: ({ context }) => context.envelope?.type === 'session.ended',
          target: 'valid',
          actions: assign({
            result: () => ({ type: 'session.ended', payload: {} })
          })
        },
        {
          guard: ({ context }) => context.envelope?.type === 'pairing.started',
          target: 'valid',
          actions: assign({
            result: () => ({ type: 'pairing.started', payload: {} })
          })
        },
        {
          guard: ({ context }) =>
            context.envelope?.type === 'pairing.status.requested',
          target: 'validatingPairingStatus'
        },
        {
          guard: ({ context }) =>
            context.envelope?.type === 'pairing.cancelled',
          target: 'validatingPairingCancellation'
        },
        {
          guard: ({ context }) =>
            context.envelope?.type ===
            'pairing.registration.options.requested',
          target: 'validatingPairingRegistrationOptions'
        },
        {
          guard: ({ context }) =>
            context.envelope?.type === 'pairing.registration.submitted',
          target: 'validatingPairingRegistrationSubmission'
        },
        { target: 'invalid' }
      ]
    },
    validatingRegistrationOptions: {
      always: [
        {
          guard: ({ context }) => {
            const payload = context.envelope?.payload ?? {};
            const name = payload.name;
            const displayName = payload.displayName;
            return !(
              (typeof name === 'string' && name.trim().length > 200) ||
              (typeof displayName === 'string' &&
                displayName.trim().length > 200)
            );
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): TransitionRequest => {
              const payload = context.envelope?.payload ?? {};
              const name =
                typeof payload.name === 'string' &&
                payload.name.trim().length > 0
                  ? payload.name.trim()
                  : undefined;
              const displayName =
                typeof payload.displayName === 'string' &&
                payload.displayName.trim().length > 0
                  ? payload.displayName.trim()
                  : undefined;
              return {
                type: 'registration.options.requested',
                payload: { name, displayName }
              };
            }
          })
        },
        { target: 'invalid' }
      ]
    },
    validatingRegistrationSubmission: {
      always: [
        {
          guard: ({ context }) => {
            const credential = context.envelope?.payload.credential as
              | Partial<RegistrationResponseJSON>
              | undefined;
            return (
              credential !== undefined &&
              typeof credential.id === 'string' &&
              typeof credential.rawId === 'string' &&
              credential.type === 'public-key' &&
              typeof credential.response === 'object' &&
              credential.response !== null &&
              typeof credential.response.clientDataJSON === 'string' &&
              typeof credential.response.attestationObject === 'string'
            );
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): TransitionRequest => ({
              type: 'registration.submitted',
              payload: {
                credential: context.envelope?.payload
                  .credential as RegistrationResponseJSON
              }
            })
          })
        },
        { target: 'invalid' }
      ]
    },
    validatingLoginSubmission: {
      always: [
        {
          guard: ({ context }) => {
            const credential = context.envelope?.payload.credential as
              | Partial<AuthenticationResponseJSON>
              | undefined;
            return (
              credential !== undefined &&
              typeof credential.id === 'string' &&
              typeof credential.rawId === 'string' &&
              credential.type === 'public-key' &&
              typeof credential.response === 'object' &&
              credential.response !== null &&
              typeof credential.response.clientDataJSON === 'string' &&
              typeof credential.response.authenticatorData === 'string' &&
              typeof credential.response.signature === 'string'
            );
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): TransitionRequest => ({
              type: 'login.submitted',
              payload: {
                credential: context.envelope?.payload
                  .credential as AuthenticationResponseJSON
              }
            })
          })
        },
        { target: 'invalid' }
      ]
    },
    validatingVisionSession: {
      always: [
        {
          guard: ({ context }) => {
            const excludedProviders =
              context.envelope?.payload.excludedProviders;
            return !(
              excludedProviders !== undefined &&
              (!Array.isArray(excludedProviders) ||
                excludedProviders.some(
                  (provider) =>
                    typeof provider !== 'string' ||
                    !VISION_PROVIDERS.includes(
                      provider as ThinkingProvider
                    )
                ))
            );
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): TransitionRequest => {
              const excludedProviders =
                context.envelope?.payload.excludedProviders;
              return {
                type: 'vision.session.requested',
                payload: {
                  ...(Array.isArray(excludedProviders)
                    ? {
                        excludedProviders:
                          excludedProviders as ThinkingProvider[]
                      }
                    : {})
                }
              };
            }
          })
        },
        { target: 'invalid' }
      ]
    },
    validatingDecision: {
      always: [
        {
          guard: ({ context }) => {
            const payload = context.envelope?.payload ?? {};
            const state = payload.state;
            const questions = payload.questions;
            if (
              state === undefined ||
              typeof questions !== 'object' ||
              questions === null ||
              Array.isArray(questions)
            ) {
              return false;
            }
            const entries = Object.entries(questions);
            if (entries.length === 0 || entries.length > 32) {
              return false;
            }
            if (JSON.stringify(payload).length > 200_000) {
              return false;
            }
            return entries.every(([, question]) => {
              if (
                typeof question !== 'object' ||
                question === null ||
                Array.isArray(question)
              ) {
                return false;
              }
              const candidate = question as Record<string, unknown>;
              return (
                (candidate.type === 'noul' ||
                  candidate.type === 'choice' ||
                  candidate.type === 'score') &&
                typeof candidate.instructions === 'string'
              );
            });
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): TransitionRequest => {
              const payload = context.envelope?.payload ?? {};
              return {
                type: 'decision.requested',
                payload: {
                  state: payload.state as DecisionJsonValue,
                  questions: payload.questions as DecisionQuestions
                }
              };
            }
          })
        },
        { target: 'invalid' }
      ]
    },
    validatingAccountProfileUpdate: {
      always: [
        {
          guard: ({ context }) => {
            const payload = context.envelope?.payload ?? {};
            const name = payload.name;
            const displayName = payload.displayName;
            return (
              typeof name === 'string' &&
              name.trim().length > 0 &&
              name.trim().length <= 200 &&
              typeof displayName === 'string' &&
              displayName.trim().length > 0 &&
              displayName.trim().length <= 200 &&
              !/[\u0000-\u001f\u007f]/.test(name) &&
              !/[\u0000-\u001f\u007f]/.test(displayName)
            );
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): TransitionRequest => ({
              type: 'account.profile.update',
              payload: {
                name: (context.envelope?.payload.name as string).trim(),
                displayName: (
                  context.envelope?.payload.displayName as string
                ).trim()
              }
            })
          })
        },
        { target: 'invalid' }
      ]
    },
    validatingLiveSession: {
      always: [
        {
          guard: ({ context }) => {
            const payload = context.envelope?.payload ?? {};
            const sdpOffer = payload.sdpOffer;
            const excludedProviders = payload.excludedProviders;
            const conversationContext = payload.context;
            const requiresVideo = payload.requiresVideo;
            return !(
              (sdpOffer !== undefined && typeof sdpOffer !== 'string') ||
              (conversationContext !== undefined &&
                (typeof conversationContext !== 'string' ||
                  conversationContext.length > 12_000)) ||
              (requiresVideo !== undefined &&
                typeof requiresVideo !== 'boolean') ||
              (excludedProviders !== undefined &&
                (!Array.isArray(excludedProviders) ||
                  excludedProviders.some(
                    (provider) =>
                      provider !== 'vertex-gemini' &&
                      provider !== 'amazon-nova-sonic' &&
                      provider !== 'azure-gpt-live'
                  )))
            );
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): TransitionRequest => {
              const payload = context.envelope?.payload ?? {};
              const sdpOffer = payload.sdpOffer;
              const excludedProviders = payload.excludedProviders;
              const conversationContext = payload.context;
              const requiresVideo = payload.requiresVideo;
              return {
                type: 'live.session.requested',
                payload: {
                  ...(typeof sdpOffer === 'string' ? { sdpOffer } : {}),
                  ...(Array.isArray(excludedProviders)
                    ? {
                        excludedProviders:
                          excludedProviders as LiveProvider[]
                      }
                    : {}),
                  ...(typeof conversationContext === 'string'
                    ? { context: conversationContext }
                    : {}),
                  ...(typeof requiresVideo === 'boolean'
                    ? { requiresVideo }
                    : {})
                }
              };
            }
          })
        },
        { target: 'invalid' }
      ]
    },
    validatingThinkingSession: {
      always: [
        {
          guard: ({ context }) => {
            const excludedProviders =
              context.envelope?.payload.excludedProviders;
            return !(
              excludedProviders !== undefined &&
              (!Array.isArray(excludedProviders) ||
                excludedProviders.some(
                  (provider) =>
                    typeof provider !== 'string' ||
                    !THINKING_PROVIDERS.includes(provider as ThinkingProvider)
                ))
            );
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): TransitionRequest => {
              const excludedProviders =
                context.envelope?.payload.excludedProviders;
              return {
                type: 'thinking.session.requested',
                payload: {
                  ...(Array.isArray(excludedProviders)
                    ? {
                        excludedProviders:
                          excludedProviders as ThinkingProvider[]
                      }
                    : {})
                }
              };
            }
          })
        },
        { target: 'invalid' }
      ]
    },
    validatingPairingStatus: {
      always: [
        {
          guard: ({ context }) => {
            const pairingId = context.envelope?.payload.pairingId;
            return (
              typeof pairingId === 'string' &&
              pairingId.length > 0 &&
              pairingId.length <= 200
            );
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): TransitionRequest => ({
              type: 'pairing.status.requested',
              payload: {
                pairingId: context.envelope?.payload.pairingId as string
              }
            })
          })
        },
        { target: 'invalid' }
      ]
    },
    validatingPairingCancellation: {
      always: [
        {
          guard: ({ context }) => {
            const pairingId = context.envelope?.payload.pairingId;
            return (
              typeof pairingId === 'string' &&
              pairingId.length > 0 &&
              pairingId.length <= 200
            );
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): TransitionRequest => ({
              type: 'pairing.cancelled',
              payload: {
                pairingId: context.envelope?.payload.pairingId as string
              }
            })
          })
        },
        { target: 'invalid' }
      ]
    },
    validatingPairingRegistrationOptions: {
      always: [
        {
          guard: ({ context }) => {
            const payload = context.envelope?.payload ?? {};
            return (
              typeof payload.pairingId === 'string' &&
              typeof payload.claimId === 'string' &&
              typeof payload.claimSecret === 'string'
            );
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): TransitionRequest => ({
              type: 'pairing.registration.options.requested',
              payload: {
                pairingId: context.envelope?.payload.pairingId as string,
                claimId: context.envelope?.payload.claimId as string,
                claimSecret: context.envelope?.payload.claimSecret as string
              }
            })
          })
        },
        { target: 'invalid' }
      ]
    },
    validatingPairingRegistrationSubmission: {
      always: [
        {
          guard: ({ context }) => {
            const payload = context.envelope?.payload ?? {};
            const credential = payload.credential as
              | Partial<RegistrationResponseJSON>
              | undefined;
            return (
              credential !== undefined &&
              typeof credential.id === 'string' &&
              typeof credential.rawId === 'string' &&
              credential.type === 'public-key' &&
              typeof credential.response === 'object' &&
              credential.response !== null &&
              typeof credential.response.clientDataJSON === 'string' &&
              typeof credential.response.attestationObject === 'string' &&
              typeof payload.pairingId === 'string' &&
              typeof payload.claimId === 'string' &&
              typeof payload.claimSecret === 'string'
            );
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): TransitionRequest => ({
              type: 'pairing.registration.submitted',
              payload: {
                credential: context.envelope?.payload
                  .credential as RegistrationResponseJSON,
                pairingId: context.envelope?.payload.pairingId as string,
                claimId: context.envelope?.payload.claimId as string,
                claimSecret: context.envelope?.payload.claimSecret as string
              }
            })
          })
        },
        { target: 'invalid' }
      ]
    },
    valid: { type: 'final' },
    invalid: { type: 'final' }
  }
});

export const pairingTransitionRequestMachine = setup({
  types: {
    context: {} as PairingTransitionRequestContext,
    input: {} as { request: Request },
    output: {} as PairingTransitionRequest | null
  },
  actors: {
    readRequestJson
  }
}).createMachine({
  id: 'pairingTransitionRequest',
  context: ({ input }) => ({
    request: input.request,
    body: null,
    envelope: null,
    result: null
  }),
  output: ({ context }) => context.result,
  initial: 'readingBody',
  states: {
    readingBody: {
      invoke: {
        src: 'readRequestJson',
        input: ({ context }) => ({ request: context.request }),
        onDone: [
          {
            guard: ({ event }) => event.output.status === 'valid',
            target: 'checkingEnvelope',
            actions: assign({
              body: ({ event }) =>
                event.output.status === 'valid' ? event.output.value : null
            })
          },
          { target: 'invalid' }
        ],
        onError: { target: 'invalid' }
      }
    },
    checkingEnvelope: {
      always: [
        {
          guard: ({ context }) => {
            if (
              typeof context.body !== 'object' ||
              context.body === null ||
              Array.isArray(context.body)
            ) {
              return false;
            }
            const candidate = context.body as { payload?: unknown };
            return (
              typeof candidate.payload === 'object' &&
              candidate.payload !== null
            );
          },
          target: 'validatingClaim',
          actions: assign({
            envelope: ({ context }) => {
              const candidate = context.body as {
                type?: unknown;
                payload: Record<string, unknown>;
              };
              return {
                type: candidate.type,
                payload: candidate.payload
              };
            }
          })
        },
        { target: 'invalid' }
      ]
    },
    validatingClaim: {
      always: [
        {
          guard: ({ context }) => {
            if (context.envelope?.type !== 'pairing.claim') return false;
            const code = context.envelope.payload.code;
            return (
              typeof code === 'string' &&
              code.trim().length > 0 &&
              code.length <= 500
            );
          },
          target: 'valid',
          actions: assign({
            result: ({ context }): PairingTransitionRequest => ({
              type: 'pairing.claim',
              payload: {
                code: (context.envelope?.payload.code as string).trim()
              }
            })
          })
        },
        { target: 'invalid' }
      ]
    },
    valid: { type: 'final' },
    invalid: { type: 'final' }
  }
});