import { createActor, fromPromise, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import {
  PasskeyApiError,
  type AuthenticationResponseJSON,
  type PasskeySession,
  type PublicKeyCredentialRequestOptionsJSON
} from './passkey.js';
import { passkeyLoginMachine } from './PasskeyLoginMachine.js';

const options: PublicKeyCredentialRequestOptionsJSON = {
  challenge: 'Y2hhbGxlbmdl',
  rpId: 'localhost',
  allowCredentials: [],
  userVerification: 'required'
};

const credential: AuthenticationResponseJSON = {
  id: 'credential-id',
  rawId: 'credential-id',
  response: {
    clientDataJSON: 'client-data',
    authenticatorData: 'authenticator-data',
    signature: 'signature'
  },
  clientExtensionResults: {},
  type: 'public-key'
};

const session: PasskeySession = {
  user: {
    id: 'user-id',
    name: 'ada@example.com',
    displayName: 'Ada Lovelace'
  }
};

type ActorOverrides = {
  optionsError?: unknown;
  assertionError?: unknown;
  verificationError?: unknown;
};

function startLoginActor(overrides: ActorOverrides = {}) {
  return createActor(
    passkeyLoginMachine.provide({
      actors: {
        requestLoginOptions: fromPromise(async () => {
          if (overrides.optionsError) throw overrides.optionsError;
          return options;
        }),
        getPasskeyAssertion: fromPromise(async () => {
          if (overrides.assertionError) throw overrides.assertionError;
          return credential;
        }),
        verifyLogin: fromPromise(async () => {
          if (overrides.verificationError) throw overrides.verificationError;
          return session;
        })
      }
    })
  ).start();
}

function signIn(actor: ReturnType<typeof startLoginActor>) {
  actor.send({ type: 'support.checked', supported: true });
  actor.send({ type: 'login.requested' });
}

describe('passkey login machine', () => {
  test('checks browser support before allowing sign-in', () => {
    const actor = startLoginActor();
    expect(actor.getSnapshot().value).toBe('checkingSupport');

    actor.send({ type: 'support.checked', supported: false });
    expect(actor.getSnapshot().value).toBe('unsupported');

    actor.send({ type: 'login.requested' });
    expect(actor.getSnapshot().value).toBe('unsupported');
    actor.stop();
  });

  test('runs options, authenticator, and verification in order', async () => {
    const actor = startLoginActor();
    signIn(actor);

    await waitFor(actor, (snapshot) => snapshot.matches('authenticated'));

    expect(actor.getSnapshot().context).toEqual({
      options,
      credential,
      session,
      errorMessage: null
    });
    actor.stop();
  });

  test('surfaces options endpoint failures and retries', async () => {
    const actor = startLoginActor({ optionsError: new Error('network unavailable') });
    signIn(actor);

    await waitFor(actor, (snapshot) => snapshot.matches('failed'));
    expect(actor.getSnapshot().context.errorMessage).toBe('network unavailable');

    actor.send({ type: 'login.requested' });
    expect(actor.getSnapshot().value).toBe('requestingOptions');
    await waitFor(actor, (snapshot) => snapshot.matches('failed'));
    actor.stop();
  });

  test('surfaces authenticator cancellation', async () => {
    const cancellation = new Error('The operation was not allowed.');
    cancellation.name = 'NotAllowedError';
    const actor = startLoginActor({ assertionError: cancellation });
    signIn(actor);

    await waitFor(actor, (snapshot) => snapshot.matches('failed'));
    expect(actor.getSnapshot().context.errorMessage).toBe(
      'The passkey request was cancelled or timed out. Try again when you are ready.'
    );
    actor.stop();
  });

  test('surfaces verification API status and body', async () => {
    const actor = startLoginActor({
      verificationError: new PasskeyApiError('verification', 401, '{"error":"unverified"}')
    });
    signIn(actor);

    await waitFor(actor, (snapshot) => snapshot.matches('failed'));
    expect(actor.getSnapshot().context.errorMessage).toBe(
      'Passkey verification request returned HTTP 401: {"error":"unverified"}'
    );
    actor.stop();
  });

  test('clears the session on sign out', async () => {
    const actor = startLoginActor();
    signIn(actor);
    await waitFor(actor, (snapshot) => snapshot.matches('authenticated'));

    actor.send({ type: 'session.cleared' });

    expect(actor.getSnapshot().value).toBe('idle');
    expect(actor.getSnapshot().context).toEqual({
      options: null,
      credential: null,
      session: null,
      errorMessage: null
    });
    actor.stop();
  });
});