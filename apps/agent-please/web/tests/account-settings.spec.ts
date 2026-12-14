import { expect, test } from '@playwright/test';

declare global {
  interface Window {
    __accountMetadataSignals?: unknown[];
  }
}

const initialUser = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'user-00000000-0000-4000-8000-000000000001',
  displayName: 'Agent Please user'
};

async function signIn(page: import('@playwright/test').Page) {
  await page.context().addCookies([
    {
      name: 'agent-please-test-session',
      value: '1',
      domain: '127.0.0.1',
      path: '/'
    }
  ]);
}

test('account settings saves WebAuthn metadata and signals the provider', async ({
  page
}) => {
  await signIn(page);
  await page.addInitScript(() => {
    window.__accountMetadataSignals = [];
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: class PublicKeyCredential {
        static signalCurrentUserDetails(options: unknown) {
          window.__accountMetadataSignals?.push(options);
          return Promise.resolve();
        }
      }
    });
  });

  let updateRequest: Record<string, unknown> | null = null;
  await page.route('**/user/*/transition', async (route) => {
    const request = route.request().postDataJSON() as {
      type: string;
      payload: Record<string, unknown>;
    };
    if (request.type === 'account.profile.update') {
      updateRequest = request;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'account.profile.updated',
          payload: {
            user: {
              id: initialUser.id,
              name: request.payload.name,
              displayName: request.payload.displayName
            }
          }
        })
      });
      return;
    }
    await route.continue();
  });

  await page.goto('/settings');
  await expect(
    page.getByRole('link', { name: 'Privacy policy' })
  ).toHaveAttribute('href', '/privacy');
  await expect(
    page.getByRole('link', { name: 'Account deletion instructions' })
  ).toHaveAttribute('href', '/account-deletion');
  await page.getByLabel('Account name').fill('Ada Lovelace');
  await page.getByRole('button', { name: 'Save account details' }).click();

  await expect(
    page.getByText('Account details saved. Your passkey provider may apply')
  ).toBeVisible();
  expect(updateRequest).toMatchObject({
    type: 'account.profile.update',
    payload: {
      name: 'Ada Lovelace',
      displayName: 'Ada Lovelace'
    }
  });
  expect(
    await page.evaluate(() => window.__accountMetadataSignals)
  ).toEqual([
    {
      rpId: '127.0.0.1',
      userId: 'MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAx',
      name: 'Ada Lovelace',
      displayName: 'Ada Lovelace'
    }
  ]);
});

test('account settings deletes the account after confirmation', async ({
  page
}) => {
  await signIn(page);
  let deleteRequest: Record<string, unknown> | null = null;
  await page.route('**/user/*/transition', async (route) => {
    const request = route.request().postDataJSON() as {
      type: string;
      payload: Record<string, unknown>;
    };
    if (request.type === 'account.delete') {
      deleteRequest = request;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'account.deleted',
          payload: {}
        })
      });
      return;
    }
    await route.continue();
  });

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Delete account' }).click();
  await page.getByRole('button', { name: 'Yes, delete my account' }).click();

  await expect(
    page.getByRole('heading', { name: 'Account deleted' })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Return to sign in' })
  ).toBeVisible();
  expect(deleteRequest).toMatchObject({
    type: 'account.delete',
    payload: {}
  });
});

test('account settings surfaces the server error', async ({ page }) => {
  await signIn(page);
  await page.route('**/user/*/transition', async (route) => {
    const request = route.request().postDataJSON() as { type: string };
    if (request.type === 'account.profile.update') {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'account.profile.update.failed',
          payload: {
            error: {
              code: 'invalid_account_profile',
              message: 'The account name is too long.',
              retryable: false
            }
          }
        })
      });
      return;
    }
    await route.continue();
  });

  await page.goto('/settings');
  await page.getByLabel('Account name').fill('Ada Lovelace');
  await page.getByRole('button', { name: 'Save account details' }).click();

  await expect(page.getByRole('alert')).toHaveText(
    'The account name is too long.'
  );
});