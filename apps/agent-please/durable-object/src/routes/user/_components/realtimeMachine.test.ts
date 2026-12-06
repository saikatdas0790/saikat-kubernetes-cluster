import { createActor, waitFor } from 'xstate';
import { describe, expect, test, vi } from 'vitest';
import {
  realtimeMachine,
  type RealtimeEvent,
  type RealtimePorts
} from './realtimeMachine.js';
import type { RealtimeServerMessage } from '../../../lib/types.js';
import {
  realtimeSessionHeader,
  realtimeUserHeader
} from '../../../lib/types.js';

const client = { name: 'client' } as unknown as WebSocket;
const server = { name: 'server' } as unknown as WebSocket;

function createPorts(overrides: Partial<RealtimePorts> = {}) {
  return {
    createSocketPair: vi.fn(() => ({ client, server })),
    accept: vi.fn(),
    send: vi.fn(),
    close: vi.fn(),
    getSockets: vi.fn(() => []),
    readCounter: vi.fn(async () => 0),
    reportError: vi.fn(),
    now: vi.fn(() => 1_700_000_000_000),
    ...overrides
  } satisfies RealtimePorts;
}

async function runRealtime(
  event: RealtimeEvent,
  ports: RealtimePorts
): Promise<Response | null> {
  const actor = createActor(realtimeMachine, {
    input: { event, ports }
  }).start();
  const snapshot = await waitFor(
    actor,
    (current) => current.status === 'done'
  );
  actor.stop();
  return snapshot.output ?? null;
}

function connectionRequest(headers: Record<string, string> = {}) {
  return new Request('https://agentp.lease/user/user-id/ws', { headers });
}

const identityHeaders = {
  Upgrade: 'websocket',
  [realtimeUserHeader]: 'user-id',
  [realtimeSessionHeader]: 'session-id'
};

describe('realtime machine', () => {
  test('accepts a connection, attaches identity, and sends a snapshot', async () => {
    let acceptedServer: WebSocket | null = null;
    const ports = createPorts({
      createSocketPair: () => {
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
        acceptedServer = server;
        return { client, server };
      },
      readCounter: vi.fn(async () => 7)
    });

    const output = await runRealtime(
      { type: 'connection.requested', request: connectionRequest(identityHeaders) },
      ports
    );

    expect(output?.status).toBe(101);
    expect(ports.readCounter).toHaveBeenCalledWith('user-id', 'session-id');
    expect(ports.accept).toHaveBeenCalledWith(acceptedServer, {
      userId: 'user-id',
      sessionId: 'session-id',
      connectedAt: 1_700_000_000_000
    });
    expect(ports.send).toHaveBeenCalledWith(acceptedServer, {
      type: 'counter.snapshot',
      payload: { counter: 7, version: 7 }
    });
  });

  test('rejects non-WebSocket and unidentified connection requests', async () => {
    const notAnUpgrade = createPorts();
    const upgradeOutput = await runRealtime(
      {
        type: 'connection.requested',
        request: connectionRequest({
          [realtimeUserHeader]: 'user-id',
          [realtimeSessionHeader]: 'session-id'
        })
      },
      notAnUpgrade
    );
    expect(upgradeOutput?.status).toBe(426);
    expect(notAnUpgrade.accept).not.toHaveBeenCalled();
    expect(notAnUpgrade.readCounter).not.toHaveBeenCalled();

    const missingIdentity = createPorts();
    const identityOutput = await runRealtime(
      {
        type: 'connection.requested',
        request: connectionRequest({ Upgrade: 'websocket' })
      },
      missingIdentity
    );
    expect(identityOutput?.status).toBe(401);
    expect(missingIdentity.accept).not.toHaveBeenCalled();
  });

  test('rejects a connection whose session is no longer valid', async () => {
    const ports = createPorts({ readCounter: vi.fn(async () => null) });

    const output = await runRealtime(
      { type: 'connection.requested', request: connectionRequest(identityHeaders) },
      ports
    );

    expect(output?.status).toBe(401);
    expect(ports.accept).not.toHaveBeenCalled();
    expect(ports.send).not.toHaveBeenCalled();
  });

  test('answers counter reads and ignores other messages', async () => {
    const attachment = {
      userId: 'user-id',
      sessionId: 'session-id',
      connectedAt: 1
    };
    const ports = createPorts({ readCounter: vi.fn(async () => 3) });

    await runRealtime(
      {
        type: 'message.received',
        socket: server,
        data: '{"type":"counter.read"}',
        attachment
      },
      ports
    );
    expect(ports.readCounter).toHaveBeenCalledWith('user-id', 'session-id');
    expect(ports.send).toHaveBeenCalledWith(server, {
      type: 'counter.snapshot',
      payload: { counter: 3, version: 3 }
    });

    const ignored = createPorts();
    await runRealtime(
      {
        type: 'message.received',
        socket: server,
        data: '{"type":"counter.increment"}',
        attachment
      },
      ignored
    );
    expect(ignored.readCounter).not.toHaveBeenCalled();
    expect(ignored.send).not.toHaveBeenCalled();

    const noAttachment = createPorts();
    await runRealtime(
      {
        type: 'message.received',
        socket: server,
        data: '{"type":"counter.read"}',
        attachment: null
      },
      noAttachment
    );
    expect(noAttachment.readCounter).not.toHaveBeenCalled();

    for (const data of ['not json', 'null', '[]', '"counter.read"']) {
      const malformed = createPorts();
      await runRealtime(
        {
          type: 'message.received',
          socket: server,
          data,
          attachment
        },
        malformed
      );
      expect(malformed.readCounter).not.toHaveBeenCalled();
      expect(malformed.send).not.toHaveBeenCalled();
    }
  });

  test('closes with a sendable peer code and otherwise closes without one', async () => {
    const sendable = createPorts();
    await runRealtime(
      {
        type: 'close.received',
        socket: server,
        code: 1000,
        reason: 'done'
      },
      sendable
    );
    expect(sendable.close).toHaveBeenCalledWith(server, 1000, 'done');

    const abnormal = createPorts();
    await runRealtime(
      {
        type: 'close.received',
        socket: server,
        code: 1006,
        reason: ''
      },
      abnormal
    );
    expect(abnormal.close).toHaveBeenCalledWith(server);
  });

  test('reports errors and broadcasts counter updates to every socket', async () => {
    const error = new Error('socket failed');
    const reporting = createPorts();
    await runRealtime({ type: 'error.received', error }, reporting);
    expect(reporting.reportError).toHaveBeenCalledWith(error);

    const other = { name: 'other' } as unknown as WebSocket;
    const message: RealtimeServerMessage = {
      type: 'counter.updated',
      payload: { counter: 4, version: 4 }
    };
    const broadcasting = createPorts({
      getSockets: vi.fn(() => [server, other]),
      send: vi.fn((socket: WebSocket) => {
        if (socket === server) throw new Error('gone');
      })
    });
    await runRealtime({ type: 'counter.updated', message }, broadcasting);

    expect(broadcasting.send).toHaveBeenCalledWith(server, message);
    expect(broadcasting.send).toHaveBeenCalledWith(other, message);
  });
});