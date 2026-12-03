import { AGENT_PLEASE_AUTH_API_URL } from '$app/env/private';
import { createActor, waitFor } from 'xstate';
import type { PageServerLoad } from './$types';
import { homePageLoadMachine } from './_components/HomePageLoadMachine.js';

export const load: PageServerLoad = async ({ fetch, request, setHeaders }) => {
  const actor = createActor(homePageLoadMachine, {
    input: {
      authApiUrl: AGENT_PLEASE_AUTH_API_URL,
      cookie: request.headers.get('cookie'),
      fetch,
      setHeaders
    }
  }).start();
  const snapshot = await waitFor(actor, (state) => state.status === 'done');
  const output = snapshot.output;
  if (!output) {
    throw new Error('The home page load did not produce a result.');
  }
  return output;
};
