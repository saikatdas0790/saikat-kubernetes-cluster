import { expect, test } from '@playwright/test';

test('the home page offers passkey continuation and device linking', async ({
  page
}) => {
  await page.goto('/');

  await expect(page.getByTestId('sign-in-prompt')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Continue with passkey' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Link this device' })).toBeVisible();
});

test('home navigation uses real URLs and browser history', async ({
  page
}) => {
  await page.goto('/');

  await page.getByRole('link', { name: 'Continue with passkey' }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
});

for (const route of ['/live', '/link-device']) {
  test(`the protected ${route} route sends signed-out visitors to sign in`, async ({
    page
  }) => {
    await page.goto(route);

    await expect(page).toHaveURL(/\/login$/);
  });
}

test('the associated-domain file authorizes native passkeys', async ({
  request
}) => {
  const response = await request.get('/.well-known/apple-app-site-association');

  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({
    webcredentials: {
      apps: ['78Q48Y9XW2.com.atmzaiinformationtechnologyltd.agentpleaseios']
    }
  });
});

for (const route of ['/', '/login']) {
  test(`Agent P renders as a 3D WebP on ${route}`, async ({ page }) => {
    await page.goto(route);

    const mascot = page.getByRole('img', {
      name: 'Agent P the panda waving hello'
    });
    await expect(mascot).toBeVisible();
    await expect(mascot).toHaveAttribute(
      'src',
      /\/agent-p\/agent-p-3d-welcome\.webp$/
    );
    await expect
      .poll(() => mascot.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
  });
}
