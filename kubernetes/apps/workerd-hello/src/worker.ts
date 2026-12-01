import { DurableObject } from 'cloudflare:workers';

interface WorkerEnvironment {
  HELLO_COUNTER: DurableObjectNamespace<HelloCounter>;
  INITIAL_COUNTER_VALUE: string;
}

let processIdentifier: string | undefined;
const counterMethods = { Allow: 'GET, POST', 'Cache-Control': 'no-store' };

export class HelloCounter extends DurableObject<WorkerEnvironment> {
  constructor(context: DurableObjectState, environment: WorkerEnvironment) {
    super(context, environment);
    const { sql } = context.storage;
    sql.exec('CREATE TABLE IF NOT EXISTS counter (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), count INTEGER NOT NULL CHECK (count BETWEEN 0 AND 9007199254740991)) STRICT');
    sql.exec('INSERT INTO counter (singleton, count) VALUES (1, ?) ON CONFLICT(singleton) DO NOTHING', environment.INITIAL_COUNTER_VALUE);
  }

  async fetch(request: Request): Promise<Response> {
    processIdentifier ??= crypto.randomUUID();
    const { count } = this.ctx.storage.sql.exec<{ count: number }>(request.method === 'POST'
      ? 'UPDATE counter SET count = count + 1 WHERE singleton = 1 RETURNING count'
      : 'SELECT count FROM counter WHERE singleton = 1').one();
    return Response.json({ count, objectPod: processIdentifier });
  }
}

export default {
  async fetch(request: Request, environment: WorkerEnvironment): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/') {
      return request.method === 'GET'
        ? new Response('Hello, world!\n')
        : new Response('Method not allowed\n', { status: 405, headers: { Allow: 'GET' } });
    }
    if (pathname !== '/counter') {
      return new Response('Not found\n', { status: 404 });
    }
    if (request.method !== 'GET' && request.method !== 'POST') {
      return new Response('Method not allowed\n', { status: 405, headers: counterMethods });
    }
    processIdentifier ??= crypto.randomUUID();
    const object = environment.HELLO_COUNTER.getByName('hello-world');
    const response = await object.fetch(new Request(request.url, { method: request.method }));
    if (!response.ok) return response;
    const counterResponse = await response.json<{ count: number; objectPod: string }>();
    return Response.json({ ...counterResponse, requestPod: processIdentifier }, { headers: counterMethods });
  },
} satisfies ExportedHandler<WorkerEnvironment>;
