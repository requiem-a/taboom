import assert from 'node:assert/strict';
import test from 'node:test';
import { nextReopenBatch, planReopen, reopenOptions } from '../extension/reopen-plan.js';
import { runReopenBatch } from '../extension/reopen-run.js';

const fixture = {
  id: '12345678-1234-4234-8234-123456789012',
  profileId: 'a',
  windows: [{ tabs: Array.from({length: 29}, (_, id) => ({ id, url: 'https://example.org/' + id })) }],
};

test('restore plan caps each window and batch while preserving original order', () => {
  const plan = planReopen(fixture, { windowLimit: 12, batchLimit: 10 });
  assert.deepEqual(plan.windows.map(w => w.tabs.length), [12,12,5]);
  assert.deepEqual(nextReopenBatch(plan.windows, 10, 10).map(t => t.window), [0,0,1,1,1,1,1,1,1,1]);
  const scatter = planReopen(fixture, { windowLimit: 1, batchLimit: 50 });
  assert.deepEqual(nextReopenBatch(scatter.windows, 0, 50).map(t => t.window), [0,1,2]);
  assert.equal(reopenOptions({ windowLimit: 101 }).windowLimit, 20);
});

test('site grouping is bounded and skip matches exact URLs including fragments', () => {
  const batch = { windows: [{ tabs: [
    { id: 1, url: 'https://example.org/a' },
    { id: 2, url: 'https://example.net/b' },
    { id: 3, url: 'https://example.org/a#fragment' },
    { id: 4, url: 'https://example.net/c' },
    { id: 5, url: 'https://example.org/a' },
    { id: 6, url: 'file:///tmp/file' },
  ] }] };
  const result = planReopen(batch, { grouping: 'site', windowLimit: 2 }, new Set(['https://example.org/a']));
  assert.deepEqual(result.windows.map(w => w.tabs.map(t => t.id)), [[2,4], [3]]);
  assert.deepEqual([result.total, result.skipped], [4,1]);
});

test('batches reuse windows, skip live URLs, respect capacity and record interrupted work without replay', async () => {
  const options = reopenOptions({ windowLimit: 12, batchLimit: 10 });
  const plan = planReopen(fixture, options);
  const job = { ...plan, id: 'job', options, batchId: fixture.id, profileId: fixture.profileId,
    offset: 0, opened: 0, skipped: 0 };
  let saved, session = {}, count = 0;
  const live = [];
  const windows = new Map();
  function add(id, url) {
    const tab = { id: ++count, url };
    windows.get(id).tabs.push(tab);
    return tab;
  }
  globalThis.chrome = {
    runtime: { getURL: s => 'chrome-extension://fixture/' + s },
    storage: { session: { get: async () => session, set: async value => { session = value; } } },
    windows: {
      getAll: async () => [...windows.values(), { type: 'normal', tabs: live }],
      get: async id => windows.get(id),
      create: async ({ url }) => {
        const id = windows.size + 1;
        const win = { id, type: 'normal', tabs: [] };
        windows.set(id, win);
        add(id, url);
        return win;
      },
    },
    tabs: { create: async ({windowId, url}) => add(windowId, url) },
  };
  const persist = async (_, value) => { saved = structuredClone(value); };
  await runReopenBatch(job, fixture, persist);
  assert.deepEqual([saved.opened, saved.offset, windows.size], [10,10,1]);
  assert.ok(windows.get(1).tabs.every(t => t.url.startsWith('chrome-extension://fixture/reopen-tab.html#')));
  live.push({url: fixture.windows[0].tabs[10].url});
  await runReopenBatch(saved, fixture, persist);
  assert.deepEqual([saved.opened, saved.skipped, saved.offset], [19,1,20]);
  assert.deepEqual([...windows.values()].map(w => w.tabs.length), [11,8]);
  saved.inFlight = true;
  const previous = count;
  await runReopenBatch(saved, fixture, persist);
  assert.deepEqual([saved.offset, saved.uncertain, count], [21,1,previous]);
  const full = windows.get(2);
  while (full.tabs.length < options.windowLimit) full.tabs.push({ url: 'https://other.org/' + full.tabs.length });
  await runReopenBatch(saved, fixture, persist);
  assert.equal(full.tabs.length, options.windowLimit);
  assert.deepEqual([saved.offset, saved.opened, windows.size], [29,27,4]);
});
