import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDashboard } from '../extension/dashboard.js';

function browser(tabs) {
  const calls = [];
  globalThis.chrome = {
    tabs: {
      query: async () => tabs,
      create: async spec => calls.push(['create', spec]),
      update: async (id, spec) => calls.push(['activate', id, spec])
    },
    windows: { update: async (id, spec) => calls.push(['focus', id, spec]) }
  };
  return calls;
}

test('toolbar opens the web console when no regular console tab is available', async () => {
  const calls = browser([
    { url: 'http://localhost:5173/', incognito: true },
    { url: 'http://localhost:5174/' },
    { url: 'http://localhost:51730/' },
    { url: 'http://localhost:5173/', pendingUrl: 'https://example.org/' }
  ]);
  await openDashboard();
  assert.deepEqual(calls, [['create', { url: 'http://localhost:5173/' }]]);
});

test('toolbar focuses the existing dashboard without navigating or reloading', async () => {
  for (const url of ['http://localhost:5173/?q=x#pages', 'http://127.0.0.1:5173/']) {
    const calls = browser([{ id: 4, windowId: 9, url }]);
    await openDashboard();
    assert.deepEqual(calls, [['focus', 9, { focused: true }], ['activate', 4, { active: true }]]);
  }
});
