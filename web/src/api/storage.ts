import type { ConnectionConfig } from '../types/api';

export const DEFAULT_BASE_URL = 'http://127.0.0.1:43127';

const META_KEY = 'taboom.controller.meta.v1';
const SESSION_TOKEN_KEY = 'taboom.controller.token.session.v1';
const PERSIST_TOKEN_KEY = 'taboom.controller.token.local.v1';

interface StoredMeta {
  mode: 'live' | 'demo';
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
    const token = sessionToken || localToken;

    let mode: 'live' | 'demo' = meta.mode === 'live' ? 'live' : 'demo';
    // If live mode was persisted without a token available in this session, fall back to demo
    // so first load is never broken; user can immediately enter token in ConnectionModal.
    if (mode === 'live' && !token.trim()) {
      mode = 'demo';
    }

    return {
      mode,
      baseUrl,
      token,
      rememberToken,
    };
  } catch {
    return {
      mode: 'demo',
      baseUrl: DEFAULT_BASE_URL,
      token: '',
      rememberToken: false,
    };
  }
}

export function saveConnectionConfig(config: ConnectionConfig): void {
  const cleanUrl = normalizeBaseUrl(config.baseUrl);
  const cleanToken = config.token.trim();

  try {
    const meta: StoredMeta = {
      mode: config.mode,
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
