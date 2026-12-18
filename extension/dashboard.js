export const DASHBOARD_URL = 'http://localhost:5173/';

export function isDashboard(value) {
  try {
    const { origin } = new URL(value);
    return origin === 'http://localhost:5173' || origin === 'http://127.0.0.1:5173';
  } catch {
    return false;
  }
}

// Preserve the current route, filters and session-scoped Live connection.
export async function openDashboard() {
  const tabs = await chrome.tabs.query({ windowType: 'normal' });
  const existing = tabs.find(tab => !tab.incognito && isDashboard(tab.pendingUrl || tab.url));
  if (!existing) return chrome.tabs.create({ url: DASHBOARD_URL });
  await chrome.windows.update(existing.windowId, { focused: true });
  return chrome.tabs.update(existing.id, { active: true });
}
