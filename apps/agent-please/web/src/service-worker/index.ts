import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { self } from '$app/service-worker';
import { createActor, waitFor } from 'xstate';
import {
  serviceWorkerMachine,
  type ServiceWorkerEvent,
  type ServiceWorkerOutput,
  type ServiceWorkerPorts
} from './serviceWorkerMachine.js';

const cacheName = `agent-please-${version}`;
const assetPaths = [...immutable, ...assets].map(({ path }) =>
  `/${path}`.replace(/\/{2,}/g, '/')
);
const offlinePath =
  assetPaths.find((path) => path.endsWith('/offline.html')) ?? '/offline.html';

const ports: ServiceWorkerPorts = {
  cacheName,
  assetPaths,
  offlinePath,
  cacheAssets: async (name, paths) => {
    const cache = await caches.open(name);
    await cache.addAll(paths);
  },
  deleteOldCaches: async (name) => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((key) => key !== name).map((key) => caches.delete(key))
    );
  },
  skipWaiting: () => self.skipWaiting(),
  claimClients: () => self.clients.claim(),
  matchAsset: async (path) => {
    const cache = await caches.open(cacheName);
    return cache.match(path);
  },
  fetch: (request) => fetch(request),
  offlineResponse: async () => {
    const cache = await caches.open(cacheName);
    return cache.match(offlinePath);
  }
};

async function run(
  event: ServiceWorkerEvent
): Promise<ServiceWorkerOutput> {
  const actor = createActor(serviceWorkerMachine, {
    input: { event, ports }
  }).start();
  try {
    const snapshot = await waitFor(
      actor,
      (current) => current.status === 'done',
      { timeout: 30_000 }
    );
    return (
      snapshot.output ?? {
        type: 'error',
        error: new Error('The service worker machine produced no output.')
      }
    );
  } finally {
    actor.stop();
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    run({ type: 'install' }).then((output) => {
      if (output.type === 'error') throw output.error;
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    run({ type: 'activate' }).then((output) => {
      if (output.type === 'error') throw output.error;
    })
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    run({ type: 'fetch', request: event.request }).then((output) => {
      if (output.type === 'error') return Response.error();
      return output.response ?? fetch(event.request);
    })
  );
});