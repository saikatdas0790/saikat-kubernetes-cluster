import { assign, initialTransition, setup, transition } from 'xstate';

export type LiveProvider =
  | 'vertex-gemini'
  | 'amazon-nova-sonic'
  | 'azure-gpt-live';

type LiveProviderErrorCode =
  | 'not_configured'
  | 'missing_sdp_offer'
  | 'authentication_failed'
  | 'network_error'
  | 'timeout'
  | 'provider_unavailable'
  | 'invalid_response'
  | 'invalid_client_message'
  | 'provider_error'
  | 'unknown';

export class LiveProviderError extends Error {
  readonly provider: LiveProvider;
  readonly code: LiveProviderErrorCode;
  readonly retryable: boolean;

  constructor(details: {
    provider: LiveProvider;
    code: LiveProviderErrorCode;
    message: string;
    retryable: boolean;
    cause?: unknown;
  }) {
    super(
      details.message,
      details.cause === undefined ? undefined : { cause: details.cause }
    );
    this.name = 'LiveProviderError';
    this.provider = details.provider;
    this.code = details.code;
    this.retryable = details.retryable;
  }

  static fromHttpStatus(
    provider: LiveProvider,
    status: number,
    message: string,
    cause?: unknown
  ): LiveProviderError {
    const retryable = status === 408 || status === 429 || status >= 500;
    return new LiveProviderError({
      provider,
      code: status === 401 || status === 403
        ? 'authentication_failed'
        : retryable ? 'provider_unavailable' : 'provider_error',
      message,
      retryable,
      cause
    });
  }

  static fromCause(
    provider: LiveProvider,
    cause: unknown,
    fallbackCode: LiveProviderErrorCode = 'provider_error'
  ): LiveProviderError {
    if (cause instanceof LiveProviderError) return cause;
    if (cause instanceof Response) {
      return LiveProviderError.fromHttpStatus(
        provider,
        cause.status,
        `The live provider returned HTTP ${cause.status}.`,
        cause
      );
    }

    const networkFailure = cause instanceof TypeError;
    const timeout = typeof DOMException !== 'undefined' &&
      cause instanceof DOMException && cause.name === 'TimeoutError';
    const fallbackMessage = networkFailure
      ? 'The live provider network request failed.'
      : timeout
        ? 'The live provider request timed out.'
        : cause instanceof Error
          ? 'The live provider failed.'
          : 'The live provider failed with an unknown error.';
    return new LiveProviderError({
      provider,
      code: networkFailure ? 'network_error' : timeout ? 'timeout' : fallbackCode,
      message: ((cause instanceof Error || timeout) && cause.message) || fallbackMessage,
      retryable: true,
      cause
    });
  }
}

export type LiveTransport =
  | { type: 'relay.websocket'; url: string }
  | {
      type: 'aws.websocket';
      region: string;
      modelId: string;
      systemInstructions?: string;
      credentials: {
        accessKeyId: string;
        secretAccessKey: string;
        sessionToken: string;
        expiresAt: string;
      };
    }
  | { type: 'webrtc'; sdpAnswer: string };

export interface LiveProviderRuntimeOptions {
  fetchImpl?: LiveFetch;
  webSocketFactory?: LiveWebSocketFactory;
  now?: number | (() => number);
  systemInstructions?: string;
}

export type LiveFetch = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>;

export interface LiveWebSocketConnectOptions {
  headers?: Record<string, string>;
  protocols?: string[];
}

export type LiveWebSocketFactory = (
  url: string,
  options?: LiveWebSocketConnectOptions
) => WebSocket;

export type NormalizedClientMessage =
  | { type: 'input_audio'; audio: string }
  | { type: 'input_text'; text: string }
  | {
      type: 'input_video';
      video: string;
      mimeType: 'image/jpeg' | 'image/png';
    }
  | { type: 'interrupt' }
  | { type: 'end' };

const MAX_VIDEO_FRAME_BASE64_LENGTH = 4_000_000;

export type NormalizedServerMessage =
  | { type: 'audio'; audio: string }
  | { type: 'transcript'; role: 'user' | 'assistant'; text: string }
  | { type: 'interrupted' }
  | { type: 'turn_complete' }
  | { type: 'session_ended'; reason: string }
  | {
      type: 'error';
      error: {
        code: string;
        message: string;
        retryable: boolean;
      };
    }
  | {
      type: 'tool_call';
      name: string;
      arguments: unknown;
      callId: string;
    };

