import { extractPage } from './extractor.js';
import { isDashboard } from './dashboard.js';

const READ_TIMEOUT = 5000;
const CONCURRENCY = 3;
const safeUrl = (value) => {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !isDashboard(url);
  }
  catch { return false; }
};
const currentUrl = (tab) => tab.pendingUrl || tab.url;
const sameTab = (tab, original) => tab && !tab.incognito && tab.windowId === original.windowId && tab.url === original.url && currentUrl(tab) === original.url;
const tabRecord = (tab) => ({
  id: tab.id, url: tab.url, title: tab.title || tab.url, index: tab.index,
  pinned: Boolean(tab.pinned), active: Boolean(tab.active), audible: Boolean(tab.audible),
  discarded: Boolean(tab.discarded), ...(tab.groupId >= 0 ? { groupId: tab.groupId } : {})
});

export function browserName() {
  return /Edg\//.test(globalThis.navigator?.userAgent || '') ? 'Edge' : 'Chrome';
}

export async function listWindows() {
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  return windows.filter((win) => win.type === 'normal' && !win.incognito).map((win) => ({
    id: win.id, focused: Boolean(win.focused),
    tabs: (win.tabs || []).filter((tab) => !tab.incognito && safeUrl(tab.url)).sort((a, b) => a.index - b.index).map(tabRecord)
  })).filter((win) => win.tabs.length);
}

async function getTab(id) {
  try { return await chrome.tabs.get(id); } catch { return null; }
}

async function inspect(tab, readText, documentId) {
  let timer;
  try {
    const target = documentId ? { tabId: tab.id, documentIds: [documentId] } : { tabId: tab.id, frameIds: [0] };
    const execution = chrome.scripting.executeScript({ target, func: extractPage, args: [{ readText }] });
    const results = await Promise.race([
      execution,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Page inspection timed out')), READ_TIMEOUT); })
    ]);
    const entry = results?.[0];
    if (!entry?.result || entry.result.url !== tab.url) return null;
    return { ...entry.result, documentId: entry.documentId };
  } catch { return null; }
  finally { clearTimeout(timer); }
}

async function mapLimit(items, run) {
  let next = 0;
  const results = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  }));
  return results;
}

/** commit must resolve only after the entire batch is durably stored. */
export async function capture(windows, { close = false, readText = false, commit, onProgress } = {}) {
  if (typeof commit !== 'function') throw new TypeError('A durable commit function is required');
  const seen = new Set();
  const candidates = windows.flatMap((win) => (win.tabs || []).filter((tab) => {
    if (!Number.isInteger(tab.id) || seen.has(tab.id) || !safeUrl(tab.url)) return false;
    seen.add(tab.id); return true;
  }).map((tab) => ({ ...tab, windowId: win.id })));
  let done = 0;
  let skipped = 0;
  const archived = await mapLimit(candidates, async (original) => {
    try {
      const fresh = await getTab(original.id);
      if (!sameTab(fresh, original)) { skipped++; return null; }
      const needsInspection = close || readText;
      const page = fresh.discarded || !needsInspection ? null : await inspect(fresh, readText);
      const afterRead = await getTab(original.id);
      if (!sameTab(afterRead, original)) { skipped++; return null; }
      const record = tabRecord(afterRead);
      const hasText = typeof page?.text === 'string' && Boolean(page.text.trim());
      record.contentStatus = fresh.discarded ? 'discarded' : !readText ? 'skipped' : hasText ? 'saved' : 'unavailable';
      if (page && readText) { record.text = page.text || ''; record.truncated = Boolean(page.truncated); }
      const unreadable = !fresh.discarded && needsInspection && (!page || (readText && !hasText));
      record.protectedReason = afterRead.pinned ? 'pinned' : afterRead.audible ? 'audible' : page?.hasDraft ? 'draft' : unreadable ? 'unreadable' : '';
      return { original, record, documentId: page?.documentId, documentKey: page?.documentKey };
    } finally {
      done++;
      try { onProgress?.(done, candidates.length); } catch { /* UI callbacks cannot invalidate capture. */ }
    }
  });
  const entries = archived.filter(Boolean);
  const byId = new Map(entries.map((entry) => [entry.record.id, entry]));
  const batch = {
    id: crypto.randomUUID(), createdAt: Date.now(), browser: browserName(),
    windows: windows.map((win) => ({
      id: win.id, focused: Boolean(win.focused),
      tabs: (win.tabs || []).filter((tab) => byId.get(tab.id)?.original.windowId === win.id).map((tab) => byId.get(tab.id).record).sort((a, b) => a.index - b.index)
    })).filter((win) => win.tabs.length)
  };
  if (!entries.length) return { batch, closed: 0, kept: 0, skipped };
  await commit(batch);
  let closed = 0;
  if (close) await mapLimit(entries, async ({ original, record, documentId, documentKey }) => {
    if (record.protectedReason) return;
    const fresh = await getTab(record.id);
    if (!sameTab(fresh, original) || fresh.pinned || fresh.audible) return;
    if (!fresh.discarded) {
      const page = await inspect(fresh, false, documentId);
      if (!page || page.hasDraft || (documentKey && page.documentKey !== documentKey)) return;
    }
    const checked = await getTab(record.id);
    if (!sameTab(checked, original) || checked.pinned || checked.audible) return;
    try { await chrome.tabs.remove(record.id); closed++; } catch { /* Keep tabs whose close failed. */ }
  });
  return { batch, closed, kept: entries.length - closed, skipped };
}

/** Reopening restores addresses and tab layout. It does not restore forms or page state. */
export async function restoreWindows(windows) {
  let count = 0;
  for (const snapshot of windows) {
    const tabs = (snapshot.tabs || []).filter((tab) => safeUrl(tab.url)).sort((a, b) => a.index - b.index);
    if (!tabs.length) continue;
    const win = await chrome.windows.create({ url: tabs.map((tab) => tab.url), focused: Boolean(snapshot.focused), type: 'normal' });
    const created = win.tabs?.length === tabs.length ? win.tabs : await chrome.tabs.query({ windowId: win.id });
    created.sort((a, b) => a.index - b.index);
    for (let i = 0; i < tabs.length; i++) {
      if (!created[i]) continue;
      if (tabs[i].pinned) await chrome.tabs.update(created[i].id, { pinned: true });
      count++;
    }
    const active = tabs.findIndex((tab) => tab.active);
    if (active >= 0 && created[active]) await chrome.tabs.update(created[active].id, { active: true });
  }
  return count;
}
