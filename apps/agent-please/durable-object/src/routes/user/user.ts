import { DurableObject } from 'cloudflare:workers';
import { createActor, waitFor, type Actor } from 'xstate';
import type { WorkerEnvironment } from '../../lib/types.js';
import {
  userFetchMachine,
  userMachine,
  type UserCommand,
  type UserResult
} from './_components/userMachine.js';

type SignalingRole = 'desktop' | 'controller';

type SignalingAttachment = {
  userId: string;
  deviceId: string;
  role: SignalingRole;
  name: string;
};

const signalingPathPattern = /^\/user\/([^/]{1,200})\/signaling$/;

function readSignalingAttachment(
  socket: WebSocket
): SignalingAttachment | null {
  try {
    const value = socket.deserializeAttachment() as
      | Partial<SignalingAttachment>
      | null;
    if (
      !value ||
      typeof value.userId !== 'string' ||
      typeof value.deviceId !== 'string' ||
      (value.role !== 'desktop' && value.role !== 'controller') ||
      typeof value.name !== 'string'
    ) {
      return null;
    }
    return {
      userId: value.userId,
      deviceId: value.deviceId,
      role: value.role,
      name: value.name
    };
  } catch {
    return null;
  }
}

function broadcastSignalingPresence(state: DurableObjectState): void {
  const sockets = state.getWebSockets();
  const devices = sockets
    .map((socket) => readSignalingAttachment(socket))
    .filter((attachment): attachment is SignalingAttachment => attachment !== null)
    .map((attachment) => ({
      id: attachment.deviceId,
      role: attachment.role,
      name: attachment.name
    }));
  for (const socket of sockets) {
    try {
      socket.send(JSON.stringify({ type: 'presence', devices }));
    } catch {
      // * A socket can close between enumeration and send.
    }
  }
}

export class User extends DurableObject<WorkerEnvironment> {
  private readonly actor: Actor<typeof userMachine>;

  constructor(context: DurableObjectState, environment: WorkerEnvironment) {
    super(context, environment);
    this.actor = createActor(userMachine, {
      input: {
        storage: context.storage,
        pairing: environment.PAIRING,
        environment
      }
    }).start();
  }

  async transition(command: UserCommand): Promise<UserResult> {
    const startingSequence = this.actor.getSnapshot().context.completionSequence;
    this.actor.send(command);
    const snapshot = await waitFor(
      this.actor,
      (current) =>
        current.context.completionSequence > startingSequence &&
        current.context.lastCompletedCommandId === command.commandId,
      { timeout: 30_000 }
    );
    const result = snapshot.context.lastResult;
    if (!result) {
      throw new Error('The user actor completed without a result.');
    }
    return result;
  }

  async fetch(request: Request): Promise<Response> {
    const signalingMatch = signalingPathPattern.exec(
      new URL(request.url).pathname
    );
    if (signalingMatch) {
      return this.openSignalingSocket(request, signalingMatch[1]);
    }

    const actor = createActor(userFetchMachine, {
      input: {
        request,
        storage: this.ctx.storage,
        environment: this.env
      }
    }).start();
    const snapshot = await waitFor(
      actor,
      (current) => current.status === 'done',
      { timeout: 30_000 }
    );
    actor.stop();
    if (!snapshot.output) {
      throw new Error('The user fetch machine completed without a response.');
    }
    return snapshot.output;
  }

