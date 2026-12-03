import { expect, test } from '@playwright/test';

test('the home page offers passkey continuation and device linking', async ({
  page
}) => {
  await page.goto('/');

  await expect(page.getByTestId('sign-in-prompt')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Continue with passkey' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Link this device' })).toBeVisible();
});
