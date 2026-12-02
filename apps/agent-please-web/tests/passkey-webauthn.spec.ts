import { expect, test } from '@playwright/test';

const verifiedUser = {
  id: '00000000-0000-4000-8000-000000000002',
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
  const credentialId = await page.evaluate(async (userId) => {
    const credential = await navigator.credentials.create({
      publicKey: {
        challenge: Uint8Array.from([1, 2, 3, 4]),
        rp: { id: 'localhost', name: 'Agent Please' },
        user: {
          id: new TextEncoder().encode(userId),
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
  }, verifiedUser.id);

  await page.route('**/user/*/transition', async (route) => {
    const request = route.request().postDataJSON() as { type: string };
    if (request.type === 'login.options.requested') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'login.options.issued',
          payload: {
            options: {
              challenge: 'Y2hhbGxlbmdl',
              rpId: 'localhost',
              allowCredentials: [
                { id: credentialId, type: 'public-key', transports: ['internal'] }
              ],
              userVerification: 'required'
            }
          }
        })
      });
      return;
    }
    if (request.type === 'login.submitted') {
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

  const passkeyState = page.getByTestId('passkey-state');
  await expect(passkeyState).toHaveAttribute('data-state', 'idle');
  await page.getByTestId('passkey-login-button').click();

  await expect(passkeyState).toHaveAttribute('data-state', 'authenticated');
  await expect(page.getByText('Welcome, Ada Lovelace')).toBeVisible();
});
