import { agentStatus, withDuplicateArchive } from './backend-agent.js';
import { browserName, restoreWindows } from './capture.js';
import { archiveAllTabs, archiveDuplicates, recommendedIds, scanDuplicates } from './duplicates.js';
import { currentReopenUrls, nextReopenBatch, planReopen, reopenOptions, REOPEN_JOB, REOPEN_PREFS } from './reopen-plan.js';
import { runReopenBatch } from './reopen-run.js';
import { getBatch, getBatchMetadata, getSetting, initProfile, setSetting } from './store.js';
import { DUPLICATE_RULES } from './tab-identity.js';
import { element, field, renderCrossResults, renderGroups, renderHints, showInventory, showPositions, showSelection, status } from './duplicate-review.js';
import { findSimilarTitles } from './title-similarity.js';

const dialog = document.querySelector('dialog');
const receiptKey = 'lastDuplicateCleanup';
const sites = { origins: ['http://*/*', 'https://*/*'] };
let profile, registered, snapshot, receipt;
let archiveReceipt, reopenArchive, reopenJob, reopenPlan, reopenOpenUrls;
let visibleGroups = [], selected = new Set(), recommended = new Set();
let busy = false;
let activeScan;
let scanPaused = false;
let scanResumers = new Set();
let lastSavedProgress = 0;

function confirmAction(title, description, action) {
  field('confirm-title').textContent = title;
  field('description').textContent = description;
  field('confirm').textContent = action;
  dialog.returnValue = 'cancel';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
    dialog.showModal();
  });
}

function render() {
  field('cleanup').hidden = snapshot.mode === 'scan';
  if (snapshot.mode === 'scan') {
    field('remaining').textContent = '—';
    field('remaining-total').textContent = '查看重复详情后估算';
    field('groups').replaceChildren();
    field('submit').disabled = true;
    return;
  }
  renderGroups(snapshot, visibleGroups, selected, () => showSelection(snapshot, visibleGroups, selected, recommended));
}

function applySite() {
  const site = field('site').value;
  renderHints(snapshot.review);
  // Discard the previous selection so no hidden site can ever be closed.
  visibleGroups = snapshot.groups.filter(group => !site || new URL(group[0].url).host === site);
  recommended = recommendedIds(visibleGroups, snapshot.mode);
  selected = new Set(recommended);
  render();
}

function fillSites() {
  const previous = field('site').value;
  const { breakdown } = snapshot.review;
  field('site').replaceChildren(new Option('所有网站', ''), ...breakdown.map(({ site, total }) =>
    new Option(site + ' · ' + total, site)));
  if (breakdown.some(item => item.site === previous)) field('site').value = previous;
  renderCrossResults(null);
  applySite();
}

function focusDetails() {
  field('cleanup').focus({ preventScroll: true });
  field('cleanup').scrollIntoView({ block: 'start' });
}

async function changeMode(mode) {
  if (snapshot.mode !== mode) await scan('', mode);
  requestAnimationFrame(focusDetails);
}

async function perform(work, { allowCancel = false } = {}) {
  if (busy) return;
  busy = true;
  document.querySelector('main').inert = !allowCancel;
  try { await work(); }
  catch (error) {
    if (error?.name === 'AbortError') status('扫描已取消，标签页未更改。');
    else status(error.message || '操作未完成，请重新扫描。', true);
    field('status').scrollIntoView({ block: 'nearest' });
  }
  finally {
    busy = false;
    document.querySelector('main').inert = false;
    field('cancel-scan').hidden = true;
    field('pause-scan').hidden = true;
    activeScan = undefined;
  }
}

function scanSummary(result) {
  const protectedTabs = result.tabCount - result.total + result.review.breakdown.reduce((sum, site) =>
    sum + site.entries.reduce((count, entry) => count + entry.copies.filter(tab => tab.reason).length, 0), 0);
  return {
    totalTabs: result.tabCount,
    analyzableTabs: result.total,
    uniqueUrls: result.review.unique,
    distinctContent: result.review.distinct,
    suspectedGroups: result.review.suspected.length,
    protectedTabs,
    durationMs: Math.round(result.metrics.totalMs),
    ruleVersion: DUPLICATE_RULES.version,
    scannedAt: Date.now()
  };
}

