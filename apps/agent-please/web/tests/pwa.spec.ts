import { expect, test } from '@playwright/test';

test('serves an installable web app manifest and icons', async ({
  request
}) => {
  const response = await request.get('/manifest.webmanifest');
  expect(response.ok()).toBe(true);
  expect(response.headers()['content-type']).toContain(
    'application/manifest+json'
  );

  const manifest = await response.json();
  expect(manifest).toMatchObject({
    name: 'Agent Please',
    short_name: 'Agent Please',
    start_url: '/',
    display: 'standalone'
  });
  expect(manifest.icons).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ sizes: '192x192', type: 'image/png' }),
      expect.objectContaining({ sizes: '512x512', type: 'image/png' }),
      expect.objectContaining({ purpose: 'maskable' })
    ])
  );

  for (const icon of manifest.icons as { src: string }[]) {
    const iconResponse = await request.get(icon.src);
    expect(iconResponse.ok()).toBe(true);
    expect(iconResponse.headers()['content-type']).toContain('image/png');
  }
});

test('registers the service worker and serves an offline page', async ({
  context,
  page
}) => {
  await page.goto('/');
  const scope = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.scope;
  });
  expect(scope).toBe('http://127.0.0.1:4180/');

  await context.setOffline(true);
  await page.reload();

  await expect(page).toHaveTitle('Agent Please · Offline');
  await expect(
    page.getByRole('heading', { name: 'You’re offline' })
  ).toBeVisible();

  await context.setOffline(false);
});

test('serves the static offline page after a cold offline boot', async ({
  context,
  page
}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();

  await expect(page).toHaveTitle('Agent Please · Offline');
  await expect(
    page.getByRole('heading', { name: 'You’re offline' })
  ).toBeVisible();

  await context.setOffline(false);
});