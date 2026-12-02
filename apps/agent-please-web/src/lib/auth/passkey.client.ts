import { startAuthentication } from '@simplewebauthn/browser';
import {
  PasskeyApiError,
  PasskeyResponseError,
  parsePasskeyLoginOptions,
  parsePasskeySession,
  passkeyLoginOptionsPath,
  passkeyLoginVerifyPath,
  type AuthenticationResponseJSON,
  type PasskeyApiOperation,
  type PasskeySession,
  type PublicKeyCredentialRequestOptionsJSON
} from './passkey.js';

const maximumResponseBytes = 1024 * 1024;

async function readResponseBody(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  let truncated = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    const remainingBytes = maximumResponseBytes - receivedBytes;
    if (value.byteLength > remainingBytes) {
      chunks.push(value.slice(0, remainingBytes));
      receivedBytes += remainingBytes;
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    receivedBytes += value.byteLength;
  }

  const bodyBytes = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bodyBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const body = new TextDecoder().decode(bodyBytes);
  return truncated ? `${body}… [truncated]` : body;
}

async function postJson(
  path: string,
  payload: unknown,
  operation: PasskeyApiOperation,
  fetcher: typeof fetch
): Promise<unknown> {
  const response = await fetcher(path, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json'
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000)
  });
  const responseBody = await readResponseBody(response);
  if (!response.ok) {
    throw new PasskeyApiError(operation, response.status, responseBody);
  }

  try {
    return JSON.parse(responseBody);
  } catch {
    throw new PasskeyResponseError(
      `Passkey ${operation} endpoint returned invalid JSON: ${responseBody}`
    );
  }
}

export async function requestPasskeyLoginOptions(
  fetcher: typeof fetch = fetch
): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const response = await postJson(passkeyLoginOptionsPath, {}, 'options', fetcher);
  return parsePasskeyLoginOptions(response);
}

export async function getPasskeyAssertion(
  options: PublicKeyCredentialRequestOptionsJSON
): Promise<AuthenticationResponseJSON> {
  return startAuthentication({ optionsJSON: options });
}

export async function verifyPasskeyLogin(
  credential: AuthenticationResponseJSON,
  fetcher: typeof fetch = fetch
): Promise<PasskeySession> {
  const response = await postJson(passkeyLoginVerifyPath, credential, 'verification', fetcher);
  return parsePasskeySession(response);
}