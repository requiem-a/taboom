import { classifyTab, readingUrl } from './tab-identity.js';

export const field = id => document.getElementById(id);
const number = value => value.toLocaleString('zh-CN');
const time = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const locationLabel = tab => '窗口 ' + tab.windowNumber + ' · 标签 ' + (tab.index + 1) + (tab.active ? ' · 活动' : '');

export function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export function status(message = '', error = false) {
  field('status').textContent = message;
  field('status').toggleAttribute('data-error', error);
}

export function showInventory({ tabCount, total, windowCount, review }) {
  const independent = review.breakdown.reduce((sum, site) => sum + site.independent.length, 0);
  const protectedTabs = tabCount - total + review.breakdown.reduce((sum, site) =>
    sum + site.entries.reduce((count, entry) => count + entry.copies.filter(tab => tab.reason).length, 0), 0);
  document.title = 'TabOOM · 智能去重 · ' + number(review.unique) + ' 个完整网址，约 ' + number(review.distinct) + ' 项内容';
  const values = { 'tab-count': tabCount, total, unique: review.unique, distinct: review.distinct,
    extra: total - review.unique, 'content-extra': review.unique - review.distinct, suspected: review.suspected.length, independent };
  for (const [id, value] of Object.entries(values)) field(id).textContent = number(value);
  field('window-count').textContent = windowCount + ' 个普通窗口 · ' + review.breakdown.length + ' 个网站';
  field('protected').textContent = number(protectedTabs);
  field('remaining').textContent = '—';
  field('remaining-total').textContent = '正在检查保护状态';
  field('overview').hidden = false;
}

export function showSelection(snapshot, groups, selected, recommended) {
  const content = snapshot.mode === 'content';
  const site = field('site').value || '所有网站';
  const protectedCount = groups.reduce((sum, group) => sum + group.filter(tab => tab.reason).length, 0);
  field('remaining').textContent = number(snapshot.total - selected.size);
  field('remaining-total').textContent = '含特殊页面共 ' + number(snapshot.tabCount - selected.size) + ' 个标签';
  field('stats').textContent = site + ' · ' + groups.length + ' 组' + (content ? '相同内容' : '完全重复');
  field('counts').textContent = protectedCount + ' 个受保护 · 每组至少保留一个';
  field('submit').textContent = '归档并去重 · ' + number(selected.size) + ' 个';
  field('submit').disabled = field('clear').disabled = !selected.size;
  field('suggest').disabled = !recommended.size;
}

function tabButton(tab) {
  const button = element('button', 'title', tab.title);
  button.title = '切换到原网页 · ' + tab.title;
  button.onclick = async () => {
    try {
      const current = await chrome.tabs.get(tab.id);
      if (current.windowId !== tab.windowId || current.url !== tab.url || current.pendingUrl) throw new Error();
      await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(tab.id, { active: true });
    } catch { status('标签已移动或关闭，请重新扫描。', true); }
  };
  return button;
}

function readingLabel(tab, info) {
  if (info.kind !== 'topic') return info.label;
  const { floor, percent } = tab.reading ?? {};
  const visible = floor && floor !== info.floor ? ' · 读至第 ' + floor + ' 楼' : '';
  return info.label + visible + (Number.isFinite(percent) ? ' · 已滚动 ' + percent + '%' : '');
}

export function showPositions(batch, closed) {
  const ids = new Set(closed);
  const positions = batch?.windows.flatMap(win => win.tabs.filter(tab => ids.has(tab.id) && tab.reading)) ?? [];
  field('positions').hidden = !positions.length;
  field('positions').open = false;
  field('positions-label').textContent = '查看上次归档的 ' + positions.length + ' 个阅读位置';
  field('position-list').replaceChildren();
  for (const tab of positions) {
    const url = readingUrl(tab);
    if (!url) continue;
    const row = element('div', 'position', '');
    const open = element('button', '', '打开阅读位置');
    open.title = url;
    open.onclick = async () => {
      try { await chrome.tabs.create({ url }); }
      catch { status('浏览器未能打开该阅读位置。', true); }
    };
    row.append(element('span', '', readingLabel(tab, classifyTab(tab.url))), open, element('div', 'url', tab.url));
    field('position-list').append(row);
  }
}

