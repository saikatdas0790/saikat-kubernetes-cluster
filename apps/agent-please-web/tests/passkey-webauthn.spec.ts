import { expect, test } from '@playwright/test';

const verifiedUser = {
  id: 'user-id',
  name: 'ada@example.com',
  displayName: 'Ada Lovelace'
};

test('the passkey frontend works with a Chromium virtual authenticator', async ({ page }) => {
  const client = await page.context().newCDPSession(page);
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

  await page.goto('http://localhost:4180/login');
  const credentialId = await page.evaluate(async () => {
    const credential = await navigator.credentials.create({
      publicKey: {
        challenge: Uint8Array.from([1, 2, 3, 4]),
        rp: { id: 'localhost', name: 'Agent Please' },
        user: {
          id: Uint8Array.from([5, 6, 7, 8]),
          name: 'ada@example.com',
          displayName: 'Ada Lovelace'
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 }
        ],
        authenticatorSelection: {
          residentKey: 'required',
          userVerification: 'required'
        },
        timeout: 60_000
      }
    });
    if (!credential) throw new Error('Credential creation failed');
    return credential.id;
  });

  await page.route('**/api/auth/passkey/login/options', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        challenge: 'Y2hhbGxlbmdl',
        rpId: 'localhost',
        allowCredentials: [
          { id: credentialId, type: 'public-key', transports: ['internal'] }
        ],
        userVerification: 'required'
      })
    })
  );
  await page.route('**/api/auth/passkey/login/verify', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ verified: true, user: verifiedUser })
    })
  );

  const passkeyState = page.getByTestId('passkey-state');
  await expect(passkeyState).toHaveAttribute('data-state', 'idle');
  await page.getByTestId('passkey-login-button').click();

  await expect(passkeyState).toHaveAttribute('data-state', 'authenticated');
  await expect(page.getByText('Welcome, Ada Lovelace')).toBeVisible();
});