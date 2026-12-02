import type { RegistrationResponseJSON } from '@simplewebauthn/server';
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
  commandId: string;
  userId: string;
  userName: string;
  displayName: string;
  challenge: string;
  expectedOrigin: string;
  expectedRpId: string;
  credential: RegistrationResponseJSON;
}

export interface VerifiedRegistration {
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  deviceType: string;
  backedUp: boolean;
}

export type RegistrationResult =
  | { ok: true; user: PasskeyUser }
  | {
      ok: false;
      error: {
        code: string;
        message: string;
        retryable: boolean;
      };
    };

export interface RegistrationChallenge {
  ceremonyId: string;
  userId: string;
  userName: string;
  displayName: string;
  challenge: string;
  expiresAt: number;
}
