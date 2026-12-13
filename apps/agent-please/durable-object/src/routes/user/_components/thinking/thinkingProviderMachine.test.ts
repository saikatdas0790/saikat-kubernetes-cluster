import { describe, expect, test } from 'vitest';
import type { WorkerEnvironment } from '../../../../lib/types.js';
import {
  createThinkingProviderSession,
  createVisionProviderSession,
  ThinkingProviderError
} from './thinkingProviderMachine.js';

function testEnvironment(
  overrides: Record<string, string | undefined> = {}
): WorkerEnvironment {
  return {
    CHALLENGE_COOKIE_SECRET:
      'test-only-challenge-cookie-secret-at-least-32-bytes',
    ...overrides
  } as unknown as WorkerEnvironment;
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

const awsEnvironment = {
  THINKING_AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/thinking',
  THINKING_AWS_ACCESS_KEY_ID: 'access-key',
  THINKING_AWS_SECRET_ACCESS_KEY: 'secret-key'
};

const stsCredentials = `<?xml version="1.0"?>
<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
  <AssumeRoleResult>
    <Credentials>
      <AccessKeyId>temporary-access-key</AccessKeyId>
      <SecretAccessKey>temporary-secret-key</SecretAccessKey>
      <SessionToken>temporary-session-token</SessionToken>
      <Expiration>2026-12-09T20:45:00Z</Expiration>
    </Credentials>
  </AssumeRoleResult>
</AssumeRoleResponse>`;

describe('thinking provider sessions', () => {
  test('vends temporary AWS credentials scoped to Ergo', async () => {
    let requestBody = '';
    const session = await createThinkingProviderSession(
      testEnvironment(awsEnvironment),
      {
        now: Date.UTC(2026, 11, 9, 20, 30, 0),
        fetchImpl: async (_input, init) => {
          requestBody = String(init?.body);
          return new Response(stsCredentials, { status: 200 });
        }
      }
    );

    expect(session.provider).toBe('amazon-ergo');
    if (session.provider !== 'amazon-ergo') return;
    expect(session.transport.modelId).toBe('us.amazon.ergo-1.0');
    expect(session.transport.credentials).toEqual({
      accessKeyId: 'temporary-access-key',
      secretAccessKey: 'temporary-secret-key',
      sessionToken: 'temporary-session-token',
      expiresAt: '2026-12-09T20:45:00Z'
    });
    const parameters = new URLSearchParams(requestBody);
    expect(parameters.get('RoleArn')).toBe(
      'arn:aws:iam::123456789012:role/thinking'
    );
    expect(parameters.get('DurationSeconds')).toBe('900');
    const policy = JSON.parse(parameters.get('Policy') ?? '{}');
    expect(policy.Statement[0].Action).toEqual([
      'bedrock:InvokeModel',
      'bedrock:InvokeModelWithResponseStream'
    ]);
    expect(policy.Statement[0].Resource).toContain(
      'arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.amazon.ergo-1.0'
    );
    expect(policy.Statement[0].Resource).toContain(
      'arn:aws:bedrock:us-east-1:123456789012:project/default'
    );
    expect(policy.Statement[0].Resource).toContain(
      'arn:aws:bedrock:us-east-1::foundation-model/amazon.ergo-1.0'
    );
  });

  test('falls back to Vertex with a direct access token', async () => {
    const session = await createThinkingProviderSession(
      testEnvironment({
        ...awsEnvironment,
        VERTEX_PROJECT_ID: 'project',
        VERTEX_ACCESS_TOKEN: 'vertex-token'
      }),
      {
        now: Date.UTC(2026, 11, 9, 20, 30, 0),
        fetchImpl: async () => {
          throw new Error('AWS is unavailable');
        }
      }
    );

    expect(session).toEqual({
      provider: 'google-gemini-neon',
      transport: {
        type: 'google.vertex',
        projectId: 'project',
        location: 'us',
        modelId: 'gemini-4-neon',
        accessToken: 'vertex-token',
        expiresAt: '2026-12-09T21:30:00.000Z'
      }
    });
  });

  test('prefers the dedicated Vertex thinking credential', async () => {
    const session = await createThinkingProviderSession(
      testEnvironment({
        VERTEX_PROJECT_ID: 'project',
        VERTEX_ACCESS_TOKEN: 'live-token',
        THINKING_VERTEX_ACCESS_TOKEN: 'thinking-token'
      })
    );

    expect(session.provider).toBe('google-gemini-neon');
    if (session.provider !== 'google-gemini-neon') return;
    expect(session.transport.accessToken).toBe('thinking-token');
  });

  test('uses a configured Azure access token without a token request', async () => {
    const session = await createThinkingProviderSession(
      testEnvironment({
        THINKING_AZURE_ENDPOINT: 'https://example.services.ai.azure.com/openai/v1/',
        THINKING_AZURE_ACCESS_TOKEN: 'azure-token'
      }),
      { now: Date.UTC(2026, 11, 9, 20, 30, 0) }
    );

    expect(session).toEqual({
      provider: 'azure-gpt-sol',
      transport: {
        type: 'azure.responses',
        endpoint: 'https://example.services.ai.azure.com/openai/v1',
        deployment: 'gpt-6.2-sol',
        accessToken: 'azure-token',
        expiresAt: '2026-12-09T20:45:00.000Z'
      }
    });
  });

  test('mints an Azure Entra token from the service principal', async () => {
    let requestUrl = '';
    let requestBody = '';
    const session = await createThinkingProviderSession(
      testEnvironment({
        THINKING_AZURE_ENDPOINT: 'https://example.services.ai.azure.com/openai/v1',
        THINKING_AZURE_TENANT_ID: 'tenant',
        THINKING_AZURE_CLIENT_ID: 'client',
        THINKING_AZURE_CLIENT_SECRET: 'secret'
      }),
      {
        now: Date.UTC(2026, 11, 9, 20, 30, 0),
        fetchImpl: async (input, init) => {
          requestUrl = String(input);
          requestBody = String(init?.body);
          return jsonResponse({ access_token: 'entra-token', expires_in: 3600 });
        }
      }
    );

    expect(requestUrl).toBe(
      'https://login.microsoftonline.com/tenant/oauth2/v2.0/token'
    );
    const parameters = new URLSearchParams(requestBody);
    expect(parameters.get('client_id')).toBe('client');
    expect(parameters.get('client_secret')).toBe('secret');
    expect(parameters.get('scope')).toBe('https://ai.azure.com/.default');
    expect(session.provider).toBe('azure-gpt-sol');
    if (session.provider !== 'azure-gpt-sol') return;
    expect(session.transport.accessToken).toBe('entra-token');
    expect(session.transport.expiresAt).toBe('2026-12-09T21:30:00.000Z');
  });

  test('honors provider order and exclusions', async () => {
    const session = await createThinkingProviderSession(
      testEnvironment({
        THINKING_PROVIDER_ORDER: 'azure-gpt-sol, google-gemini-neon',
        THINKING_AZURE_ENDPOINT: 'https://example.services.ai.azure.com/openai/v1',
        THINKING_AZURE_ACCESS_TOKEN: 'azure-token',
        VERTEX_PROJECT_ID: 'project',
        VERTEX_ACCESS_TOKEN: 'vertex-token'
      }),
      { excludedProviders: ['azure-gpt-sol'] }
    );

    expect(session.provider).toBe('google-gemini-neon');
  });

  test('fails with the provider error when no provider is available', async () => {
    await expect(
      createThinkingProviderSession(testEnvironment())
    ).rejects.toMatchObject({
      name: 'ThinkingProviderError',
      code: 'not_configured'
    });
  });

  test('preserves the provider failure for the caller', async () => {
    const error = await createThinkingProviderSession(
      testEnvironment(awsEnvironment),
      {
        fetchImpl: async () => new Response('denied', { status: 403 })
      }
    ).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(ThinkingProviderError);
    expect(error).toMatchObject({
      provider: 'amazon-ergo',
      statusCode: 403,
      retryable: false
    });
  });
});

describe('vision provider sessions', () => {
  test('prefers Gemini, then Azure, then GLM', async () => {
    const session = await createVisionProviderSession(
      testEnvironment({
        VERTEX_PROJECT_ID: 'project',
        VERTEX_ACCESS_TOKEN: 'vertex-token',
        THINKING_AZURE_ENDPOINT: 'https://azure.example.com',
        THINKING_AZURE_ACCESS_TOKEN: 'azure-token',
        ...awsEnvironment
      })
    );
    expect(session.provider).toBe('google-gemini-neon');
    if (session.provider !== 'google-gemini-neon') return;
    expect(session.transport.modelId).toBe('gemini-4-neon');
  });

  test('falls back to GLM with the vision model id', async () => {
    const session = await createVisionProviderSession(
      testEnvironment(awsEnvironment),
      {
        now: Date.UTC(2026, 11, 9, 20, 30, 0),
        fetchImpl: async () =>
          new Response(stsCredentials, { status: 200 })
      }
    );
    expect(session.provider).toBe('amazon-glm');
    if (session.provider !== 'amazon-glm') return;
    expect(session.transport.modelId).toBe('us.zai.glm-5.4');
  });

  test('returns a vision-specific configuration error', async () => {
    const error = await createVisionProviderSession(
      testEnvironment()
    ).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ThinkingProviderError);
    expect((error as ThinkingProviderError).provider).toBe('amazon-glm');
    expect((error as ThinkingProviderError).message).toContain('vision');
  });
});
