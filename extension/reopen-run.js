import { currentReopenUrls, MAX_WINDOWS_PER_BATCH, nextReopenBatch, placeholderUrl, REOPEN_JOB } from './reopen-plan.js';
import { setSetting } from './store.js';

const WINDOW_SESSION = 'deduplicatedReopenWindowMap';

export async function runReopenBatch(job, archive, persist = setSetting) {
  if (job.batchId !== archive.id || job.profileId !== archive.profileId) throw new Error('归档与恢复计划不一致。');
  const { options } = job;
  const next = nextReopenBatch(job.windows, job.offset, options.batchLimit);
  const open = options.skipOpen ? await currentReopenUrls(job.profileId, archive) : new Set();
  const previous = (await chrome.storage.session.get(WINDOW_SESSION))[WINDOW_SESSION];
  const mapped = previous?.jobId === job.id ? previous.windows : {};
  const usedWindows = new Set();
  let opened = 0, skipped = 0;
  // If a previous invocation was interrupted after issuing a browser action,
  // do not replay that action. A new plan can pick up missing pages.
  if (job.inFlight) {
    job.inFlight = false;
    job.offset++;
    job.uncertain = (job.uncertain || 0) + 1;
    await persist(REOPEN_JOB, job);
    return { opened, skipped, uncertain: true };
  }
  for (const tab of next) {
    if (options.skipOpen && open.has(tab.url)) {
      skipped++;
      job.offset++;
      job.skipped++;
      continue;
    }
    const url = options.lazy ? placeholderUrl(job.batchId, tab) : tab.url;
    let windowId = mapped[tab.window];
    if (windowId !== undefined) {
      const window = await chrome.windows.get(windowId, { populate: true }).catch(() => null);
      if (!window || window.incognito || window.type !== 'normal' || !window.tabs || window.tabs.length >= options.windowLimit) windowId = undefined;
    }
    if (!usedWindows.has(windowId) && usedWindows.size >= MAX_WINDOWS_PER_BATCH) break;
    job.inFlight = true;
    await persist(REOPEN_JOB, job);
    try {
      if (windowId === undefined) {
        const created = await chrome.windows.create({ url, focused: false, type: 'normal' });
        if (!Number.isInteger(created?.id)) throw new Error();
        windowId = created.id;
        mapped[tab.window] = created.id;
        await chrome.storage.session.set({ [WINDOW_SESSION]: { jobId: job.id, windows: mapped } });
        if (tab.pinned && created.tabs?.[0]?.id !== undefined) {
          await chrome.tabs.update(created.tabs[0].id, { pinned: true }).catch(() => {});
        }
      } else {
        await chrome.tabs.create({ windowId, url, active: false, pinned: tab.pinned });
      }
    } catch {
      job.inFlight = false;
      job.offset++;
      job.uncertain = (job.uncertain || 0) + 1;
      await persist(REOPEN_JOB, job);
      return { opened, skipped, uncertain: true };
    }
    usedWindows.add(windowId);
    job.inFlight = false;
    job.offset++;
    job.opened++;
    opened++;
    open.add(tab.url);
    await persist(REOPEN_JOB, job);
  }
  await persist(REOPEN_JOB, job);
  return { opened, skipped, uncertain: false };
}
