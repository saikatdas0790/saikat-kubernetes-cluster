import { expect, test } from '@playwright/test';

test('home page renders both products without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page).toHaveTitle('ATMZ — App studio behind Agent Please and OleOle');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('We build AI products for everyday life.');
  await expect(page.getByRole('link', { name: 'Explore Agent Please' })).toHaveAttribute('href', '/agent-please');
  await expect(page.getByRole('link', { name: 'Explore OleOle' })).toHaveAttribute('href', '/oleole');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    'ATMZ is an app studio building Agent Please and OleOle — AI products for everyday life.'
  );
  await context.close();
});

test('Agent Please page links to the web app and both stores', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/agent-please');
  await expect(page).toHaveTitle('Agent Please — Your personal agent, on your side');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Agent Please');
  await expect(page.getByRole('link', { name: 'Open the web app' })).toHaveAttribute('href', 'https://agentp.lease/login');
  await expect(page.getByRole('link', { name: 'App Store', exact: true })).toHaveAttribute(
    'href',
    'https://apps.apple.com/us/app/agent-please/id6846977567'
  );
  await expect(page.getByRole('link', { name: 'Google Play', exact: true })).toHaveAttribute(
    'href',
    'https://play.google.com/store/apps/details?id=com.atmzaiinformationtechnologyltd.agentplease'
  );
  await context.close();
});

test('OleOle page links to the product site and web app', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/oleole');
  await expect(page).toHaveTitle("OleOle — Your AI crew. They've got your back.");
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('OleOle');
  await expect(page.getByRole('link', { name: 'Open OleOle' })).toHaveAttribute('href', 'https://oleole.ai/');
  await expect(page.getByRole('link', { name: 'Launch web app' })).toHaveAttribute('href', 'https://oleole.ai/app/');
  await context.close();
});

test('health endpoint responds for container probes', async ({ request }) => {
  const response = await request.get('/healthz');
  expect(response.ok()).toBe(true);
  expect(await response.text()).toBe('ok');
});

test('sitemap and robots are served', async ({ request }) => {
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.ok()).toBe(true);
  expect(await sitemap.text()).toContain('https://atmz.ai/agent-please');

  const robots = await request.get('/robots.txt');
  expect(robots.ok()).toBe(true);
  expect(await robots.text()).toContain('Sitemap: https://atmz.ai/sitemap.xml');
});