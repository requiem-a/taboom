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

export async function normalWindows() {
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  return windows.filter((win) => win.type === 'normal' && !win.incognito);
}

export function eligibleTabs(win) {
  return (win.tabs || []).filter(tab => !tab.incognito && safeUrl(tab.url)).sort((a, b) => a.index - b.index);
}

export async function listWindows() {
  return (await normalWindows()).map((win) => ({
    id: win.id, focused: Boolean(win.focused),
    tabs: eligibleTabs(win).map(tabRecord)
  })).filter((win) => win.tabs.length);
}

// Only the live picker needs empty windows. Never send archive records for preview.
function windowPreview(win) {
  return {
    id: win.id, focused: Boolean(win.focused), minimized: win.state === 'minimized',
    total: (win.tabs || []).filter(tab => !tab.incognito).length,
    tabs: eligibleTabs(win).map(tab => {
      const site = new URL(tab.url).hostname;
      const title = tab.title?.trim();
      const label = !title || tab.url.includes(title) || /^https?:\/\//i.test(title) ? site : title;
      return {
        site: site.slice(0, 255), title: label.slice(0, 160),
        active: Boolean(tab.active), pinned: Boolean(tab.pinned), audible: Boolean(tab.audible)
      };
    })
  };
}

export async function previewWindows(windowIds) {
  if (windowIds === undefined) return (await normalWindows()).map(windowPreview);
  const ids = [...new Set(windowIds)].filter(Number.isSafeInteger);
  const windows = await Promise.all(ids.map(async id => {
    try { return await chrome.windows.get(id, { populate: true }); }
    catch { return null; }
  }));
  return { windows: windows.filter(win => win?.type === 'normal' && !win.incognito).map(windowPreview),
    removedWindowIds: windows.flatMap((win, index) => win ? [] : [ids[index]]) };
}

export async function getTab(id) {
  try { return await chrome.tabs.get(id); } catch { return null; }
}

export async function inspect(tab, readText, documentId, { duplicateReview = false, signal } = {}) {
  let timer;
  let abort;
  try {
    if (signal?.aborted) throw Object.assign(new Error('Inspection canceled'), { name: 'AbortError' });
    const target = documentId ? { tabId: tab.id, documentIds: [documentId] } : { tabId: tab.id, frameIds: [0] };
    const execution = chrome.scripting.executeScript({ target, func: extractPage, args: [{ readText, duplicateReview }] });
    const results = await Promise.race([
      execution,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Page inspection timed out')), READ_TIMEOUT); }),
      ...(signal ? [new Promise((_, reject) => {
        abort = () => reject(Object.assign(new Error('Inspection canceled'), { name: 'AbortError' }));
        signal.addEventListener('abort', abort, { once: true });
      })] : [])
    ]);
    const entry = results?.[0];
    if (!entry?.result || entry.result.url !== tab.url) return null;
    return { ...entry.result, documentId: entry.documentId };
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
  finally {
    clearTimeout(timer);
    if (abort) signal.removeEventListener('abort', abort);
  }
}

export async function mapLimit(items, run, concurrency = CONCURRENCY, { signal } = {}) {
  let next = 0;
  const results = new Array(items.length);
  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, async () => {
    while (next < items.length && !signal?.aborted) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  });
  const settled = await Promise.allSettled(workers);
  const failed = settled.find(result => result.status === 'rejected');
  if (failed?.status === 'rejected') throw failed.reason;
  return results;
}

export { sameTab, tabRecord };

/** Re-checks one captured tab right before closing it. Returns the tab or null when it must stay open. */
async function closableTab({ original, record, documentId, documentKey }) {
  if (record.protectedReason) return null;
  const fresh = await getTab(record.id);
  if (!sameTab(fresh, original) || fresh.pinned || fresh.audible) return null;
  if (!fresh.discarded) {
    const page = await inspect(fresh, false, documentId);
    if (!page || page.hasDraft || (documentKey && page.documentKey !== documentKey)) return null;
  }
  const checked = await getTab(record.id);
  if (!sameTab(checked, original) || checked.pinned || checked.audible) return null;
  return checked;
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
      record.protectedReason = afterRead.pinned ? 'pinned' : afterRead.audible ? 'audible' :
        close && fresh.discarded ? 'discarded' : page?.hasDraft ? 'draft' : unreadable ? 'unreadable' : '';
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
  if (close) {
    const closedIds = new Set();
    // Remove whole windows first: one browser call per window is about twice as
    // fast as closing the same tabs one by one, and it never closes a window
    // that still holds a tab outside this archive.
    const closableByWindow = new Map();
    for (const entry of entries) {
      if (entry.record.protectedReason) continue;
      const group = closableByWindow.get(entry.original.windowId) ?? new Map();
      group.set(entry.record.id, entry);
      closableByWindow.set(entry.original.windowId, group);
    }
    for (const [windowId, group] of closableByWindow) {
      const snapshot = windows.find((win) => win.id === windowId);
      const candidates = snapshot?.tabs ?? [];
      if (!candidates.length || candidates.length !== group.size) continue;
      let current;
      try { current = await chrome.tabs.query({ windowId }); } catch { continue; }
      if (current.length !== candidates.length || !current.every((tab) => group.has(tab.id))) continue;
      const verified = await mapLimit(candidates, async (tab) => {
        const entry = group.get(tab.id);
        return Boolean(entry) && Boolean(await closableTab(entry));
      });
      if (!verified.every(Boolean)) continue;
      try {
        await chrome.windows.remove(windowId);
        for (const tab of candidates) closedIds.add(tab.id);
        closed += candidates.length;
      } catch { /* Fall back to closing the tabs one by one below. */ }
    }
    await mapLimit(entries.filter((entry) => !closedIds.has(entry.record.id)), async (entry) => {
      if (!(await closableTab(entry))) return;
      try { await chrome.tabs.remove(entry.record.id); closed++; } catch { /* Keep tabs whose close failed. */ }
    });
  }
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
