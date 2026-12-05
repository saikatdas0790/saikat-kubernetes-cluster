import { expect, test } from '@playwright/test';

declare global {
  interface Window {
    __cameraCalls?: number;
    __cameraTracks?: MediaStreamTrack[];
  }
}

const verifiedUser = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'user-00000000-0000-4000-8000-000000000001',
  displayName: 'Agent Please user'
};

const loginOptions = {
  challenge: 'Y2hhbGxlbmdl',
  rpId: 'localhost',
  allowCredentials: [],
  userVerification: 'required'
};

const registrationOptions = {
  challenge: 'Y2hhbGxlbmdl',
  rp: { id: 'localhost', name: 'Agent Please' },
  user: {
    id: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
    name: 'user-00000000-0000-4000-8000-000000000001',
    displayName: 'Agent Please user'
  },
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
  authenticatorSelection: {
    residentKey: 'required',
    userVerification: 'required'
  }
};

function fakeCredential(userId: string) {
  return {
    id: 'credential-id',
    rawId: Uint8Array.from([1, 2, 3]).buffer,
    response: {
      attestationObject: Uint8Array.from([4]).buffer,
      authenticatorData: Uint8Array.from([5]).buffer,
      clientDataJSON: Uint8Array.from([6]).buffer,
      signature: Uint8Array.from([7]).buffer,
      userHandle: new TextEncoder().encode(userId).buffer,
      getTransports: () => ['internal']
    },
    type: 'public-key',
    authenticatorAttachment: 'platform',
    getClientExtensionResults: () => ({})
  };
}

test('the unified passkey flow logs in with a discoverable passkey', async ({
  page
}) => {
  await page.addInitScript((userId) => {
    const credential = {
      id: 'credential-id',
      rawId: Uint8Array.from([1, 2, 3]).buffer,
      response: {
        authenticatorData: Uint8Array.from([4]).buffer,
        clientDataJSON: Uint8Array.from([5]).buffer,
        signature: Uint8Array.from([6]).buffer,
        userHandle: new TextEncoder().encode(userId).buffer
      },
      type: 'public-key',
      authenticatorAttachment: 'platform',
      getClientExtensionResults: () => ({})
    };
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: class PublicKeyCredential {}
    });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { get: async () => credential }
    });
  }, verifiedUser.id);

  let verificationRequest: Record<string, unknown> | null = null;
  await page.route('**/user/*/transition', async (route) => {
    const request = route.request().postDataJSON() as {
      type: string;
      payload: Record<string, unknown>;
    };
    if (request.type === 'login.options.requested') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'login.options.issued',
          payload: { options: loginOptions }
        })
      });
      return;
    }
    if (request.type === 'login.submitted') {
      verificationRequest = request.payload.credential as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'login.completed',
          payload: { user: verifiedUser }
        })
      });
      return;
    }
    await route.fulfill({ status: 400, body: '{}' });
  });

  await page.goto('/login');
  const passkeyState = page.getByTestId('passkey-state');
  await expect(passkeyState).toHaveAttribute('data-state', 'idle');
  await expect(page.getByTestId('passkey-login-button')).toBeVisible();
  await expect(page.getByTestId('create-account-button')).toBeVisible();

  await page.getByTestId('passkey-login-button').click();
  await page.waitForURL('http://127.0.0.1:4180/');

  expect(verificationRequest).toMatchObject({
    id: 'credential-id',
    rawId: 'AQID',
    type: 'public-key'
  });
});

test('the unified flow creates an account from the initial choices', async ({
  page
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: class PublicKeyCredential {}
    });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        get: async () => {
          throw new Error('Account creation must not request a login passkey.');
        },
        create: async () => ({
          id: 'credential-id',
          rawId: Uint8Array.from([1, 2, 3]).buffer,
          response: {
            attestationObject: Uint8Array.from([4]).buffer,
            clientDataJSON: Uint8Array.from([6]).buffer,
            getTransports: () => ['internal']
          },
          type: 'public-key',
          authenticatorAttachment: 'platform',
          getClientExtensionResults: () => ({})
        })
      }
    });
  });

  const requestedTransitions: string[] = [];
  await page.route('**/user/*/transition', async (route) => {
    const request = route.request().postDataJSON() as { type: string };
    requestedTransitions.push(request.type);
    if (request.type === 'registration.options.requested') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'registration.options.issued',
          payload: { options: registrationOptions }
        })
      });
      return;
    }
    if (request.type === 'registration.submitted') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'registration.completed',
          payload: { user: verifiedUser }
        })
      });
      return;
    }
    await route.fulfill({ status: 400, body: '{}' });
  });

  await page.goto('/login');
  await expect(page.getByTestId('passkey-state')).toHaveAttribute(
    'data-state',
    'idle'
  );
  await page.getByTestId('create-account-button').click();
  await page.waitForURL('http://127.0.0.1:4180/');

  expect(requestedTransitions).toEqual([
    'registration.options.requested',
    'registration.submitted'
  ]);
});