function previewEntry({ info, copies, level }) {
  const block = element('div', 'hint-entry', '');
  block.append(element('strong', '', info.label));
  if (copies.length > 1) block.append(element('span', 'tag exact', '完全重复 · ' + copies.length + ' 个标签'));
  if (level === 'content') block.append(element('span', 'tag content', '相同内容'));
  if (level === 'suspected') block.append(element('span', 'tag similar', '疑似重复'));
  block.append(element('div', 'url', copies[0].url));
  for (const tab of copies) {
    const row = element('div', 'hint-tab', '');
    row.append(element('span', 'location', locationLabel(tab)), tabButton(tab));
    if (tab.reason) row.append(element('span', 'badge', tab.reason + ' · 保护'));
    block.append(row);
  }
  return block;
}

function siteSections(site) {
  const sections = [...site.content, ...site.suspected];
  const remaining = new Map();
  for (const entry of site.entries) {
    if (entry.level !== 'single') continue;
    const { kind, protect } = entry.info;
    const reason = protect ? '受保护的链接' : entry.copies.length > 1 ? '完全重复的网址' :
      kind === 'topic' ? '独立帖子与不同版本' : kind === 'shop' ? '需要确认的链接' :
        entry.info.tentative ? '不同商品、资源或规格' : '独立网页';
    if (!remaining.has(reason)) remaining.set(reason, []);
    remaining.get(reason).push(entry);
  }
  for (const [reason, entries] of remaining) sections.push({ reason, entries });
  return sections;
}

// Build tab controls only after expansion. Listing thousands of distinct
// addresses at scan time otherwise creates a large, mostly hidden DOM.
function previewGroup({ site, reason, entries, total, extra, content, suspected, distinct, pending }) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.append(element('strong', '', site), element('span', 'summary-label',
    reason ? reason + ' · ' + entries.length + ' 个网址' : total + ' 个标签 · 约 ' + distinct + ' 项内容'));
  if (!reason) {
    const counts = element('span', 'site-counts', '');
    counts.append(element('span', 'exact', '完全重复 ' + extra), element('span', 'content', '相同内容 ' + content.length + ' 组'),
      element('span', 'similar', '待确认 ' + suspected.length + ' 组'));
    if (pending.length) counts.append(element('span', 'similar', '未知链接 ' + pending.length));
    summary.append(counts);
  }
  details.append(summary);
  details.addEventListener('toggle', () => {
    if (!details.open || details.childElementCount > 1) return;
    const sections = reason ? [{ entries }] : siteSections({ entries, content, suspected });
    for (const section of sections) {
      if (section.reason) details.append(element('h3', '', section.reason + ' · ' + section.entries.length + ' 个网址'));
      for (const entry of section.entries) details.append(previewEntry(entry));
    }
  });
  return details;
}

const notes = {
  breakdown: '展开网站查看原网址和阅读楼层。网站筛选也适用于下方的重复详情。',
  exact: '按完整网址匹配，包括所有参数和片段。每个网址至少保留一个标签。',
  content: '相同帖子按主题 ID 分组。普通网页只忽略已知的 UTM 跟踪参数，保留版本、分页和片段。',
  similar: '同名网页和未核实的商品、资源只供人工核对。点击标题可切换到原页。',
  distinct: '这些网页没有重复副本或关联分组。不同主题、规格和版本分别保留。',
  shop: '商品与资源 ID 来自本机网址，规则待核实。店铺、规格、订单和未知链接分别保留。'
};

function hintGroups(review, kind, site) {
  const sites = review.breakdown.filter(item => !site || item.site === site);
  if (kind === 'breakdown') return sites;
  if (kind === 'shop') return sites.filter(item => item.shop);
  if (kind === 'content') return sites.flatMap(item => item.content);
  if (kind === 'similar') return sites.flatMap(item => item.suspected);
  if (kind === 'exact') return sites.flatMap(item => item.exact.map(entry =>
    ({ site: item.site, reason: entry.copies.length + ' 个相同标签', entries: [entry] })));
  return sites.map(item => ({ site: item.site, reason: '独立保留', entries: item.independent }))
    .filter(item => item.entries.length);
}

export function renderHints(review) {
  const kind = field('kind').value;
  const groups = hintGroups(review, kind, field('site').value);
  const count = groups.reduce((sum, group) => sum + group.entries.length, 0);
  field('hint-note').textContent = notes[kind];
  const readOnly = ['similar', 'distinct', 'shop'].includes(kind);
  field('view-details').setAttribute('aria-controls', readOnly ? 'hints' : 'cleanup');
  field('view-label').textContent = readOnly ? '查看链接对照' : '查看重复详情';
  field('hint-count').textContent = groups.length + (['breakdown', 'shop'].includes(kind) ? ' 个网站' : ' 组') + ' · ' + number(count) + ' 个网址';
  field('hints').replaceChildren(...groups.map(previewGroup));
  if (!groups.length) field('hints').append(element('p', 'no-hints', '没有符合条件的链接。'));
  field('hints').scrollTop = 0;
  for (const button of document.querySelectorAll('[data-level]')) {
    button.setAttribute('aria-pressed', String(button.dataset.level === kind));
  }
}