  private openSignalingSocket(
    request: Request,
    userId: string
  ): Response {
    if (
      request.headers.get('x-agent-please-signaling-user-id') !== userId ||
      request.headers.get('upgrade')?.toLowerCase() !== 'websocket'
    ) {
      return Response.json(
        {
          type: 'signaling.failed',
          payload: {
            error: {
              code: 'signaling_unauthorized',
              message: 'The signaling socket is not authorized.',
              retryable: false
            }
          }
        },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const url = new URL(request.url);
    const role = url.searchParams.get('role');
    if (role !== 'desktop' && role !== 'controller') {
      return Response.json(
        {
          type: 'signaling.failed',
          payload: {
            error: {
              code: 'invalid_signaling_role',
              message: 'The signaling role must be desktop or controller.',
              retryable: false
            }
          }
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const deviceId = url.searchParams.get('deviceId') ?? '';
    const name = url.searchParams.get('deviceName') ?? '';
    if (
      deviceId.length === 0 ||
      deviceId.length > 128 ||
      name.length > 128
    ) {
      return Response.json(
        {
          type: 'signaling.failed',
          payload: {
            error: {
              code: 'invalid_signaling_device',
              message: 'The signaling device is invalid.',
              retryable: false
            }
          }
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const webSocketPair = new WebSocketPair();
    const [clientSocket, serverSocket] = Object.values(
      webSocketPair
    ) as [WebSocket, WebSocket];
    const attachment: SignalingAttachment = {
      userId,
      deviceId,
      role,
      name: name.length > 0 ? name : role
    };
    this.ctx.acceptWebSocket(serverSocket, [role]);
    serverSocket.serializeAttachment(attachment);
    broadcastSignalingPresence(this.ctx);

    return new Response(null, {
      status: 101,
      webSocket: clientSocket
    });
  }

  async webSocketMessage(
    webSocket: WebSocket,
    message: string | ArrayBuffer
  ): Promise<void> {
    const attachment = readSignalingAttachment(webSocket);
    if (!attachment) {
      webSocket.close(1008, 'The signaling session is invalid.');
      return;
    }

    let parsed: unknown;
    try {
      const text =
        typeof message === 'string'
          ? message
          : new TextDecoder().decode(message);
      parsed = JSON.parse(text);
    } catch {
      webSocket.send(
        JSON.stringify({
          type: 'error',
          error: {
            code: 'invalid_signaling_message',
            message: 'The signaling message is invalid.'
          }
        })
      );
      return;
    }

    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return;
    }
    const record = parsed as Record<string, unknown>;
    if (record.type === 'ping') {
      webSocket.send(JSON.stringify({ type: 'pong' }));
      return;
    }
    if (record.type !== 'signal') {
      return;
    }

    const payload = record.payload;
    if (typeof payload !== 'object' || payload === null) {
      return;
    }
    const kind = (payload as Record<string, unknown>).kind;
    if (kind !== 'offer' && kind !== 'answer' && kind !== 'ice') {
      return;
    }
    const targetDeviceId =
      typeof record.to === 'string' ? record.to : null;
    const targetRole =
      attachment.role === 'desktop' ? 'controller' : 'desktop';
    const from = {
      id: attachment.deviceId,
      role: attachment.role,
      name: attachment.name
    };
    let delivered = false;
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === webSocket) continue;
      const recipient = readSignalingAttachment(socket);
      if (!recipient) continue;
      if (targetDeviceId) {
        if (recipient.deviceId !== targetDeviceId) continue;
      } else if (recipient.role !== targetRole) {
        continue;
      }
      try {
        socket.send(
          JSON.stringify({ type: 'signal', from, payload })
        );
        delivered = true;
      } catch {
        // * A recipient can close between enumeration and send.
      }
    }
    if (!delivered) {
      webSocket.send(
        JSON.stringify({
          type: 'error',
          error: {
            code: 'peer_unavailable',
            message: 'The other device is not connected.'
          }
        })
      );
    }
  }

  async webSocketClose(
    webSocket: WebSocket,
    code: number,
    reason: string,
    wasClean: boolean
  ): Promise<void> {
    try {
      webSocket.close(code, reason);
    } catch {
      // * The socket may already be closed.
    }
    broadcastSignalingPresence(this.ctx);
  }

  async webSocketError(
    webSocket: WebSocket,
    error: unknown
  ): Promise<void> {
    try {
      webSocket.close(1011, 'The signaling socket failed.');
    } catch {
      // * The socket may already be closed.
    }
    broadcastSignalingPresence(this.ctx);
  }
}
