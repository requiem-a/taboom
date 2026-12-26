import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserName, capture, listWindows, previewWindows, restoreWindows } from '../extension/capture.js';
import { extractPage } from '../extension/extractor.js';
import { archiveAllTabs, archiveDuplicates, recommendedIds, scanDuplicates } from '../extension/duplicates.js';
import { planReopen } from '../extension/reopen-plan.js';

const makeTab = (id, changes = {}) => ({ id, windowId: 1, index: id - 1, url: `https://example.com/${id}`, title: `Page ${id}`, active: id === 1, pinned: false, audible: false, discarded: false, ...changes });

function install(tabs = [makeTab(1)], page = () => ({})) {
  const state = { tabs: new Map(tabs.map((tab) => [tab.id, { ...tab }])), removed: [], removedWindows: [], inspected: [], events: [], writes: [] };
  globalThis.chrome = {
    windows: {
      getAll: async () => [{ id: 1, focused: true, type: 'normal', tabs: [...state.tabs.values()] }],
      create: async (options) => {
        state.events.push(['window', options]);
        return { id: 20, tabs: options.url.map((url, i) => ({ id: 100 + i, url, index: i })) };
      },
      remove: async (id) => {
        state.events.push(['window-remove', id]);
        state.removedWindows.push(id);
        for (const [tabId, tab] of [...state.tabs]) if (tab.windowId === id) state.tabs.delete(tabId);
      }
    },
    tabs: {
      get: async (id) => { if (!state.tabs.has(id)) throw new Error('Gone'); return { ...state.tabs.get(id) }; },
      remove: async (ids) => {
        const list = Array.isArray(ids) ? ids : [ids];
        state.events.push(['close', list]);
        state.removed.push(...list);
        for (const id of list) state.tabs.delete(id);
      },
      update: async (id, options) => { state.events.push(['update', id, options]); },
      query: async ({ windowId } = {}) => [...state.tabs.values()]
        .filter((tab) => windowId === undefined || tab.windowId === windowId)
        .map((tab) => ({ ...tab }))
    },
    scripting: {
      executeScript: async (options) => {
        state.inspected.push(options.target.tabId);
        const tab = state.tabs.get(options.target.tabId);
        const result = await page(tab, options, state);
        return [{ documentId: `doc-${tab.id}`, result: { url: tab.url, documentKey: `time-${tab.id}`, text: '网页正文', hasDraft: false, ...result } }];
      }
    }
  };
  return state;
}

const copy = (id, changes = {}) => makeTab(id, { url: 'https://example.org/doc', ...changes });

test('review hints never become close targets and protected orders skip inspection', async () => {
  const topic = 'https://linux.do/t/topic/56';
  const order = 'https://www.16688.com.cn/order';
  const state = install([topic, topic, topic+'/2', order, order].map((url,i)=>makeTab(i+1,{url})));
  const {review, groups, total} = await scanDuplicates();
  assert.equal(total,5);
  assert.equal(review.unique,3);
  assert.equal(review.related.length,1);
  assert.deepEqual([...recommendedIds(groups)],[2]);
  assert.deepEqual(state.inspected,[1,2]);
  const mixed = review.related[0].entries.flatMap(entry=>entry.copies);
  await assert.rejects(archiveDuplicates([mixed],new Set([2]),assert.fail),/网址不一致/);
  await assert.rejects(archiveDuplicates(groups,new Set([4]),assert.fail),/保护/);
  assert.deepEqual(state.removed,[]);
});

test('URL inventory is displayed before checks with current, eligible, unique and content totals', async () => {
  const tabs = Array.from({ length: 1190 }, (_, index) => makeTab(index+1, {
    url: index < 4 ? 'https://linux.do/t/topic/12345' + ['', '', '/8', '/36'][index] :
      'https://example.org/article?id=' + index
  }));
  for (let i = 0; i < 19; i++) tabs.push(makeTab(1191+i, { url: 'edge://settings' }));
  tabs.push(makeTab(1210, { incognito: true }));
  const state = install(tabs);
  let seen = false;
  const snapshot = await scanDuplicates(null, { onInventory: ({ tabCount, total, review }) => {
    seen = true;
    assert.deepEqual([tabCount, total, review.unique, review.distinct], [1209, 1190, 1189, 1187]);
    assert.deepEqual(state.inspected, []);
  } });
  assert.ok(seen);
  assert.equal(snapshot.mode, 'exact');
  assert.deepEqual(state.inspected, [1, 2]);
  assert.deepEqual(state.removed, []);
});

