import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON
} from '@simplewebauthn/server';
import type { User } from './user.js';

export interface WorkerEnvironment {
  USER: DurableObjectNamespace<User>;
  WEBAUTHN_RP_ID: string;
  WEBAUTHN_RP_NAME: string;
  WEBAUTHN_ORIGIN: string;
  CHALLENGE_COOKIE_SECRET: string;
}

export interface PasskeyUser {
  id: string;
  name: string;
  displayName: string;
}

export interface RegistrationCommand {
  type: 'registration.verify';
  commandId: string;
  userId: string;
  userName: string;
  displayName: string;
  challenge: string;
  expectedOrigin: string;
  expectedRpId: string;
  credential: RegistrationResponseJSON;
}

export interface LoginCommand {
  type: 'login.verify';
  commandId: string;
  userId: string;
  challenge: string;
  expectedOrigin: string;
  expectedRpId: string;
  credential: AuthenticationResponseJSON;
}

export interface CounterCommand {
  type: 'counter.read' | 'counter.increment';
  commandId: string;
  userId: string;
  sessionId: string;
}

export interface SessionRevokeCommand {
  type: 'session.revoke';
  commandId: string;
  userId: string;
  sessionId: string;
}

export type UserCommand =
  | RegistrationCommand
  | LoginCommand
  | CounterCommand
  | SessionRevokeCommand;

export interface VerifiedRegistration {
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  deviceType: string;
  backedUp: boolean;
}

export interface VerifiedLogin {
  credentialId: string;
  newCounter: number;
}

export type RegistrationResult =
  | { ok: true; kind: 'registration'; user: PasskeyUser }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type LoginResult =
  | {
      ok: true;
      kind: 'login';
      user: PasskeyUser;
      sessionId: string;
      sessionExpiresAt: number;
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type CounterResult =
  | { ok: true; kind: 'counter'; user: PasskeyUser; counter: number }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type SessionResult =
  | { ok: true; kind: 'session'; user: PasskeyUser }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type UserResult =
  | RegistrationResult
  | LoginResult
  | CounterResult
  | SessionResult;

export interface RegistrationChallenge {
  ceremonyId: string;
  userId: string;
  userName: string;
  displayName: string;
  challenge: string;
  expiresAt: number;
}

export interface LoginChallenge {
  ceremonyId: string;
  challenge: string;
  expiresAt: number;
}

export interface SessionCookie {
  sessionId: string;
  userId: string;
  expiresAt: number;
}
