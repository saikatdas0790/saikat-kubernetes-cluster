import { describe, expect, test } from 'vitest';
import {
  PasskeyApiError,
  PasskeyResponseError,
  describePasskeyError,
  parsePasskeyLoginOptions,
  parsePasskeySession
} from './passkey.js';

const validOptions = {
  challenge: 'Y2hhbGxlbmdl',
  rpId: 'localhost',
  allowCredentials: [],
  userVerification: 'required'
};

const validSession = {
  verified: true,
  user: {
    id: 'user-id',
    name: 'ada@example.com',
    displayName: 'Ada Lovelace'
  }
};

describe('passkey response contracts', () => {
  test('accepts valid login options', () => {
    expect(parsePasskeyLoginOptions(validOptions)).toEqual(validOptions);
  });

  test.each([
    null,
    [],
    {},
    { ...validOptions, challenge: '' },
    { ...validOptions, rpId: '' },
    { ...validOptions, allowCredentials: {} },
    { ...validOptions, userVerification: 'sometimes' }
  ])('rejects invalid login options: %j', (options) => {
    expect(() => parsePasskeyLoginOptions(options)).toThrow(PasskeyResponseError);
  });

  test('accepts a verified session and ignores unrelated fields', () => {
    expect(parsePasskeySession({ ...validSession, extra: true })).toEqual({
      user: validSession.user
    });
  });

  test.each([
    null,
    [],
    {},
    { user: null },
    { user: { ...validSession.user, id: '' } },
    { user: { ...validSession.user, name: '' } },
    { user: { ...validSession.user, displayName: '' } },
    { ...validSession, verified: false },
    { ...validSession, verified: undefined }
  ])('rejects an invalid session: %j', (session) => {
    expect(() => parsePasskeySession(session)).toThrow(PasskeyResponseError);
  });
});

describe('passkey error messages', () => {
  test('surfaces options API status and body', () => {
    const error = new PasskeyApiError('options', 503, '{"error":"unavailable"}');
    expect(describePasskeyError(error)).toBe(
      'Passkey options request returned HTTP 503: {"error":"unavailable"}'
    );
  });

  test('surfaces verification API status and empty body', () => {
    expect(describePasskeyError(new PasskeyApiError('verification', 401, ''))).toBe(
      'Passkey verification request returned HTTP 401 with an empty response body.'
    );
  });

  test('maps WebAuthn cancellation to a retryable message', () => {
    const error = new Error('The operation was not allowed.');
    error.name = 'NotAllowedError';
    expect(describePasskeyError(error)).toBe(
      'The passkey request was cancelled or timed out. Try again when you are ready.'
    );
  });

  test('preserves other WebAuthn error messages', () => {
    const error = new Error('The relying party is not valid.');
    error.name = 'SecurityError';
    expect(describePasskeyError(error)).toBe(
      'Passkey security error: The relying party is not valid.'
    );
  });

  test('handles unknown errors', () => {
    expect(describePasskeyError(null)).toBe('An unexpected passkey error occurred.');
  });
});