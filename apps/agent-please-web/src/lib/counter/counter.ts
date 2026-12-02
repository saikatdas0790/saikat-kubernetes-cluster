export interface Counter {
  count: number;
  objectPod: string;
  requestPod: string;
}

export type CounterActionData =
  | { ok: true; counter: Counter }
  | { ok: false; errorMessage: string };

export class CounterApiError extends Error {
  readonly statusCode: number;
  readonly responseBody: string;

  constructor(statusCode: number, responseBody: string) {
    super(`Counter API returned HTTP ${statusCode}`);
    this.name = 'CounterApiError';
    this.statusCode = statusCode;
    this.responseBody = responseBody;
  }
}

export class CounterResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CounterResponseError';
  }
}

export function parseCounterResponse(value: unknown): Counter {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CounterResponseError('Counter API returned a response that is not an object.');
  }
  const { count, objectPod, requestPod } = value as Record<string, unknown>;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
    throw new CounterResponseError('Counter API returned an invalid count.');
  }
  if (typeof objectPod !== 'string' || objectPod.length === 0) {
    throw new CounterResponseError('Counter API returned an invalid object pod identifier.');
  }
  if (typeof requestPod !== 'string' || requestPod.length === 0) {
    throw new CounterResponseError('Counter API returned an invalid request pod identifier.');
  }
  return { count, objectPod, requestPod };
}

export function parseCounterActionData(value: unknown): CounterActionData {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CounterResponseError('Counter action returned a response that is not an object.');
  }
  const candidate = value as Record<string, unknown>;
  if (candidate.ok === true) {
    return { ok: true, counter: parseCounterResponse(candidate.counter) };
  }
  if (candidate.ok === false && typeof candidate.errorMessage === 'string') {
    return { ok: false, errorMessage: candidate.errorMessage };
  }
  throw new CounterResponseError('Counter action returned an unexpected response.');
}

export function describeCounterError(error: unknown): string {
  if (error instanceof CounterApiError) {
    return error.responseBody.length > 0
      ? `Counter API returned HTTP ${error.statusCode}: ${error.responseBody}`
      : `Counter API returned HTTP ${error.statusCode} with an empty response body.`;
  }
  if (error instanceof Error && error.name === 'TimeoutError') {
    return 'Counter API request timed out after 10 seconds.';
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'An unexpected counter error occurred.';
}