test('URL-only mode never runs page scripts and never returns a close plan, even for exact matches', async () => {
  const state = install([copy(1), copy(2), copy(3, { url: 'https://example.org/doc?utm_medium=feed' })]);
  const result = await scanDuplicates(assert.fail, { mode: 'scan' });
  assert.deepEqual([result.total, result.review.unique, result.review.distinct], [3, 2, 1]);
  assert.equal(result.review.breakdown[0].exact.length, 1);
  assert.deepEqual(result.groups, []);
  assert.deepEqual(state.inspected, []);
  await assert.rejects(archiveDuplicates(result.groups, new Set([2]), assert.fail, null, { mode: 'scan' }), /整理方式/);
  assert.deepEqual(state.removed, []);
});

test('duplicate scan checkpoints resume only when the exact candidate snapshot is unchanged', async () => {
  const url = 'https://example.org/repeated';
  const state = install([1, 2, 3, 4].map(id => makeTab(id, { url })), async () => {
    await new Promise(resolve => setTimeout(resolve, 1));
    return {};
  });
  let checkpoint;
  const results = [];
  const first = await scanDuplicates(null, { mode: 'exact',
    onCheckpoint: value => { checkpoint = value; },
    onProgress: (_done, _total, item) => { if (item.checkpoint) results.push(item.checkpoint); }
  });
  assert.equal(checkpoint.total, 4);
  assert.equal(state.inspected.length, 4);
  const resumed = await scanDuplicates(null, { mode: 'exact', checkpoint: { ...checkpoint, results } });
  assert.equal(resumed.groups.length, first.groups.length);
  assert.equal(state.inspected.length, 4);
  state.tabs.get(4).url += '#changed';
  await scanDuplicates(null, { mode: 'exact', checkpoint: { ...checkpoint, results } });
  assert.ok(state.inspected.length > 4);
});

test('canceled duplicate inspection stops the worker pool and leaves tabs unchanged', async () => {
  const url = 'https://example.org/slow';
  const state = install([1, 2, 3, 4].map(id => makeTab(id, { url })), async () => {
    await new Promise(resolve => setTimeout(resolve, 50));
    return {};
  });
  const controller = new AbortController();
  const scanning = scanDuplicates(null, { mode: 'exact', signal: controller.signal });
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(scanning, error => error.name === 'AbortError');
  assert.deepEqual(state.removed, []);
  assert.equal(state.tabs.size, 4);
});

test('explicit content review keeps the last read reply plus protected copies and saves all closed positions', async () => {
  const root = 'https://linux.do/t/topic/12345';
  const urls = [root, root+'/8', root+'/36', root+'/2', root+'/9', root+'/40', root+'/77',
    'https://linux.do/t/topic/67890', root+'?page=2', root+'#version', 'https://wzyp.cn/product/1',
    'https://wzyp.cn/product/1?utm_source=x', 'https://wzyp.cn/product/1?sku=2'];
  const state = install(urls.map((url, i) => makeTab(i+1, { url, title: 'same', lastAccessed: i === 2 ? 100 : i+1,
    pinned: i === 3, audible: i === 4, discarded: i === 5 })), (tab, options) => {
    assert.equal(options.args[0].readText, false);
    assert.equal(options.args[0].duplicateReview, true);
    return { hasDraft: tab.id === 7, reading: { scrollY: tab.id * 10, percent: tab.id * 2 } };
  });
  const { groups, mode } = await scanDuplicates(null, { mode: 'content' });
  assert.equal(groups.length, 1);
  assert.equal(groups[0][0].id, 3);
  assert.deepEqual(state.inspected, [1, 2, 3, 7]);
  const selected = recommendedIds(groups, mode);
  assert.deepEqual([...selected], []);
  const confirmedSelection = new Set([1, 2]);
  assert.deepEqual(state.removed, []);
  await assert.rejects(archiveDuplicates(groups, confirmedSelection, assert.fail), /网址不一致/);
  await assert.rejects(archiveDuplicates(groups, confirmedSelection, async () => false, null, { mode }), /归档未确认/);
  let saved;
  const outcome = await archiveDuplicates(groups, confirmedSelection, async batch => {
    saved = structuredClone(batch);
    assert.deepEqual(state.removed, []);
  }, null, { mode });
  assert.deepEqual(outcome.closed.sort(), [1, 2]);
  assert.deepEqual(saved.windows[0].tabs.map(tab => tab.url), [root, root+'/8']);
  assert.deepEqual(saved.windows[0].tabs[1].reading, { topic: '12345', floor: '8', scrollY: 20, percent: 4 });
  assert.equal(state.tabs.get(3).url, root+'/36');
  assert.equal(state.tabs.size, urls.length - 2);
});

