import { describe, expect, test } from 'vitest';
import type { WorkerEnvironment } from '../../../../lib/types.js';
import {
  configuredLiveProviders,
  parseLiveProviderOrder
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

const fullyConfiguredOverrides = {
  VERTEX_PROJECT_ID: 'project',
  VERTEX_ACCESS_TOKEN: 'vertex-token',
  LIVE_AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/live',
  LIVE_AWS_ACCESS_KEY_ID: 'access-key',
  LIVE_AWS_SECRET_ACCESS_KEY: 'secret-key',
  LIVE_AZURE_ENDPOINT: 'https://azure.example.com',
  LIVE_AZURE_API_KEY: 'azure-key'
};
const fullyConfigured = testEnvironment(fullyConfiguredOverrides);

describe('configuredLiveProviders', () => {
  test('uses the default provider order and skips missing config', () => {
    expect(configuredLiveProviders(testEnvironment())).toEqual([]);

    const vertexOnly = testEnvironment({
      VERTEX_PROJECT_ID: 'project',
      VERTEX_ACCESS_TOKEN: 'token'
    });
    expect(configuredLiveProviders(vertexOnly)).toEqual(['vertex-gemini']);
  });

  test('honors LIVE_PROVIDER_ORDER and exclusions', () => {
    expect(
      configuredLiveProviders(
        testEnvironment({
          ...fullyConfiguredOverrides,
          LIVE_PROVIDER_ORDER: 'azure-gpt-live, vertex-gemini'
        })
      )
    ).toEqual(['azure-gpt-live', 'vertex-gemini']);

    expect(
      configuredLiveProviders(fullyConfigured, ['amazon-nova-sonic'])
    ).toEqual(['vertex-gemini', 'azure-gpt-live']);
  });

  test('requires all AWS caller credentials and role', () => {
    const incomplete = testEnvironment({
      LIVE_AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/live',
      LIVE_AWS_ACCESS_KEY_ID: 'access-key'
    });
    expect(configuredLiveProviders(incomplete)).toEqual([]);
  });

  test('requires a Vertex project and one credential source', () => {
    expect(
      configuredLiveProviders(
        testEnvironment({ VERTEX_PROJECT_ID: 'project' })
      )
    ).toEqual([]);
    expect(
      configuredLiveProviders(
        testEnvironment({ VERTEX_ACCESS_TOKEN: 'token' })
      )
    ).toEqual([]);
  });

  test('requires an Azure endpoint and one credential source', () => {
    expect(
      configuredLiveProviders(
        testEnvironment({ LIVE_AZURE_ENDPOINT: 'https://azure.example.com' })
      )
    ).toEqual([]);
    expect(
      configuredLiveProviders(
        testEnvironment({ LIVE_AZURE_API_KEY: 'key' })
      )
    ).toEqual([]);
  });

  test('parses provider order, ignoring unknown and duplicate entries', () => {
    expect(parseLiveProviderOrder(undefined)).toEqual([
      'vertex-gemini',
      'amazon-nova-sonic',
      'azure-gpt-live'
    ]);
    expect(
      parseLiveProviderOrder(
        'azure-gpt-live,unknown,azure-gpt-live, vertex-gemini'
      )
    ).toEqual(['azure-gpt-live', 'vertex-gemini']);
    expect(parseLiveProviderOrder('unknown')).toEqual([]);
  });
});

describe('LiveProviderError classification', () => {
  test('carries code, message, retryable, and provider', () => {
    const error = new LiveProviderError({
      provider: 'vertex-gemini',
      code: 'provider_unavailable',
      message: 'Try again.',
      retryable: true
    });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('LiveProviderError');
    expect(error).toMatchObject({
      code: 'provider_unavailable',
      message: 'Try again.',
      retryable: true
    });
  });

  test('classifies network failures as retryable', () => {
    const error = LiveProviderError.fromCause(
      'amazon-nova-sonic',
      new TypeError('fetch failed')
    );
    expect(error.code).toBe('network_error');
    expect(error.retryable).toBe(true);
  });

  test('classifies HTTP status failures', () => {
    expect(
      LiveProviderError.fromHttpStatus('azure-gpt-live', 403, 'Forbidden').retryable
    ).toBe(false);
    expect(
      LiveProviderError.fromHttpStatus('azure-gpt-live', 403, 'Forbidden').code
    ).toBe('authentication_failed');
    expect(
      LiveProviderError.fromHttpStatus('azure-gpt-live', 503, 'Unavailable').retryable
    ).toBe(true);
  });
});