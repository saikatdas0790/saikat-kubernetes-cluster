import { expect, test } from '@playwright/test';

test('the home page offers passkey sign-in when there is no session', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByTestId('sign-in-prompt')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with a passkey' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create an account' })).toBeVisible();
});
