import { describe, expect, test } from 'vitest';
import type { WorkerEnvironment } from '../../../../lib/types.js';
import {
  buildAssumeRoleRequestBody,
  buildBedrockInvokeModelPolicy,
  createAwsLiveTransport,
  decodeXmlEntities,
  extractXmlElement,
  formatAwsAmzDate,
  signAwsV4Request
} from './awsMachine.js';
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

describe('AWS SigV4', () => {
  test('matches the published AWS get-vanilla example signature', async () => {
    const result = await signAwsV4Request({
      method: 'GET',
      canonicalUri: '/',
      canonicalQueryString: '',
      headers: {
        host: 'example.amazonaws.com',
        'x-amz-date': '20150830T123600Z'
      },
      payload: '',
      region: 'us-east-1',
      service: 'service',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      amzDate: '20150830T123600Z'
    });

    expect(result.signedHeaders).toBe('host;x-amz-date');
    expect(result.signature).toBe(
      '5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31'
    );
  });

  test('formats timestamps for the x-amz-date header', () => {
    expect(formatAwsAmzDate(Date.UTC(2026, 0, 2, 3, 4, 5))).toBe(
      '20260102T030405Z'
    );
  });

  test('builds an inline policy scoped to the Bedrock model', () => {
    const policy = JSON.parse(
      buildBedrockInvokeModelPolicy('eu-west-1', 'amazon.nova-2-5-sonic')
    );
    expect(policy).toEqual({
      Version: '2012-10-17',
      Statement: [
        {
          Effect: 'Allow',
          Action: 'bedrock:InvokeModel',
          Resource:
            'arn:aws:bedrock:eu-west-1::foundation-model/amazon.nova-2-5-sonic'
        }
      ]
    });
  });

  test('builds the AssumeRole form body', () => {
    const body = new URLSearchParams(
      buildAssumeRoleRequestBody({
        roleArn: 'arn:aws:iam::123456789012:role/live',
        roleSessionName: 'agent-please-live',
        region: 'us-east-1',
        modelId: 'amazon.nova-2-5-sonic'
      })
    );
    expect(body.get('Action')).toBe('AssumeRole');
    expect(body.get('DurationSeconds')).toBe('900');
    expect(body.get('RoleArn')).toBe(
      'arn:aws:iam::123456789012:role/live'
    );
    expect(body.get('RoleSessionName')).toBe('agent-please-live');
    expect(body.get('Version')).toBe('2011-06-15');
    expect(JSON.parse(body.get('Policy') ?? '{}').Statement[0].Action).toBe(
      'bedrock:InvokeModel'
    );
  });
});

describe('AWS live session instructions', () => {
  test('combines base system instructions with conversation context', async () => {
    const environment = testEnvironment({
      LIVE_SYSTEM_INSTRUCTIONS: 'Be concise.',
      LIVE_AWS_REGION: 'us-west-2',
      LIVE_AWS_NOVA_MODEL_ID: 'amazon.nova-2-5-sonic',
      LIVE_AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/live',
      LIVE_AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE',
      LIVE_AWS_SECRET_ACCESS_KEY: 'secret-key'
    });
    const fetchImpl = async (): Promise<Response> =>
      new Response(
        `<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
          <AssumeRoleResult>
            <Credentials>
              <AccessKeyId>ASIAEXAMPLE</AccessKeyId>
              <SecretAccessKey>temporary-secret</SecretAccessKey>
              <SessionToken>token</SessionToken>
              <Expiration>2026-01-02T04:04:05Z</Expiration>
            </Credentials>
          </AssumeRoleResult>
        </AssumeRoleResponse>`,
        { status: 200 }
      );

    const transport = await createAwsLiveTransport(environment, {
      fetchImpl,
      now: Date.UTC(2026, 0, 2, 3, 4, 5),
      systemInstructions: 'Earlier transcript'
    });

    expect(transport).toMatchObject({
      type: 'aws.websocket',
      systemInstructions: 'Be concise.\n\nEarlier transcript'
    });
  });
});

