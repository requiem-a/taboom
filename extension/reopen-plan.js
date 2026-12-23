import { getBatchMetadata } from './store.js';
import { isDashboard } from './dashboard.js';

export const REOPEN_JOB = 'deduplicatedReopenJob';
export const REOPEN_PREFS = 'deduplicatedReopenPreferences';
export const DEFAULT_REOPEN = { windowLimit: 20, batchLimit: 20, grouping: 'original', skipOpen: true, lazy: true };
export const MAX_WINDOWS_PER_BATCH = 3;

export function reopenOptions(input = {}) {
  const n = Number(input.windowLimit);
  return {
    windowLimit: Number.isInteger(n) && n >= 1 && n <= 100 ? n : DEFAULT_REOPEN.windowLimit,
    batchLimit: [10, 20, 50].includes(Number(input.batchLimit)) ? Number(input.batchLimit) : DEFAULT_REOPEN.batchLimit,
    grouping: input.grouping === 'site' ? 'site' : 'original',
    skipOpen: input.skipOpen !== false,
    lazy: input.lazy !== false,
  };
}

export function reopenUrl(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || isDashboard(url)) return null;
    return url;
  } catch { return null; }
}

function bySite(entries, limit) {
  const sites = new Map();
  const hostname = url => reopenUrl(url).hostname.replace(/^www\./, '');
  for (const entry of entries) {
    const host = hostname(entry.url);
    if (!sites.has(host)) sites.set(host, []);
    sites.get(host).push(entry);
  }
  const windows = [];
  let small = [];
  const flush = () => {
    if (!small.length) return;
    const hosts = [...new Set(small.map(tab => hostname(tab.url)))];
    windows.push({ label: hosts.join(' · '), tabs: small });
    small = [];
  };
  for (const [host, group] of sites) {
    if (group.length >= limit) {
      flush();
      for (let i = 0; i < group.length; i += limit) windows.push({ label: host, tabs: group.slice(i, i + limit) });
    } else {
      if (small.length + group.length > limit) flush();
      small.push(...group);
    }
  }
  flush();
  return windows;
}

export function planReopen(batch, rawOptions, openUrls = new Set()) {
  const options = reopenOptions(rawOptions);
  const seen = new Set();
  const groups = [];
  for (const [source, win] of batch.windows.entries()) {
    const tabs = [];
    for (const tab of win.tabs) {
      if (!reopenUrl(tab.url) || seen.has(tab.url)) continue;
      seen.add(tab.url);
      if (options.skipOpen && openUrls.has(tab.url)) continue;
      tabs.push({ id: tab.id, source, url: tab.url, pinned: Boolean(tab.pinned) });
    }
    for (let i = 0; i < tabs.length; i += options.windowLimit) {
      groups.push({ label: '原窗口 ' + (source + 1), tabs: tabs.slice(i, i + options.windowLimit) });
    }
  }
  const windows = options.grouping === 'site' ? bySite(groups.flatMap(group => group.tabs), options.windowLimit) : groups;
  return { windows, total: seen.size, skipped: seen.size - windows.reduce((n, win) => n + win.tabs.length, 0) };
}

export function nextReopenBatch(windows, offset, batchLimit) {
  const queued = windows.flatMap((win, index) => win.tabs.map(tab => ({ ...tab, window: index })));
  const next = [];
  const groups = new Set();
  for (const tab of queued.slice(offset, offset + batchLimit)) {
    if (!groups.has(tab.window) && groups.size === MAX_WINDOWS_PER_BATCH) break;
    groups.add(tab.window);
    next.push(tab);
  }
  return next;
}

const placeholderPath = 'reopen-tab.html';

export function placeholderUrl(batchId, tab) {
  const ref = new URLSearchParams({ batch: batchId, window: String(tab.source), tab: String(tab.id) });
  return chrome.runtime.getURL(placeholderPath) + '#' + ref;
}

export function placeholderRef(raw) {
  const [path, hash] = (raw || '').split('#', 2);
  if (!hash || path !== chrome.runtime.getURL(placeholderPath)) return null;
  const ref = new URLSearchParams(hash);
  const batch = ref.get('batch'), tab = ref.get('tab'), source = ref.get('window');
  if (!batch || !/^[0-9a-f-]{36}$/i.test(batch) || !/^\d+$/.test(source ?? '') || !/^\d+$/.test(tab ?? '')) return null;
  return { batch, tab: Number(tab), source: Number(source) };
}

export function referencedTab(archive, ref) {
  const tab = archive?.windows[ref.source]?.tabs.find(tab => tab.id === ref.tab);
  return reopenUrl(tab?.url) ? tab : null;
}

export async function currentReopenUrls(profileId, knownArchive) {
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const open = new Set();
  const archives = new Map(knownArchive ? [[knownArchive.id, Promise.resolve(knownArchive)]] : []);
  const refs = [];
  for (const window of windows) {
    if (window.incognito || window.type !== 'normal') continue;
    for (const tab of window.tabs ?? []) {
      if (tab.incognito) continue;
      for (const url of [tab.url, tab.pendingUrl]) {
        if (reopenUrl(url)) {
          open.add(url);
          continue;
        }
        const ref = placeholderRef(url);
        if (!ref) continue;
        if (!archives.has(ref.batch)) archives.set(ref.batch, getBatchMetadata(ref.batch));
        refs.push(ref);
      }
    }
  }
  await Promise.all(refs.map(async ref => {
    const archive = await archives.get(ref.batch);
    if (archive?.profileId !== profileId) return;
    const match = referencedTab(archive, ref);
    if (match) open.add(match.url);
  }));
  return open;
}
