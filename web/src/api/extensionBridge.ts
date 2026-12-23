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

export function openDuplicateReview(profileId: string): Promise<boolean> {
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
    window.postMessage({ target: 'taboom.dashboard', type: 'open-duplicates', profileId, requestId }, location.origin);
  });
}
