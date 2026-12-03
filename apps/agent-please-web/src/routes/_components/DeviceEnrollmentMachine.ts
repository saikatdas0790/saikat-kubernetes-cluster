import QRCode from 'qrcode';
import { assign, fromPromise, setup } from 'xstate';

export type DeviceEnrollmentContext = {
  userId: string;
  origin: string;
  code: string | null;
  pairingId: string | null;
  expiresAt: number | null;
  qrCodeDataUrl: string | null;
  status: string | null;
  errorMessage: string | null;
};

export type DeviceEnrollmentEvent =
  | { type: 'pairing.requested' }
  | { type: 'pairing.cancelled' }
  | { type: 'pairing.dismissed' };

type StartedPairing = {
  code: string;
  pairingId: string;
  expiresAt: number;
  qrCodeDataUrl: string;
};

export const deviceEnrollmentMachine = setup({
  types: {
    context: {} as DeviceEnrollmentContext,
    events: {} as DeviceEnrollmentEvent,
    input: {} as { userId: string; origin: string }
  },
  actors: {
    startPairing: fromPromise<StartedPairing, { userId: string; origin: string }>(
      async ({ input }) => {
        const response = await fetch(
          `/user/${encodeURIComponent(input.userId)}/transition`,
          {
            method: 'POST',
            headers: {
              accept: 'application/json',
              'content-type': 'application/json'
            },
            body: JSON.stringify({ type: 'pairing.started', payload: {} }),
            signal: AbortSignal.timeout(15_000)
          }
        );
        const body = (await response.json()) as {
          type?: string;
          payload?: {
            code?: string;
            pairingId?: string;
            expiresAt?: number;
            error?: { message?: string };
          };
        };
        if (!response.ok) {
          throw new Error(
            body.payload?.error?.message ?? `Request returned HTTP ${response.status}`
          );
        }
        const payload = body.payload;
        if (
          body.type !== 'pairing.started' ||
          !payload ||
          typeof payload.code !== 'string' ||
          typeof payload.pairingId !== 'string' ||
          typeof payload.expiresAt !== 'number'
        ) {
          throw new Error('Pairing response was invalid.');
        }
        const link = `${input.origin.replace(/\/$/, '')}/link#code=${encodeURIComponent(payload.code)}`;
        const qrCodeDataUrl = await QRCode.toDataURL(link, {
          errorCorrectionLevel: 'M',
          margin: 2,
          width: 256
        });
        return {
          code: payload.code,
          pairingId: payload.pairingId,
          expiresAt: payload.expiresAt,
          qrCodeDataUrl
        };
      }
    ),
    waitForPairing: fromPromise<
      string,
      { userId: string; pairingId: string }
    >(async ({ input, signal }) => {
      while (true) {
        const response = await fetch(
          `/user/${encodeURIComponent(input.userId)}/transition`,
          {
            method: 'POST',
            headers: {
              accept: 'application/json',
              'content-type': 'application/json'
            },
            body: JSON.stringify({
              type: 'pairing.status.requested',
              payload: { pairingId: input.pairingId }
            }),
            signal: AbortSignal.timeout(15_000)
          }
        );
        const body = (await response.json()) as {
          type?: string;
          payload?: { status?: string; error?: { message?: string } };
        };
        if (!response.ok) {
          throw new Error(
            body.payload?.error?.message ?? `Request returned HTTP ${response.status}`
          );
        }
        const status = body.payload?.status;
        if (body.type !== 'pairing.status' || typeof status !== 'string') {
          throw new Error('Pairing status response was invalid.');
        }
        if (status !== 'pending' && status !== 'claimed') {
          return status;
        }
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(resolve, 2000);
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timeout);
              reject(new DOMException('Pairing status polling stopped.', 'AbortError'));
            },
            { once: true }
          );
        });
      }
    }),
    cancelPairing: fromPromise<
      void,
      { userId: string; pairingId: string }
    >(async ({ input }) => {
      const response = await fetch(
        `/user/${encodeURIComponent(input.userId)}/transition`,
        {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            type: 'pairing.cancelled',
            payload: { pairingId: input.pairingId }
          }),
          signal: AbortSignal.timeout(15_000)
        }
      );
      if (!response.ok) {
        const body = (await response.json()) as {
          payload?: { error?: { message?: string } };
        };
        throw new Error(
          body.payload?.error?.message ?? `Request returned HTTP ${response.status}`
        );
      }
    })
  }
}).createMachine({
  id: 'deviceEnrollment',
  initial: 'idle',
  context: ({ input }) => ({
    userId: input.userId,
    origin: input.origin,
    code: null,
    pairingId: null,
    expiresAt: null,
    qrCodeDataUrl: null,
    status: null,
    errorMessage: null
  }),
  states: {
    idle: {
      on: {
        'pairing.requested': { target: 'starting' }
      }
    },
    starting: {
      invoke: {
        src: 'startPairing',
        input: ({ context }) => ({
          userId: context.userId,
          origin: context.origin
        }),
        onDone: {
          target: 'showing',
          actions: assign({
            code: ({ event }) => event.output.code,
            pairingId: ({ event }) => event.output.pairingId,
            expiresAt: ({ event }) => event.output.expiresAt,
            qrCodeDataUrl: ({ event }) => event.output.qrCodeDataUrl,
            status: () => 'pending',
            errorMessage: () => null
          })
        },
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The pairing code could not be created.'
          })
        }
      }
    },
    showing: {
      invoke: {
        src: 'waitForPairing',
        input: ({ context }) => {
          if (!context.pairingId) throw new Error('A pairing id is required.');
          return { userId: context.userId, pairingId: context.pairingId };
        },
        onDone: [
          {
            guard: ({ event }) => event.output === 'consumed',
            target: 'consumed',
            actions: assign({ status: () => 'consumed' })
          },
          {
            guard: ({ event }) => event.output === 'cancelled',
            target: 'cancelled',
            actions: assign({ status: () => 'cancelled' })
          },
          {
            target: 'expired',
            actions: assign({ status: ({ event }) => event.output })
          }
        ],
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The pairing status could not be read.'
          })
        }
      },
      on: {
        'pairing.cancelled': { target: 'cancelling' }
      }
    },
    cancelling: {
      invoke: {
        src: 'cancelPairing',
        input: ({ context }) => {
          if (!context.pairingId) throw new Error('A pairing id is required.');
          return { userId: context.userId, pairingId: context.pairingId };
        },
        onDone: {
          target: 'cancelled',
          actions: assign({ status: () => 'cancelled' })
        },
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The pairing could not be cancelled.'
          })
        }
      }
    },
    consumed: {
      on: {
        'pairing.dismissed': { target: 'idle' }
      }
    },
    cancelled: {
      on: {
        'pairing.dismissed': { target: 'idle' }
      }
    },
    expired: {
      on: {
        'pairing.requested': { target: 'starting' },
        'pairing.dismissed': { target: 'idle' }
      }
    },
    failed: {
      on: {
        'pairing.requested': { target: 'starting' },
        'pairing.dismissed': { target: 'idle' }
      }
    }
  }
});