import { describe, expect, test } from 'vitest';
import type { WorkerEnvironment } from '../../../../lib/types.js';
import {
  createDecision,
  DecisionProviderError,
  type DecisionRequest
} from './decisionProviderMachine.js';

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

const request: DecisionRequest = {
  state: {
    ticket: 'The API returns HTTP 500 on every request.',
    customer: { priority: 'high' }
  },
  questions: {
    needs_engineering: {
      type: 'noul',
      instructions: 'Does this ticket require engineering?'
    },
    team: {
      type: 'choice',
      instructions: 'Which team should handle this ticket?',
      criteria: {
        billing: 'Charges, invoices, and refunds',
        engineering: 'Bugs, errors, and outages',
        support: 'How-to and account questions'
      }
    },
    severity: {
      type: 'score',
      instructions: 'How severe is this incident?',
      criteria: ['Cosmetic', 'Minor', 'Major', 'Critical']
    }
  }
};

describe('createDecision', () => {
  test('uses Google, Microsoft, then Alibaba by default', async () => {
    const requestUrls: string[] = [];
    const requestBodies: unknown[] = [];
    const result = await createDecision(
      testEnvironment({
        GEMINI_DECISION_API_KEY: 'gemini-key',
        DECISION_AZURE_ENDPOINT: 'https://azure.example.com/',
        DECISION_AZURE_API_KEY: 'azure-key',
        DECISION_ALIBABA_ENDPOINT:
          'https://workspace.region.alibaba.example.com',
        DECISION_ALIBABA_API_KEY: 'alibaba-key'
      }),
      request,
      {
        fetchImpl: async (input, init) => {
          requestUrls.push(String(input));
          requestBodies.push(JSON.parse(String(init?.body)));
          return jsonResponse({
            answers: {
              needs_engineering: {
                type: 'noul',
                noul: 0.98,
                confidence: 0.96
              }
            },
            usage: { total_input_tokens: 12, total_output_tokens: 0 }
          });
        }
      }
    );

    expect(requestUrls).toEqual([
      'https://generativelanguage.googleapis.com/v1beta/decisions'
    ]);
    expect(requestBodies[0]).toEqual({
      model: 'gemini-decision-1',
      input: JSON.stringify(request.state),
      questions: request.questions
    });
    expect(result.provider).toBe('google-gemini-decision');
    expect(result.model).toBe('gemini-decision-1');
  });

  test('tries the default providers in Google, Microsoft, Alibaba order', async () => {
    const requestUrls: string[] = [];
    const result = await createDecision(
      testEnvironment({
        GEMINI_DECISION_API_KEY: 'gemini-key',
        DECISION_AZURE_ENDPOINT: 'https://azure.example.com',
        DECISION_AZURE_API_KEY: 'azure-key',
        DECISION_ALIBABA_ENDPOINT:
          'https://workspace.region.alibaba.example.com',
        DECISION_ALIBABA_API_KEY: 'alibaba-key'
      }),
      request,
      {
        fetchImpl: async (input) => {
          requestUrls.push(String(input));
          if (requestUrls.length < 3) {
            return new Response('provider unavailable', { status: 503 });
          }
          return jsonResponse({
            answers: {
              needs_engineering: { type: 'noul', noul: 0.6 }
            }
          });
        }
      }
    );

    expect(requestUrls).toEqual([
      'https://generativelanguage.googleapis.com/v1beta/decisions',
      'https://azure.example.com/providers/microsoft/v1/systemone',
      'https://workspace.region.alibaba.example.com/compatible-mode/v1/systemone'
    ]);
    expect(result.provider).toBe('alibaba-decision');
  });

  test('honors a configured provider order', async () => {
    const requestUrls: string[] = [];
    await createDecision(
      testEnvironment({
        DECISION_PROVIDER_ORDER: 'alibaba,azure,google',
        GEMINI_DECISION_API_KEY: 'gemini-key',
        DECISION_AZURE_ENDPOINT: 'https://azure.example.com',
        DECISION_AZURE_API_KEY: 'azure-key',
        DECISION_ALIBABA_ENDPOINT:
          'https://workspace.region.alibaba.example.com',
        DECISION_ALIBABA_API_KEY: 'alibaba-key'
      }),
      request,
      {
        fetchImpl: async (input) => {
          requestUrls.push(String(input));
          return jsonResponse({
            answers: {
              needs_engineering: { type: 'noul', noul: 0.6 }
            }
          });
        }
      }
    );

    expect(requestUrls).toEqual([
      'https://workspace.region.alibaba.example.com/compatible-mode/v1/systemone'
    ]);
  });

  test('falls back from a failed Google request to Azure', async () => {
    const requestUrls: string[] = [];
    const requestBodies: unknown[] = [];
    const result = await createDecision(
      testEnvironment({
        GEMINI_DECISION_API_KEY: 'gemini-key',
        DECISION_AZURE_ENDPOINT: 'https://azure.example.com/',
        DECISION_AZURE_API_KEY: 'azure-key'
      }),
      request,
      {
        fetchImpl: async (input, init) => {
          requestUrls.push(String(input));
          requestBodies.push(JSON.parse(String(init?.body)));
          if (requestUrls.length === 1) {
            return new Response('gemini unavailable', { status: 503 });
          }
          return jsonResponse({
            answers: {
              needs_engineering: {
                type: 'noul',
                noul: 0.91,
                confidence: 0.88
              }
            }
          });
        }
      }
    );

    expect(requestUrls).toEqual([
      'https://generativelanguage.googleapis.com/v1beta/decisions',
      'https://azure.example.com/providers/microsoft/v1/systemone'
    ]);
    expect(requestBodies[1]).toEqual({
      model: 'Decision-1.1',
      state: request.state,
      questions: request.questions
    });
    expect(result.provider).toBe('microsoft-decision');
    expect(result.answers.needs_engineering).toEqual({
      type: 'noul',
      noul: 0.91,
      confidence: 0.88
    });
  });

  test('fails with a typed error when every provider is unconfigured', async () => {
    const error = await createDecision(testEnvironment(), request).catch(
      (cause: unknown) => cause
    );

    expect(error).toBeInstanceOf(DecisionProviderError);
    expect(error).toMatchObject({
      provider: 'google-gemini-decision',
      code: 'not_configured',
      retryable: false
    });
  });

  test('maps answers, probabilities, confidence, and usage', async () => {
    const result = await createDecision(
      testEnvironment({ GEMINI_DECISION_API_KEY: 'gemini-key' }),
      request,
      {
        fetchImpl: async () =>
          jsonResponse({
            answers: {
              needs_engineering: {
                type: 'noul',
                noul: 0.97,
                confidence: 0.95
              },
              team: {
                type: 'choice',
                choice: 'engineering',
                probabilities: {
                  billing: 0.02,
                  engineering: 0.96,
                  support: 0.02
                },
                confidence: 0.96
              },
              severity: {
                type: 'score',
                score: 2.4,
                probabilities: { '0': 0.01, '1': 0.09, '2': 0.4, '3': 0.5 },
                legend: {
                  '0': 'Cosmetic',
                  '1': 'Minor',
                  '2': 'Major',
                  '3': 'Critical'
                },
                confidence: 0.81
              }
            },
            usage: {
              total_input_tokens: 42,
              total_output_tokens: 0,
              total_tokens: 42
            }
          })
      }
    );

    expect(result.answers.team).toEqual({
      type: 'choice',
      choice: 'engineering',
      probabilities: {
        billing: 0.02,
        engineering: 0.96,
        support: 0.02
      },
      confidence: 0.96
    });
    expect(result.probabilities).toEqual({
      needs_engineering: 0.97,
      team: { billing: 0.02, engineering: 0.96, support: 0.02 },
      severity: { '0': 0.01, '1': 0.09, '2': 0.4, '3': 0.5 }
    });
    expect(result.confidence).toEqual({
      needs_engineering: 0.95,
      team: 0.96,
      severity: 0.81
    });
    expect(result.usage).toEqual({
      total_input_tokens: 42,
      total_output_tokens: 0,
      total_tokens: 42
    });
  });

  test('uses the stable Alibaba decision model', async () => {
    const requestBodies: unknown[] = [];
    const result = await createDecision(
      testEnvironment({
        DECISION_ALIBABA_ENDPOINT:
          'https://workspace.region.alibaba.example.com/',
        DECISION_ALIBABA_API_KEY: 'alibaba-key'
      }),
      request,
      {
        fetchImpl: async (_input, init) => {
          requestBodies.push(JSON.parse(String(init?.body)));
          return jsonResponse({
            answers: {
              needs_engineering: { type: 'noul', noul: 0.75 }
            }
          });
        }
      }
    );

    expect(requestBodies[0]).toEqual({
      model: 'decision-model',
      state: request.state,
      questions: request.questions
    });
    expect(result.provider).toBe('alibaba-decision');
  });

  test('keeps the last provider status, body, and retryability', async () => {
    const error = await createDecision(
      testEnvironment({ GEMINI_DECISION_API_KEY: 'gemini-key' }),
      request,
      {
        fetchImpl: async () =>
          new Response('rate limited by provider', { status: 429 })
      }
    ).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(DecisionProviderError);
    expect(error).toMatchObject({
      provider: 'google-gemini-decision',
      code: 'provider_http_error',
      statusCode: 429,
      responseBody: 'rate limited by provider',
      retryable: true
    });
  });

  test('marks network failures as retryable', async () => {
    const error = await createDecision(
      testEnvironment({ GEMINI_DECISION_API_KEY: 'gemini-key' }),
      request,
      {
        fetchImpl: async () => {
          throw new Error('socket closed');
        }
      }
    ).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(DecisionProviderError);
    expect(error).toMatchObject({
      provider: 'google-gemini-decision',
      code: 'network_error',
      retryable: true,
      message: 'socket closed'
    });
  });
});