test('even in content mode a title match, shop candidate, changed version or duplicate membership cannot close', async () => {
  const root = 'https://linux.do/t/topic/123';
  const state = install([makeTab(1, { url: root }), makeTab(2, { url: root+'/4' })]);
  const options = { mode: 'content' };
  const { groups } = await scanDuplicates(null, options);
  const [keeper, target] = groups[0];
  for (const [left, right] of [[root, root+'?sort=latest'], [root, root+'4'], [root, root+'#reply'],
    ['https://a.example/a', 'https://a.example/b'], ['https://wzyp.cn/product/123', 'https://wzyp.cn/product/123?utm_source=a'],
    ['https://16688.com.cn/product/1', 'https://16688.com.cn/product/1?sku=green'],
    ['https://16688.com.cn/order', 'https://16688.com.cn/order']]) {
    const forged = [[{ ...keeper, url: left }, { ...target, url: right, title: keeper.title }]];
    await assert.rejects(archiveDuplicates(forged, new Set([2]), assert.fail, null, options), /内容标识/);
  }
  await assert.rejects(archiveDuplicates([...groups, ...groups], new Set([2]), assert.fail, null, options), /分组/);
  await assert.rejects(archiveDuplicates(groups, new Set([1, 2]), assert.fail, null, options), /保留/);
  assert.deepEqual(state.removed, []);
});

test('content cleanup checks the chosen keeper, drafts and reading position again after commit', async () => {
  const root = 'https://linux.do/t/topic/33/';
  const options = { mode: 'content' };
  for (const change of ['keeper', 'keeperMoved', 'keeperFloor', 'scroll', 'floor', 'draft', 'opaque', 'accessed']) {
    let stored = false;
    const state = install([makeTab(1, { url: root+'8', lastAccessed: 500 }),
      makeTab(2, { url: root+'36', lastAccessed: 100 })], () => ({
      reading: { scrollY: stored && change === 'scroll' ? 44 : 0, floor: stored && change === 'floor' ? '37' : '36' },
      hasDraft: stored && change === 'draft', incomplete: stored && change === 'opaque'
    }));
    const { groups } = await scanDuplicates(null, options);
    assert.deepEqual([...recommendedIds(groups, options.mode)], []);
    const result = await archiveDuplicates(groups, new Set([2]), async () => {
      stored = true;
      if (change === 'keeper') state.tabs.delete(1);
      if (change === 'keeperMoved') state.tabs.get(1).windowId++;
      if (change === 'keeperFloor') state.tabs.get(1).url = root+'7';
      if (change === 'accessed') state.tabs.get(2).lastAccessed++;
    }, null, options);
    assert.equal(result.skipped, 1, change);
    assert.deepEqual(state.removed, [], change);
  }
});