export interface LiveProviderSession {
  provider: LiveProvider;
  transport: LiveTransport;
  relayTicket?: string;
  sidebandSessionId?: string;
}

export type EncodingOperation =
  | { type: 'utf8.encode'; value: string }
  | { type: 'utf8.decode'; value: ArrayBuffer | Uint8Array }
  | { type: 'base64.encode'; value: Uint8Array<ArrayBuffer> }
  | { type: 'base64.decode'; value: string }
  | { type: 'base64url.encode'; value: string | Uint8Array<ArrayBuffer> }
  | { type: 'hex.encode'; value: ArrayBuffer | Uint8Array<ArrayBuffer> };

export type ProtocolEvent =
  | { type: 'encoding'; operation: EncodingOperation }
  | { type: 'audio.convert'; audio: string; inputSampleRate?: number }
  | { type: 'clientMessage.parse'; value: unknown };

type EncodingOutput<Operation extends EncodingOperation> =
  Operation extends { type: 'utf8.encode' } | { type: 'base64.decode' }
    ? Uint8Array<ArrayBuffer>
    : string;

type ProtocolOutput<Event extends ProtocolEvent> =
  Event extends {
    type: 'encoding';
    operation: infer Operation extends EncodingOperation;
  }
    ? EncodingOutput<Operation>
    : Event extends { type: 'audio.convert' }
      ? string
      : Event extends { type: 'clientMessage.parse' }
        ? NormalizedClientMessage | null
        : never;

type ProtocolResult =
  | {
      ok: true;
      output:
        | string
        | Uint8Array<ArrayBuffer>
        | NormalizedClientMessage
        | null;
    }
  | { ok: false; error: Error };

