import { describe, expect, test } from 'vitest';
import type { WorkerEnvironment } from '../../../../lib/types.js';
import {
  configuredLiveProviders,
  createLiveProviderSession
} from './providerSelectionMachine.js';
import { LiveProviderError } from './protocolMachine.js';

function testEnvironment(
  overrides: Record<string, string | undefined> = {}
): WorkerEnvironment {
  return {
    CHALLENGE_COOKIE_SECRET:
      'test-only-challenge-cookie-secret-at-least-32-bytes',
    ...overrides
  } as unknown as WorkerEnvironment;
}

const testUser = {
  id: 'user-1',
  name: 'ada@example.com',
  displayName: 'Ada Lovelace'
};

describe('createLiveProviderSession', () => {
  test('throws a typed error when no provider is configured', async () => {
    const error = await createLiveProviderSession(
      testEnvironment({ LIVE_PROVIDER_ORDER: 'vertex-gemini' }),
      testUser,
      {}
    ).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(LiveProviderError);
    expect((error as LiveProviderError).code).toBe('not_configured');
    expect((error as LiveProviderError).retryable).toBe(false);
  });

  test('limits visual sessions to video-capable providers', async () => {
    const environment = testEnvironment({
      VERTEX_PROJECT_ID: 'project',
      VERTEX_ACCESS_TOKEN: 'token',
      LIVE_AZURE_ENDPOINT: 'https://azure.example.com',
      LIVE_AZURE_API_KEY: 'azure-key'
    });
    const session = await createLiveProviderSession(
      environment,
      testUser,
      { requiresVideo: true }
    );
    expect(session.provider).toBe('vertex-gemini');

    const error = await createLiveProviderSession(
      testEnvironment({
        LIVE_AZURE_ENDPOINT: 'https://azure.example.com',
        LIVE_AZURE_API_KEY: 'azure-key'
      }),
      testUser,
      { requiresVideo: true }
    ).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(LiveProviderError);
    expect((error as LiveProviderError).message).toContain(
      'supports camera or screen input'
    );
  });

  test('skips excluded providers', () => {
    const environment = testEnvironment({
      VERTEX_PROJECT_ID: 'project',
      VERTEX_ACCESS_TOKEN: 'token',
      LIVE_AZURE_ENDPOINT: 'https://azure.example.com',
      LIVE_AZURE_API_KEY: 'azure-key'
    });
    expect(
      configuredLiveProviders(environment, ['vertex-gemini'])
    ).toEqual(['azure-gpt-live']);
  });

  test('tries providers in configured order and falls back', async () => {
    const environment = testEnvironment({
      LIVE_PROVIDER_ORDER: 'azure-gpt-live,amazon-nova-sonic,vertex-gemini',
      LIVE_AZURE_ENDPOINT: 'https://azure.example.com',
      LIVE_AZURE_API_KEY: 'azure-key',
      VERTEX_PROJECT_ID: 'project',
      VERTEX_ACCESS_TOKEN: 'token'
    });

    const session = await createLiveProviderSession(
      environment,
      testUser,
      {}
    );
    expect(session.provider).toBe('vertex-gemini');
  });

  test('uses AWS when it is first and configured', async () => {
    const environment = testEnvironment({
      LIVE_PROVIDER_ORDER: 'amazon-nova-sonic,vertex-gemini',
      LIVE_AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/live',
      LIVE_AWS_ACCESS_KEY_ID: 'access-key',
      LIVE_AWS_SECRET_ACCESS_KEY: 'secret-key',
      VERTEX_PROJECT_ID: 'project',
      VERTEX_ACCESS_TOKEN: 'token'
    });
    const fetchImpl = async (): Promise<Response> =>
      new Response(
        `<AssumeRoleResponse><AssumeRoleResult><Credentials>
          <AccessKeyId>ASIAEXAMPLE</AccessKeyId>
          <SecretAccessKey>secret</SecretAccessKey>
          <SessionToken>token</SessionToken>
          <Expiration>2026-01-02T04:04:05Z</Expiration>
        </Credentials></AssumeRoleResult></AssumeRoleResponse>`,
        { status: 200 }
      );

    const session = await createLiveProviderSession(
      environment,
      testUser,
      { fetchImpl, now: 0 }
    );
    expect(session.provider).toBe('amazon-nova-sonic');
    expect(session.transport).toEqual({
      type: 'aws.websocket',
      region: 'us-east-1',
      modelId: 'amazon.nova-2-5-sonic',
      credentials: {
        accessKeyId: 'ASIAEXAMPLE',
        secretAccessKey: 'secret',
        sessionToken: 'token',
        expiresAt: '2026-01-02T04:04:05Z'
      }
    });
  });
});