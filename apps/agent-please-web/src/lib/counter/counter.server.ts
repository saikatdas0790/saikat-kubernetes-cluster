import { AGENT_PLEASE_COUNTER_API_URL } from '$app/env/private';
import {
  CounterApiError,
  CounterResponseError,
  parseCounterResponse,
  type Counter
} from './counter.js';

const maximumResponseBytes = 1024 * 1024;

async function readResponseBody(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  let truncated = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    const remainingBytes = maximumResponseBytes - receivedBytes;
    if (value.byteLength > remainingBytes) {
      chunks.push(value.slice(0, remainingBytes));
      receivedBytes += remainingBytes;
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    receivedBytes += value.byteLength;
  }

  const bodyBytes = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bodyBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const body = new TextDecoder().decode(bodyBytes);
  return truncated ? `${body}… [truncated]` : body;
}

async function requestCounter(method: 'GET' | 'POST', fetcher: typeof fetch): Promise<Counter> {
  const response = await fetcher(AGENT_PLEASE_COUNTER_API_URL, {
    method,
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(10_000)
  });
  const responseBody = await readResponseBody(response);
  if (!response.ok) {
    throw new CounterApiError(response.status, responseBody);
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(responseBody);
  } catch {
    throw new CounterResponseError(`Counter API returned invalid JSON: ${responseBody}`);
  }
  return parseCounterResponse(parsedBody);
}

export function readCounter(fetcher: typeof fetch): Promise<Counter> {
  return requestCounter('GET', fetcher);
}

export function incrementCounter(fetcher: typeof fetch): Promise<Counter> {
  return requestCounter('POST', fetcher);
}