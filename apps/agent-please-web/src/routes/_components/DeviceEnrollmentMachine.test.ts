import { createActor, fromPromise, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import { deviceEnrollmentMachine } from './DeviceEnrollmentMachine.js';

const startedPairing = {
  code: 'alpha bravo delta echo fox golf hotel india',
  pairingId: 'pairing-id',
  expiresAt: 1_800_000_000_000,
  qrCodeDataUrl: 'data:image/png;base64,qr-code'
};

type ActorOverrides = {
  startError?: unknown;
  finalStatus?: string;
  statusError?: unknown;
  cancelError?: unknown;
};

function startEnrollmentActor(overrides: ActorOverrides = {}) {
  return createActor(
    deviceEnrollmentMachine.provide({
      actors: {
        startPairing: fromPromise(async () => {
          if (overrides.startError) throw overrides.startError;
          return startedPairing;
        }),
        waitForPairing: fromPromise(async ({ signal }) => {
          if (overrides.statusError) throw overrides.statusError;
          if (overrides.finalStatus === 'pending') {
            return new Promise<string>((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                reject(new DOMException('Stopped waiting.', 'AbortError'));
              });
            });
          }
          return overrides.finalStatus ?? 'consumed';
        }),
        cancelPairing: fromPromise(async () => {
          if (overrides.cancelError) throw overrides.cancelError;
        })
      }
    }),
    { input: { userId: 'user-id', origin: 'https://agentp.lease' } }
  ).start();
}

describe('device enrollment machine', () => {
  test('creates a pairing code and waits for the new device', async () => {
    const actor = startEnrollmentActor();
    actor.send({ type: 'pairing.requested' });
    await waitFor(actor, (snapshot) => snapshot.matches('consumed'));

    expect(actor.getSnapshot().context).toMatchObject({
      code: startedPairing.code,
      pairingId: startedPairing.pairingId,
      qrCodeDataUrl: startedPairing.qrCodeDataUrl,
      status: 'consumed'
    });
    actor.stop();
  });

  test('cancels an outstanding pairing', async () => {
    const actor = startEnrollmentActor({ finalStatus: 'pending' });
    actor.send({ type: 'pairing.requested' });
    await waitFor(actor, (snapshot) => snapshot.matches('showing'));

    actor.send({ type: 'pairing.cancelled' });
    await waitFor(actor, (snapshot) => snapshot.matches('cancelled'));
    actor.stop();
  });

  test('shows an expired code', async () => {
    const actor = startEnrollmentActor({ finalStatus: 'expired' });
    actor.send({ type: 'pairing.requested' });
    await waitFor(actor, (snapshot) => snapshot.matches('expired'));
    actor.stop();
  });

  test('surfaces pairing creation failures', async () => {
    const actor = startEnrollmentActor({
      startError: new Error('The session has expired.')
    });
    actor.send({ type: 'pairing.requested' });
    await waitFor(actor, (snapshot) => snapshot.matches('failed'));

    expect(actor.getSnapshot().context.errorMessage).toBe(
      'The session has expired.'
    );
    actor.stop();
  });
});