test('only allowlisted campaigns can be explicitly merged, and the user can reverse the suggested keeper', async () => {
  const doc = 'https://example.org/a?article=42';
  const state = install([doc, doc+'&utm_medium=email', doc+'&page=2', doc+'&q=test']
    .map((url, index) => makeTab(index+1, { url, lastAccessed: 100+index })));
  const options = { mode: 'content' };
  const { groups } = await scanDuplicates(null, options);
  assert.deepEqual([...recommendedIds(groups, options.mode)], []);
  await archiveDuplicates(groups, new Set([2]), async () => {}, null, options);
  assert.deepEqual([...state.tabs.keys()], [1, 3, 4]);
});

test('pending navigations count at the destination but cannot replace an existing keeper', async () => {
  const url = 'https://example.org/doc';
  const state = install([copy(1), makeTab(2, { url: '', pendingUrl: url, status: 'loading' }),
    copy(3, { pendingUrl: 'https://example.org/new' }), makeTab(4, { url: '', pendingUrl: 'edge://newtab' })]);
  const result = await scanDuplicates();
  assert.deepEqual([result.tabCount, result.total, result.review.unique], [4, 3, 2]);
  assert.equal(result.groups[0][1].reason, '加载中');
  assert.deepEqual([...recommendedIds(result.groups)], []);
  assert.deepEqual(state.inspected, [1]);
  const forged = await archiveDuplicates(result.groups, new Set([1]), assert.fail);
  assert.equal(forged.skipped, 1);
});

test('a protected tab never silently replaces the inspected content keeper after removal or reload', async () => {
  const url = 'https://linux.do/t/topic/7/';
  const options = { mode: 'content' };
  for (const change of ['gone', 'newDoc']) {
    let reload = false;
    const state = install([1, 2, 3].map(id => makeTab(id, { url: url+id, pinned: id === 3, lastAccessed: 4-id })),
      tab => reload && tab.id === 1 ? { documentKey: 'different-document' } : {});
    const { groups } = await scanDuplicates(null, options);
    const result = await archiveDuplicates(groups, new Set([2]), async () => {
      if (change === 'gone') state.tabs.delete(1);
      else reload = true;
    }, null, options);
    assert.equal(result.skipped, 1);
    assert.deepEqual(state.removed, []);
  }
});

test('full archive keeps every tab while deduplicated restore keeps the first exact URL copy', async () => {
  const state = install([
    copy(1, { windowId: 1, url: 'https://example.org/a', index: 0, active: true }),
    copy(2, { windowId: 1, url: 'https://example.org/a', index: 1 }),
    copy(3, { windowId: 1, url: 'https://example.org/b', index: 2 }),
    copy(4, { windowId: 2, url: 'https://example.org/a', index: 0 }),
    copy(5, { windowId: 2, url: 'https://example.org/c', index: 1, active: true }),
  ]);
  chrome.windows.getAll = async () => [
    { id: 1, focused: true, type: 'normal', tabs: [...state.tabs.values()].filter(tab => tab.windowId === 1) },
    { id: 2, focused: false, type: 'normal', tabs: [...state.tabs.values()].filter(tab => tab.windowId === 2) },
  ];
  let saved;
  const result = await archiveAllTabs(async batch => { saved = structuredClone(batch); });
  assert.equal(saved.windows.flatMap(win => win.tabs).length, 5);
  assert.equal(result.closed, 0);
  assert.equal(state.tabs.size, 5);
  const compact = planReopen(saved);
  assert.deepEqual(compact.windows.map(win => win.tabs.map(tab => tab.id)), [[1, 3], [5]]);
  assert.equal(compact.total, 3);
  assert.equal(saved.windows.flatMap(win => win.tabs).length, 5);
});

test('live duplicates compare complete URLs and choose an active or most recent copy', async () => {
  const state = install([copy(1), copy(2, { lastAccessed: 100 }), copy(3, { url: 'https://example.org/doc#other' }),
    copy(4, { url: 'https://example.org/doc?utm_medium=email' }), copy(5, { incognito: true }),
    copy(6, { url: 'http://localhost:5173/' }), copy(7, { url: 'http://localhost:5173/' })]);
  const { groups, total } = await scanDuplicates();
  assert.equal(total, 4);
  assert.deepEqual([...recommendedIds(groups)], [2]);
  assert.deepEqual(state.inspected, [1, 2]);
  state.tabs.get(1).active = false;
  assert.deepEqual([...recommendedIds((await scanDuplicates()).groups)], [1]);
  assert.deepEqual(state.removed, []);
});

