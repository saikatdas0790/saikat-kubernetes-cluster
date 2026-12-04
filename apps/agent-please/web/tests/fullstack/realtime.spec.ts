import { expect, test } from '@playwright/test';

test('an increment reaches a second tab through the realtime socket', async ({
  context,
  page
}) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  const client = await context.newCDPSession(page);
  await client.send('WebAuthn.enable');
  await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true
    }
  });

  await page.goto('/login');
  await page.getByTestId('create-account-button').click();
  await expect(page).toHaveURL('http://localhost:5173/');
  await expect(page.getByTestId('user-counter-value')).toHaveText('0');
  await expect(page.getByTestId('user-counter-state')).toHaveAttribute(
    'data-realtime-state',
    'live'
  );

  const secondTab = await context.newPage();
  await secondTab.goto('/');
  await expect(secondTab.getByTestId('user-counter-value')).toHaveText('0');
  await expect(secondTab.getByTestId('user-counter-state')).toHaveAttribute(
    'data-realtime-state',
    'live'
  );

  await page.getByTestId('user-counter-increment').click();

  await expect(page.getByTestId('user-counter-value')).toHaveText('1');
  await expect(secondTab.getByTestId('user-counter-value')).toHaveText('1');
  expect(consoleErrors).toEqual([]);
});