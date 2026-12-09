import { DurableObject } from 'cloudflare:workers';
import { createActor, waitFor, type Actor } from 'xstate';
import type { WorkerEnvironment } from '../../lib/types.js';
import {
  userFetchMachine,
  userMachine,
  type UserCommand,
  type UserResult
} from './_components/userMachine.js';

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
}