test('duplicate review blocks protected tabs, forged selections and removal of the last copy', async () => {
  install([copy(1), copy(2, { pinned: true }), copy(3, { audible: true }), copy(4, { discarded: true }), copy(5), copy(6)],
    tab => { if (tab.id === 6) throw new Error(); return { hasDraft: tab.id === 5 }; });
  const { groups } = await scanDuplicates();
  assert.deepEqual([...recommendedIds(groups)], [1]);
  for (const id of [2, 3, 4, 5, 6, 7]) {
    await assert.rejects(archiveDuplicates(groups, new Set([id]), assert.fail), /保护|变更/);
  }
  install([copy(1), copy(2)]);
  await assert.rejects(archiveDuplicates((await scanDuplicates()).groups, new Set([1, 2]), assert.fail), /保留/);
});

test('duplicate cleanup only removes the selected tab after commit, even when another copy opens', async () => {
  const state = install([copy(1), copy(2)]);
  const { groups } = await scanDuplicates();
  await assert.rejects(archiveDuplicates(groups, new Set([2]), async () => { throw new Error('disk full'); }), /disk full/);
  const result = await archiveDuplicates(groups, new Set([2]), async batch => {
    assert.deepEqual(state.removed, []);
    assert.deepEqual(batch.windows.flatMap(win => win.tabs.map(t => t.id)), [2]);
    state.tabs.set(3, copy(3));
  });
  assert.deepEqual(result.closed, [2]);
  assert.deepEqual([...state.tabs.keys()], [1, 3]);
  assert.deepEqual(state.removedWindows, []);
});

test('duplicate cleanup finishes background copies before closing selected active tabs', async () => {
  const state = install([copy(1), copy(2), copy(3, { pinned: true })]);
  const { groups } = await scanDuplicates();
  const remove = chrome.tabs.remove;
  chrome.tabs.remove = async ids => {
    const list = Array.isArray(ids) ? ids : [ids];
    await remove(ids);
    if (list.includes(1) && state.tabs.has(2)) state.tabs.get(2).active = true;
  };
  await archiveDuplicates(groups, recommendedIds(groups), async () => {});
  assert.deepEqual(state.removed, [1, 2]);
  assert.equal(state.events.filter(event => event[0] === 'close').length, 1);
});

test('duplicate cleanup rechecks keeper, URL, window, document, activity and drafts after committing', async () => {
  for (const change of ['keeper', 'url', 'window', 'document', 'active', 'draft', 'pinned', 'audible', 'discarded']) {
    let committed = false;
    const state = install([copy(1), copy(2)], () => {
      if (committed && change === 'draft') return { hasDraft: true };
      if (committed && change === 'document') return { documentKey: 'different' };
      return {};
    });
    const { groups } = await scanDuplicates();
    const result = await archiveDuplicates(groups, new Set([2]), async () => {
      committed = true;
      if (change === 'keeper') state.tabs.delete(1);
      else if (change === 'url') state.tabs.get(2).url += '#new';
      else if (change === 'window') state.tabs.get(2).windowId++;
      else state.tabs.get(2)[change] = true;
    });
    assert.equal(result.skipped, 1, change);
    assert.deepEqual(state.removed, [], change);
  }
});

test('listWindows includes only normal, non-private web pages in tab order', async () => {
  install();
  chrome.windows.getAll = async (options) => {
    assert.deepEqual(options, { populate: true, windowTypes: ['normal'] });
    return [
      { id: 1, type: 'normal', focused: true, tabs: [makeTab(2), makeTab(1), makeTab(3, { url: 'chrome://settings' }), makeTab(4, { incognito: true }), makeTab(5, { url: 'chrome-extension://self/index.html' }), makeTab(6, { url: 'https://user:secret@example.com/' })] },
      { id: 2, type: 'popup', tabs: [makeTab(8)] },
      { id: 3, type: 'normal', incognito: true, tabs: [makeTab(9)] }
    ];
  };
  const windows = await listWindows();
  assert.equal(windows.length, 1);
  assert.deepEqual(windows[0].tabs.map((tab) => tab.id), [1, 2]);
  assert.equal(windows[0].focused, true);
  assert.ok(['Chrome', 'Edge'].includes(browserName()));
});

