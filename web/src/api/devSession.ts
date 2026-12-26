const TOKEN_PATTERN = /^tc_[A-Za-z0-9_-]{43}$/;

export interface DevSessionResult {
  /** Whether this document was built by the project's dev server. */
  supported: boolean;
  baseUrl?: string;
  token: string | null;
}

/** Only an owner-launched document carries the initial session. */
export async function fetchDevSession(): Promise<DevSessionResult> {
  try {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="taboom-controller-token"]');
    const injected = (window as Window & { __TABOOM_DEV_TOKEN__?: unknown }).__TABOOM_DEV_TOKEN__
      ?? meta?.content;
    const baseUrl = meta?.dataset.api;
    stripDevKey();
    if (typeof injected !== 'string' || !TOKEN_PATTERN.test(injected)) return { supported: false, token: null };
    return { supported: true, token: injected, baseUrl };
  } catch {
    return { supported: false, token: null };
  }
}

/** Remove the boot-time key from the address bar once the document has loaded. */
function stripDevKey(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('taboom-dev-key')) return;
    url.searchParams.delete('taboom-dev-key');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  } catch {
    /* History may be unavailable in a sandboxed document. */
  }
}

/** Remove the credential from the running document as soon as it is consumed. */
export function clearDevSession(): void {
  try {
    delete (window as Window & { __TABOOM_DEV_TOKEN__?: unknown }).__TABOOM_DEV_TOKEN__;
    document.querySelector('meta[name="taboom-controller-token"]')?.remove();
  } catch {
    /* A frozen document simply keeps the value; nothing else depends on it. */
  }
}
