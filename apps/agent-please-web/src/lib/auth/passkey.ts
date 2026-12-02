import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialRequestOptionsJSON
} from '@simplewebauthn/browser';

export type { AuthenticationResponseJSON, PublicKeyCredentialRequestOptionsJSON };

export const passkeyLoginOptionsPath = '/api/auth/passkey/login/options';
export const passkeyLoginVerifyPath = '/api/auth/passkey/login/verify';

export interface PasskeyUser {
  id: string;
  name: string;
  displayName: string;
}

export interface PasskeySession {
  user: PasskeyUser;
}

export type PasskeyApiOperation = 'options' | 'verification';

export class PasskeyApiError extends Error {
  readonly operation: PasskeyApiOperation;
  readonly statusCode: number;
  readonly responseBody: string;

  constructor(operation: PasskeyApiOperation, statusCode: number, responseBody: string) {
    super(`Passkey ${operation} request returned HTTP ${statusCode}`);
    this.name = 'PasskeyApiError';
    this.operation = operation;
    this.statusCode = statusCode;
    this.responseBody = responseBody;
  }
}

export class PasskeyResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PasskeyResponseError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parsePasskeyLoginOptions(
  value: unknown
): PublicKeyCredentialRequestOptionsJSON {
  if (!isRecord(value)) {
    throw new PasskeyResponseError('Passkey options response is not an object.');
  }
  if (typeof value.challenge !== 'string' || value.challenge.length === 0) {
    throw new PasskeyResponseError('Passkey options response is missing a challenge.');
  }
  if (value.rpId !== undefined && (typeof value.rpId !== 'string' || value.rpId.length === 0)) {
    throw new PasskeyResponseError('Passkey options response has an invalid relying party.');
  }
  if (value.allowCredentials !== undefined && !Array.isArray(value.allowCredentials)) {
    throw new PasskeyResponseError('Passkey options response has invalid allowed credentials.');
  }
  if (
    value.userVerification !== undefined &&
    value.userVerification !== 'discouraged' &&
    value.userVerification !== 'preferred' &&
    value.userVerification !== 'required'
  ) {
    throw new PasskeyResponseError('Passkey options response has invalid user verification.');
  }
  return value as unknown as PublicKeyCredentialRequestOptionsJSON;
}

export function parsePasskeySession(value: unknown): PasskeySession {
  if (!isRecord(value) || value.verified !== true) {
    throw new PasskeyResponseError('Passkey verification was not confirmed.');
  }
  if (!isRecord(value.user)) {
    throw new PasskeyResponseError('Passkey verification response is missing a user.');
  }
  const { id, name, displayName } = value.user;
  if (typeof id !== 'string' || id.length === 0) {
    throw new PasskeyResponseError('Passkey verification response has an invalid user id.');
  }
  if (typeof name !== 'string' || name.length === 0) {
    throw new PasskeyResponseError('Passkey verification response has an invalid user name.');
  }
  if (typeof displayName !== 'string' || displayName.length === 0) {
    throw new PasskeyResponseError(
      'Passkey verification response has an invalid display name.'
    );
  }
  return { user: { id, name, displayName } };
}

export function describePasskeyError(error: unknown): string {
  if (error instanceof PasskeyApiError) {
    const operation = error.operation === 'options' ? 'options' : 'verification';
    return error.responseBody.length > 0
      ? `Passkey ${operation} request returned HTTP ${error.statusCode}: ${error.responseBody}`
      : `Passkey ${operation} request returned HTTP ${error.statusCode} with an empty response body.`;
  }
  if (error instanceof Error) {
    if (error.name === 'NotAllowedError') {
      return 'The passkey request was cancelled or timed out. Try again when you are ready.';
    }
    if (error.name === 'AbortError') {
      return 'The passkey request was cancelled.';
    }
    if (error.name === 'SecurityError') {
      return `Passkey security error: ${error.message}`;
    }
    if (error.name === 'NotSupportedError') {
      return 'This browser or authenticator does not support the requested passkey operation.';
    }
    return error.message;
  }
  return 'An unexpected passkey error occurred.';
}