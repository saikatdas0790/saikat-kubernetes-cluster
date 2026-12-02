import { describe, expect, test } from 'vitest';
import {
  CounterApiError,
  CounterResponseError,
  describeCounterError,
  parseCounterActionData,
  parseCounterResponse
} from './counter.js';

const validCounter = {
  count: 7,
  objectPod: 'object-pod-id',
  requestPod: 'request-pod-id'
};

describe('counter response contract', () => {
  test('accepts the worker response and ignores unrelated fields', () => {
    expect(parseCounterResponse({ ...validCounter, extra: 'ignored' })).toEqual(validCounter);
  });

  test.each([
    null,
    [],
    'counter',
    { ...validCounter, count: -1 },
    { ...validCounter, count: 1.5 },
    { ...validCounter, count: '7' },
    { ...validCounter, count: Number.MAX_SAFE_INTEGER + 1 },
    { ...validCounter, objectPod: '' },
    { ...validCounter, requestPod: undefined }
  ])('rejects an invalid response: %j', (response) => {
    expect(() => parseCounterResponse(response)).toThrow(CounterResponseError);
  });

  test('parses successful and failed action results', () => {
    expect(parseCounterActionData({ ok: true, counter: validCounter })).toEqual({
      ok: true,
      counter: validCounter
    });
    expect(parseCounterActionData({ ok: false, errorMessage: 'upstream failed' })).toEqual({
      ok: false,
      errorMessage: 'upstream failed'
    });
    expect(() => parseCounterActionData({ ok: true, counter: { count: 1 } })).toThrow(
      CounterResponseError
    );
  });
});

describe('counter error messages', () => {
  test('surfaces the upstream status and response body', () => {
    const error = new CounterApiError(503, '{"error":"unavailable"}');
    expect(describeCounterError(error)).toBe(
      'Counter API returned HTTP 503: {"error":"unavailable"}'
    );
  });

  test('handles empty upstream error bodies', () => {
    expect(describeCounterError(new CounterApiError(502, ''))).toBe(
      'Counter API returned HTTP 502 with an empty response body.'
    );
  });

  test('describes timeouts without exposing implementation details', () => {
    const timeout = new Error('aborted');
    timeout.name = 'TimeoutError';
    expect(describeCounterError(timeout)).toBe('Counter API request timed out after 10 seconds.');
  });
});