import { expect, test } from '@playwright/test';

const desktopUser = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'user-00000000-0000-4000-8000-000000000001',
  displayName: 'Desktop User'
};

function desktopSignInUrl(redirectUri = 'agentplease://auth/callback') {
  const params = new URLSearchParams({
    state: 'desktop-state',
    code_challenge: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ',
    code_challenge_method: 'S256',
    redirect_uri: redirectUri
  });
  return `/desktop/sign-in?${params.toString()}`;
}

test('desktop sign-in creates a handoff from the existing session', async ({
  page
}) => {
  let handoffRequest: Record<string, unknown> | null = null;
  await page.route('**/desktop/handoff', async (route) => {
    handoffRequest = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        type: 'desktop.handoff.created',
        payload: {
          code: 'desktop-code',
          expiresAt: 1_800_000_000_000,
          user: desktopUser
        }
      })
    });
  });

  await page.goto(desktopSignInUrl());

  await expect(page.getByTestId('desktop-handoff-state')).toHaveAttribute(
    'data-state',
    'readyToReturn'
  );
  await expect(page.getByTestId('desktop-handoff-ready')).toContainText(
    'Desktop User'
  );
  await expect(page.getByTestId('desktop-return-button')).toBeVisible();
  await expect(page).toHaveURL(/\/desktop\/sign-in\?/);
  expect(handoffRequest).toMatchObject({
    code_challenge: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ',
    code_challenge_method: 'S256',
    redirect_uri: 'agentplease://auth/callback'
  });
});

test('desktop sign-in waits for passkey authentication after a 401', async ({
  page
}) => {
  await page.route('**/desktop/handoff', async (route) => {
    await route.fulfill({ status: 401, body: '' });
  });

  await page.goto(desktopSignInUrl('http://127.0.0.1:49152/callback'));

  await expect(page.getByTestId('desktop-handoff-state')).toHaveAttribute(
    'data-state',
    'awaitingAuthentication'
  );
  await expect(page.getByTestId('passkey-login-button')).toBeVisible();
  await expect(page).toHaveURL(/\/desktop\/sign-in\?/);
});

test('desktop sign-in returns the handoff code and state to the loopback callback', async ({
  page
}) => {
  await page.route('**/desktop/handoff', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        type: 'desktop.handoff.created',
        payload: {
          code: 'desktop-code',
          expiresAt: 1_800_000_000_000,
          user: desktopUser
        }
      })
    });
  });
  await page.route('**/callback?*', async (route) => {
    await route.fulfill({ status: 200, body: 'desktop callback received' });
  });

  await page.goto(desktopSignInUrl('http://127.0.0.1:4180/callback'));
  await expect(page.getByTestId('desktop-return-button')).toBeVisible();
  await page.getByTestId('desktop-return-button').click();

  await page.waitForURL(/\/callback\?/);
  const callbackUrl = new URL(page.url());
  expect(callbackUrl.origin).toBe('http://127.0.0.1:4180');
  expect(callbackUrl.pathname).toBe('/callback');
  expect(callbackUrl.searchParams.get('code')).toBe('desktop-code');
  expect(callbackUrl.searchParams.get('state')).toBe('desktop-state');
});

test('desktop sign-in completes the handoff after passkey authentication', async ({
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
  }, desktopUser.id);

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
              allowCredentials: [],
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
          payload: { user: desktopUser }
        })
      });
      return;
    }
    await route.fulfill({ status: 400, body: '{}' });
  });

  let handoffRequestCount = 0;
  await page.route('**/desktop/handoff', async (route) => {
    handoffRequestCount += 1;
    if (handoffRequestCount === 1) {
      await route.fulfill({ status: 401, body: '' });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        type: 'desktop.handoff.created',
        payload: {
          code: 'desktop-code',
          expiresAt: 1_800_000_000_000,
          user: desktopUser
        }
      })
    });
  });

  await page.goto(desktopSignInUrl());
  await expect(page.getByTestId('desktop-handoff-state')).toHaveAttribute(
    'data-state',
    'awaitingAuthentication'
  );
  await page.getByTestId('passkey-login-button').click();

  await expect(page.getByTestId('desktop-handoff-state')).toHaveAttribute(
    'data-state',
    'readyToReturn'
  );
  await expect(page.getByTestId('desktop-handoff-ready')).toContainText(
    'Desktop User'
  );
  await expect(page).toHaveURL(/\/desktop\/sign-in\?/);
  expect(handoffRequestCount).toBe(2);
});