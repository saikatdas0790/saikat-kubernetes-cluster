import { DurableObject } from 'cloudflare:workers';
import { createActor, waitFor, type Actor } from 'xstate';
import {
  realtimeMachine,
  type RealtimeEvent,
  type RealtimePorts
} from './_components/realtimeMachine.js';
import type {
  RealtimeAttachment,
  RealtimeServerMessage,
  UserCommand,
  UserResult,
  WorkerEnvironment
} from '../../lib/types.js';
import { userMachine } from './_components/userMachine.js';

export class User extends DurableObject<WorkerEnvironment> {
  private readonly actor: Actor<typeof userMachine>;
  private readonly realtimePorts: RealtimePorts;

  constructor(context: DurableObjectState, environment: WorkerEnvironment) {
    super(context, environment);
    this.realtimePorts = {
      createSocketPair: () => {
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
        return { client, server };
      },
      accept: (socket, attachment) => {
        this.ctx.acceptWebSocket(socket, [attachment.userId]);
        socket.serializeAttachment(attachment);
      },
      send: (socket, message) => socket.send(JSON.stringify(message)),
      close: (socket, code, reason) => {
        if (code === undefined) {
          socket.close();
        } else {
          socket.close(code, reason);
        }
      },
      getSockets: () => this.ctx.getWebSockets(),
      readCounter: async (userId, sessionId) => {
        const result = await this.transition({
          type: 'counter.read',
          commandId: `realtime-read:${crypto.randomUUID()}`,
          userId,
          sessionId
        });
        return result.ok && result.kind === 'counter' ? result.counter : null;
      },
      reportError: (error) => console.error('Realtime WebSocket error.', error),
      now: () => Date.now()
    };
    this.actor = createActor(userMachine, {
      input: {
        storage: context.storage,
        pairing: environment.PAIRING,
        broadcast: (message) => this.broadcast(message)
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

  override async fetch(request: Request): Promise<Response> {
    const output = await this.runRealtime({
      type: 'connection.requested',
      request
    });
    return (
      output ??
      new Response('The realtime machine produced no response.', { status: 500 })
    );
  }

  override async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer
  ): Promise<void> {
    const attachment = ws.deserializeAttachment() as RealtimeAttachment | null;
    await this.runRealtime({
      type: 'message.received',
      socket: ws,
      data: message,
      attachment
    });
  }

  override async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean: boolean
  ): Promise<void> {
    await this.runRealtime({ type: 'close.received', socket: ws, code, reason });
  }

  override async webSocketError(
    _ws: WebSocket,
    error: unknown
  ): Promise<void> {
    await this.runRealtime({ type: 'error.received', error });
  }

  private startRealtime(event: RealtimeEvent) {
    return createActor(realtimeMachine, {
      input: { event, ports: this.realtimePorts }
    }).start();
  }

  private async runRealtime(event: RealtimeEvent): Promise<Response | null> {
    const actor = this.startRealtime(event);
    try {
      const snapshot = await waitFor(
        actor,
        (current) => current.status === 'done',
        { timeout: 30_000 }
      );
      return snapshot.output ?? null;
    } finally {
      actor.stop();
    }
  }

  private broadcast(message: RealtimeServerMessage): void {
    // * Creating an actor with a context initializer inside a custom action
    // * makes XState warn that assign() was called imperatively.
    queueMicrotask(() => {
      const actor = this.startRealtime({ type: 'counter.updated', message });
      void waitFor(actor, (current) => current.status === 'done', {
        timeout: 30_000
      })
        .catch(() => undefined)
        .finally(() => actor.stop());
    });
  }
}
