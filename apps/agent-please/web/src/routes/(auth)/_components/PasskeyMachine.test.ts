import { createActor, fromCallback, fromPromise, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON
} from '#lib/authTypes.js';
import { passkeyMachine } from './PasskeyMachine.js';
import {
  qrScannerMachine,
  type QrScannerActorEvent
} from './QrScannerMachine.js';

const loginOptions: PublicKeyCredentialRequestOptionsJSON = {
  challenge: 'Y2hhbGxlbmdl',
  rpId: 'localhost',
  allowCredentials: [],
  userVerification: 'required'
};

const registrationOptions: PublicKeyCredentialCreationOptionsJSON = {
  challenge: 'Y2hhbGxlbmdl',
  rp: { id: 'localhost', name: 'Agent Please' },
  user: {
    id: 'user-id',
    name: 'user-user-id',
    displayName: 'Agent Please user'
  },
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }]
};

const assertion: AuthenticationResponseJSON = {
  id: 'credential-id',
  rawId: 'credential-id',
  response: {
    clientDataJSON: 'client-data',
    authenticatorData: 'authenticator-data',
    signature: 'signature',
    userHandle: 'user-handle'
  },
  clientExtensionResults: {},
  type: 'public-key'
};

const registrationCredential: RegistrationResponseJSON = {
  id: 'credential-id',
  rawId: 'credential-id',
  response: {
    clientDataJSON: 'client-data',
    attestationObject: 'attestation-object'
  },
  clientExtensionResults: {},
  type: 'public-key'
};

const user = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'user-00000000-0000-4000-8000-000000000001',
  displayName: 'Agent Please user'
};

const pairing = {
  userId: user.id,
  pairingId: 'pairing-id',
  claimId: 'claim-id',
  claimSecret: 'claim-secret',
  expiresAt: 1_800_000_000_000
};

type ActorOverrides = {
  supported?: boolean;
  loginOptionsError?: unknown;
  assertionError?: unknown;
  verificationError?: unknown;
  registrationOptionsError?: unknown;
  registrationError?: unknown;
  claimError?: unknown;
  enrollmentOptionsError?: unknown;
  enrollmentError?: unknown;
  scannerEventSequences?: QrScannerActorEvent[][];
};

function startPasskeyActor(overrides: ActorOverrides = {}) {
  let scannerAttempt = 0;
  const scannerEventSequences = overrides.scannerEventSequences ?? [
    [
      { type: 'scanner.started' },
      { type: 'scanner.codeDetected', code: 'alpha bravo delta echo' }
    ]
  ];

  return createActor(
    passkeyMachine.provide({
      actors: {
        checkSupport: fromPromise(async () => overrides.supported ?? true),
        requestLoginOptions: fromPromise(async () => {
          if (overrides.loginOptionsError) throw overrides.loginOptionsError;
          return loginOptions;
        }),
        getPasskeyAssertion: fromPromise(async () => {
          if (overrides.assertionError) throw overrides.assertionError;
          return assertion;
        }),
        verifyLogin: fromPromise(async () => {
          if (overrides.verificationError) throw overrides.verificationError;
          return user;
        }),
        requestRegistrationOptions: fromPromise(async () => {
          if (overrides.registrationOptionsError) {
            throw overrides.registrationOptionsError;
          }
          return registrationOptions;
        }),
        createPasskey: fromPromise(async () => {
          if (overrides.registrationError) throw overrides.registrationError;
          return registrationCredential;
        }),
        submitRegistration: fromPromise(async () => {
          if (overrides.registrationError) throw overrides.registrationError;
          return user;
        }),
        claimPairing: fromPromise(async () => {
          if (overrides.claimError) throw overrides.claimError;
          return pairing;
        }),
        requestEnrollmentOptions: fromPromise(async () => {
          if (overrides.enrollmentOptionsError) {
            throw overrides.enrollmentOptionsError;
          }
          return registrationOptions;
        }),
        submitEnrollment: fromPromise(async () => {
          if (overrides.enrollmentError) throw overrides.enrollmentError;
          return user;
        }),
        qrScanner: qrScannerMachine.provide({
          actors: {
            observeScanner: fromCallback(({ sendBack }) => {
              const events =
                scannerEventSequences[
                  Math.min(scannerAttempt, scannerEventSequences.length - 1)
                ];
              scannerAttempt += 1;
              for (const event of events) {
                sendBack(event);
              }
              return () => {};
            })
          }
        })
      }
    }),
    { input: {} }
  ).start();
}

