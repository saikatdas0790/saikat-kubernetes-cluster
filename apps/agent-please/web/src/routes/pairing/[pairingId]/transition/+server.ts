import { AGENT_PLEASE_AUTH_API_URL } from '$app/env/private';
import { createActor, waitFor } from 'xstate';
import type { RequestHandler } from './$types';
import { transitionProxyMachine } from '../../../_components/TransitionProxyMachine.js';

export const POST: RequestHandler = async ({ params, request, fetch }) => {
  const actor = createActor(transitionProxyMachine, {
    input: {
      authApiUrl: AGENT_PLEASE_AUTH_API_URL,
      actorType: 'pairing',
      actorId: params.pairingId,
      request,
      fetch
    }
  }).start();
  const snapshot = await waitFor(actor, (state) => state.status === 'done');
  const output = snapshot.output;
  if (!output) {
    throw new Error('The transition proxy did not produce a response.');
  }
  if (output.kind === 'failed') {
    throw output.error;
  }
  return output.response;
};