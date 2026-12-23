import { agentStatus, withDuplicateArchive } from './backend-agent.js';
import { browserName, restoreWindows } from './capture.js';
import { archiveAllTabs, archiveDuplicates, recommendedIds, scanDuplicates } from './duplicates.js';
import { currentReopenUrls, nextReopenBatch, planReopen, reopenOptions, REOPEN_JOB, REOPEN_PREFS } from './reopen-plan.js';
import { runReopenBatch } from './reopen-run.js';
import { getBatch, getBatchMetadata, getSetting, initProfile, setSetting } from './store.js';

const field = id => document.getElementById(id);
const dialog = document.querySelector('dialog');
const receiptKey = 'lastDuplicateCleanup';
const sites = { origins: ['http://*/*', 'https://*/*'] };
let profile, registered, snapshot, receipt;
let archiveReceipt, reopenArchive, reopenJob, reopenPlan, reopenOpenUrls;
let selected = new Set();
let busy = false;

function status(message = '', error = false) {
  field('status').textContent = message;
  field('status').toggleAttribute('data-error', error);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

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

function updateSummary() {
  const { groups, total, windowCount } = snapshot;
  const protectedCount = groups.flat().filter(tab => tab.reason).length;
  field('stats').textContent = windowCount + ' 个窗口 · ' + total + ' 个网页 · ' + groups.length + ' 组重复';
  field('counts').textContent = protectedCount + ' 个受保护 · 每组至少保留一个';
  field('submit').textContent = '归档并关闭 ' + selected.size + ' 个';
  field('submit').disabled = field('clear').disabled = !selected.size;
  field('suggest').disabled = !groups.length;
}

function render() {
  const list = document.createDocumentFragment();
  for (const group of snapshot.groups) {
    const card = document.createElement('article');
    const heading = element('div', 'heading', '');
    const source = document.createElement('div');
    source.append(element('strong', '', new URL(group[0].url).hostname), element('div', 'url', group[0].url));
    heading.append(source, element('span', 'size', group.length + ' 个标签'));
    card.append(heading);
    const rows = [];
    function refreshGroup() {
      const remaining = group.filter(tab => !selected.has(tab.id)).length;
      rows.forEach(({ tab, input, badge }) => {
        input.checked = selected.has(tab.id);
        input.disabled = Boolean(tab.reason) || (!input.checked && remaining === 1);
        badge.textContent = tab.reason ? tab.reason + ' · 保护' : input.checked ? '待关闭' : '保留';
      });
    }
    for (const tab of group) {
      const row = element('div', 'item', '');
      const input = document.createElement('input');
      input.type = 'checkbox';
      const location = '窗口 ' + tab.windowNumber + ' · 标签 ' + (tab.index + 1) + (tab.active ? ' · 活动' : '');
      input.setAttribute('aria-label', '关闭 ' + location + ' ' + tab.title);
      input.onchange = () => {
        if (input.checked) selected.add(tab.id);
        else selected.delete(tab.id);
        refreshGroup();
        updateSummary();
      };
      const title = element('button', 'title', tab.title);
      title.title = '查看原网页 · ' + tab.title;
      title.onclick = async () => {
        try {
          const current = await chrome.tabs.get(tab.id);
          if (current.windowId !== tab.windowId || current.url !== tab.url) throw new Error();
          await chrome.windows.update(tab.windowId, { focused: true });
          await chrome.tabs.update(tab.id, { active: true });
        } catch { status('标签已移动或关闭，请重新扫描。', true); }
      };
      const badge = element('span', 'badge', '');
      rows.push({ tab, input, badge });
      row.append(input, element('span', 'location', location), title, badge);
      card.append(row);
    }
    refreshGroup();
    list.append(card);
  }
  field('groups').replaceChildren(list);
  field('empty').hidden = Boolean(snapshot.groups.length);
  updateSummary();
}

async function perform(work) {
  if (busy) return;
  busy = true;
  document.querySelector('main').inert = true;
  try { await work(); }
  catch (error) { status(error.message || '操作未完成，请重新扫描。', true); }
  finally {
    busy = false;
    document.querySelector('main').inert = false;
  }
}

async function scan(message = '') {
  field('review').hidden = field('access').hidden = field('receipt').hidden = true;
  field('archive-receipt').hidden = field('reopen-panel').hidden = true;
  field('open-dedup').setAttribute('aria-expanded', 'false');
  status('正在扫描当前个人资料…');
  profile = await initProfile(browserName());
  registered = (await agentStatus()).enabled;
  field('profile').textContent = browserName() + ' · ' + profile.name + (registered ? ' · 本机服务与扩展归档' : ' · 仅扩展本地归档');
  field('scan').disabled = false;
  snapshot = await scanDuplicates((done, total) => status('检查重复网页的编辑状态 ' + done + ' / ' + total));
  selected = recommendedIds(snapshot.groups);
  field('access').hidden = !snapshot.groups.some(group => group.some(t => t.reason === '无法检查'))
    || await chrome.permissions.contains(sites);
  receipt = await getSetting(receiptKey);
  if (receipt?.closed.length) {
    field('saved').textContent = '上次整理 · ' + new Date(receipt.at).toLocaleString() + ' · 已关闭 ' + receipt.closed.length + ' 个';
    field('receipt').hidden = false;
  }
  archiveReceipt = await getSetting('lastDuplicateFullArchive');
  if (archiveReceipt?.batchId) {
    field('archive-saved').textContent = '最近已归档全部 ' + (archiveReceipt.total ?? '全部') + ' 个标签 · ' +
      new Date(archiveReceipt.at).toLocaleString();
    field('archive-receipt').hidden = false;
  }
  render();
  field('review').hidden = false;
  status(message);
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
  const note = '将网址和标题保存到' + storage + '，确认保存后逐个关闭。仅剩一个标签的窗口可能随之关闭。表单、滚动位置和登录状态无法恢复，请先保存重要内容。';
  if (!await confirmAction('归档并关闭 ' + selected.size + ' 个标签？', note, '确认归档并关闭')) return;
  const result = await withDuplicateArchive(profile.id, async (commit, connected) => {
    if (registered !== connected) throw new Error('连接状态已变化，请重新扫描。');
    const outcome = await archiveDuplicates(snapshot.groups, selected, commit,
      (phase, done, total) => status('正在' + phase + ' ' + done + ' / ' + total));
    if (outcome.closed.length) await setSetting(receiptKey, { ...outcome, at: Date.now() });
    return outcome;
  });
  await scan('已关闭 ' + result.closed.length + ' 个，跳过 ' + result.skipped + ' 个。' +
    (result.skipped ? '页面或保留项已变化，或浏览器未完成关闭。' : ''));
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

field('scan').onclick = () => perform(() => scan());
field('suggest').onclick = () => { selected = recommendedIds(snapshot.groups); render(); };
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
  if (await chrome.permissions.request(sites)) await scan();
  else status('没有获得权限，无法检查的页面将保持打开。', true);
});
perform(() => scan());
