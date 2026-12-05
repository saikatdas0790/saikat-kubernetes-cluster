import { assign, fromCallback, setup } from 'xstate';
import type QrScanner from 'qr-scanner';

export type QrScannerActorEvent =
  | { type: 'scanner.started' }
  | { type: 'scanner.codeDetected'; code: string }
  | { type: 'scanner.failed'; errorMessage: string };

export type QrScannerContext = {
  videoElement: HTMLVideoElement;
  code: string | null;
  errorMessage: string | null;
};

export type QrScannerEvent = QrScannerActorEvent;

export type QrScannerInput = {
  videoElement: HTMLVideoElement;
};

export type QrScannerOutput =
  | { type: 'detected'; code: string }
  | { type: 'failed'; errorMessage: string };

export const qrScannerMachine = setup({
  types: {
    context: {} as QrScannerContext,
    events: {} as QrScannerEvent,
    input: {} as QrScannerInput,
    output: {} as QrScannerOutput
  },
  actors: {
    observeScanner: fromCallback<
      QrScannerActorEvent,
      { videoElement: HTMLVideoElement }
    >(({ input, sendBack }) => {
      let scanner: QrScanner | undefined;
      let stopped = false;

      void import('qr-scanner')
        .then(({ default: QrScannerConstructor }) => {
          if (stopped) return null;
          scanner = new QrScannerConstructor(
            input.videoElement,
            (result) => {
              if (stopped) return;
              sendBack({ type: 'scanner.codeDetected', code: result.data });
            },
            {
              returnDetailedScanResult: true,
              highlightScanRegion: true
            }
          );
          return scanner.start();
        })
        .then(() => {
          if (stopped) return;
          sendBack({ type: 'scanner.started' });
        })
        .catch((error: unknown) => {
          if (stopped) return;
          const errorMessage =
            error instanceof Error && error.message.length > 0
              ? error.message
              : error instanceof Error && error.name === 'NotAllowedError'
                ? 'Camera access was denied. Allow it in the browser and try again.'
                : error instanceof Error && error.name === 'NotFoundError'
                  ? 'No camera was found on this device.'
                  : error instanceof Error && error.name === 'NotReadableError'
                    ? 'The camera is already in use by another application.'
                    : typeof error === 'string' && error.length > 0
                      ? error
                      : 'The camera could not be started.';
          sendBack({ type: 'scanner.failed', errorMessage });
        });

      return () => {
        stopped = true;
        scanner?.stop();
        scanner?.destroy();
      };
    })
  }
}).createMachine({
  id: 'qrScanner',
  context: ({ input }) => ({
    videoElement: input.videoElement,
    code: null,
    errorMessage: null
  }),
  output: ({ context }): QrScannerOutput =>
    context.code !== null
      ? { type: 'detected', code: context.code }
      : {
          type: 'failed',
          errorMessage:
            context.errorMessage ?? 'The camera could not be started.'
        },
  initial: 'active',
  states: {
    active: {
      invoke: {
        src: 'observeScanner',
        input: ({ context }) => ({ videoElement: context.videoElement })
      },
      initial: 'requestingPermission',
      states: {
        requestingPermission: {
          on: {
            'scanner.started': { target: 'scanning' }
          }
        },
        scanning: {}
      },
      on: {
        'scanner.codeDetected': {
          target: '#detected',
          actions: assign({ code: ({ event }) => event.code })
        },
        'scanner.failed': {
          target: '#failed',
          actions: assign({ errorMessage: ({ event }) => event.errorMessage })
        }
      }
    },
    detected: {
      id: 'detected',
      type: 'final'
    },
    failed: {
      id: 'failed',
      type: 'final'
    }
  }
});