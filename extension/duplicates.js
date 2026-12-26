import { browserName, capture, eligibleTabs, getTab, inspect, listWindows, mapLimit, normalWindows, sameTab, tabRecord } from './capture.js';
import { classifyTab, contentKey, reviewUrls } from './tab-identity.js';

const REVIEW_CONCURRENCY = 8;

function protectedReason(tab) {
  if (tab.pinned) return '固定';
  if (tab.audible) return '正在发声';
  if (tab.discarded || tab.frozen || tab.status === 'unloaded') return '已休眠';
  if (tab.pendingUrl || tab.status === 'loading') return '加载中';
  const info = classifyTab(tab.url);
  if (info.protect) return info.label;
  return '';
}

// This pass needs only tab metadata. Publish counts before any slow or
// permission-dependent page inspection, even in very large profiles.
export function inventoryDuplicates(allWindows) {
  const windows = allWindows.filter(win => win.type === 'normal' && !win.incognito);
  const byUrl = new Map();
  let total = 0, tabCount = 0;
  for (const [index, win] of windows.entries()) {
    const tabs = (win.tabs ?? []).filter(tab => !tab.incognito);
    tabCount += tabs.length;
    // A freshly restored tab can report an empty or stale URL while loading.
    // Count its destination but never use it as a close target or keeper.
    const current = tabs.map(tab => tab.pendingUrl ? { ...tab, url: tab.pendingUrl } : tab);
    for (const tab of eligibleTabs({ tabs: current })) {
      const copies = byUrl.get(tab.url) ?? [];
      copies.push({ ...tabRecord(tab), windowId: win.id, windowNumber: index + 1,
        focused: win.focused, lastAccessed: tab.lastAccessed || 0, reason: protectedReason(tab) });
      byUrl.set(tab.url, copies);
      total++;
    }
  }
  const groups = [...byUrl.values()].filter(group => group.length > 1);
  return { groups, total, tabCount, windowCount: windows.length, review: reviewUrls(byUrl) };
}

function compareCopies(a, b, latestFirst, dated) {
  if ((a.reason === '加载中') !== (b.reason === '加载中')) return a.reason === '加载中' ? 1 : -1;
  const recent = b.lastAccessed - a.lastAccessed;
  if (latestFirst && recent) return recent;
  return Number(Boolean(b.reason)) - Number(Boolean(a.reason))
    || (dated && recent)
    || Number(b.active) - Number(a.active) || Number(b.focused && b.active) - Number(a.focused && a.active)
    || recent || a.id - b.id;
}

function checkMode(mode) {
  if (mode !== 'exact' && mode !== 'content') throw new Error('未知整理方式，请重新扫描。');
}

