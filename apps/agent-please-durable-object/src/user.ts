import { DurableObject } from 'cloudflare:workers';
import { createActor, waitFor, type Actor } from 'xstate';
import type {
  RegistrationCommand,
  RegistrationResult,
  WorkerEnvironment
} from './types.js';
import { userMachine } from './userMachine.js';

export class User extends DurableObject<WorkerEnvironment> {
  private readonly actor: Actor<typeof userMachine>;

  constructor(context: DurableObjectState, environment: WorkerEnvironment) {
    super(context, environment);
    this.actor = createActor(userMachine, {
      input: { storage: context.storage }
    }).start();
  }

  async transition(command: RegistrationCommand): Promise<RegistrationResult> {
    const startingSequence = this.actor.getSnapshot().context.completionSequence;
    this.actor.send({ type: 'registration.requested', command });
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
