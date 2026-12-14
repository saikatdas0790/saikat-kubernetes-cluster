import { expect, test } from '@playwright/test';
import {
  agentPStory,
  capabilities,
  investorPage,
  legalPages,
  marketingSite
} from '../src/lib/marketingContent.ts';

test('the signed-out home page is the indexable product pitch', async ({
  page
}) => {
  await page.goto('/');

  await expect(page).toHaveTitle(marketingSite.title);
  await expect(page.locator('meta[name="description"]')).toHaveCount(1);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    marketingSite.description
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `${marketingSite.url}/`
  );
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Ask kindly. Get things done.'
    })
  ).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);

  const structuredData = await page
    .locator('script[type="application/ld+json"]')
    .textContent();
  expect(JSON.parse(structuredData ?? '')).toMatchObject({
    '@context': 'https://schema.org'
  });
});

test('the landing page tells the Agent P name story', async ({ page }) => {
  await page.goto('/');

  await expect(
    page.getByRole('heading', { name: agentPStory.title })
  ).toBeVisible();
  await expect(
    page.getByText('AP on the business card.', { exact: false })
  ).toBeVisible();
  await expect(
    page.getByRole('img', { name: 'Agent P adjusting a very small bow tie' })
  ).toBeVisible();
});

test('visitors can move from the pitch to the capability index', async ({
  page
}) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Explore all capabilities' }).click();

  await expect(page).toHaveURL(/\/capabilities$/);
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'A personal agent, built around you.'
    })
  ).toBeVisible();
});

for (const capability of capabilities) {
  test(`the ${capability.shortTitle} page has unique search metadata`, async ({
    page
  }) => {
    const path = `/capabilities/${capability.slug}`;
    await page.goto(path);

    await expect(page).toHaveTitle(`${capability.title} — Agent Please`);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      capability.metaDescription
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${marketingSite.url}${path}`
    );
    await expect(
      page.getByRole('heading', { level: 1, name: capability.title })
    ).toBeVisible();
    await expect(page.locator('time')).toHaveAttribute(
      'datetime',
      capability.updatedAt
    );
  });
}

test('the investor overview is public and describes the product thesis', async ({
  page
}) => {
  await page.goto('/investors');

  await expect(page).toHaveTitle(investorPage.title);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    investorPage.description
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `${marketingSite.url}/investors`
  );
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Personal AI should work for the person.'
    })
  ).toBeVisible();
});

for (const page of Object.values(legalPages)) {
  test(`the ${page.path} trust page is public and has unique metadata`, async ({
    page: browserPage
  }) => {
    await browserPage.goto(page.path);

    await expect(browserPage).toHaveTitle(page.title);
    await expect(
      browserPage.locator('meta[name="description"]')
    ).toHaveAttribute('content', page.description);
    await expect(
      browserPage.locator('link[rel="canonical"]')
    ).toHaveAttribute('href', `${marketingSite.url}${page.path}`);
    await expect(
      browserPage.locator('main h1')
    ).toBeVisible();
    await expect(
      browserPage.getByRole('navigation', { name: 'On this page' })
    ).toBeVisible();
    await expect(
      browserPage.locator('footer').getByRole('link', {
        name: 'Privacy policy'
      })
    ).toBeVisible();
  });
}

test('the account-deletion resource is reachable without the mobile app', async ({
  page
}) => {
  await page.goto('/account-deletion');

  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Delete your account and your data.'
    })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Open Agent Please settings' })
  ).toHaveAttribute('href', '/settings');
  await expect(
    page.getByRole('link', { name: 'Sign in to Agent Please' })
  ).toHaveAttribute('href', '/login');
  await expect(
    page.getByRole('link', { name: 'Email a deletion request' })
  ).toHaveAttribute(
    'href',
    'mailto:agent-please@atmz.ai?subject=Agent%20Please%20account%20deletion'
  );
});

test('the sitemap covers every public capability without exposing app routes', async ({
  request
}) => {
  const response = await request.get('/sitemap.xml');

  expect(response.ok()).toBe(true);
  expect(response.headers()['content-type']).toMatch(/xml/);

  const sitemap = await response.text();
  const publicPaths = [
    '/',
    '/capabilities',
    ...capabilities.map(
      (capability) => `/capabilities/${capability.slug}`
    ),
    '/investors',
    ...Object.values(legalPages).map((page) => page.path)
  ];

  for (const path of publicPaths) {
    expect(sitemap).toContain(`<loc>${marketingSite.url}${path}</loc>`);
  }
  expect(sitemap).not.toContain(`<loc>${marketingSite.url}/live</loc>`);
  expect(sitemap).not.toContain(
    `<loc>${marketingSite.url}/link-device</loc>`
  );
});

test('robots points crawlers to the sitemap', async ({ request }) => {
  const response = await request.get('/robots.txt');

  expect(response.ok()).toBe(true);
  expect(await response.text()).toContain(
    `Sitemap: ${marketingSite.url}/sitemap.xml`
  );
});