export async function scanDuplicates(progress, { mode = 'exact', onInventory, onProgress, onCheckpoint, signal, waitIfPaused, checkpoint } = {}) {
  if (mode !== 'scan') checkMode(mode);
  const started = performance.now();
  if (signal?.aborted) throw Object.assign(new Error('扫描已取消。'), { name: 'AbortError' });
  const allWindows = await normalWindows();
  const windowReadMs = performance.now() - started;
  const indexedAt = performance.now();
  const snapshot = inventoryDuplicates(allWindows);
  const indexMs = performance.now() - indexedAt;
  onInventory?.(snapshot, { windowReadMs, indexMs });
  // A URL-only scan returns the full comparison but no actionable groups.
  // Reviewing a selection always starts with a fresh window snapshot.
  if (signal?.aborted) throw Object.assign(new Error('扫描已取消。'), { name: 'AbortError' });
  if (mode === 'scan') return { ...snapshot, groups: [], mode,
    metrics: { windowReadMs, indexMs, inspectionMs: 0, totalMs: performance.now() - started } };
  // No tab appears in more than one group within the active review mode.
  const groups = mode === 'exact' ? snapshot.groups : snapshot.review.content.map(item =>
    item.entries.flatMap(entry => entry.copies));
  groups.sort((a, b) => b.length - a.length);
  const candidates = groups.flat().filter(tab => !tab.reason);
  const signature = JSON.stringify([mode, candidates.map(tab => [tab.id, tab.windowId, tab.url, tab.lastAccessed || 0])]);
  const resumed = checkpoint?.mode === mode && checkpoint?.signature === signature
    ? new Map((checkpoint.results ?? []).filter(item => item && Number.isInteger(item.id)).map(item => [item.id, item]))
    : new Map();
  await onCheckpoint?.({ mode, signature, total: candidates.length, results: [...resumed.values()] });
  let done = resumed.size;
  for (const tab of candidates) {
    const result = resumed.get(tab.id);
    if (result?.url === tab.url && result.documentId && result.documentKey) {
      tab.documentId = result.documentId;
      tab.documentKey = result.documentKey;
      if (result.reading) tab.reading = result.reading;
      if (result.reason) tab.reason = result.reason;
      if (result.needsAccess) tab.needsAccess = true;
    }
  }
  const inspectionStarted = performance.now();
  await mapLimit(candidates, async tab => {
    await waitIfPaused?.(signal);
    if (signal?.aborted) throw Object.assign(new Error('扫描已取消。'), { name: 'AbortError' });
    const cached = resumed.get(tab.id);
    if (cached?.url === tab.url && cached.documentId && cached.documentKey) {
      progress?.(++done, candidates.length);
      await onProgress?.(done, candidates.length, { tab, checkpoint: cached });
      return;
    }
    const page = await inspect(tab, false, undefined, { duplicateReview: true, signal });
    if (!page?.documentId || !page.documentKey || page.incomplete || typeof page.hasDraft !== 'boolean') {
      tab.reason = '无法检查';
      tab.needsAccess = !page;
    }
    else if (page.hasDraft) {
      tab.reason = '含草稿';
      tab.documentId = page.documentId;
      tab.documentKey = page.documentKey;
      if (page.reading) tab.reading = page.reading;
    }
    else {
      tab.documentId = page.documentId;
      tab.documentKey = page.documentKey;
      if (page.reading) tab.reading = page.reading;
    }
    progress?.(++done, candidates.length);
    const saved = tab.documentId && tab.documentKey ? {
      id: tab.id, url: tab.url, documentId: tab.documentId, documentKey: tab.documentKey,
      ...(tab.reason ? { reason: tab.reason } : {}), ...(tab.reading ? { reading: tab.reading } : {})
    } : null;
    if (saved) resumed.set(tab.id, saved);
    await onProgress?.(done, candidates.length, { tab, checkpoint: saved });
  }, REVIEW_CONCURRENCY, { signal });
  if (signal?.aborted) throw Object.assign(new Error('扫描已取消。'), { name: 'AbortError' });
  for (const group of groups) {
    const latestFirst = mode === 'content' || classifyTab(group[0].url).kind === 'topic';
    const dated = group.every(tab => tab.lastAccessed > 0);
    group.sort((a, b) => compareCopies(a, b, latestFirst, dated));
  }
  return { ...snapshot, groups, mode, metrics: {
    windowReadMs, indexMs, inspectionMs: performance.now() - inspectionStarted,
    totalMs: performance.now() - started, checkpoint: { signature, results: [...resumed.values()] }
  } };
}

export function recommendedIds(groups, mode = 'exact') {
  if (mode !== 'exact') return new Set();
  return new Set(groups.flatMap(group => group.slice(1).filter(tab => !tab.reason).map(tab => tab.id)));
}

/** Save every currently eligible tab, then use this immutable snapshot as the
 * source for one-click deduplicated reopening. */
export async function archiveAllTabs(commit) {
  return capture(await listWindows(), { close: false, readText: false, commit });
}

function plan(groups, selected, mode) {
  checkMode(mode);
  const seen = new Set();
  const targets = [];
  for (const group of groups) {
    if (group.length < 2) throw new Error('分组已变更，请重新扫描。');
    for (const tab of group) {
      if (!Number.isInteger(tab.id) || seen.has(tab.id)) throw new Error('分组已变更，请重新扫描。');
      seen.add(tab.id);
    }
    if (!group.some(tab => selected.has(tab.id))) continue;
    if (mode === 'exact') {
      if (group.some(tab => tab.url !== group[0].url)) throw new Error('网址不一致，请重新扫描。');
    } else {
      const key = contentKey(group[0].url);
      if (!key || group.some(tab => contentKey(tab.url) !== key)) {
        throw new Error('内容标识不一致或规则未经确认，请重新扫描。');
      }
    }
    const keep = group.filter(tab => !selected.has(tab.id));
    if (!keep.length) throw new Error('每组至少要保留一个标签。');
    // If a user retained an inspected copy, don't silently substitute an
    // uninspected, pinned or sleeping tab when that choice disappears.
    const chosen = keep.filter(tab => !tab.reason);
    for (const tab of group) {
      if (!selected.has(tab.id)) continue;
      if (tab.reason || protectedReason(tab) || !tab.documentId || !tab.documentKey) {
        throw new Error('所选标签受到保护，请重新扫描。');
      }
      targets.push({ tab, keep: chosen.length ? chosen : keep, mode });
    }
  }
  if (!targets.length || targets.length !== selected.size) throw new Error('选择已变更，请重新扫描。');
  return targets;
}

function unchanged(current, tab) {
  return sameTab(current, tab) && !protectedReason(current)
    && !(current.active && !tab.active) && !(current.lastAccessed > tab.lastAccessed);
}

function sameKeeper(current, original) {
  return sameTab(current, original) && !current.pendingUrl && current.status !== 'loading';
}

