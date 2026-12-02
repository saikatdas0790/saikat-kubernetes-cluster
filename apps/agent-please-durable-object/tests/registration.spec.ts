import type { PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/server';
import { expect, test } from '@playwright/test';

test('a passkey registration completes through the transition endpoint', async ({
  page,
  context,
  request
}) => {
  const client = await context.newCDPSession(page);
  await client.send('WebAuthn.enable');
  await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true
    }
  });

  await page.goto('/healthz');

  const userId = crypto.randomUUID();
  const options = await page.evaluate(async (userId) => {
    const response = await fetch(`/user/${userId}/transition`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'registration.options.requested',
        payload: { name: 'ada@example.com', displayName: 'Ada Lovelace' }
      })
    });
    const body = (await response.json()) as {
      payload: { options: PublicKeyCredentialCreationOptionsJSON };
    };
    return body.payload.options;
  }, userId);

  const challengeCookie = (await context.cookies()).find(
    (cookie) => cookie.name === 'agent_please_registration'
  );
  expect(challengeCookie?.value.length).toBeGreaterThan(0);

  const credential = await page.evaluate(async (options) => {
    const decodeBase64Url = (value: string) => {
      const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
      const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
      return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
    };
    const encodeBase64Url = (buffer: ArrayBuffer) => {
      let binary = '';
      for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
      return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    };

    const publicKey: PublicKeyCredentialCreationOptions = {
      challenge: decodeBase64Url(options.challenge),
      rp: options.rp,
      user: {
        id: decodeBase64Url(options.user.id),
        name: options.user.name,
        displayName: options.user.displayName
      },
      pubKeyCredParams: options.pubKeyCredParams,
      timeout: options.timeout,
      attestation: options.attestation,
      authenticatorSelection: options.authenticatorSelection,
      excludeCredentials: options.excludeCredentials?.map((descriptor) => ({
        id: decodeBase64Url(descriptor.id),
        type: 'public-key' as const,
        transports: descriptor.transports as AuthenticatorTransport[] | undefined
      }))
    };
    const created = await navigator.credentials.create({ publicKey });
    if (!created) throw new Error('The virtual authenticator did not create a credential.');
    const passkey = created as PublicKeyCredential;
    const response = passkey.response as AuthenticatorAttestationResponse;
    return {
      id: passkey.id,
      rawId: encodeBase64Url(passkey.rawId),
      type: passkey.type,
      authenticatorAttachment: passkey.authenticatorAttachment ?? undefined,
      clientExtensionResults: passkey.getClientExtensionResults(),
      response: {
        clientDataJSON: encodeBase64Url(response.clientDataJSON),
        attestationObject: encodeBase64Url(response.attestationObject),
        transports: response.getTransports?.() ?? []
      }
    };
  }, options);

  const verification = await page.evaluate(
    async ({ credential, userId }) => {
      const response = await fetch(`/user/${userId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'registration.submitted',
          payload: { credential }
        })
      });
      const body = (await response.json()) as {
        type: string;
        payload: { user: { id: string; name: string; displayName: string } };
      };
      return { status: response.status, body };
    },
    { credential, userId }
  );

  expect(verification.status).toBe(200);
  expect(verification.body.type).toBe('registration.completed');
  expect(verification.body.payload.user).toMatchObject({
    name: 'ada@example.com',
    displayName: 'Ada Lovelace'
  });

  const replay = await request.post(`/user/${userId}/transition`, {
    headers: {
      'content-type': 'application/json',
      cookie: `agent_please_registration=${challengeCookie?.value ?? ''}`
    },
    data: {
      type: 'registration.submitted',
      payload: { credential }
    }
  });
  expect(replay.status()).toBe(200);
  expect(await replay.json()).toEqual(verification.body);
});
