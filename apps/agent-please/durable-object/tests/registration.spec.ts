import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON
} from '@simplewebauthn/server';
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

  const loginOptions = await page.evaluate(async () => {
    const response = await fetch('/user/anonymous/transition', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'login.options.requested', payload: {} })
    });
    const body = (await response.json()) as {
      payload: { options: PublicKeyCredentialRequestOptionsJSON };
    };
    return body.payload.options;
  });

  const assertion = await page.evaluate(async (options) => {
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

    const publicKey: PublicKeyCredentialRequestOptions = {
      challenge: decodeBase64Url(options.challenge),
      rpId: options.rpId,
      timeout: options.timeout,
      userVerification: options.userVerification,
      allowCredentials: options.allowCredentials?.map((descriptor) => ({
        id: decodeBase64Url(descriptor.id),
        type: 'public-key' as const,
        transports: descriptor.transports as AuthenticatorTransport[] | undefined
      }))
    };
    const credential = await navigator.credentials.get({ publicKey });
    if (!credential) throw new Error('The virtual authenticator did not return a passkey.');
    const passkey = credential as PublicKeyCredential;
    const response = passkey.response as AuthenticatorAssertionResponse;
    return {
      id: passkey.id,
      rawId: encodeBase64Url(passkey.rawId),
      type: passkey.type,
      authenticatorAttachment: passkey.authenticatorAttachment ?? undefined,
      clientExtensionResults: passkey.getClientExtensionResults(),
      response: {
        clientDataJSON: encodeBase64Url(response.clientDataJSON),
        authenticatorData: encodeBase64Url(response.authenticatorData),
        signature: encodeBase64Url(response.signature),
        userHandle: response.userHandle
          ? encodeBase64Url(response.userHandle)
          : undefined
      }
    };
  }, loginOptions);

  if (!assertion.response.userHandle) {
    throw new Error('The passkey assertion did not include a user handle.');
  }
  const assertedUserId = Buffer.from(assertion.response.userHandle, 'base64url').toString(
    'utf8'
  );

  const login = await page.evaluate(
    async ({ credential, userId }) => {
      const response = await fetch(`/user/${userId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'login.submitted',
          payload: { credential }
        })
      });
      const body = (await response.json()) as {
        type: string;
        payload: { user: { id: string; name: string; displayName: string } };
      };
      return { status: response.status, body };
    },
    { credential: assertion, userId: assertedUserId }
  );

  expect(login.status).toBe(200);
  expect(login.body.type).toBe('login.completed');
  expect(login.body.payload.user).toMatchObject({
    name: 'ada@example.com',
    displayName: 'Ada Lovelace'
  });

  const counterRead = await page.evaluate(async () => {
    const response = await fetch('/user/anonymous/transition', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'counter.read', payload: {} })
    });
    return response.json();
  });
  expect(counterRead).toMatchObject({
    type: 'counter.read',
    payload: { counter: 0, version: 0 }
  });

  const counterIncrement = await page.evaluate(async () => {
    const response = await fetch('/user/anonymous/transition', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
      type: 'counter.increment',
      payload: { commandId: crypto.randomUUID() }
    })
    });
    return response.json();
  });
  expect(counterIncrement).toMatchObject({
    type: 'counter.incremented',
    payload: { counter: 1, version: 1 }
  });

  const counterReadAgain = await page.evaluate(async () => {
    const response = await fetch('/user/anonymous/transition', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'counter.read', payload: {} })
    });
    return response.json();
  });
  expect(counterReadAgain).toMatchObject({
    type: 'counter.read',
    payload: { counter: 1, version: 1 }
  });

  const requestTicket = () =>
    page.evaluate(async () => {
      const response = await fetch('/user/anonymous/transition', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'realtime.ticket.requested', payload: {} })
      });
      return response.json() as Promise<{
        type: string;
        payload: { ticket: string; userId: string };
      }>;
    });
  const firstTicket = await requestTicket();
  const secondTicket = await requestTicket();
  expect(firstTicket.type).toBe('realtime.ticket.issued');
  expect(secondTicket.type).toBe('realtime.ticket.issued');

  const realtime = await page.evaluate(
    async ({ userId, firstTicket, secondTicket }) => {
      const connect = (ticket: string) =>
        new Promise<{ socket: WebSocket; messages: unknown[] }>(
          (resolve, reject) => {
            const socket = new WebSocket(
              `ws://localhost:8787/user/${userId}/ws?ticket=${encodeURIComponent(ticket)}`
            );
            const messages: unknown[] = [];
            socket.addEventListener('message', (event) => {
              messages.push(JSON.parse(event.data as string));
            });
            socket.addEventListener('open', () => resolve({ socket, messages }));
            socket.addEventListener('error', () =>
              reject(new Error('The realtime WebSocket failed to connect.'))
            );
          }
        );
      const first = await connect(firstTicket);
      const second = await connect(secondTicket);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const increment = await fetch('/user/anonymous/transition', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
        type: 'counter.increment',
        payload: { commandId: crypto.randomUUID() }
      })
      });
      const incrementBody = await increment.json();
      await new Promise((resolve) => setTimeout(resolve, 100));
      first.socket.close();
      second.socket.close();
      return {
        firstMessages: first.messages,
        secondMessages: second.messages,
        incrementBody
      };
    },
    {
      userId,
      firstTicket: firstTicket.payload.ticket,
      secondTicket: secondTicket.payload.ticket
    }
  );

  expect(realtime.incrementBody).toMatchObject({
    type: 'counter.incremented',
    payload: { counter: 2, version: 2 }
  });
  for (const messages of [realtime.firstMessages, realtime.secondMessages]) {
    expect(messages).toContainEqual({
      type: 'counter.snapshot',
      payload: { counter: 1, version: 1 }
    });
    expect(messages).toContainEqual({
      type: 'counter.updated',
      payload: { counter: 2, version: 2 }
    });
  }

  const logout = await page.evaluate(async () => {
    const response = await fetch('/user/anonymous/transition', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'session.ended', payload: {} })
    });
    return response.json();
  });
  expect(logout).toMatchObject({ type: 'session.ended' });

  const afterLogout = await page.evaluate(async () => {
    const response = await fetch('/user/anonymous/transition', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'counter.read', payload: {} })
    });
    return { status: response.status, body: await response.json() };
  });
  expect(afterLogout.status).toBe(401);
  expect(afterLogout.body).toMatchObject({ type: 'session.invalid' });
});