function exportScan() {
  if (!snapshot) return;
  const annotations = new Map();
  for (const [level, groups] of [['confirmed-content', snapshot.review.content], ['suspected', snapshot.review.suspected]]) {
    groups.forEach((group, index) => group.entries.forEach(entry => entry.copies.forEach(tab => {
      annotations.set(tab.id, {
        confidence: level === 'suspected' ? entry.info.tentative ? 'unverified-route' : 'title-match' :
          entry.info.kind === 'topic' ? 'topic-id-match' : 'allowlisted-tracking-match',
        groupId: level + ':' + index + ':' + entry.site,
        reason: group.reason
      });
    })));
  }
  const result = {
    format: 'taboom-duplicate-scan', version: 1,
    profile: { id: profile.id, name: profile.name, browser: browserName() },
    rules: DUPLICATE_RULES,
    metrics: scanSummary(snapshot),
    tabs: snapshot.review.breakdown.flatMap(site => site.entries.flatMap(entry => entry.copies.map(tab => {
      const annotation = annotations.get(tab.id);
      return {
        id: tab.id, windowId: tab.windowId, windowNumber: tab.windowNumber, index: tab.index,
        url: tab.url, title: tab.title, pinned: tab.pinned, active: tab.active, audible: tab.audible,
        confidence: entry.copies.length > 1 ? 'exact-url' : annotation?.confidence ??
          (tab.reason ? 'protected' : 'independent'),
        groupId: entry.copies.length > 1 ? 'exact:' + entry.site + ':' + entry.copies[0].url : annotation?.groupId,
        reason: annotation?.reason ?? entry.info.label,
        protectedReason: tab.reason || undefined,
        selectedForCleanup: selected.has(tab.id)
      };
    })))
  };
  const blobUrl = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = 'taboom-duplicate-scan-' + new Date(result.metrics.scannedAt).toISOString().replace(/[:.]/g, '-') + '.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);
}

