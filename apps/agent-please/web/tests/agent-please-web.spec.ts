import { expect, test } from '@playwright/test';

test('the home page offers passkey continuation and device linking', async ({
  page
}) => {
  await page.goto('/');

  await expect(page.getByTestId('sign-in-prompt')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Continue with passkey' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Link this device' })).toBeVisible();
});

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
  test(`Agent P renders as an SVG on ${route}`, async ({ page }) => {
    await page.goto(route);

    const mascot = page.getByRole('img', { name: 'Agent P the panda' });
    await expect(mascot).toBeVisible();
    await expect(mascot).toHaveAttribute('src', /(?:\.svg$|^data:image\/svg\+xml)/);
    await expect.poll(() => mascot.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
  });
}
