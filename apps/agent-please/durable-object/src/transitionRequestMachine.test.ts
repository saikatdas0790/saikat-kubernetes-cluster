import { createActor, waitFor } from 'xstate';
import { describe, expect, test } from 'vitest';
import {
  pairingTransitionRequestMachine,
  transitionRequestMachine
} from './transitionRequestMachine.js';

function request(body: unknown): Request {
  return new Request('https://agentp.lease/user/anonymous/transition', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
}

async function parseTransition(body: unknown) {
  const actor = createActor(transitionRequestMachine, {
    input: { request: request(body) }
  }).start();
  const snapshot = await waitFor(actor, (current) => current.status === 'done');
  actor.stop();
  return snapshot.output;
}

async function parsePairingTransition(body: unknown) {
  const actor = createActor(pairingTransitionRequestMachine, {
    input: { request: request(body) }
  }).start();
  const snapshot = await waitFor(actor, (current) => current.status === 'done');
  actor.stop();
  return snapshot.output;
}

describe('transition request machine', () => {
  test('parses a live session request with an SDP offer and exclusions', async () => {
    await expect(
      parseTransition({
        type: 'live.session.requested',
        payload: {
          sdpOffer: 'v=0',
          excludedProviders: ['amazon-nova-sonic']
        }
      })
    ).resolves.toEqual({
      type: 'live.session.requested',
      payload: {
        sdpOffer: 'v=0',
        excludedProviders: ['amazon-nova-sonic']
      }
    });
  });

  test('rejects an unknown live provider exclusion', async () => {
    await expect(
      parseTransition({
        type: 'live.session.requested',
        payload: { excludedProviders: ['unknown-provider'] }
      })
    ).resolves.toBeNull();
  });

  test('parses live session visual requirements', async () => {
    await expect(
      parseTransition({
        type: 'live.session.requested',
        payload: { requiresVideo: true }
      })
    ).resolves.toEqual({
      type: 'live.session.requested',
      payload: { requiresVideo: true }
    });
    await expect(
      parseTransition({
        type: 'live.session.requested',
        payload: { requiresVideo: 'yes' }
      })
    ).resolves.toBeNull();
  });

  test('parses live session context and rejects oversized context', async () => {
    await expect(
      parseTransition({
        type: 'live.session.requested',
        payload: { context: 'Earlier transcript' }
      })
    ).resolves.toEqual({
      type: 'live.session.requested',
      payload: { context: 'Earlier transcript' }
    });
    await expect(
      parseTransition({
        type: 'live.session.requested',
        payload: { context: 'x'.repeat(12_001) }
      })
    ).resolves.toBeNull();
  });

  test('parses a thinking session request with exclusions', async () => {
    await expect(
      parseTransition({
        type: 'thinking.session.requested',
        payload: { excludedProviders: ['amazon-ergo'] }
      })
    ).resolves.toEqual({
      type: 'thinking.session.requested',
      payload: { excludedProviders: ['amazon-ergo'] }
    });
  });

  test('rejects an unknown thinking provider exclusion', async () => {
    await expect(
      parseTransition({
        type: 'thinking.session.requested',
        payload: { excludedProviders: ['unknown-provider'] }
      })
    ).resolves.toBeNull();
  });

  test('parses a vision session request with exclusions', async () => {
    await expect(
      parseTransition({
        type: 'vision.session.requested',
        payload: { excludedProviders: ['amazon-glm'] }
      })
    ).resolves.toEqual({
      type: 'vision.session.requested',
      payload: { excludedProviders: ['amazon-glm'] }
    });
    await expect(
      parseTransition({
        type: 'vision.session.requested',
        payload: { excludedProviders: ['amazon-ergo'] }
      })
    ).resolves.toBeNull();
  });

  test('parses a decision request with typed questions', async () => {
    await expect(
      parseTransition({
        type: 'decision.requested',
        payload: {
          state: 'The user is looking at a damaged package.',
          questions: {
            route: {
              type: 'choice',
              instructions: 'Which workflow should handle this?',
              criteria: {
                vision: 'Needs visual inspection',
                reasoning: 'Needs deeper analysis',
                direct: 'Can answer directly'
              }
            }
          }
        }
      })
    ).resolves.toEqual({
      type: 'decision.requested',
      payload: {
        state: 'The user is looking at a damaged package.',
        questions: {
          route: {
            type: 'choice',
            instructions: 'Which workflow should handle this?',
            criteria: {
              vision: 'Needs visual inspection',
              reasoning: 'Needs deeper analysis',
              direct: 'Can answer directly'
            }
          }
        }
      }
    });
    await expect(
      parseTransition({
        type: 'decision.requested',
        payload: { state: 'x', questions: {} }
      })
    ).resolves.toBeNull();
  });

  test('parses and trims an account profile update', async () => {
    await expect(
      parseTransition({
        type: 'account.profile.update',
        payload: {
          name: '  ada@example.com  ',
          displayName: '  Ada Lovelace  '
        }
      })
    ).resolves.toEqual({
      type: 'account.profile.update',
      payload: {
        name: 'ada@example.com',
        displayName: 'Ada Lovelace'
      }
    });
  });

  test('parses an account deletion request', async () => {
    await expect(
      parseTransition({
        type: 'account.delete',
        payload: {}
      })
    ).resolves.toEqual({
      type: 'account.delete',
      payload: {}
    });
  });

  test('rejects invalid account profile updates', async () => {
    await expect(
      parseTransition({
        type: 'account.profile.update',
        payload: { name: ' ', displayName: 'Ada' }
      })
    ).resolves.toBeNull();
    await expect(
      parseTransition({
        type: 'account.profile.update',
        payload: { name: 'ada@example.com', displayName: '' }
      })
    ).resolves.toBeNull();
    await expect(
      parseTransition({
        type: 'account.profile.update',
        payload: {
          name: 'ada@example.com',
          displayName: 'x'.repeat(201)
        }
      })
    ).resolves.toBeNull();
  });

  test('rejects malformed JSON and unknown transition types', async () => {
    await expect(parseTransition('{')).resolves.toBeNull();
    await expect(
      parseTransition({ type: 'unknown', payload: {} })
    ).resolves.toBeNull();
  });

  test('parses and normalizes a pairing claim', async () => {
    await expect(
      parsePairingTransition({
        type: 'pairing.claim',
        payload: { code: '  amber-river-1234  ' }
      })
    ).resolves.toEqual({
      type: 'pairing.claim',
      payload: { code: 'amber-river-1234' }
    });
  });
});