async function scan(message = '', mode = 'exact') {
  location.hash = mode === 'scan' ? 'scan' : mode === 'content' ? 'content' : '';
  activeScan = new AbortController();
  scanPaused = false;
  scanResumers = new Set();
  lastSavedProgress = 0;
  let checkpointWrite = Promise.resolve();
  field('cancel-scan').hidden = false;
  field('pause-scan').hidden = mode === 'scan';
  field('pause-scan').textContent = '暂停扫描';
  field('export-scan').disabled = true;
  field('overview').hidden = true;
  field('archive-all').disabled = true;
  field('review').hidden = field('access').hidden = field('receipt').hidden = true;
  field('archive-receipt').hidden = field('reopen-panel').hidden = true;
  field('open-dedup').setAttribute('aria-expanded', 'false');
  status('正在扫描当前个人资料…');
  profile = await initProfile(browserName());
  const scanTab = await chrome.tabs.getCurrent();
  const progressKey = 'duplicateScanProgress:' + profile.id + ':' + mode + ':' + (scanTab?.id ?? 'current');
  const savedCheckpoint = (await chrome.storage.session.get(progressKey))[progressKey];
  const resume = savedCheckpoint?.profileId === profile.id && savedCheckpoint?.mode === mode ? savedCheckpoint : undefined;
  const resumeResults = new Map((resume?.results ?? []).map(item => [item.id, item]));
  let activeSignature = resume?.signature;
  registered = (await agentStatus()).enabled;
  const displayName = profile.name.startsWith(browserName() + ' ') ? profile.name : browserName() + ' · ' + profile.name;
  field('profile').textContent = displayName + (registered ? ' · 本机服务与扩展归档' : ' · 仅扩展本地归档');
  snapshot = await scanDuplicates((done, total) => status((scanPaused ? '已暂停 · ' : '检查重复网页的编辑状态 ') + done + ' / ' + total),
    { mode, signal: activeScan.signal, checkpoint: resume,
      waitIfPaused: signal => scanPaused ? new Promise((resolve, reject) => {
        const resume = () => {
          scanResumers.delete(resume);
          signal.removeEventListener('abort', abort);
          resolve();
        };
        const abort = () => {
          scanResumers.delete(resume);
          reject(Object.assign(new Error('扫描已取消。'), { name: 'AbortError' }));
        };
        scanResumers.add(resume);
        signal.addEventListener('abort', abort, { once: true });
      }) : Promise.resolve(),
      onCheckpoint: async value => {
        activeSignature = value.signature;
        checkpointWrite = checkpointWrite.then(() => chrome.storage.session.set({ [progressKey]: {
          ...value, profileId: profile.id, done: resumeResults.size, updatedAt: Date.now()
        } })).catch(() => {});
        await checkpointWrite;
      },
      onProgress: async (done, total, entry) => {
        if (entry?.checkpoint) resumeResults.set(entry.tab.id, entry.checkpoint);
        if (done === total || done - lastSavedProgress >= 25) {
          lastSavedProgress = done;
          checkpointWrite = checkpointWrite.then(() => chrome.storage.session.set({ [progressKey]: {
            profileId: profile.id, mode, signature: activeSignature,
            results: [...resumeResults.values()], done, total, updatedAt: Date.now()
          } })).catch(() => {});
          await checkpointWrite;
        }
      },
      onInventory: (inventory, metrics) => {
      showInventory(inventory);
      status('网址规则统计 ' + Math.round(metrics.windowReadMs + metrics.indexMs) + ' ms · 正在检查编辑状态');
    } });
  await checkpointWrite;
  await chrome.storage.session.remove(progressKey);
  activeScan = undefined;
  field('cancel-scan').hidden = true;
  field('pause-scan').hidden = true;
  field('export-scan').disabled = false;
  const summary = scanSummary(snapshot);
  chrome.runtime.sendMessage({ target: 'taboom.duplicate', action: 'scan-result', profileId: profile.id, summary }).catch(() => {});
  field('access').hidden = !snapshot.groups.some(group => group.some(t => t.needsAccess))
    || await chrome.permissions.contains(sites);
  receipt = await getSetting(receiptKey);
  if (receipt?.closed?.length) {
    field('saved').textContent = '上次整理 · ' + new Date(receipt.at).toLocaleString() + ' · 已关闭 ' + receipt.closed.length + ' 个';
    const last = await getBatchMetadata(receipt.batchId);
    showPositions(last?.profileId === profile.id ? last : null, receipt.closed);
    field('receipt').hidden = false;
  }
  archiveReceipt = await getSetting('lastDuplicateFullArchive');
  if (archiveReceipt?.batchId) {
    field('archive-saved').textContent = '最近已归档全部 ' + (archiveReceipt.total ?? '全部') + ' 个标签 · ' +
      new Date(archiveReceipt.at).toLocaleString();
    field('archive-receipt').hidden = false;
  }
  fillSites();
  field('archive-all').disabled = !snapshot.total;
  field('review').hidden = false;
  status(mode === 'scan' ? '已完成仅扫描，未读取网页内容。网址统计 ' +
    Math.round(snapshot.metrics.totalMs) + ' ms。查看重复详情时会重新核对标签和编辑状态。' :
    message || '扫描完成 · 网址与规则 ' + Math.round(snapshot.metrics.windowReadMs + snapshot.metrics.indexMs) +
      ' ms · 编辑状态检查 ' + Math.round(snapshot.metrics.inspectionMs) + ' ms · 共 ' +
      Math.round(snapshot.metrics.totalMs) + ' ms');
  if (message) field('status').scrollIntoView({ block: 'nearest' });
}

