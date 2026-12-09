import { AGENT_PLEASE_AUTH_API_URL } from '$app/env/private';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, fetch }) => {
  const headers = new Headers();
  const contentType = request.headers.get('content-type');
  const accept = request.headers.get('accept');
  const cookie = request.headers.get('cookie');
  headers.set('content-type', contentType ?? 'application/json');
  if (accept) headers.set('accept', accept);
  if (cookie) headers.set('cookie', cookie);

  const response = await fetch(
    `${AGENT_PLEASE_AUTH_API_URL.replace(/\/+$/, '')}/desktop/handoff`,
    {
      method: 'POST',
      headers,
      body: await request.arrayBuffer(),
      signal: AbortSignal.timeout(15_000)
    }
  );

  const responseHeaders = new Headers();
  responseHeaders.set(
    'content-type',
    response.headers.get('content-type') ?? 'application/json; charset=utf-8'
  );
  responseHeaders.set('cache-control', 'no-store');
  for (const setCookie of response.headers.getSetCookie()) {
    responseHeaders.append('set-cookie', setCookie);
  }

  return new Response(response.body, {
    status: response.status,
    headers: responseHeaders
  });
};