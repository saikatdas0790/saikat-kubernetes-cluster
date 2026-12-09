import { assign, fromPromise, setup } from 'xstate';
import type { PasskeyUser } from '#lib/authTypes.js';

export type DesktopHandoffQuery = {
  state: string | null;
  codeChallenge: string | null;
  codeChallengeMethod: string | null;
  redirectUri: string | null;
};

export type DesktopHandoffInput = DesktopHandoffQuery & {
  fetch: typeof fetch;
};

export type DesktopHandoffContext = {
  query: DesktopHandoffQuery;
  fetch: typeof fetch;
  user: PasskeyUser | null;
  code: string | null;
  expiresAt: number | null;
  callbackUrl: string | null;
  errorMessage: string | null;
};

export type DesktopHandoffEvent =
  | { type: 'handoff.started' }
  | { type: 'authentication.completed' }
  | { type: 'return.requested' };

type DesktopHandoffResult =
  | { kind: 'unauthenticated' }
  | {
      kind: 'created';
      code: string;
      expiresAt: number;
      user: PasskeyUser;
    };

type HandoffResponseBody = {
  type?: string;
  payload?: {
    code?: unknown;
    expiresAt?: unknown;
    user?: {
      id?: unknown;
      name?: unknown;
      displayName?: unknown;
    };
    error?: {
      message?: unknown;
    };
  };
  error?: {
    message?: unknown;
  };
};

export function isAllowedDesktopRedirectUri(
  redirectUri: string | null
): boolean {
  if (redirectUri === 'agentplease://auth/callback') return true;
  if (redirectUri === null) return false;

  const match =
    /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/callback$/.exec(redirectUri) ??
    /^http:\/\/\[::1\]:([1-9]\d{3,4})\/callback$/.exec(redirectUri);
  if (!match) return false;

  const port = Number(match[1]);
  return port >= 1024 && port <= 65_535;
}

function validationError(query: DesktopHandoffQuery): string | null {
  if (!query.state) {
    return 'The desktop sign-in request is missing its state value.';
  }
  if (!query.codeChallenge) {
    return 'The desktop sign-in request is missing its PKCE code challenge.';
  }
  if (query.codeChallengeMethod !== 'S256') {
    return 'The desktop sign-in request must use the S256 code challenge method.';
  }
  if (!isAllowedDesktopRedirectUri(query.redirectUri)) {
    return 'The desktop sign-in redirect URI is not allowed.';
  }
  return null;
}

function responseErrorMessage(
  body: HandoffResponseBody | null,
  status: number
): string {
  const payloadMessage = body?.payload?.error?.message;
  if (typeof payloadMessage === 'string') return payloadMessage;

  const errorMessage = body?.error?.message;
  if (typeof errorMessage === 'string') return errorMessage;

  return `The desktop handoff request returned HTTP ${status}.`;
}

export const desktopHandoffMachine = setup({
  types: {
    context: {} as DesktopHandoffContext,
    events: {} as DesktopHandoffEvent,
    input: {} as DesktopHandoffInput
  },
  guards: {
    hasValidInput: ({ context }) => validationError(context.query) === null
  },
  actors: {
    createHandoff: fromPromise<
      DesktopHandoffResult,
      { query: DesktopHandoffQuery; fetch: typeof fetch }
    >(async ({ input }) => {
      const response = await input.fetch('/desktop/handoff', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          code_challenge: input.query.codeChallenge,
          code_challenge_method: 'S256',
          redirect_uri: input.query.redirectUri
        }),
        signal: AbortSignal.timeout(15_000)
      });

      if (response.status === 401) {
        return { kind: 'unauthenticated' };
      }

      const body = (await response.json().catch(() => null)) as
        | HandoffResponseBody
        | null;
      if (!response.ok) {
        throw new Error(responseErrorMessage(body, response.status));
      }

      const payload = body?.payload;
      const user = payload?.user;
      if (
        body?.type !== 'desktop.handoff.created' ||
        !payload ||
        typeof payload.code !== 'string' ||
        typeof payload.expiresAt !== 'number' ||
        !user ||
        typeof user.id !== 'string' ||
        typeof user.name !== 'string' ||
        typeof user.displayName !== 'string'
      ) {
        throw new Error('The desktop handoff response was invalid.');
      }

      return {
        kind: 'created',
        code: payload.code,
        expiresAt: payload.expiresAt,
        user: {
          id: user.id,
          name: user.name,
          displayName: user.displayName
        }
      };
    })
  }
}).createMachine({
  id: 'desktopHandoff',
  initial: 'validatingInput',
  context: ({ input }) => ({
    query: {
      state: input.state,
      codeChallenge: input.codeChallenge,
      codeChallengeMethod: input.codeChallengeMethod,
      redirectUri: input.redirectUri
    },
    fetch: input.fetch,
    user: null,
    code: null,
    expiresAt: null,
    callbackUrl: null,
    errorMessage: null
  }),
  states: {
    validatingInput: {
      on: {
        'handoff.started': [
          {
            guard: 'hasValidInput',
            target: 'creatingHandoff',
            actions: assign({ errorMessage: () => null })
          },
          {
            target: 'failed',
            actions: assign({
              errorMessage: ({ context }) =>
                validationError(context.query) ??
                'The desktop sign-in request is invalid.'
            })
          }
        ]
      }
    },
    creatingHandoff: {
      tags: ['busy'],
      invoke: {
        src: 'createHandoff',
        input: ({ context }) => ({
          query: context.query,
          fetch: context.fetch
        }),
        onDone: [
          {
            guard: ({ event }) => event.output.kind === 'unauthenticated',
            target: 'awaitingAuthentication',
            actions: assign({ errorMessage: () => null })
          },
          {
            guard: ({ event }) => event.output.kind === 'created',
            target: 'readyToReturn',
            actions: assign({
              user: ({ event }) =>
                event.output.kind === 'created' ? event.output.user : null,
              code: ({ event }) =>
                event.output.kind === 'created' ? event.output.code : null,
              expiresAt: ({ event }) =>
                event.output.kind === 'created' ? event.output.expiresAt : null,
              errorMessage: () => null
            })
          }
        ],
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The desktop handoff could not be created.'
          })
        }
      }
    },
    awaitingAuthentication: {
      on: {
        'authentication.completed': { target: 'creatingHandoff' }
      }
    },
    readyToReturn: {
      on: {
        'return.requested': {
          target: 'redirecting',
          actions: assign({
            callbackUrl: ({ context }) => {
              if (
                context.code === null ||
                context.query.state === null ||
                context.query.redirectUri === null
              ) {
                return null;
              }
              const callbackUrl = new URL(context.query.redirectUri);
              callbackUrl.searchParams.set('code', context.code);
              callbackUrl.searchParams.set('state', context.query.state);
              return callbackUrl.toString();
            }
          })
        }
      }
    },
    redirecting: {},
    failed: {}
  }
});