test('window previews preserve empty normal windows, tab order and safe metadata only', async () => {
  const state = install();
  const url = 'https://example.com/private?secret=123';
  chrome.windows.getAll = async () => [
    { id: 7, type: 'normal', state: 'minimized', tabs: [
      makeTab(2, { url, title: url, pinned: true, audible: true }),
      makeTab(1, { title: 'Article', text: 'private' }),
      makeTab(3, { incognito: true }), makeTab(4, { url: 'chrome://settings' })
    ] },
    { id: 8, type: 'normal', focused: true, tabs: [makeTab(5, { url: 'http://localhost:5173/' })] },
    { id: 9, type: 'normal', incognito: true, tabs: [makeTab(6)] },
    { id: 10, type: 'popup', tabs: [makeTab(7)] }
  ];
  assert.deepEqual(await previewWindows(), [
    { id: 7, focused: false, minimized: true, total: 3, tabs: [
      { site: 'example.com', title: 'Article', active: true, pinned: false, audible: false },
      { site: 'example.com', title: 'example.com', active: false, pinned: true, audible: true }
    ] },
    { id: 8, focused: true, minimized: false, total: 1, tabs: [] }
  ]);
  assert.deepEqual(state.inspected, []);
  assert.deepEqual((await listWindows()).map(w => w.id), [7]);
});

test('the console is never captured or closed in a managed profile', async () => {
  const tabs = [makeTab(1, {url:'http://localhost:5173/?q=x#pages'}),
    makeTab(2, {url:'http://127.0.0.1:5173/'}), makeTab(3)];
  const state = install(tabs);
  assert.deepEqual((await listWindows())[0].tabs.map(tab => tab.id), [3]);
  await capture([{ id: 1, tabs }], {close:true, readText:true, commit:async()=>{}});
  assert.deepEqual(state.removed, [3]);
  assert.ok(state.inspected.every(id => id === 3));
});

test('all selected pages are committed before any close, duplicates remain as occurrences', async () => {
  const state = install([makeTab(1), makeTab(2, { url: 'https://example.com/1' })]);
  const windows = await listWindows();
  const progress = [];
  const result = await capture(windows, { close: true, readText: true, onProgress: (...args) => progress.push(args), commit: async (batch) => {
    assert.deepEqual(state.removed, []);
    assert.equal(batch.windows[0].tabs.length, 2);
    assert.equal(batch.windows[0].tabs[0].text, '网页正文');
    state.events.push(['commit']);
  } });
  assert.equal(state.events[0][0], 'commit');
  assert.equal(result.closed, 2);
  assert.equal(result.kept, 0);
  assert.equal(result.skipped, 0);
  assert.equal(result.batch.windows[0].tabs.length, 2);
  assert.deepEqual(progress.at(-1), [2, 2]);
});

test('failed persistence never closes any tab', async () => {
  const state = install();
  await assert.rejects(capture(await listWindows(), { close: true, commit: async () => { throw new Error('Disk full'); } }), /Disk full/);
  assert.deepEqual(state.removed, []);
  await assert.rejects(capture(await listWindows()), /commit/);
});

test('only explicitly selected tabs are archived, missing or changed pages are skipped', async () => {
  const state = install([makeTab(1), makeTab(2), makeTab(3)]);
  const selected = await listWindows();
  selected[0].tabs = selected[0].tabs.filter((tab) => tab.id !== 3);
  state.tabs.get(1).url = 'https://example.com/new';
  state.tabs.delete(2);
  let committed = false;
  const result = await capture(selected, { close: true, commit: async () => { committed = true; } });
  assert.equal(result.skipped, 2);
  assert.equal(result.batch.windows.length, 0);
  assert.equal(committed, false);
  assert.ok(state.tabs.has(3));
  assert.deepEqual(state.removed, []);
});

