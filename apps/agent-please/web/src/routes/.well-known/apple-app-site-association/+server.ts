import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () =>
  json(
    {
      webcredentials: {
        apps: ['78Q48Y9XW2.com.atmzaiinformationtechnologyltd.agentpleaseios']
      }
    },
    {
      headers: {
        'cache-control': 'public, max-age=3600'
      }
    }
  );