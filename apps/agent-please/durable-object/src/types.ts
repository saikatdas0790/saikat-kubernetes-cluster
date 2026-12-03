import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON
} from '@simplewebauthn/server';
import type { Pairing } from './pairingActor.js';
import type { User } from './user.js';

export interface WorkerEnvironment {
  USER: DurableObjectNamespace<User>;
  PAIRING: DurableObjectNamespace<Pairing>;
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

export interface PairingStartCommand {
  type: 'pairing.start';
  commandId: string;
  userId: string;
  sessionId: string;
  currentTime: number;
}

export interface PairingStatusCommand {
  type: 'pairing.status';
  commandId: string;
  userId: string;
  sessionId: string;
  pairingId: string;
  currentTime: number;
}

export interface PairingCancelCommand {
  type: 'pairing.cancel';
  commandId: string;
  userId: string;
  sessionId: string;
  pairingId: string;
  currentTime: number;
}

export interface PairingClaimCommand {
  type: 'pairing.claim';
  commandId: string;
  userId: string;
  pairingId: string;
  codeHash: string;
  currentTime: number;
}

export interface PairingRegistrationOptionsCommand {
  type: 'pairing.registration.options';
  commandId: string;
  userId: string;
  pairingId: string;
  claimId: string;
  claimSecret: string;
  currentTime: number;
}

export interface PairingCompleteCommand {
  type: 'pairing.complete';
  commandId: string;
  userId: string;
  pairingId: string;
  claimId: string;
  claimSecret: string;
  challenge: string;
  expectedOrigin: string;
  expectedRpId: string;
  credential: RegistrationResponseJSON;
  currentTime: number;
}

export type UserCommand =
  | RegistrationCommand
  | LoginCommand
  | CounterCommand
  | SessionRevokeCommand
  | PairingStartCommand
  | PairingStatusCommand
  | PairingCancelCommand
  | PairingClaimCommand
  | PairingRegistrationOptionsCommand
  | PairingCompleteCommand;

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
  | {
      ok: true;
      kind: 'registration';
      user: PasskeyUser;
      sessionId: string;
      sessionExpiresAt: number;
    }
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

export type PairingStartResult =
  | {
      ok: true;
      kind: 'pairingStarted';
      pairingId: string;
      code: string;
      expiresAt: number;
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type PairingStatus =
  | 'pending'
  | 'claimed'
  | 'consumed'
  | 'cancelled'
  | 'expired'
  | 'failed';

export type PairingStatusResult =
  | {
      ok: true;
      kind: 'pairingStatus';
      status: PairingStatus;
      expiresAt: number;
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type PairingCancelResult =
  | { ok: true; kind: 'pairingCancelled'; status: PairingStatus }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type PairingClaimResult =
  | {
      ok: true;
      kind: 'pairingClaim';
      userId: string;
      pairingId: string;
      claimId: string;
      claimSecret: string;
      expiresAt: number;
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type PairingRegistrationOptionsResult =
  | {
      ok: true;
      kind: 'pairingOptions';
      user: PasskeyUser;
      credentials: { id: string; transports: string[] }[];
    }
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export type UserResult =
  | RegistrationResult
  | LoginResult
  | CounterResult
  | SessionResult
  | PairingStartResult
  | PairingStatusResult
  | PairingCancelResult
  | PairingClaimResult
  | PairingRegistrationOptionsResult;

export type PairingCommand =
  | {
      type: 'pairing.publish';
      commandId: string;
      pairingId: string;
      codeHash: string;
      userId: string;
      sessionId: string;
      createdAt: number;
      expiresAt: number;
    }
  | {
      type: 'pairing.claim';
      commandId: string;
      pairingId: string;
      codeHash: string;
      currentTime: number;
    }
  | {
      type: 'pairing.cancel';
      commandId: string;
      userId: string;
      pairingId: string;
      currentTime: number;
    }
  | {
      type: 'pairing.consume';
      commandId: string;
      userId: string;
      pairingId: string;
      currentTime: number;
    };

export type PairingResult =
  | { ok: true; kind: 'published' }
  | { ok: true; kind: 'cancelled' }
  | { ok: true; kind: 'consumed' }
  | PairingClaimResult
  | { ok: false; error: { code: string; message: string; retryable: boolean } };

export interface RegistrationChallenge {
  ceremonyId: string;
  userId: string;
  userName: string;
  displayName: string;
  challenge: string;
  expiresAt: number;
}

export interface PairingRegistrationChallenge {
  ceremonyId: string;
  userId: string;
  pairingId: string;
  claimId: string;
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