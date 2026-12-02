import { expect, test } from '@playwright/test';

const verifiedUser = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'ada@example.com',
  displayName: 'Ada Lovelace'
};

const loginOptions = {
  challenge: 'Y2hhbGxlbmdl',
  rpId: 'localhost',
  allowCredentials: [],
  userVerification: 'required'
};

test('the passkey frontend completes the browser and transition flow', async ({ page }) => {
  await page.addInitScript((userId) => {
    const fakeCredential = {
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
      value: { get: async () => fakeCredential }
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
