import { redirect } from '@sveltejs/kit';
import { AGENT_PLEASE_AUTH_API_URL } from '$app/env/private';
import { createActor, waitFor } from 'xstate';
import type { LayoutServerLoad } from './$types';
import { homePageLoadMachine } from '../_components/HomePageLoadMachine.js';

export const load: LayoutServerLoad = async ({
  fetch,
  request,
  setHeaders
}) => {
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
    throw new Error('The session load did not produce a result.');
  }
  if (!output.authenticated) {
    throw redirect(303, '/login');
  }
  return { user: output.user };
};