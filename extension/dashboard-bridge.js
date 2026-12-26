// Runs in the local TabOOM web console. The page posts a hint after queueing a
// command; forwarding it to the background worker lets the worker poll at once
// instead of waiting for the next 30-second alarm. Only the console origins are
// matched by manifest.json, and the page itself must be the message source.
const DASHBOARD_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);

if (DASHBOARD_ORIGINS.has(location.origin) && !globalThis.__taboomDashboardBridgeInstalled) {
  // The background can inject this bridge into a console that was already
  // open when the extension was installed. Keep the same listeners only once.
  globalThis.__taboomDashboardBridgeInstalled = true;
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id || message?.target !== 'taboom.windows' || message.type !== 'changed') return;
    window.postMessage({ target: 'taboom.extension', type: 'windows-changed' }, location.origin);
  });
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id || message?.target !== 'taboom.duplicate' || message.type !== 'scan-result') return;
    window.postMessage({ target: 'taboom.extension', type: 'duplicate-scan-result',
      profileId: message.profileId, summary: message.summary }, location.origin);
  });
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin) return;
    const message = event.data;
    if (message?.target === 'taboom.dashboard' && ['open-duplicates', 'scan-duplicates'].includes(message.type)
        && typeof message.profileId === 'string' && typeof message.requestId === 'string') {
      chrome.runtime.sendMessage({ target: message.target, action: message.type, profileId: message.profileId })
        .then(opened => window.postMessage({ target: 'taboom.duplicates', requestId: message.requestId, opened: opened === true }, location.origin))
        .catch(() => {});
      return;
    }
    if (!message || message.target !== 'taboom.dashboard') return;
    if (message.type === 'extension-status' || message.type === 'pair-current') {
      if (typeof message.requestId !== 'string') return;
      chrome.runtime.sendMessage({
        target: message.target,
        action: message.type,
        requestId: message.requestId,
        ...(message.type === 'pair-current' ? {
          profileId: message.profileId,
          baseUrl: message.baseUrl,
          ticket: message.ticket
        } : {})
      }).then(result => window.postMessage({
        target: 'taboom.extension',
        requestId: message.requestId,
        ...(message.type === 'extension-status' ? { status: result?.status ?? null } : { accepted: result?.accepted === true }),
        ...(typeof result?.error === 'string' ? { error: result.error } : {})
      }, location.origin)).catch(() => {});
      return;
    }
    if (!['poll-now', 'windows-now'].includes(message.type)) return;
    try {
      const sent = chrome.runtime.sendMessage({ target: 'taboom.dashboard', action: message.type });
      if (sent && typeof sent.catch === 'function') sent.catch(() => {});
    } catch {
      // The worker may be restarting; the alarm still handles the command.
    }
  });
}
