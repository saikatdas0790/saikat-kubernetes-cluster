import { DurableObject } from 'cloudflare:workers';
import { createActor, waitFor, type Actor } from 'xstate';
import {
  pairingMachine,
  type PairingCommand,
  type PairingResult
} from './_components/pairingMachine.js';
import type { WorkerEnvironment } from '../../lib/types.js';

export class Pairing extends DurableObject<WorkerEnvironment> {
  private readonly actor: Actor<typeof pairingMachine>;

  constructor(context: DurableObjectState, environment: WorkerEnvironment) {
    super(context, environment);
    this.actor = createActor(pairingMachine, {
      input: { storage: context.storage, environment }
    }).start();
  }

  async transition(command: PairingCommand): Promise<PairingResult> {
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
      throw new Error('The pairing actor completed without a result.');
    }
    return result;
  }

  async deleteAll(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}