import { box, button, check, dlg, el, help, icon, modal, span, warning } from './ui.js';
import { capture, listWindows } from './capture.js';
import { putBatch } from './store.js';

const origins = ['http://*/*', 'https://*/*'];

export async function collect(me, onComplete, selection) {
  const windows = selection || await listWindows();
  if (!windows.some((win) => win.tabs?.length)) {
    modal('没有可保存的标签', help('这个浏览器配置中没有可保存的普通网页。无痕窗口、浏览器内部页面和扩展页面不会收集。'), [button('知道了', () => dlg.close())]);
    return;
  }
  let permissionGranted = false;
  try { permissionGranted = await chrome.permissions.contains({ origins }); } catch { /* Permission is optional. */ }
  const selected = new Set(windows.flatMap((win) => win.tabs.map((tab) => tab.id)));
  const body = check('保存网页正文', permissionGranted);
  const all = check('全选', true);
  const summary = span('collect-count');
  const notice = box('collect-permission');
  notice.setAttribute('role', 'status');
  const groups = [];
  let starting = false;
  let content;
  let save;
  let saveClose;

  function selectedWindows() {
    return windows.map((win) => ({ ...win, tabs: win.tabs.filter((tab) => selected.has(tab.id)) })).filter((win) => win.tabs.length);
  }

  function update() {
    const chosen = selectedWindows();
    const total = windows.reduce((sum, win) => sum + win.tabs.length, 0);
    summary.textContent = `已选 ${chosen.length} 个窗口 · ${selected.size} 个标签`;
    all.it.checked = selected.size === total;
    all.it.indeterminate = selected.size > 0 && selected.size < total;
    for (const group of groups) {
      const n = group.tabs.filter(({ tab }) => selected.has(tab.id)).length;
      group.checkbox.checked = n === group.tabs.length;
      group.checkbox.indeterminate = n > 0 && n < group.tabs.length;
      group.counter.textContent = `${n} / ${group.tabs.length}`;
      group.tabs.forEach(({ checkbox, tab }) => { checkbox.checked = selected.has(tab.id); });
    }
    if (save) save.disabled = starting || !selected.size;
    if (saveClose) saveClose.disabled = starting || !selected.size;
  }

  const windowList = box('collect-windows');
  windows.forEach((win, windowIndex) => {
    const title = check(`窗口 ${windowIndex + 1}${win.focused ? ' · 当前窗口' : ''}`, true);
    const counter = span('collect-window-count');
    const list = box('collect-tabs');
    const group = { checkbox: title.it, counter, tabs: [] };
    for (const tab of win.tabs) {
      const option = check('', true);
      option.it.setAttribute('aria-label', `保存 ${tab.title || tab.url}`);
      const flags = [tab.pinned && '固定', tab.audible && '正在播放', tab.discarded && '已休眠'].filter(Boolean).join(' · ');
      const details = box('collect-tab-copy', span('collect-tab-title', tab.title || tab.url), span('collect-tab-url', tab.url));
      option.label.classList.add('collect-tab');
      option.label.append(details, flags && span('collect-tab-flags', flags));
      option.it.addEventListener('change', () => {
        if (option.it.checked) selected.add(tab.id); else selected.delete(tab.id);
        update();
      });
      list.append(option.label);
      group.tabs.push({ checkbox: option.it, tab });
    }
    title.it.addEventListener('change', () => {
      for (const tab of win.tabs) { if (title.it.checked) selected.add(tab.id); else selected.delete(tab.id); }
      update();
    });
    groups.push(group);
    windowList.append(box('collect-window', box('collect-window-head', title.label, counter), list));
  });
  all.it.addEventListener('change', () => {
    selected.clear();
    if (all.it.checked) windows.forEach((win) => win.tabs.forEach((tab) => selected.add(tab.id)));
    update();
  });

  function showSelection() {
    modal('收起当前标签', content, [button('取消', () => dlg.close()), save, saveClose]);
    update();
  }

  async function run(close) {
    if (starting || !selected.size) return;
    const chosen = selectedWindows();
    const wantsText = body.it.checked;
    starting = true;
    update();
    try {
      if (close || wantsText) {
        // Keep request in the click handler so Chromium preserves user activation.
        const granted = await chrome.permissions.request({ origins });
        if (!dlg.open || !dlg.contains(content)) return;
        if (!granted) {
          body.it.checked = false;
          notice.textContent = close
            ? '网站权限未获允许，本次没有保存或关闭标签。你仍可点「仅保存」记录网址。'
            : '网站权限未获允许，本次没有保存标签。已改为只保存网址，请再点「仅保存」。';
          return;
        }
        notice.textContent = '';
      }
      const total = chosen.reduce((sum, win) => sum + win.tabs.length, 0);
      const progress = el('progress', 'collect-progress');
      progress.max = total;
      progress.value = 0;
      progress.setAttribute('aria-label', '标签归档进度');
      const status = span('collect-progress-status', `正在检查标签 · 0 / ${total}`);
      status.setAttribute('aria-live', 'polite');
      const progressBody = box('collect-working', icon('archive', 30), el('h3', '', '正在保存到本机'), progress, status,
        help(close ? '本地保存成功后才会关闭可安全关闭的标签，请保持此页面打开。' : '正在记录网址和你选择的网页内容，请保持此页面打开。'));
      modal('正在归档', progressBody, [], true);
      let result;
      try {
        result = await capture(chosen, {
          close, readText: wantsText,
          onProgress(done, max) {
            progress.max = max;
            progress.value = done;
            status.textContent = done === max ? '正在确认本地保存结果…' : `正在检查标签 · ${done} / ${max}`;
          },
          async commit(batch) {
            batch.profileId = me.id;
            batch.profileName = me.name;
            if (!await putBatch(batch)) throw new Error('这个归档批次已存在，未继续关闭标签，请重新尝试。');
          }
        });
      } catch (error) {
        starting = false;
        showSelection();
        warning(error.message || '保存未完成，标签保持打开。请重试。');
        return;
      }
      dlg.close();
      await onComplete?.(result);
    } finally {
      starting = false;
      update();
    }
  }

  save = button('仅保存', () => run(false), '', 'archive');
  saveClose = button('保存并关闭', () => run(true), 'primary', 'stacks');
  content = box('collect',
    box('collect-destination', icon('user'), box('', span('eyebrow', '本次归档保存到'), el('strong', '', me.name || '当前 Profile'),
      span('collect-destination-detail', `${me.browser || '当前浏览器'}${me.directory ? ` · ${me.directory}` : ''} · 本机归档库`))),
    box('collect-toolbar', all.label, summary), windowList,
    box('collect-options', body.label, help('正文保存在本机，每页最多约 12 万字符。关闭前会检查常见表单是否有编辑，不保存输入值。休眠标签只存网址，未保存正文的页面无法生成摘要。')),
    box('collect-close-notice', icon('shield'), help('「保存并关闭」会先确认保存成功，再关闭标签。固定标签、正在播放、检测到编辑内容或无法检查的页面会保持打开。重要表单请先自行保存，重新打开网址无法恢复表单和页面状态。')),
    notice);
  showSelection();
}
