import test from 'node:test';
import assert from 'node:assert/strict';
import { pageKey, siteKey, buildLibrary } from '../extension/library.js';

const tab = (url, title = url, more = {}) => ({ url, title, ...more });
const batch = (id, profileId, createdAt, windows, browser = 'Chrome') => ({
  id, profileId, createdAt, browser, windows: windows.map((tabs, index) => ({ id: index + 1, tabs }))
});

test('URL identity keeps homepages, meaningful queries, hash routes and ports', () => {
  assert.equal(pageKey('https://EXAMPLE.com'), 'https://example.com/');
  assert.equal(pageKey('https://example.com/?utm_source=a&x=1&utm_medium=b#/?a=2'), 'https://example.com/?x=1#/?a=2');
  assert.equal(pageKey('https://example.com/?%75tm_source=a&q=a%20b'), 'https://example.com/?q=a%20b');
  assert.equal(pageKey('https://example.com:443/'), 'https://example.com/');
  assert.notEqual(pageKey('https://example.com:8443/'), pageKey('https://example.com/'));
  assert.notEqual(pageKey('https://example.com/#/a'), pageKey('https://example.com/#/b'));
  assert.notEqual(pageKey('https://example.com/?p=1'), pageKey('https://example.com/?p=2'));
  assert.notEqual(pageKey('http://example.com/'), pageKey('https://example.com/'));
  assert.notEqual(pageKey('https://www.example.com/a/'), pageKey('https://example.com/a'));
  assert.equal(siteKey('https://www.EXAMPLE.com:8443/x'), 'example.com');
  for (const url of ['javascript:alert(1)', 'chrome://settings', 'file:///c:/a', '/relative', '', null]) {
    assert.equal(pageKey(url), '');
    assert.equal(siteKey(url), '');
  }
});

test('duplicates collapse for display and retain every original occurrence', () => {
  const old = batch('old', 'work', Date.UTC(2026, 11, 15), [
    [tab('https://example.com/?utm_source=a', '旧标题'), tab('https://example.com/', '同窗重复')],
    [tab('https://example.com/', '第二窗口')]
  ]);
  const recent = batch('new', 'personal', Date.UTC(2026, 11, 16), [[tab('https://example.com/', '新标题')]], 'Edge');
  const input = [old, recent];
  const before = structuredClone(input);
  const result = buildLibrary(input);
  assert.deepEqual(input, before);
  assert.equal(result.pages.length, 1);
  const page = result.pages[0];
  assert.equal(page.title, '新标题');
  assert.equal(page.url, 'https://example.com/');
  assert.equal(page.latest, recent.createdAt);
  assert.equal(page.occurrences.length, 4);
  assert.equal(page.occurrences[0].batch, recent);
  assert.equal(page.occurrences[0].win, recent.windows[0]);
  assert.equal(page.occurrences[0].tab, recent.windows[0].tabs[0]);
  assert.deepEqual([page.windows, page.batches, page.days], [3, 2, 2]);
  assert.deepEqual(result.counts, { tabs: 4, pages: 1, sites: 1, batches: 2, windows: 3, profiles: 2 });
  assert.deepEqual(result.sites[0], { site: 'example.com', latest: recent.createdAt, tabs: 4, pages: 1,
    windows: 3, batches: 2, days: 2, profiles: 2 });
});

test('Chinese content search preserves recurrence and profile/site filters recompute counts', () => {
  const first = batch('1', 'work', Date.UTC(2026, 11, 15), [[
    tab('https://example.com/a', '页面', { text: '这是关于标签管理与内存优化的内容' }),
    tab('https://other.com/', '其他', { note: '稍后阅读' })
  ]]);
  const second = batch('2', 'personal', Date.UTC(2026, 11, 16), [[
    tab('https://example.com/a', '页面', { summary: '收藏摘要' }),
    tab('https://www.example.com/b', '独立页面', { text: '内存优化工具' })
  ]]);
  const input = [second, first];
  const searched = buildLibrary(input, { query: '标签管理 内存优化' });
  assert.equal(searched.pages.length, 1);
  assert.equal(searched.pages[0].occurrences.length, 2);
  assert.equal(buildLibrary(input, { query: '稍后阅读' }).pages[0].site, 'other.com');
  assert.equal(buildLibrary(input, { query: '收藏摘要' }).pages[0].occurrences.length, 2);
  const work = buildLibrary(input, { profileId: 'work', site: 'example.com' });
  assert.deepEqual(work.counts, { tabs: 1, pages: 1, sites: 1, batches: 1, windows: 1, profiles: 1 });
  assert.equal(buildLibrary(input, { profileId: 'personal', query: '标签管理' }).pages.length, 0);
  const site = buildLibrary(input, { site: 'example.com' });
  assert.equal(site.pages.length, 2);
  assert.equal(site.sites[0].windows, 2);
  assert.equal(site.sites[0].tabs, 3);
});

test('site ranking values recurring batches above many duplicate tabs', () => {
  const noisy = batch('1', 'p', Date.UTC(2026, 11, 15), [Array.from({ length: 30 }, () => tab('https://noisy.com/'))]);
  const recurring = batch('2', 'p', Date.UTC(2026, 11, 16), [[tab('https://recurring.com/')]]);
  noisy.windows[0].tabs.push(tab('https://recurring.com/'));
  const result = buildLibrary([recurring, noisy]);
  assert.equal(result.sites[0].site, 'recurring.com');
  assert.equal(result.sites[0].batches, 2);
  assert.equal(result.sites[1].tabs, 30);
});

test('malformed and empty inputs do not add phantom archive counts', () => {
  assert.deepEqual(buildLibrary(), { pages: [], sites: [], counts: { tabs: 0, pages: 0, sites: 0, batches: 0, windows: 0, profiles: 0 } });
  const result = buildLibrary([null, { id: 'x', windows: [null, { tabs: [null, tab('javascript:bad()')] }] }]);
  assert.equal(result.counts.tabs, 0);
  assert.equal(result.counts.windows, 0);
  assert.equal(result.counts.batches, 0);
});
