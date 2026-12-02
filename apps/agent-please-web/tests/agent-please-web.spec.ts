import { expect, test } from '@playwright/test';

test('the counter can be viewed and incremented', async ({ page }) => {
  await page.goto('/');
  const counterValue = page.getByTestId('counter-value');
  await expect(counterValue).toHaveText(/^\d+$/);
  const previousCount = Number(await counterValue.textContent());

  await page.getByRole('button', { name: 'Increment counter' }).click();

  await expect(counterValue).toHaveText(String(previousCount + 1));
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
});