test('the unified flow creates an account after the passkey prompt is dismissed', async ({
  page
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: class PublicKeyCredential {}
    });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        get: async () => {
          throw new DOMException('No passkey selected.', 'NotAllowedError');
        },
        create: async () => ({
          id: 'credential-id',
          rawId: Uint8Array.from([1, 2, 3]).buffer,
          response: {
            attestationObject: Uint8Array.from([4]).buffer,
            clientDataJSON: Uint8Array.from([6]).buffer,
            getTransports: () => ['internal']
          },
          type: 'public-key',
          authenticatorAttachment: 'platform',
          getClientExtensionResults: () => ({})
        })
      }
    });
  });

  await page.route('**/user/*/transition', async (route) => {
    const request = route.request().postDataJSON() as { type: string };
    if (request.type === 'login.options.requested') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'login.options.issued',
          payload: { options: loginOptions }
        })
      });
      return;
    }
    if (request.type === 'registration.options.requested') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'registration.options.issued',
          payload: { options: registrationOptions }
        })
      });
      return;
    }
    if (request.type === 'registration.submitted') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'registration.completed',
          payload: { user: verifiedUser }
        })
      });
      return;
    }
    await route.fulfill({ status: 400, body: '{}' });
  });

  await page.goto('/login');
  await page.getByTestId('passkey-login-button').click();
  await expect(page.getByTestId('passkey-state')).toHaveAttribute(
    'data-state',
    'choosingPath'
  );

  await page.getByTestId('create-account-button').click();
  await page.waitForURL('http://127.0.0.1:4180/');
});

test('the unified flow links a device with a pairing code', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: class PublicKeyCredential {}
    });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        create: async () => ({
          id: 'credential-id',
          rawId: Uint8Array.from([1, 2, 3]).buffer,
          response: {
            attestationObject: Uint8Array.from([4]).buffer,
            clientDataJSON: Uint8Array.from([6]).buffer,
            getTransports: () => ['internal']
          },
          type: 'public-key',
          authenticatorAttachment: 'platform',
          getClientExtensionResults: () => ({})
        })
      }
    });
  });

  await page.route('**/pairing/*/transition', async (route) => {
    const request = route.request().postDataJSON() as { type: string };
    if (request.type === 'pairing.claim') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'pairing.claimed',
          payload: {
            userId: verifiedUser.id,
            pairingId: 'pairing-id',
            claimId: 'claim-id',
            claimSecret: 'claim-secret',
            expiresAt: Date.now() + 300_000
          }
        })
      });
      return;
    }
    await route.fulfill({ status: 400, body: '{}' });
  });

  await page.route('**/user/*/transition', async (route) => {
    const request = route.request().postDataJSON() as { type: string };
    if (request.type === 'pairing.registration.options.requested') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'pairing.registration.options.issued',
          payload: { options: registrationOptions }
        })
      });
      return;
    }
    if (request.type === 'pairing.registration.submitted') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'pairing.completed',
          payload: { user: verifiedUser }
        })
      });
      return;
    }
    await route.fulfill({ status: 400, body: '{}' });
  });

  await page.goto('/link');
  await page.getByLabel('Pairing words').fill('alpha bravo delta echo');
  await page.getByTestId('link-code-submit').click();

  await page.waitForURL('http://127.0.0.1:4180/');
});

test('the QR scanner starts the camera and releases it on cancel', async ({
  page
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: class PublicKeyCredential {}
    });
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext('2d');
    if (context) {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    const stream = canvas.captureStream(1);
    window.__cameraCalls = 0;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        window.__cameraCalls = (window.__cameraCalls ?? 0) + 1;
        return stream;
      }
    });
  });

  await page.goto('/link');
  await page.getByTestId('scan-qr-button').click();

  await expect(page.getByTestId('passkey-state')).toHaveAttribute(
    'data-substate',
    'readingQrCode'
  );
  await expect.poll(() => page.evaluate(() => window.__cameraCalls)).toBeGreaterThan(0);
  await expect
    .poll(() =>
      page.locator('video').evaluate((video: HTMLVideoElement) => {
        const stream = video.srcObject;
        if (stream instanceof MediaStream) {
          window.__cameraTracks = stream.getVideoTracks();
          return true;
        }
        return false;
      })
    )
    .toBe(true);

  await page.getByRole('button', { name: 'Cancel scan' }).click();

  await expect(page.getByTestId('passkey-state')).toHaveAttribute(
    'data-substate',
    'enteringCode'
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__cameraTracks?.every((track) => track.readyState === 'ended')
      )
    )
    .toBe(true);
});

test('the passkey frontend reports unsupported browsers', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: undefined
    });
  });

  await page.goto('/login');

  await expect(page.getByTestId('passkey-state')).toHaveAttribute(
    'data-state',
    'unsupported'
  );
  await expect(page.getByTestId('passkey-login-button')).toHaveCount(0);
});
