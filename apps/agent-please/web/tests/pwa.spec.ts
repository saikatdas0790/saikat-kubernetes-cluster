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

test('renders the saved local counter on a cold offline boot', async ({
  context,
  page
}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    if (!registration.active) throw new Error('The service worker is not active.');

    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('agent-please-counter', 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('projections')) {
          db.createObjectStore('projections', { keyPath: 'userId' });
        }
        if (!db.objectStoreNames.contains('pendingMutations')) {
          const store = db.createObjectStore('pendingMutations', {
            keyPath: 'commandId'
          });
          store.createIndex('byUserId', 'userId');
        }
        if (!db.objectStoreNames.contains('outbox')) {
          const store = db.createObjectStore('outbox', {
            keyPath: 'commandId'
          });
          store.createIndex('byUserId', 'userId');
        }
        if (!db.objectStoreNames.contains('observations')) {
          db.createObjectStore('observations', { keyPath: 'userId' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(
        ['meta', 'projections', 'pendingMutations', 'outbox', 'observations'],
        'readwrite'
      );
      transaction.objectStore('meta').put({
        key: 'lastUserId',
        value: 'offline-user'
      });
      transaction.objectStore('projections').put({
        userId: 'offline-user',
        user: {
          id: 'offline-user',
          name: 'ada@example.com',
          displayName: 'Ada Lovelace'
        },
        counter: 4,
        version: 4,
        pendingCount: 1,
        revision: 1
      });
      transaction.objectStore('pendingMutations').put({
        commandId: 'offline-command',
        userId: 'offline-user',
        delta: 1,
        createdAt: 0
      });
      transaction.objectStore('outbox').put({
        commandId: 'offline-command',
        userId: 'offline-user',
        type: 'counter.increment',
        payload: { commandId: 'offline-command' },
        attempts: 0,
        nextAttemptAt: 0,
        createdAt: 0,
        lastError: null
      });
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();
  });

  await context.setOffline(true);
  await page.reload();

  await expect(page).toHaveTitle('Agent Please · Offline');
  await expect(page.locator('.counter')).toHaveText('5');
  await expect(
    page.getByText('1 increment saved on this device and waiting to sync.')
  ).toBeVisible();

  await context.setOffline(false);
});