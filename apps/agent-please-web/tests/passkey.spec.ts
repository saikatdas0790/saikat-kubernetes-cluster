import { expect, test } from '@playwright/test';

const loginOptions = {
  challenge: 'Y2hhbGxlbmdl',
  rpId: 'localhost',
  allowCredentials: [],
  userVerification: 'required'
};

const verifiedUser = {
  id: 'user-id',
  name: 'ada@example.com',
  displayName: 'Ada Lovelace'
};

test('the passkey frontend completes the browser and API flow', async ({ page }) => {
  await page.addInitScript(() => {
    const fakeCredential = {
      id: 'credential-id',
      rawId: Uint8Array.from([1, 2, 3]).buffer,
      response: {
        authenticatorData: Uint8Array.from([4]).buffer,
        clientDataJSON: Uint8Array.from([5]).buffer,
        signature: Uint8Array.from([6]).buffer,
        userHandle: Uint8Array.from([7]).buffer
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
      value: { get: async () => fakeCredential }
    });
  });

  let verificationRequest: Record<string, unknown> | null = null;
  await page.route('**/api/auth/passkey/login/options', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(loginOptions)
    })
  );
  await page.route('**/api/auth/passkey/login/verify', async (route) => {
    verificationRequest = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ verified: true, user: verifiedUser })
    });
  });

  await page.goto('/login');
  const passkeyState = page.getByTestId('passkey-state');
  await expect(passkeyState).toHaveAttribute('data-state', 'idle');

  await page.getByTestId('passkey-login-button').click();

  await expect(passkeyState).toHaveAttribute('data-state', 'authenticated');
  await expect(page.getByText('Welcome, Ada Lovelace')).toBeVisible();
  expect(verificationRequest).toMatchObject({
    id: 'credential-id',
    rawId: 'AQID',
    type: 'public-key'
  });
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