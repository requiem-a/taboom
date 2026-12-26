import type { ConnectionConfig } from '../types/api';

// The documented API port is 43127, but Windows Hyper-V/WSL/container runtimes
// can reserve that entire range, so it may be impossible to bind on this machine.
// Start from the documented fallback; discoverBackendBaseUrl() upgrades the
// address to a live 43127 server when one actually answers.
export const DEFAULT_BASE_URL = 'http://127.0.0.1:5175';

/**
 * Accept a raw controller.token file value, a value pasted with a "Bearer "
 * prefix, or text that merely contains the token, and return the 46-character
 * credential. Anything else is returned trimmed so callers can reject it.
 */
export function normalizeControllerToken(raw: string): string {
  const match = raw.match(/tc_[A-Za-z0-9_-]{43}/);
  return match ? match[0] : '';
}

const META_KEY = 'taboom.controller.meta.v1';
const SESSION_TOKEN_KEY = 'taboom.controller.token.session.v1';
const PERSIST_TOKEN_KEY = 'taboom.controller.token.local.v1';

interface StoredMeta {
  baseUrl: string;
  rememberToken: boolean;
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  return trimmed || DEFAULT_BASE_URL;
}

export function loadConnectionConfig(): ConnectionConfig {
  try {
    const rawMeta = window.localStorage.getItem(META_KEY);
    const meta: Partial<StoredMeta> = rawMeta ? (JSON.parse(rawMeta) as Partial<StoredMeta>) : {};
    const rememberToken = meta.rememberToken === true;
    const baseUrl = normalizeBaseUrl(typeof meta.baseUrl === 'string' ? meta.baseUrl : DEFAULT_BASE_URL);

    const sessionToken = window.sessionStorage.getItem(SESSION_TOKEN_KEY) ?? '';
    const localToken = rememberToken ? (window.localStorage.getItem(PERSIST_TOKEN_KEY) ?? '') : '';
    const token = normalizeControllerToken(sessionToken || localToken);

    return {
      baseUrl,
      token,
      rememberToken,
    };
  } catch {
    return {
      baseUrl: DEFAULT_BASE_URL,
      token: '',
      rememberToken: false,
    };
  }
}

export function saveConnectionConfig(config: ConnectionConfig): void {
  const cleanUrl = normalizeBaseUrl(config.baseUrl);
  const cleanToken = normalizeControllerToken(config.token);

  try {
    const meta: StoredMeta = {
      baseUrl: cleanUrl,
      rememberToken: config.rememberToken,
    };
    window.localStorage.setItem(META_KEY, JSON.stringify(meta));

    if (cleanToken) {
      window.sessionStorage.setItem(SESSION_TOKEN_KEY, cleanToken);
    } else {
      window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
    }

    if (config.rememberToken && cleanToken) {
      window.localStorage.setItem(PERSIST_TOKEN_KEY, cleanToken);
    } else {
      window.localStorage.removeItem(PERSIST_TOKEN_KEY);
    }
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

export function clearStoredTokens(): void {
  try {
    window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
    window.localStorage.removeItem(PERSIST_TOKEN_KEY);
  } catch {
    // Ignore
  }
}