describe('AWS STS AssumeRole', () => {
  test('signs the request and returns temporary credentials', async () => {
    const environment = testEnvironment({
      LIVE_AWS_REGION: 'us-west-2',
      LIVE_AWS_NOVA_MODEL_ID: 'amazon.nova-2-5-sonic',
      LIVE_AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/live',
      LIVE_AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE',
      LIVE_AWS_SECRET_ACCESS_KEY: 'secret-key'
    });
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const fetchImpl = async (
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        `<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
          <AssumeRoleResult>
            <Credentials>
              <AccessKeyId>ASIAEXAMPLE</AccessKeyId>
              <SecretAccessKey>temporary-secret</SecretAccessKey>
              <SessionToken>token+/=&amp;value</SessionToken>
              <Expiration>2026-01-02T04:04:05Z</Expiration>
            </Credentials>
          </AssumeRoleResult>
        </AssumeRoleResponse>`,
        { status: 200 }
      );
    };

    const transport = await createAwsLiveTransport(environment, {
      fetchImpl,
      now: Date.UTC(2026, 0, 2, 3, 4, 5)
    });

    expect(capturedUrl).toBe('https://sts.amazonaws.com/');
    expect(capturedInit?.method).toBe('POST');
    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers.authorization).toContain(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20260102/us-east-1/sts/aws4_request'
    );
    expect(headers.authorization).toContain(
      'SignedHeaders=content-type;host;x-amz-date'
    );
    expect(headers['x-amz-date']).toBe('20260102T030405Z');

    const body = new URLSearchParams(String(capturedInit?.body));
    expect(body.get('DurationSeconds')).toBe('900');
    expect(JSON.parse(body.get('Policy') ?? '{}').Statement[0].Resource).toBe(
      'arn:aws:bedrock:us-west-2::foundation-model/amazon.nova-2-5-sonic'
    );

    expect(transport).toEqual({
      type: 'aws.websocket',
      region: 'us-west-2',
      modelId: 'amazon.nova-2-5-sonic',
      credentials: {
        accessKeyId: 'ASIAEXAMPLE',
        secretAccessKey: 'temporary-secret',
        sessionToken: 'token+/=&value',
        expiresAt: '2026-01-02T04:04:05Z'
      }
    });
  });

  test('signs the caller session token when one is configured', async () => {
    const environment = testEnvironment({
      LIVE_AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/live',
      LIVE_AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE',
      LIVE_AWS_SECRET_ACCESS_KEY: 'secret-key',
      LIVE_AWS_SESSION_TOKEN: 'caller-session-token'
    });
    let capturedInit: RequestInit | undefined;
    const fetchImpl = async (
      _input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> => {
      capturedInit = init;
      return new Response(
        `<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
          <AssumeRoleResult>
            <Credentials>
              <AccessKeyId>ASIAEXAMPLE</AccessKeyId>
              <SecretAccessKey>temporary-secret</SecretAccessKey>
              <SessionToken>temporary-token</SessionToken>
              <Expiration>2026-01-02T04:04:05Z</Expiration>
            </Credentials>
          </AssumeRoleResult>
        </AssumeRoleResponse>`,
        { status: 200 }
      );
    };

    await createAwsLiveTransport(environment, {
      fetchImpl,
      now: Date.UTC(2026, 0, 2, 3, 4, 5)
    });

    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers['x-amz-security-token']).toBe('caller-session-token');
    expect(headers.authorization).toContain(
      'SignedHeaders=content-type;host;x-amz-date;x-amz-security-token'
    );
  });

  test('classifies STS HTTP errors', async () => {
    const environment = testEnvironment({
      LIVE_AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/live',
      LIVE_AWS_ACCESS_KEY_ID: 'access-key',
      LIVE_AWS_SECRET_ACCESS_KEY: 'secret-key'
    });
    const fetchImpl = async (): Promise<Response> =>
      new Response(
        '<ErrorResponse><Error><Code>InvalidClientTokenId</Code><Message>Bad token</Message></Error></ErrorResponse>',
        { status: 403 }
      );

    const error = await createAwsLiveTransport(environment, {
      fetchImpl,
      now: 0
    }).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(LiveProviderError);
    expect((error as LiveProviderError).code).toBe(
      'authentication_failed'
    );
    expect((error as LiveProviderError).retryable).toBe(false);
    expect((error as LiveProviderError).message).toContain('Bad token');
  });

  test('rejects an incomplete STS response', async () => {
    const environment = testEnvironment({
      LIVE_AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/live',
      LIVE_AWS_ACCESS_KEY_ID: 'access-key',
      LIVE_AWS_SECRET_ACCESS_KEY: 'secret-key'
    });
    const fetchImpl = async (): Promise<Response> =>
      new Response('<AssumeRoleResponse />', { status: 200 });

    const error = await createAwsLiveTransport(environment, {
      fetchImpl
    }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(LiveProviderError);
    expect((error as LiveProviderError).code).toBe('invalid_response');
  });
});

describe('XML helpers', () => {
  test('extracts elements and decodes entities', () => {
    expect(extractXmlElement('<Value>a &amp; b</Value>', 'Value')).toBe(
      'a & b'
    );
    expect(extractXmlElement('<Value><![CDATA[x<y]]></Value>', 'Value')).toBe(
      'x<y'
    );
    expect(decodeXmlEntities('&#65;&#x42;')).toBe('AB');
  });
});