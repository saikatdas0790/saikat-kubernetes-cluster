import { createActor, waitFor } from 'xstate';
import type { WorkerEnvironment } from './lib/types.js';
import { workerMachine } from './workerMachine.js';

export { Pairing } from './routes/pairing/pairing.js';
export { User } from './routes/user/user.js';

export default {
  async fetch(request: Request, environment: WorkerEnvironment): Promise<Response> {
    const actor = createActor(workerMachine, {
      input: { request, environment, currentTime: Date.now() }
    }).start();
    try {
      const snapshot = await waitFor(actor, (current) => current.status === 'done', {
        timeout: 30_000
      });
      if (!snapshot.output) {
        throw new Error('The worker machine completed without a response.');
      }
      return snapshot.output;
    } finally {
      actor.stop();
    }
  }
} satisfies ExportedHandler<WorkerEnvironment>;
