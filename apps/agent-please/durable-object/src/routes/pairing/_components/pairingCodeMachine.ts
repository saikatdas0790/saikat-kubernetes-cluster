import { wordlist } from '@scure/bip39/wordlists/english.js';
import { assign, fromPromise, setup } from 'xstate';
const pairingWordCount = 8;

export type PairingCodeInput =
  | { mode: 'generate' }
  | { mode: 'derive'; code: string };

export type PairingCodeOutput = {
  code: string;
  pairingId: string;
};

type PairingCodeContext = {
  request: PairingCodeInput;
  result: PairingCodeOutput | null;
  errorMessage: string | null;
};

export const pairingCodeMachine = setup({
  types: {
    context: {} as PairingCodeContext,
    input: {} as PairingCodeInput,
    output: {} as PairingCodeOutput
  },
  actors: {
    resolveCode: fromPromise<PairingCodeOutput, PairingCodeInput>(
      async ({ input }) => {
        let code: string;
        if (input.mode === 'generate') {
          const randomValues = new Uint32Array(pairingWordCount);
          crypto.getRandomValues(randomValues);
          code = Array.from(
            randomValues,
            (value) => wordlist[value % wordlist.length]
          ).join(' ');
        } else {
          code = input.code.trim().toLowerCase().split(/\s+/).join(' ');
        }
        const digest = await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(`agent-please-pairing-v1:${code}`)
        );
        const bytes = new Uint8Array(digest);
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        const pairingId = btoa(binary)
          .replaceAll('+', '-')
          .replaceAll('/', '_')
          .replace(/=+$/, '');
        return { code, pairingId };
      }
    )
  }
}).createMachine({
  id: 'pairingCode',
  initial: 'resolving',
  context: ({ input }) => ({
    request: input,
    result: null,
    errorMessage: null
  }),
  output: ({ context }) => context.result as PairingCodeOutput,
  states: {
    resolving: {
      invoke: {
        src: 'resolveCode',
        input: ({ context }) => context.request,
        onDone: {
          target: 'resolved',
          actions: assign({ result: ({ event }) => event.output })
        },
        onError: {
          target: 'failed',
          actions: assign({
            errorMessage: ({ event }) =>
              event.error instanceof Error
                ? event.error.message
                : 'The pairing code could not be resolved.'
          })
        }
      }
    },
    resolved: {
      type: 'final'
    },
    failed: {
      type: 'final'
    }
  }
});