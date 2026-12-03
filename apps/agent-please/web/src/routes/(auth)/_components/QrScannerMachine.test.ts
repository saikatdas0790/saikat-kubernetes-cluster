import { createActor, fromCallback, waitFor } from 'xstate';
import { describe, expect, test, vi } from 'vitest';
import {
  qrScannerMachine,
  type QrScannerActorEvent
} from './QrScannerMachine.js';

function fakeVideoElement() {
  return {} as HTMLVideoElement;
}

function startScannerActor(events: QrScannerActorEvent[]) {
  return createActor(
    qrScannerMachine.provide({
      actors: {
        observeScanner: fromCallback(({ sendBack }) => {
          for (const event of events) {
            sendBack(event);
          }
          return () => {};
        })
      }
    }),
    { input: { videoElement: fakeVideoElement() } }
  ).start();
}

describe('qr scanner machine', () => {
  test('moves from permission to scanning and returns a detected code', async () => {
    let sendScannerEvent: ((event: QrScannerActorEvent) => void) | undefined;
    const actor = createActor(
      qrScannerMachine.provide({
        actors: {
          observeScanner: fromCallback(({ sendBack }) => {
            sendScannerEvent = sendBack;
            return () => {};
          })
        }
      }),
      { input: { videoElement: fakeVideoElement() } }
    ).start();

    expect(actor.getSnapshot().value).toEqual({
      active: 'requestingPermission'
    });

    sendScannerEvent?.({ type: 'scanner.started' });
    await waitFor(actor, (snapshot) =>
      snapshot.matches({ active: 'scanning' })
    );

    sendScannerEvent?.({
      type: 'scanner.codeDetected',
      code: 'alpha bravo delta echo'
    });
    await waitFor(actor, (snapshot) => snapshot.status === 'done');

    expect(actor.getSnapshot().output).toEqual({
      type: 'detected',
      code: 'alpha bravo delta echo'
    });
    actor.stop();
  });

  test('returns camera startup failures as output', async () => {
    const actor = startScannerActor([
      {
        type: 'scanner.failed',
        errorMessage: 'Camera access was denied. Allow it in the browser and try again.'
      }
    ]);

    await waitFor(actor, (snapshot) => snapshot.status === 'done');

    expect(actor.getSnapshot().output).toEqual({
      type: 'failed',
      errorMessage: 'Camera access was denied. Allow it in the browser and try again.'
    });
    actor.stop();
  });

  test('releases the camera when the actor is stopped', () => {
    const cleanup = vi.fn();
    const actor = createActor(
      qrScannerMachine.provide({
        actors: {
          observeScanner: fromCallback(() => cleanup)
        }
      }),
      { input: { videoElement: fakeVideoElement() } }
    ).start();

    actor.stop();

    expect(cleanup).toHaveBeenCalledOnce();
  });
});