// Runs in the local TabOOM web console. The page posts a hint after queueing a
// command; forwarding it to the background worker lets the worker poll at once
// instead of waiting for the next 30-second alarm. Only the console origins are
// matched by manifest.json, and the page itself must be the message source.
const DASHBOARD_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);

if (DASHBOARD_ORIGINS.has(location.origin)) {
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin) return;
    const message = event.data;
    if (message?.target === 'taboom.dashboard' && message.type === 'open-duplicates'
        && typeof message.profileId === 'string' && typeof message.requestId === 'string') {
      chrome.runtime.sendMessage({ target: message.target, action: message.type, profileId: message.profileId })
        .then(opened => window.postMessage({ target: 'taboom.duplicates', requestId: message.requestId, opened: opened === true }, location.origin))
        .catch(() => {});
      return;
    }
    if (!message || message.target !== 'taboom.dashboard' || !['poll-now', 'windows-now'].includes(message.type)) return;
    try {
      const sent = chrome.runtime.sendMessage({ target: 'taboom.dashboard', action: message.type });
      if (sent && typeof sent.catch === 'function') sent.catch(() => {});
    } catch {
      // The worker may be restarting; the alarm still handles the command.
    }
  });
}