async function archiveAll() {
  if (!await confirmAction('归档当前 Profile 的全部标签？',
    '只保存普通窗口中的网址和标题，不关闭任何标签。完成后可一键打开每个网址的一份副本。', '确认归档全部')) return;
  const { total, result } = await withDuplicateArchive(profile.id, async (commit, connected) => {
    if (registered !== connected) throw new Error('连接状态已变化，请重新扫描。');
    const result = await archiveAllTabs(commit);
    const total = result.batch.windows.reduce((sum, win) => sum + win.tabs.length, 0);
    if (total) await setSetting('lastDuplicateFullArchive', { batchId: result.batch.id, at: Date.now(), total });
    return { total, result };
  });
  await scan(total ? '已归档 ' + total + ' 个标签。' + (result.skipped ? ' 跳过 ' + result.skipped + ' 个已变化的标签。' : '') : '目前没有可归档的标签。');
}

function readReopenOptions() {
  return reopenOptions({
    windowLimit: field('reopen-window-limit').value,
    batchLimit: field('reopen-batch-limit').value,
    grouping: field('reopen-grouping').value,
    skipOpen: field('reopen-skip').checked,
    lazy: field('reopen-lazy').checked,
  });
}

function showReopenOptions(options) {
  field('reopen-window-limit').value = options.windowLimit;
  field('reopen-batch-limit').value = options.batchLimit;
  field('reopen-grouping').value = options.grouping;
  field('reopen-skip').checked = options.skipOpen;
  field('reopen-lazy').checked = options.lazy;
}

function renderReopen() {
  const options = reopenJob?.options ?? readReopenOptions();
  const valid = field('reopen-window-limit').validity.valid;
  reopenPlan = reopenJob ?? planReopen(reopenArchive, options, reopenOpenUrls);
  const { windows } = reopenPlan;
  const total = windows.reduce((n, win) => n + win.tabs.length, 0);
  const next = nextReopenBatch(windows, reopenJob?.offset ?? 0, options.batchLimit).length;
  const start = field('reopen-start');
  field('reopen-options').disabled = Boolean(reopenJob);
  field('reopen-stop').hidden = !reopenJob;
  field('reopen-stop').textContent = next ? '取消剩余队列' : '返回恢复设置';
  field('reopen-pause').hidden = !reopenJob || !next;
  start.disabled = !next || !valid;
  start.textContent = reopenJob ? '继续下一批 · 最多 ' + next + ' 个' : '打开第一批 · 最多 ' + next + ' 个';
  field('reopen-note').textContent = options.lazy
    ? '先创建本地占位标签，点「加载网页」才访问网站。现有标签保持打开。'
    : '将按普通导航打开网页，浏览器可能访问网站。现有标签保持打开。';
  field('reopen-summary').textContent = reopenJob
    ? '本次已创建 ' + reopenJob.opened + ' 个 · 已跳过 ' + reopenJob.skipped + ' 个' +
      (reopenJob.uncertain ? ' · ' + reopenJob.uncertain + ' 个结果未确认' : '') +
      ' · 还剩 ' + (total - reopenJob.offset) + ' 个待处理'
    : valid ? '去重后 ' + reopenPlan.total + ' 个 · 跳过已打开 ' + reopenPlan.skipped +
      ' 个 · 拟打开 ' + total + ' 个，分 ' + windows.length + ' 个窗口' : '每窗上限请输入 1 到 100 的整数。';
  field('reopen-windows').replaceChildren(...windows.map(win =>
    element('li', '', win.label + ' · ' + win.tabs.length + ' 个标签')));
  field('reopen-layout').hidden = !windows.length;
}

async function loadReopenArchive() {
  if (!archiveReceipt?.batchId) throw new Error('还没有可打开的完整归档。');
  const latest = await getSetting('lastDuplicateFullArchive');
  if (!latest?.batchId || latest.batchId !== archiveReceipt.batchId) throw new Error('归档已变化，请重新扫描。');
  const batch = await getBatchMetadata(latest.batchId);
  if (!batch || batch.profileId !== profile.id) throw new Error('未找到当前个人资料的完整归档。');
  return batch;
}