function pageMatches(tab, page) {
  return Boolean(page) && page.hasDraft === false && !page.incomplete &&
    page.documentId === tab.documentId && page.documentKey === tab.documentKey &&
    page.reading?.scrollY === tab.reading?.scrollY && page.reading?.floor === tab.reading?.floor;
}

// One pair of tab snapshots covers the entire preflight. Browser scripting is
// still used to confirm draft state, but tab metadata and close requests are
// grouped by window instead of making several extension IPC calls per tab.
async function checkedTargets(targets, mode, progress) {
  const first = new Map((await chrome.tabs.query({})).map(tab => [tab.id, tab]));
  const candidates = targets.filter(({ tab }) => unchanged(first.get(tab.id), tab));
  let done = 0;
  const pages = new Map();
  await mapLimit(candidates, async ({ tab }) => {
    pages.set(tab.id, await inspect(tab, false, tab.documentId, { duplicateReview: true }));
    progress?.(++done, targets.length);
  }, REVIEW_CONCURRENCY);

  const keeperGroups = new Map();
  for (const target of candidates) {
    const key = target.keep.map(tab => tab.id).join(',');
    if (!keeperGroups.has(key)) keeperGroups.set(key, target.keep);
  }
  const keeperResults = new Map();
  await mapLimit([...keeperGroups.values()], async keep => {
    const eligible = keep.filter(tab => tab.reason !== '加载中' && sameKeeper(first.get(tab.id), tab));
    if (mode !== 'content') {
      keeperResults.set(keep.map(tab => tab.id).join(','), eligible.length > 0);
      return;
    }
    const checks = await Promise.all(eligible.map(async tab => {
      if (!tab.documentId) return true;
      const page = await inspect(tab, false, tab.documentId, { duplicateReview: true });
      return page?.documentId === tab.documentId && page.documentKey === tab.documentKey &&
        !page.incomplete && page.hasDraft === false;
    }));
    keeperResults.set(keep.map(tab => tab.id).join(','), checks.some(Boolean));
  }, REVIEW_CONCURRENCY);

  const final = new Map((await chrome.tabs.query({})).map(tab => [tab.id, tab]));
  return candidates.filter(({ tab, keep }) => {
    if (!pageMatches(tab, pages.get(tab.id)) || !unchanged(final.get(tab.id), tab)) return false;
    const key = keep.map(item => item.id).join(',');
    return keeperResults.get(key) && keep.some(item => sameKeeper(final.get(item.id), item));
  }).map(target => ({ ...target, current: final.get(target.tab.id) }));
}

export async function archiveDuplicates(groups, selected, commit, progress, { mode = 'exact' } = {}) {
  const targets = plan(groups, selected, mode);
  let done = 0;
  const ready = await checkedTargets(targets, mode, () => progress?.('核对', ++done, targets.length));
  const closed = [];
  if (!ready.length) return { closed, skipped: targets.length };
  const windows = new Map();
  for (const { current, tab } of ready) {
    const win = windows.get(current.windowId) ?? { id: current.windowId, focused: Boolean(tab.focused), tabs: [] };
    const record = { ...tabRecord(current), contentStatus: 'skipped' };
    const info = classifyTab(record.url);
    if (info.kind === 'topic') {
      // The archived URL remains byte-for-byte intact for normal restoration.
      record.reading = { topic: info.id, floor: info.floor, ...tab.reading };
    }
    win.tabs.push(record);
    windows.set(win.id, win);
  }
  if (windows.size > 100 || ready.length > 2000) throw new Error('请分批整理，每次最多 100 个窗口、2000 个标签。');
  for (const win of windows.values()) win.tabs.sort((a, b) => a.index - b.index);
  const batch = { id: crypto.randomUUID(), createdAt: Date.now(), browser: browserName(), windows: [...windows.values()] };
  if (await commit(batch) === false) throw new Error('归档未确认保存，已停止整理。');

  // Recheck all selected documents and keepers once after persistence. Close
  // each window's verified IDs in one browser API call, so hundreds of copies
  // do not serialize hundreds of tabs.remove requests.
  const confirmed = await checkedTargets(ready, mode, () => {});
  const windowsToClose = new Map();
  for (const target of confirmed) {
    const group = windowsToClose.get(target.current.windowId) ?? [];
    group.push(target);
    windowsToClose.set(target.current.windowId, group);
  }
  const orderedWindows = [...windowsToClose.values()].sort((a, b) =>
    Number(a.some(item => item.current.active)) - Number(b.some(item => item.current.active)));
  done = 0;
  for (const group of orderedWindows) {
    try {
      await chrome.tabs.remove(group.map(target => target.current.id));
      closed.push(...group.map(target => target.current.id));
    } catch {
      // Do not retry an ambiguous multi-tab browser action. Report every ID in
      // the affected window as skipped so the user can inspect it manually.
    }
    done += group.length;
    progress?.('整理', done, ready.length);
  }
  return { batchId: batch.id, closed, skipped: targets.length - closed.length };
}
