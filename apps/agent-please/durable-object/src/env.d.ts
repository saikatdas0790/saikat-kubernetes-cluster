import type { WorkerEnvironment } from './types.js';

declare global {
  namespace Cloudflare {
    interface Env extends WorkerEnvironment {}
    interface GlobalProps {
      mainModule: typeof import('./worker.js');
      durableNamespaces: 'User' | 'Pairing';
    }
  }
}
