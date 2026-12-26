export const DISCOVERY_CANDIDATES = [
  'http://127.0.0.1:5175',
  'http://127.0.0.1:43127',
  'http://127.0.0.1:5176',
  'http://127.0.0.1:5177',
] as const;

/** Shared with server/auth.mjs so both sides derive the same proof. */
const SESSION_LABEL = 'taboom-session-v1';
const PROBE_TIMEOUT_MS = 800;
const PROOF_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface HealthChallenge {
  status?: unknown;
  version?: unknown;
  nonce?: unknown;
  proof?: unknown;
}

async function probeHealth(baseUrl: string): Promise<HealthChallenge | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl}/health`, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload: unknown = await response.json();
    const data = (payload as { data?: HealthChallenge } | null)?.data;
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function base64url(bytes: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function proofFor(token: string, challenge: string): Promise<string | null> {
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(token),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    return base64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${SESSION_LABEL}:${challenge}`)));
  } catch {
    // Without Web Crypto there is no way to authenticate the endpoint; stay closed.
    return null;
  }
}

/**
 * Authenticate the endpoint itself before any credential is sent to it.
 *
 * A local impostor can bind 5175 and answer `/health`, which used to be enough
 * to receive the controller token. It cannot answer the HMAC challenge without
 * the token, so a console that verifies first never leaks the credential.
 */
export async function verifyEndpoint(baseUrl: string, token: string): Promise<boolean> {
  if (!token || !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(baseUrl)) return false;
  const health = await probeHealth(baseUrl);
  if (!health) return false;
  const { nonce, proof } = health;
  if (typeof nonce !== 'string' || typeof proof !== 'string' || !PROOF_PATTERN.test(proof)) return false;
  const expected = await proofFor(token, nonce);
  if (!expected || expected.length !== proof.length) return false;
  let diff = 0;
  for (let index = 0; index < expected.length; index++) diff |= expected.charCodeAt(index) ^ proof.charCodeAt(index);
  return diff === 0;
}

/** Find a running TabOOM API on the usual loopback ports. Address only. */
export async function discoverBackendBaseUrl(): Promise<string | null> {
  for (const baseUrl of DISCOVERY_CANDIDATES) {
    if (await probeHealth(baseUrl)) return baseUrl;
  }
  return null;
}

/** Find a loopback API that proves knowledge of this controller token. */
export async function trustedBackendBaseUrl(token: string): Promise<string | null> {
  if (!token) return null;
  for (const baseUrl of DISCOVERY_CANDIDATES) {
    if (await verifyEndpoint(baseUrl, token)) return baseUrl;
  }
  return null;
}