export function renderCrossResults(groups) {
  field('cross-results').hidden = !groups;
  field('similarity').setAttribute('aria-pressed', String(Boolean(groups)));
  field('similarity').textContent = groups ? '收起跨站建议' : '查找跨站相似内容';
  field('cross-note').textContent = groups ? '所有网站 · ' + groups.length + ' 组标题相似，仅供参考，不参与去重' :
    '可选 · 仅在本机比较标题，结果仅供参考';
  field('cross-results').replaceChildren(...(groups ?? []).map(previewGroup));
}

function groupCard(group, content, selected, update) {
  const card = document.createElement('article');
  const heading = element('div', 'heading', '');
  const source = document.createElement('div');
  const first = group[0];
  const info = classifyTab(first.url);
  const reason = info.kind === 'topic' ? '同一主题 #' + info.id : '仅跟踪参数不同';
  source.append(element('strong', '', new URL(first.url).host + (content ? ' · ' + reason : '')));
  if (!content) source.append(element('div', 'url', first.url));
  heading.append(source, element('span', 'size', group.length + ' 个标签'));
  card.append(heading);
  const rows = [];
  const protectedCount = group.filter(tab => tab.reason).length;
  function refresh() {
    const remaining = group.filter(tab => !selected.has(tab.id)).length;
    for (const { tab, input, badge, keep } of rows) {
      input.checked = selected.has(tab.id);
      input.disabled = Boolean(tab.reason) || (!input.checked && remaining === 1);
      badge.textContent = tab.reason ? tab.reason + ' · 保护' : input.checked ? '待关闭' : '保留';
      keep.hidden = Boolean(tab.reason) || (!input.checked && remaining - protectedCount === 1);
      keep.textContent = input.checked ? '改为保留' : '保留此页';
    }
  }
  for (const tab of group) {
    const row = element('div', 'item', '');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('aria-label', '关闭 ' + locationLabel(tab) + ' ' + tab.title);
    input.onchange = () => {
      if (input.checked) selected.add(tab.id);
      else selected.delete(tab.id);
      refresh();
      update();
    };
    const location = element('div', 'location', locationLabel(tab));
    if (tab.lastAccessed) location.append(element('small', '', '访问于 ' + time.format(tab.lastAccessed)));
    const detail = element('div', 'tab-detail', '');
    detail.append(tabButton(tab));
    if (content || info.kind === 'topic') detail.append(element('div', 'identity', readingLabel(tab, classifyTab(tab.url))));
    if (content) detail.append(element('div', 'url', tab.url));
    const badge = element('span', 'badge', '');
    const keep = element('button', 'keep', '改为保留');
    keep.title = '保留此页和所有保护项，勾选本组其余标签';
    keep.setAttribute('aria-label', keep.title + ' · ' + locationLabel(tab));
    keep.onclick = () => {
      for (const other of group) {
        if (other === tab || other.reason) selected.delete(other.id);
        else selected.add(other.id);
      }
      refresh();
      update();
      row.focus();
    };
    row.tabIndex = -1;
    rows.push({ tab, input, badge, keep });
    row.append(input, location, detail, badge, keep);
    card.append(row);
  }
  refresh();
  return card;
}

export function renderGroups(snapshot, groups, selected, update) {
  const content = snapshot.mode === 'content';
  field('exact-mode').setAttribute('aria-pressed', String(!content));
  field('content-mode').setAttribute('aria-pressed', String(content));
  field('scope-note').textContent = content ?
    '同帖楼层与仅跟踪参数不同的网址。默认不选择关闭项，请逐组决定保留页面。勾选的原网址与阅读位置将先归档。' :
    '勾选表示准备关闭。只处理完整网址相同的副本。切换整理范围会重新扫描并更新建议。';
  field('empty').hidden = Boolean(groups.length);
  field('empty').textContent = content ? '当前范围未发现可按内容整理的链接' : '当前范围未发现完全重复的网址';
  const list = document.createDocumentFragment();
  for (const group of groups) list.append(groupCard(group, content, selected, update));
  field('groups').replaceChildren(list);
  update();
}
