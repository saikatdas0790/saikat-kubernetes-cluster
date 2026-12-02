import http from 'node:http';

let count = 7;

const server = http.createServer((request, response) => {
  if (request.url !== '/counter') {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('not found\n');
    return;
  }
  if (request.method !== 'GET' && request.method !== 'POST') {
    response.writeHead(405, { allow: 'GET, POST' });
    response.end();
    return;
  }
  if (request.method === 'POST') count += 1;
  response.writeHead(200, {
    'cache-control': 'no-store',
    'content-type': 'application/json'
  });
  response.end(
    JSON.stringify({
      count,
      objectPod: 'test-object-pod',
      requestPod: 'test-request-pod'
    })
  );
});

server.listen(4181, '127.0.0.1');