async function openDeduped() {
  reopenArchive = await loadReopenArchive();
  const saved = await getSetting(REOPEN_JOB);
  reopenJob = saved?.batchId === reopenArchive.id && saved.profileId === profile.id ? saved : null;
  showReopenOptions(reopenJob?.options ?? reopenOptions(await getSetting(REOPEN_PREFS) ?? undefined));
  reopenOpenUrls = await currentReopenUrls(profile.id, reopenArchive);
  field('reopen-panel').hidden = false;
  field('open-dedup').setAttribute('aria-expanded', 'true');
  renderReopen();
}

async function advanceReopen() {
  await withDuplicateArchive(profile.id, async () => {
    const archive = await loadReopenArchive();
    const saved = await getSetting(REOPEN_JOB);
    const currentJob = saved?.batchId === archive.id && saved.profileId === profile.id ? saved : null;
    if (reopenJob?.id !== currentJob?.id || reopenJob?.offset !== currentJob?.offset) {
      throw new Error('恢复计划已变化，请重新打开恢复设置。');
    }
    if (!currentJob) {
      const options = readReopenOptions();
      const fresh = options.skipOpen ? await currentReopenUrls(profile.id, archive) : new Set();
      const windows = reopenPlan.windows.map(win => ({
        ...win, tabs: win.tabs.filter(tab => !fresh.has(tab.url)),
      })).filter(win => win.tabs.length);
      const plannedCount = reopenPlan.windows.reduce((n, win) => n + win.tabs.length, 0);
      const readyCount = windows.reduce((n, win) => n + win.tabs.length, 0);
      reopenJob = { id: crypto.randomUUID(), batchId: archive.id, profileId: profile.id, options,
        windows, offset: 0, opened: 0, skipped: reopenPlan.skipped + plannedCount - readyCount };
      await setSetting(REOPEN_PREFS, options);
      await setSetting(REOPEN_JOB, reopenJob);
    } else reopenJob = currentJob;
    status('正在打开本批标签…');
    const result = await runReopenBatch(reopenJob, archive);
    renderReopen();
    status(result.uncertain ? '有一个标签的打开结果未确认，已暂停。请检查浏览器，再决定是否继续。'
      : '本批已创建 ' + result.opened + ' 个标签，跳过 ' + result.skipped + ' 个。', result.uncertain);
  });
}

async function stopReopen() {
  await withDuplicateArchive(profile.id, async () => {
    if ((await getSetting(REOPEN_JOB))?.id === reopenJob?.id) await setSetting(REOPEN_JOB, null);
  });
  await openDeduped();
  status('恢复队列已结束。已打开的标签和完整归档仍保留。');
}

async function cleanup() {
  const storage = registered ? '本机服务和扩展' : '当前扩展的本地归档（未登记本机服务）';
  const { mode } = snapshot;
  const scope = field('site').value || '所有网站';
  const note = scope + (mode === 'content' ? ' · 相同内容。所选网址可能指向同帖的不同楼层，或包含不同的跟踪参数。' :
    ' · 完全重复。只关闭完整网址相同的副本。') + '原网址和标题会先保存到' + storage +
    '。论坛阅读位置会单独记录。关闭最后一个标签时窗口也会关闭。无法恢复表单、精确滚动位置和登录状态。';
  if (!await confirmAction('归档并关闭 ' + selected.size + ' 个标签？', note, '确认归档并关闭')) return;
  const result = await withDuplicateArchive(profile.id, async (commit, connected) => {
    if (registered !== connected) throw new Error('连接状态已变化，请重新扫描。');
    const outcome = await archiveDuplicates(visibleGroups, selected, commit,
      (phase, done, total) => status('正在' + phase + ' ' + done + ' / ' + total), { mode });
    if (outcome.closed.length) await setSetting(receiptKey, { ...outcome, at: Date.now() });
    return outcome;
  });
  await scan('已关闭 ' + result.closed.length + ' 个，跳过 ' + result.skipped + ' 个。' +
    (result.skipped ? '页面或保留项已变化，或浏览器未完成关闭。' : ''), mode);
}

