import { DurableObject } from 'cloudflare:workers';
import { createActor, waitFor, type Actor } from 'xstate';
import type {
  UserCommand,
  UserResult,
  WorkerEnvironment
} from '../../lib/types.js';
import { userMachine } from './_components/userMachine.js';

export class User extends DurableObject<WorkerEnvironment> {
  private readonly actor: Actor<typeof userMachine>;

  constructor(context: DurableObjectState, environment: WorkerEnvironment) {
    super(context, environment);
    this.actor = createActor(userMachine, {
      input: {
        storage: context.storage,
        pairing: environment.PAIRING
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
}