test('pinned, audible, unreadable, and draft pages are saved and kept open', async () => {
  const state = install([makeTab(1, { pinned: true }), makeTab(2, { audible: true }), makeTab(3), makeTab(4)], (tab) => {
    if (tab.id === 3) throw new Error('Host permission absent');
    return { hasDraft: tab.id === 4 };
  });
  const result = await capture(await listWindows(), { close: true, readText: false, commit: async () => {} });
  assert.equal(result.closed, 0);
  assert.equal(result.kept, 4);
  assert.deepEqual(result.batch.windows[0].tabs.map((tab) => tab.protectedReason), ['pinned', 'audible', 'unreadable', 'draft']);
  assert.deepEqual(state.removed, []);
});

test('navigation, a new draft, or a new document after commit prevents closing', async () => {
  let committed = false;
  const state = install([makeTab(1), makeTab(2), makeTab(3), makeTab(4)], (tab, options) => {
    if (committed && tab.id === 2) return { hasDraft: true };
    if (committed && tab.id === 3) return { documentKey: 'different-document' };
    if (committed) assert.deepEqual(options.target.documentIds, [`doc-${tab.id}`]);
    return {};
  });
  const result = await capture(await listWindows(), { close: true, commit: async () => {
    committed = true;
    state.tabs.get(1).url = 'https://example.com/navigation';
    state.tabs.set(5, makeTab(5));
  } });
  assert.equal(result.closed, 1);
  assert.equal(result.kept, 3);
  assert.deepEqual(state.removed, [4]);
  assert.ok(state.tabs.has(5));
});

test('discarded pages are archived without waking or inspecting them', async () => {
  const state = install([makeTab(1, { discarded: true })]);
  const result = await capture(await listWindows(), { close: true, readText: true, commit: async () => {} });
  assert.equal(result.closed, 0);
  assert.equal(result.kept, 1);
  assert.equal(result.batch.windows[0].tabs[0].contentStatus, 'discarded');
  assert.equal(result.batch.windows[0].tabs[0].protectedReason, 'discarded');
  assert.deepEqual(state.inspected, []);
});

test('a fully closable window is closed with one window call', async () => {
  const state = install([makeTab(1), makeTab(2), makeTab(3)]);
  const result = await capture(await listWindows(), { close: true, commit: async () => {} });
  assert.equal(result.closed, 3);
  assert.equal(result.kept, 0);
  assert.deepEqual(state.removedWindows, [1]);
  assert.deepEqual(state.removed, []);
  assert.equal(state.tabs.size, 0);
});

test('a window with a tab outside the archive is never removed wholesale', async () => {
  const state = install([makeTab(1), makeTab(2), makeTab(3, { url: 'chrome://settings' })]);
  const result = await capture(await listWindows(), { close: true, commit: async () => {} });
  assert.equal(result.closed, 2);
  assert.equal(result.kept, 0);
  assert.deepEqual(state.removedWindows, []);
  assert.deepEqual(state.removed, [1, 2]);
  assert.ok(state.tabs.has(3));
});

test('a draft that appears after commit keeps that tab and its window open', async () => {
  let committed = false;
  const state = install([makeTab(1), makeTab(2)], (tab) => (committed && tab.id === 2 ? { hasDraft: true } : {}));
  const result = await capture(await listWindows(), { close: true, commit: async () => { committed = true; } });
  assert.equal(result.closed, 1);
  assert.equal(result.kept, 1);
  assert.deepEqual(state.removedWindows, []);
  assert.deepEqual(state.removed, [1]);
});

test('capture uses bounded extraction concurrency and survives progress callback errors', async () => {
  let active = 0;
  let maximum = 0;
  install(Array.from({ length: 8 }, (_, i) => makeTab(i + 1)), async () => {
    maximum = Math.max(maximum, ++active);
    await new Promise((resolve) => setTimeout(resolve, 4));
    active--;
    return {};
  });
  const result = await capture(await listWindows(), { readText: true, commit: async () => {}, onProgress: () => { throw new Error('Render error'); } });
  assert.ok(maximum > 1 && maximum <= 3);
  assert.equal(result.kept, 8);
  assert.equal(result.closed, 0);
});

