import { browserName, capture, eligibleTabs, getTab, inspect, listWindows, mapLimit, normalWindows, sameTab, tabRecord } from './capture.js';

function protectedReason(tab) {
  if (tab.pinned) return '固定';
  if (tab.audible) return '正在发声';
  if (tab.discarded) return '已休眠';
  if (tab.pendingUrl || tab.status === 'loading') return '加载中';
  return '';
}

// Keep full URLs and document identities inside the extension. Unlike archival
// search, even changes to tracking parameters or fragments form separate groups.
export async function scanDuplicates(progress) {
  const windows = await normalWindows();
  const byUrl = new Map();
  let total = 0;
  for (const [index, win] of windows.entries()) {
    for (const tab of eligibleTabs(win)) {
      const copies = byUrl.get(tab.url) ?? [];
      copies.push({ ...tabRecord(tab), windowId: win.id, windowNumber: index + 1,
        focused: win.focused, lastAccessed: tab.lastAccessed || 0, reason: protectedReason(tab) });
      byUrl.set(tab.url, copies);
      total++;
    }
  }
  const groups = [...byUrl.values()].filter(group => group.length > 1).sort((a, b) => b.length - a.length);
  const candidates = groups.flat().filter(tab => !tab.reason);
  let done = 0;
  await mapLimit(candidates, async tab => {
    const page = await inspect(tab, false);
    if (!page?.documentId || !page.documentKey) tab.reason = '无法检查';
    else if (page.hasDraft) tab.reason = '含草稿';
    else {
      tab.documentId = page.documentId;
      tab.documentKey = page.documentKey;
    }
    progress?.(++done, candidates.length);
  });
  for (const group of groups) {
    group.sort((a, b) => Number(Boolean(b.reason)) - Number(Boolean(a.reason))
      || Number(b.active) - Number(a.active) || Number(b.focused && b.active) - Number(a.focused && a.active)
      || b.lastAccessed - a.lastAccessed || a.id - b.id);
  }
  return { groups, total, windowCount: windows.length };
}

export function recommendedIds(groups) {
  return new Set(groups.flatMap(group => group.slice(1).filter(tab => !tab.reason).map(tab => tab.id)));
}

/** Save every currently eligible tab, then use this immutable snapshot as the
 * source for one-click deduplicated reopening. */
export async function archiveAllTabs(commit) {
  return capture(await listWindows(), { close: false, readText: false, commit });
}

function plan(groups, selected) {
  const targets = [];
  for (const group of groups) {
    const keep = group.filter(tab => !selected.has(tab.id));
    if (!keep.length) throw new Error('每组至少要保留一个标签。');
    for (const tab of group) {
      if (!selected.has(tab.id)) continue;
      if (tab.reason || !tab.documentId || !tab.documentKey) throw new Error('所选标签受到保护，请重新扫描。');
      targets.push({ tab, keep });
    }
  }
  if (!targets.length || targets.length !== selected.size) throw new Error('选择已变更，请重新扫描。');
  return targets;
}

async function keeperExists({ tab, keep }) {
  for (const other of keep) {
    if (other.id === tab.id || other.url !== tab.url) continue;
    const current = await getTab(other.id);
    if (sameTab(current, other) && !current.pendingUrl) return true;
  }
  return false;
}

function unchanged(current, tab) {
  return sameTab(current, tab) && !protectedReason(current)
    && !(current.active && !tab.active) && !(tab.lastAccessed && current.lastAccessed > tab.lastAccessed);
}

async function checkedTarget(target) {
  const { tab } = target;
  if (!unchanged(await getTab(tab.id), tab)) return null;
  const page = await inspect(tab, false, tab.documentId);
  if (!page || page.hasDraft || page.documentId !== tab.documentId || page.documentKey !== tab.documentKey) return null;
  if (!await keeperExists(target)) return null;
  const current = await getTab(tab.id);
  return unchanged(current, tab) ? current : null;
}

export async function archiveDuplicates(groups, selected, commit, progress) {
  const targets = plan(groups, selected);
  let done = 0;
  const ready = (await mapLimit(targets, async target => {
    const current = await checkedTarget(target);
    progress?.('核对', ++done, targets.length);
    return current ? { ...target, current } : null;
  })).filter(Boolean);
  const closed = [];
  if (!ready.length) return { closed, skipped: targets.length };
  const windows = new Map();
  for (const { current, tab } of ready) {
    const win = windows.get(current.windowId) ?? { id: current.windowId, focused: Boolean(tab.focused), tabs: [] };
    win.tabs.push({ ...tabRecord(current), contentStatus: 'skipped' });
    windows.set(win.id, win);
  }
  if (windows.size > 100 || ready.length > 2000) throw new Error('请分批整理，每次最多 100 个窗口、2000 个标签。');
  for (const win of windows.values()) win.tabs.sort((a, b) => a.index - b.index);
  const batch = { id: crypto.randomUUID(), createdAt: Date.now(), browser: browserName(), windows: [...windows.values()] };
  await commit(batch);

  // Never remove an entire window. A new tab may have arrived during the checks.
  done = 0;
  async function closeOne(target) {
    const current = await checkedTarget(target);
    if (current) {
      try {
        await chrome.tabs.remove(current.id);
        closed.push(current.id);
      } catch { /* A failed close is reported as skipped. */ }
    }
    progress?.('整理', ++done, ready.length);
  }
  // Closing a window's active tab activates a neighbour. Finish background
  // copies first so this does not look like the user started using that tab.
  await mapLimit(ready.filter(target => !target.current.active), closeOne);
  await mapLimit(ready.filter(target => target.current.active), closeOne);
  return { batchId: batch.id, closed, skipped: targets.length - closed.length };
}
