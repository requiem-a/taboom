/**
 * Nudge for the TabOOM extension content script that runs on this local console.
 *
 * The background worker normally checks for commands every 30 seconds. After a
 * command is queued, this hint makes it poll right away so the archive starts
 * in about a second instead of after the next alarm. Without the extension the
 * message is ignored; the alarm remains the fallback.
 */
export function requestExtensionPoll(type: 'poll-now' | 'windows-now' = 'poll-now'): void {
  try {
    window.postMessage({ target: 'taboom.dashboard', type }, window.location.origin);
  } catch {
    // A missing bridge is not an error: the scheduled poll still picks it up.
  }
}

export interface CurrentBrowserAgent {
  enabled: boolean;
  browser: 'Chrome' | 'Edge';
  profileId: string;
  name: string;
  baseUrl?: string;
}

export interface DuplicateScanSummary {
  totalTabs: number;
  analyzableTabs: number;
  uniqueUrls: number;
  distinctContent: number;
  suspectedGroups: number;
  protectedTabs: number;
  durationMs: number;
  ruleVersion: string;
  scannedAt: number;
}

interface ExtensionReply {
  requestId: string;
  status?: CurrentBrowserAgent | null;
  accepted?: boolean;
  error?: string;
}

function requestExtension<T extends ExtensionReply>(message: Record<string, unknown>, timeoutMs = 1800): Promise<T | null> {
  return new Promise(resolve => {
    const requestId = crypto.randomUUID();
    const timeout = window.setTimeout(() => finish(null), timeoutMs);
    function finish(reply: T | null) {
      window.clearTimeout(timeout);
      window.removeEventListener('message', receive);
      resolve(reply);
    }
    function receive(event: MessageEvent) {
      if (event.source === window && event.origin === location.origin &&
          event.data?.target === 'taboom.extension' && event.data.requestId === requestId) finish(event.data as T);
    }
    window.addEventListener('message', receive);
    window.postMessage({ target: 'taboom.dashboard', ...message, requestId }, location.origin);
  });
}

/** Read only the ID and state held by the Extension in this browser Profile. */
export async function inspectCurrentBrowserExtension(): Promise<CurrentBrowserAgent | null> {
  const reply = await requestExtension<ExtensionReply>({ type: 'extension-status' });
  const status = reply?.status;
  if (!status || !['Chrome', 'Edge'].includes(status.browser) ||
      typeof status.profileId !== 'string' || typeof status.name !== 'string') return null;
  return status;
}

/** Pass a short-lived pairing capability to the Extension currently serving this page. */
export async function sendCurrentBrowserPairing(input: {
  profileId: string;
  baseUrl: string;
  ticket: string;
}): Promise<{ accepted: boolean; error?: string } | null> {
  const reply = await requestExtension<ExtensionReply>({ type: 'pair-current', ...input }, 15_000);
  if (!reply) return null;
  return { accepted: reply.accepted === true,
    ...(reply.error ? { error: reply.error } : {}) };
}

export function openDuplicateReview(profileId: string, scanOnly = false): Promise<boolean> {
  return new Promise(resolve => {
    const requestId = crypto.randomUUID();
    function finish(opened: boolean) {
      window.clearTimeout(timeout);
      window.removeEventListener('message', receive);
      resolve(opened);
    }
    function receive(event: MessageEvent) {
      if (event.source === window && event.origin === location.origin &&
          event.data?.target === 'taboom.duplicates' && event.data.requestId === requestId) {
        finish(event.data.opened === true);
      }
    }
    const timeout = window.setTimeout(() => finish(false), 3000);
    window.addEventListener('message', receive);
    window.postMessage({ target: 'taboom.dashboard', type: scanOnly ? 'scan-duplicates' : 'open-duplicates', profileId, requestId }, location.origin);
  });
}
