import {
  AGENT_PLEASE_AUTH_API_URL,
  AGENT_PLEASE_REALTIME_URL
} from '$app/env/private';
import { createActor, waitFor } from 'xstate';
import type { RequestHandler } from './$types';
import { realtimeTicketMachine } from './RealtimeTicketMachine.js';

const noStoreHeaders = { 'cache-control': 'no-store' };

export const GET: RequestHandler = async ({ fetch, request }) => {
  const actor = createActor(realtimeTicketMachine, {
    input: {
      authApiUrl: AGENT_PLEASE_AUTH_API_URL,
      realtimeUrl: AGENT_PLEASE_REALTIME_URL,
      cookie: request.headers.get('cookie'),
      fetch
    }
  }).start();
  try {
    const snapshot = await waitFor(actor, (state) => state.status === 'done');
    const output = snapshot.output;
    if (!output) {
      return Response.json(
        { error: 'The realtime ticket request did not complete.' },
        { status: 502, headers: noStoreHeaders }
      );
    }
    if (output.kind === 'issued') {
      return Response.json(
        { url: output.url },
        { headers: noStoreHeaders }
      );
    }
    if (output.kind === 'unauthenticated') {
      return Response.json(
        { error: 'Sign in to continue.' },
        { status: 401, headers: noStoreHeaders }
      );
    }
    return Response.json(
      { error: output.errorMessage },
      { status: 502, headers: noStoreHeaders }
    );
  } finally {
    actor.stop();
  }
};