test('restore blocks special protocols and restores tab order, pinning and active tab', async () => {
  const state = install();
  const count = await restoreWindows([{ focused: true, tabs: [
    { url: 'https://example.com/b', index: 2, active: true },
    { url: 'javascript:alert(1)', index: 0 },
    { url: 'https://example.com/a', index: 1, pinned: true },
    { url: 'https://user:secret@example.com/', index: 3 },
    { url: 'file:///secret', index: 3 }
  ] }]);
  assert.equal(count, 2);
  assert.deepEqual(state.events, [
    ['window', { url: ['https://example.com/a', 'https://example.com/b'], focused: true, type: 'normal' }],
    ['update', 100, { pinned: true }],
    ['update', 101, { active: true }]
  ]);
});

test('URL-only save does not execute scripts or require website permission', async () => {
  const state = install();
  delete chrome.scripting;
  const result = await capture(await listWindows(), { commit: async () => {} });
  assert.equal(result.kept, 1);
  assert.equal(result.batch.windows[0].tabs[0].protectedReason, '');
  assert.equal(result.batch.windows[0].tabs[0].contentStatus, 'skipped');
  assert.deepEqual(state.inspected, []);
});

test('requested text that is empty or unavailable is saved as URL and kept open', async () => {
  const state = install([makeTab(1), makeTab(2)], (tab) => {
    if (tab.id === 2) throw new Error('Extraction failed');
    return { text: '  \n  ' };
  });
  const result = await capture(await listWindows(), { close: true, readText: true, commit: async () => {} });
  assert.equal(result.kept, 2);
  assert.equal(result.closed, 0);
  assert.deepEqual(result.batch.windows[0].tabs.map((tab) => [tab.contentStatus, tab.protectedReason]), [['unavailable', 'unreadable'], ['unavailable', 'unreadable']]);
  assert.deepEqual(state.removed, []);
});

test('credential URLs cannot be captured through a manually supplied snapshot', async () => {
  const state = install([makeTab(1, { url: 'https://user@example.com/' })]);
  const result = await capture([{ id: 1, tabs: [makeTab(1, { url: 'https://user@example.com/' })] }], { close: true, commit: async () => { throw new Error('Should not commit'); } });
  assert.equal(result.batch.windows.length, 0);
  assert.deepEqual(state.inspected, []);
  assert.deepEqual(state.removed, []);
});

test('editable roots and editor ancestors never contribute saved text', () => {
  globalThis.location = { href: 'https://example.com/editor' };
  const editable = { textContent: 'Private editor draft', isContentEditable: true, matches: () => true, closest: () => editable };
  globalThis.document = {
    title: 'Editor', body: editable, designMode: 'off',
    querySelectorAll: (selector) => selector.startsWith('input') ? [editable] : [editable],
    querySelector: () => editable
  };
  const result = extractPage({ readText: true });
  assert.equal(result.hasDraft, true);
  assert.equal(result.text, '');
  delete globalThis.document;
  delete globalThis.location;
});

test('designMode editors and non-empty textareas are detected as drafts', () => {
  globalThis.location = { href: 'https://example.com/editor' };
  const textarea = { tagName: 'TEXTAREA', type: 'textarea', value: 'Loaded draft', defaultValue: 'Loaded draft', matches: () => false };
  globalThis.document = { title: 'Editor', querySelectorAll: () => [textarea] };
  assert.equal(extractPage().hasDraft, true);
  document.querySelectorAll = () => [{ tagName: 'INPUT', type: 'text', value: 'draft', defaultValue: '', matches: () => true }];
  assert.equal(extractPage().hasDraft, true, 'native inputs with role=textbox still need value checks');
  document.querySelectorAll = () => [];
  document.designMode = 'on';
  assert.equal(extractPage().hasDraft, true);
  delete globalThis.document;
  delete globalThis.location;
});
