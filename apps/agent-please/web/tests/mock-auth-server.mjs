import http from 'node:http';

const user = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'user-00000000-0000-4000-8000-000000000001',
  displayName: 'Agent Please user'
};

const server = http.createServer((request, response) => {
  if (request.url === '/healthz') {
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('ok');
    return;
  }

  let body = '';
  request.setEncoding('utf8');
  request.on('data', (chunk) => {
    body += chunk;
  });
  request.on('end', () => {
    const message = body ? JSON.parse(body) : {};
    const authenticated =
      request.headers.cookie?.includes(
        'agent-please-test-session=1'
      ) === true;
    response.setHeader('content-type', 'application/json');

    if (message.type === 'session.read') {
      if (!authenticated) {
        response.writeHead(401);
        response.end('{}');
        return;
      }
      response.end(
        JSON.stringify({
          type: 'session.read',
          payload: { user }
        })
      );
      return;
    }

    if (message.type === 'live.session.requested') {
      if (!authenticated) {
        response.writeHead(401);
        response.end('{}');
        return;
      }
      response.end(
        JSON.stringify({
          type: 'live.session.created',
          payload: {
            sessionId: 'browser-test-session',
            provider: 'vertex-gemini',
            transport: {
              type: 'relay.websocket',
              url: 'ws://127.0.0.1:4182/live'
            }
          }
        })
      );
      return;
    }

    response.writeHead(400);
    response.end('{}');
  });
});

server.listen(4181, '127.0.0.1', () => {
  console.log('Mock Agent Please auth server listening on 4181');
});