function cancelledPrompt() {
  const error = new Error('The passkey request was cancelled.');
  error.name = 'PasskeyPromptCancelled';
  return error;
}

describe('passkey machine', () => {
  test('checks support before allowing authentication', async () => {
    const actor = startPasskeyActor({ supported: false });
    await waitFor(actor, (snapshot) => snapshot.matches('unsupported'));
    actor.send({ type: 'continue.requested' });
    expect(actor.getSnapshot().value).toBe('unsupported');
    actor.stop();
  });

  test('authenticates with a discoverable passkey', async () => {
    const actor = startPasskeyActor();
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.send({ type: 'continue.requested' });
    await waitFor(actor, (snapshot) => snapshot.matches('authenticated'));

    expect(actor.getSnapshot().context.user).toEqual(user);
    actor.stop();
  });

  test('marks in-flight authentication states as busy', async () => {
    const actor = startPasskeyActor();
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    expect(actor.getSnapshot().hasTag('busy')).toBe(false);

    actor.send({ type: 'continue.requested' });
    expect(actor.getSnapshot().hasTag('busy')).toBe(true);

    await waitFor(actor, (snapshot) => snapshot.matches('authenticated'));
    expect(actor.getSnapshot().hasTag('busy')).toBe(false);
    actor.stop();
  });

  test('marks device linking request states as busy', async () => {
    const actor = startPasskeyActor();
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.send({ type: 'link.requested' });
    await waitFor(actor, (snapshot) =>
      snapshot.matches({ linkingDevice: 'enteringCode' })
    );
    expect(actor.getSnapshot().hasTag('busy')).toBe(false);

    actor.send({ type: 'code.changed', code: 'alpha bravo' });
    actor.send({ type: 'code.submitted' });
    expect(actor.getSnapshot().hasTag('busy')).toBe(true);

    await waitFor(actor, (snapshot) => snapshot.matches('authenticated'));
    expect(actor.getSnapshot().hasTag('busy')).toBe(false);
    actor.stop();
  });

  test('offers account creation and device linking when no passkey is used', async () => {
    const actor = startPasskeyActor({ assertionError: cancelledPrompt() });
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.send({ type: 'continue.requested' });
    await waitFor(actor, (snapshot) => snapshot.matches('choosingPath'));

    expect(actor.getSnapshot().context.errorMessage).toBeNull();
    actor.stop();
  });

  test('creates an account directly from the initial choices', async () => {
    const actor = startPasskeyActor();
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));

    actor.send({ type: 'create.requested' });
    await waitFor(actor, (snapshot) => snapshot.matches('authenticated'));

    expect(actor.getSnapshot().context.user).toEqual(user);
    expect(actor.getSnapshot().context.userId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
    actor.stop();
  });

  test('creates an account without profile prompts and authenticates', async () => {
    const actor = startPasskeyActor({ assertionError: cancelledPrompt() });
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.send({ type: 'continue.requested' });
    await waitFor(actor, (snapshot) => snapshot.matches('choosingPath'));

    actor.send({ type: 'create.requested' });
    await waitFor(actor, (snapshot) => snapshot.matches('authenticated'));

    expect(actor.getSnapshot().context.user).toEqual(user);
    expect(actor.getSnapshot().context.userId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
    actor.stop();
  });

  test('links a device with a pairing code and authenticates', async () => {
    const actor = startPasskeyActor();
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.send({ type: 'link.requested' });
    actor.send({ type: 'code.changed', code: 'alpha bravo delta echo' });
    actor.send({ type: 'code.submitted' });

    await waitFor(actor, (snapshot) => snapshot.matches('authenticated'));

    expect(actor.getSnapshot().context.pairing).toEqual(pairing);
    expect(actor.getSnapshot().context.user).toEqual(user);
    actor.stop();
  });

  test('links a device from a scanned QR code', async () => {
    const actor = startPasskeyActor();
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.send({ type: 'link.requested' });
    await waitFor(actor, (snapshot) =>
      snapshot.matches({ linkingDevice: 'enteringCode' })
    );
    actor.send({ type: 'scan.requested' });
    await waitFor(actor, (snapshot) =>
      snapshot.matches({ linkingDevice: 'scanning' })
    );
    actor.send({
      type: 'scanner.ready',
      videoElement: {} as HTMLVideoElement
    });

    await waitFor(actor, (snapshot) => snapshot.matches('authenticated'));

    expect(actor.getSnapshot().context.code).toBe('alpha bravo delta echo');
    expect(actor.getSnapshot().context.pairing).toEqual(pairing);
    actor.stop();
  });

  test('tracks the camera scanner state from the child machine', async () => {
    const actor = startPasskeyActor({
      scannerEventSequences: [[{ type: 'scanner.started' }]]
    });
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.send({ type: 'link.requested' });
    await waitFor(actor, (snapshot) =>
      snapshot.matches({ linkingDevice: 'enteringCode' })
    );
    actor.send({ type: 'scan.requested' });
    await waitFor(actor, (snapshot) =>
      snapshot.matches({ linkingDevice: 'scanning' })
    );
    actor.send({
      type: 'scanner.ready',
      videoElement: {} as HTMLVideoElement
    });

    await waitFor(
      actor,
      (snapshot) => snapshot.context.scannerState === 'scanning'
    );
    expect(
      actor.getSnapshot().matches({ linkingDevice: 'readingQrCode' })
    ).toBe(true);
    actor.stop();
  });

  test('retries a failed camera start before scanning', async () => {
    const actor = startPasskeyActor({
      scannerEventSequences: [
        [
          {
            type: 'scanner.failed',
            errorMessage: 'Camera access was denied.'
          }
        ],
        [
          { type: 'scanner.started' },
          { type: 'scanner.codeDetected', code: 'alpha bravo delta echo' }
        ]
      ]
    });
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.send({ type: 'link.requested' });
    await waitFor(actor, (snapshot) =>
      snapshot.matches({ linkingDevice: 'enteringCode' })
    );
    actor.send({ type: 'scan.requested' });
    await waitFor(actor, (snapshot) =>
      snapshot.matches({ linkingDevice: 'scanning' })
    );
    actor.send({
      type: 'scanner.ready',
      videoElement: {} as HTMLVideoElement
    });
    await waitFor(actor, (snapshot) =>
      snapshot.matches({ linkingDevice: 'scannerFailed' })
    );

    expect(actor.getSnapshot().context.errorMessage).toBe(
      'Camera access was denied.'
    );

    actor.send({ type: 'scan.retry' });
    await waitFor(actor, (snapshot) =>
      snapshot.matches({ linkingDevice: 'scanning' })
    );
    actor.send({
      type: 'scanner.ready',
      videoElement: {} as HTMLVideoElement
    });

    await waitFor(actor, (snapshot) => snapshot.matches('authenticated'));
    actor.stop();
  });

  test('surfaces login failures and retries', async () => {
    const actor = startPasskeyActor({
      verificationError: new Error('Passkey verification failed.')
    });
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.send({ type: 'continue.requested' });
    await waitFor(actor, (snapshot) => snapshot.matches('failed'));

    expect(actor.getSnapshot().context.errorMessage).toBe(
      'Passkey verification failed.'
    );
    actor.send({ type: 'retry.requested' });
    expect(actor.getSnapshot().value).toBe('idle');
    actor.stop();
  });

  test('surfaces pairing failures', async () => {
    const actor = startPasskeyActor({
      claimError: new Error('This pairing code has expired.')
    });
    await waitFor(actor, (snapshot) => snapshot.matches('idle'));
    actor.send({ type: 'link.requested' });
    actor.send({ type: 'code.changed', code: 'alpha bravo' });
    actor.send({ type: 'code.submitted' });
    await waitFor(actor, (snapshot) => snapshot.matches('failed'));

    expect(actor.getSnapshot().context.errorMessage).toBe(
      'This pairing code has expired.'
    );
    actor.stop();
  });

  test('remembers a link request received while checking support', async () => {
    const actor = startPasskeyActor();
    actor.send({ type: 'link.requested', code: 'alpha bravo delta echo' });

    await waitFor(actor, (snapshot) => snapshot.matches('authenticated'));

    expect(actor.getSnapshot().context.pairing).toEqual(pairing);
    actor.stop();
  });
});