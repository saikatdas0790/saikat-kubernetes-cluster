import { createActor, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import type { PasskeyUser } from '#lib/authTypes.js';
import type { ConversationStore } from '../../_components/LiveConversationMachine.js';
import {
  accountSettingsMachine,
  signalWebAuthnAccountMetadata
} from './AccountSettingsMachine.js';

const user: PasskeyUser = {
  id: '7d2d2b74-0b8f-4c31-a924-60c312d5f58a',
  name: 'user-7d2d2b74-0b8f-4c31-a924-60c312d5f58a',
  displayName: 'Agent Please user'
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

describe('account settings machine', () => {
  test('saves account metadata and signals the updated user', async () => {
    const signaled: unknown[] = [];
    const actor = createActor(accountSettingsMachine, {
      input: {
        user,
        fetch: async () =>
          jsonResponse({
            type: 'account.profile.updated',
            payload: {
              user: {
                id: user.id,
                name: 'Ada Lovelace',
                displayName: 'Ada Lovelace'
              }
            }
          }),
        signalCurrentUser: async (updatedUser, accountName) => {
          signaled.push({ updatedUser, accountName });
        }
      }
    }).start();

    actor.send({
      type: 'save.requested',
      accountName: '  Ada Lovelace  '
    });

    await waitFor(actor, (snapshot) => snapshot.matches('saved'));
    expect(actor.getSnapshot().context.user).toEqual({
      id: user.id,
      name: 'Ada Lovelace',
      displayName: 'Ada Lovelace'
    });
    expect(signaled).toEqual([
      {
        updatedUser: {
          id: user.id,
          name: 'Ada Lovelace',
          displayName: 'Ada Lovelace'
        },
        accountName: 'Ada Lovelace'
      }
    ]);
    actor.stop();
  });

  test('deletes the account and local conversation history', async () => {
    const deletedUsers: string[] = [];
    const conversationStore = {
      async deleteAllForUser(userId: string) {
        deletedUsers.push(userId);
      }
    } as unknown as ConversationStore;
    const actor = createActor(accountSettingsMachine, {
      input: {
        user,
        fetch: async () =>
          jsonResponse({
            type: 'account.deleted',
            payload: {}
          }),
        conversationStore
      }
    }).start();

    actor.send({ type: 'delete.requested' });
    expect(actor.getSnapshot().matches('confirmingDeletion')).toBe(true);
    actor.send({ type: 'delete.confirmed' });

    await waitFor(actor, (snapshot) => snapshot.matches('deleted'));
    expect(deletedUsers).toEqual([user.id]);
    expect(actor.getSnapshot().context.localDataCleanupFailed).toBe(false);
    actor.stop();
  });

  test('surfaces the server error without signalling', async () => {
    let signalCount = 0;
    const actor = createActor(accountSettingsMachine, {
      input: {
        user,
        fetch: async () =>
          jsonResponse(
            {
              type: 'account.profile.update.failed',
              payload: {
                error: { message: 'The account name is too long.' }
              }
            },
            400
          ),
        signalCurrentUser: async () => {
          signalCount += 1;
        }
      }
    }).start();

    actor.send({
      type: 'save.requested',
      accountName: 'Ada Lovelace'
    });

    await waitFor(actor, (snapshot) => snapshot.matches('editing'));
    expect(actor.getSnapshot().context.errorMessage).toBe(
      'The account name is too long.'
    );
    expect(signalCount).toBe(0);
    actor.stop();
  });
});

describe('WebAuthn account metadata signalling', () => {
  test('sends the WebAuthn user handle and updated metadata', async () => {
    const calls: unknown[] = [];
    const credential = {
      async signalCurrentUserDetails(options: unknown) {
        calls.push(options);
      }
    } as unknown as typeof PublicKeyCredential;

    await signalWebAuthnAccountMetadata(
      user,
      'Ada Lovelace',
      credential
    );

    expect(calls).toEqual([
      {
        rpId: 'agentp.lease',
        userId: 'N2QyZDJiNzQtMGI4Zi00YzMxLWE5MjQtNjBjMzEyZDVmNThh',
        name: 'Ada Lovelace',
        displayName: 'Ada Lovelace'
      }
    ]);
  });
});