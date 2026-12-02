import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { describeCounterError } from '#lib/counter/counter.js';
import { incrementCounter, readCounter } from '#lib/counter/counter.server.js';

export const load: PageServerLoad = async ({ fetch, setHeaders }) => {
  setHeaders({ 'cache-control': 'no-store' });
  try {
    return { counter: await readCounter(fetch), loadErrorMessage: null };
  } catch (error) {
    return { counter: null, loadErrorMessage: describeCounterError(error) };
  }
};

export const actions = {
  increment: async ({ fetch }) => {
    try {
      return { ok: true as const, counter: await incrementCounter(fetch) };
    } catch (error) {
      return fail(502, { ok: false as const, errorMessage: describeCounterError(error) });
    }
  }
} satisfies Actions;