import { createActor, waitFor } from 'xstate';
import { describe, expect, test, vi } from 'vitest';
import {
  serviceWorkerMachine,
  type ServiceWorkerEvent,
  type ServiceWorkerOutput,
  type ServiceWorkerPorts
} from './serviceWorkerMachine.js';

function createPorts(overrides: Partial<ServiceWorkerPorts> = {}) {
  return {
    cacheName: 'agent-please-test',
    assetPaths: ['/app.js', '/offline.html'],
    offlinePath: '/offline.html',
    cacheAssets: vi.fn(async () => {}),
    deleteOldCaches: vi.fn(async () => {}),
    skipWaiting: vi.fn(async () => {}),
    claimClients: vi.fn(async () => {}),
    matchAsset: vi.fn(async () => undefined),
    fetch: vi.fn(async () => new Response('network')),
    offlineResponse: vi.fn(async () => new Response('offline')),
    ...overrides
  } satisfies ServiceWorkerPorts;
}

async function run(
  event: ServiceWorkerEvent,
  ports: ServiceWorkerPorts
): Promise<ServiceWorkerOutput> {
  const actor = createActor(serviceWorkerMachine, {
    input: { event, ports }
  }).start();
  const snapshot = await waitFor(actor, (state) => state.status === 'done');
  actor.stop();
  return (
    snapshot.output ?? {
      type: 'error',
      error: new Error('The service worker machine produced no output.')
    }
  );
}

function navigationRequest(url: string): Request {
  const request = new Request(url);
  Object.defineProperty(request, 'mode', { value: 'navigate' });
  return request;
}

describe('service worker machine', () => {
  test('caches assets and skips waiting during install', async () => {
    const order: string[] = [];
    const ports = createPorts({
      cacheAssets: async () => {
        order.push('cacheAssets');
      },
      skipWaiting: async () => {
        order.push('skipWaiting');
      }
    });

    const output = await run({ type: 'install' }, ports);

    expect(output).toEqual({ type: 'response', response: null });
    expect(order).toEqual(['cacheAssets', 'skipWaiting']);
  });

  test('deletes old caches and claims clients during activate', async () => {
    const order: string[] = [];
    const ports = createPorts({
      deleteOldCaches: async () => {
        order.push('deleteOldCaches');
      },
      claimClients: async () => {
        order.push('claimClients');
      }
    });

    const output = await run({ type: 'activate' }, ports);

    expect(output).toEqual({ type: 'response', response: null });
    expect(order).toEqual(['deleteOldCaches', 'claimClients']);
  });

  test('serves cached assets and falls back to the network', async () => {
    const cachedPorts = createPorts({
      matchAsset: async () => new Response('cached')
    });
    const cached = await run(
      {
        type: 'fetch',
        request: new Request('https://app.test/app.js')
      },
      cachedPorts
    );
    expect(cached.type).toBe('response');
    if (cached.type === 'response') {
      expect(await cached.response?.text()).toBe('cached');
    }
    expect(cachedPorts.fetch).not.toHaveBeenCalled();

    const networkPorts = createPorts();
    const network = await run(
      {
        type: 'fetch',
        request: new Request('https://app.test/app.js')
      },
      networkPorts
    );
    expect(network.type).toBe('response');
    if (network.type === 'response') {
      expect(await network.response?.text()).toBe('network');
    }
    expect(networkPorts.fetch).toHaveBeenCalledOnce();
  });

  test('serves navigations from the network and falls back to offline', async () => {
    const networkPorts = createPorts({
      fetch: async () => new Response('page')
    });
    const network = await run(
      {
        type: 'fetch',
        request: navigationRequest('https://app.test/')
      },
      networkPorts
    );
    expect(network.type).toBe('response');
    if (network.type === 'response') {
      expect(await network.response?.text()).toBe('page');
    }

    const offlinePorts = createPorts({
      fetch: async () => {
        throw new Error('offline');
      },
      offlineResponse: vi.fn(async () => new Response('offline page'))
    });
    const offline = await run(
      {
        type: 'fetch',
        request: navigationRequest('https://app.test/')
      },
      offlinePorts
    );
    expect(offline.type).toBe('response');
    if (offline.type === 'response') {
      expect(await offline.response?.text()).toBe('offline page');
    }
    expect(offlinePorts.offlineResponse).toHaveBeenCalledWith('/');
  });

  test('ignores non-asset non-navigation requests', async () => {
    const ports = createPorts();

    const output = await run(
      {
        type: 'fetch',
        request: new Request('https://app.test/user/anonymous/transition')
      },
      ports
    );

    expect(output).toEqual({ type: 'response', response: null });
    expect(ports.fetch).not.toHaveBeenCalled();
  });

  test('reports cache failures as output errors', async () => {
    const failure = new Error('cache unavailable');
    const ports = createPorts({
      cacheAssets: async () => {
        throw failure;
      }
    });

    const output = await run({ type: 'install' }, ports);

    expect(output).toEqual({ type: 'error', error: failure });
  });
});