type ProtocolContext = {
  event: ProtocolEvent | null;
  result: ProtocolResult | null;
};

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const protocolMachine = setup({
  types: {
    context: {} as ProtocolContext,
    events: {} as ProtocolEvent
  }
}).createMachine({
  context: {
    event: null,
    result: null
  },
  initial: 'ready',
  states: {
    ready: {
      on: {
        encoding: {
          target: 'processing',
          actions: assign({
            event: ({ event }) => event,
            result: () => null
          })
        },
        'audio.convert': {
          target: 'processing',
          actions: assign({
            event: ({ event }) => event,
            result: () => null
          })
        },
        'clientMessage.parse': {
          target: 'processing',
          actions: assign({
            event: ({ event }) => event,
            result: () => null
          })
        }
      }
    },
    processing: {
      entry: assign({
        result: ({ context }): ProtocolResult => {
          const encodeBase64 = (
            bytes: Uint8Array<ArrayBuffer>
          ): string => {
            let binary = '';
            const chunkSize = 0x8000;
            for (
              let offset = 0;
              offset < bytes.length;
              offset += chunkSize
            ) {
              binary += String.fromCharCode(
                ...bytes.subarray(offset, offset + chunkSize)
              );
            }
            return btoa(binary);
          };
          const decodeBase64 = (
            value: string
          ): Uint8Array<ArrayBuffer> => {
            const binary = atob(value);
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index += 1) {
              bytes[index] = binary.charCodeAt(index);
            }
            return bytes;
          };

          try {
            const event = context.event;
            if (!event) {
              throw new Error('No protocol operation was requested.');
            }

            if (event.type === 'clientMessage.parse') {
              const value = event.value;
              if (
                typeof value !== 'object' ||
                value === null ||
                Array.isArray(value) ||
                !('type' in value) ||
                typeof value.type !== 'string'
              ) {
                return { ok: true, output: null };
              }

              if (value.type === 'input_audio') {
                return {
                  ok: true,
                  output:
                    'audio' in value && typeof value.audio === 'string'
                      ? { type: 'input_audio', audio: value.audio }
                      : null
                };
              }
              if (value.type === 'input_text') {
                return {
                  ok: true,
                  output:
                    'text' in value && typeof value.text === 'string'
                      ? { type: 'input_text', text: value.text }
                      : null
                };
              }
              if (value.type === 'input_video') {
                const mimeType =
                  'mimeType' in value ? value.mimeType : undefined;
                return {
                  ok: true,
                  output:
                    'video' in value &&
                    typeof value.video === 'string' &&
                    value.video.length > 0 &&
                    value.video.length <= MAX_VIDEO_FRAME_BASE64_LENGTH &&
                    (mimeType === 'image/jpeg' || mimeType === 'image/png')
                      ? {
                          type: 'input_video',
                          video: value.video,
                          mimeType
                        }
                      : null
                };
              }
              if (value.type === 'interrupt' || value.type === 'end') {
                return { ok: true, output: { type: value.type } };
              }
              return { ok: true, output: null };
            }

            if (event.type === 'encoding') {
              const operation = event.operation;
              switch (operation.type) {
                case 'utf8.encode':
                  return {
                    ok: true,
                    output: textEncoder.encode(operation.value)
                  };
                case 'utf8.decode':
                  return {
                    ok: true,
                    output: textDecoder.decode(operation.value)
                  };
                case 'base64.encode':
                  return {
                    ok: true,
                    output: encodeBase64(operation.value)
                  };
                case 'base64.decode':
                  return {
                    ok: true,
                    output: decodeBase64(operation.value)
                  };
                case 'base64url.encode': {
                  const bytes =
                    typeof operation.value === 'string'
                      ? textEncoder.encode(operation.value)
                      : operation.value;
                  return {
                    ok: true,
                    output: encodeBase64(bytes)
                      .replace(/\+/g, '-')
                      .replace(/\//g, '_')
                      .replace(/=+$/g, '')
                  };
                }
                case 'hex.encode': {
                  const bytes =
                    operation.value instanceof Uint8Array
                      ? operation.value
                      : new Uint8Array(operation.value);
                  let hex = '';
                  for (const byte of bytes) {
                    hex += byte.toString(16).padStart(2, '0');
                  }
                  return { ok: true, output: hex };
                }
              }
            }

            const inputSampleRate = event.inputSampleRate ?? 24_000;
            const bytes = decodeBase64(event.audio);
            if (bytes.length % 2 !== 0) {
              throw new Error(
                'PCM16 audio must contain an even number of bytes.'
              );
            }
            if (!Number.isFinite(inputSampleRate) || inputSampleRate <= 0) {
              throw new RangeError(
                'Sample rates must be positive finite numbers.'
              );
            }

            const inputSamples = new Int16Array(bytes.length / 2);
            const inputView = new DataView(
              bytes.buffer,
              bytes.byteOffset,
              bytes.byteLength
            );
            for (let index = 0; index < inputSamples.length; index += 1) {
              inputSamples[index] = inputView.getInt16(index * 2, true);
            }

            const outputSampleRate = 16_000;
            const ratio = inputSampleRate / outputSampleRate;
            const outputLength =
              inputSamples.length === 0
                ? 0
                : inputSampleRate === outputSampleRate
                  ? inputSamples.length
                  : Math.floor(inputSamples.length / ratio);
            const outputSamples = new Int16Array(outputLength);

            if (inputSamples.length > 0) {
              if (inputSampleRate === outputSampleRate) {
                outputSamples.set(inputSamples);
              } else {
                for (
                  let outputIndex = 0;
                  outputIndex < outputLength;
                  outputIndex += 1
                ) {
                  const position = outputIndex * ratio;
                  const lowerIndex = Math.floor(position);
                  const upperIndex = Math.min(
                    lowerIndex + 1,
                    inputSamples.length - 1
                  );
                  const fraction = position - lowerIndex;
                  const interpolated =
                    inputSamples[lowerIndex] * (1 - fraction) +
                    inputSamples[upperIndex] * fraction;
                  outputSamples[outputIndex] = Math.max(
                    -32768,
                    Math.min(32767, Math.round(interpolated))
                  );
                }
              }
            }

            const outputBytes = new Uint8Array(outputSamples.length * 2);
            const outputView = new DataView(outputBytes.buffer);
            for (let index = 0; index < outputSamples.length; index += 1) {
              outputView.setInt16(index * 2, outputSamples[index], true);
            }

            return { ok: true, output: encodeBase64(outputBytes) };
          } catch (error) {
            return {
              ok: false,
              error:
                error instanceof Error
                  ? error
                  : new Error('Protocol operation failed.')
            };
          }
        }
      }),
      always: [
        {
          guard: ({ context }) => context.result?.ok === true,
          target: 'succeeded'
        },
        { target: 'failed' }
      ]
    },
    succeeded: {},
    failed: {}
  }
});

const [protocolInitialState] = initialTransition(protocolMachine);

export function protocolTransition<Event extends ProtocolEvent>(
  event: Event
): ProtocolOutput<Event> {
  const [state] = transition(protocolMachine, protocolInitialState, event);
  const result = state.context.result;
  if (!result?.ok) {
    throw result?.error ?? new Error('Protocol operation failed.');
  }
  return result.output as ProtocolOutput<Event>;
}