async function restore() {
  if (!await confirmAction('重新打开 ' + receipt.closed.length + ' 个标签？',
    '将按原窗口分组新建窗口。已经手动打开的网页也可能再次打开。', '确认重新打开')) return;
  const count = await withDuplicateArchive(profile.id, async () => {
    const latest = await getSetting(receiptKey);
    if (latest?.batchId !== receipt.batchId) throw new Error('整理记录已变化，请重新扫描。');
    const batch = await getBatch(latest.batchId);
    if (batch?.profileId !== profile.id) throw new Error('未找到当前个人资料的归档。');
    const ids = new Set(latest.closed);
    const windows = batch.windows.map(win => ({ ...win, tabs: win.tabs.filter(tab => ids.has(tab.id)) }));
    // Consume before opening to avoid replaying a partially completed restore.
    await setSetting(receiptKey, null);
    field('receipt').hidden = true;
    try { return await restoreWindows(windows); }
    catch { throw new Error('部分网页可能已打开，请核对窗口。归档仍保留。'); }
  });
  await scan('已重新打开 ' + count + ' 个标签。');
}

field('scan').onclick = () => perform(() => scan('', 'scan'), { allowCancel: true });
field('cancel-scan').onclick = () => activeScan?.abort();
field('pause-scan').onclick = () => {
  if (!activeScan) return;
  scanPaused = !scanPaused;
  field('pause-scan').textContent = scanPaused ? '继续扫描' : '暂停扫描';
  if (!scanPaused) {
    for (const resume of scanResumers) resume();
    scanResumers.clear();
  }
};
field('export-scan').onclick = exportScan;
field('site').onchange = applySite;
field('kind').onchange = () => renderHints(snapshot.review);
for (const button of document.querySelectorAll('[data-level]')) {
  button.onclick = () => {
    field('kind').value = button.dataset.level;
    renderHints(snapshot.review);
    field('kind').focus({ preventScroll: true });
    field('hint-title').scrollIntoView({ block: 'nearest' });
  };
}
field('similarity').onclick = () => perform(() => {
  renderCrossResults(field('cross-results').hidden ? findSimilarTitles(snapshot.review) : null);
});
field('view-details').onclick = () => perform(() => {
  const kind = field('kind').value;
  if (['similar', 'distinct', 'shop'].includes(kind)) {
    const first = field('hints').querySelector('details');
    if (first) first.open = true;
    field('hint-title').scrollIntoView({ block: 'start' });
    return;
  }
  const mode = kind === 'breakdown' ? snapshot.mode : kind;
  return changeMode(mode === 'scan' ? 'exact' : mode);
});
field('exact-mode').onclick = () => perform(() => changeMode('exact'), { allowCancel: true });
field('content-mode').onclick = () => perform(() => changeMode('content'), { allowCancel: true });
field('suggest').onclick = () => { selected = new Set(recommended); render(); };
field('clear').onclick = () => { selected.clear(); render(); };
field('submit').onclick = () => perform(cleanup);
field('archive-all').onclick = () => perform(archiveAll);
field('open-dedup').onclick = () => perform(openDeduped);
field('reopen-options').addEventListener('input', renderReopen);
field('reopen-start').onclick = () => perform(advanceReopen);
field('reopen-stop').onclick = () => perform(stopReopen);
field('reopen-pause').onclick = () => {
  field('reopen-panel').hidden = true;
  field('open-dedup').setAttribute('aria-expanded', 'false');
  field('open-dedup').focus();
  status('恢复已暂停。再次打开恢复计划可继续。');
};
field('restore').onclick = () => perform(restore);
field('grant').onclick = () => perform(async () => {
  if (await chrome.permissions.request(sites)) await scan('', snapshot.mode);
  else status('没有获得权限，无法检查的页面将保持打开。', true);
}, { allowCancel: true });
perform(() => scan('', location.hash === '#scan' ? 'scan' : location.hash === '#content' ? 'content' : 'exact'), { allowCancel: true });
