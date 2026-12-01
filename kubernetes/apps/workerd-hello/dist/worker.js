import { DurableObject } from 'cloudflare:workers';
let processIdentifier;
const counterMethods = { Allow: 'GET, POST', 'Cache-Control': 'no-store' };
export class HelloCounter extends DurableObject {
    async fetch(request) {
        processIdentifier ??= crypto.randomUUID();
        let count = (await this.ctx.storage.get('count')) ?? 0;
        if (request.method === 'POST') {
            count += 1;
            await this.ctx.storage.put('count', count);
        }
        return Response.json({ count, objectPod: processIdentifier });
    }
}
export default {
    async fetch(request, environment) {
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
        if (!response.ok)
            return response;
        const counterResponse = await response.json();
        return Response.json({ ...counterResponse, requestPod: processIdentifier }, { headers: counterMethods });
    },
};
