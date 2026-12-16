import test from 'node:test';
import assert from 'node:assert/strict';
import { publish, peers, sendRequest, requests, dismiss, unpublish, selectOriginal } from '../extension/bridge.js';

const UUIDS = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555'
];
const from = { id: UUIDS[0], name: '工作', browser: 'Chrome', directory: 'Profile 2' };
const target = { id: UUIDS[1], name: '个人', browser: 'Edge', directory: 'Default' };
const metadataName = profile => `tabloom-${profile.id}.json`;
const requestName = request => `tabloom-request-${request.id}.json`;
function archive(profile = from) {
  return {
    id: UUIDS[2], createdAt: Date.now(), browser: profile.browser, profileId: profile.id, profileName: profile.name,
    apiKey: 'secret-key', note: 'private batch note', windows: [
      { id: 10, focused: true, tabs: [
        { id: 11, url: 'https://example.com/', title: '首页', index: 0, active: true, pinned: false,
          text: 'private text', summary: 'private summary', note: 'private note', hasText: true },
        { id: 12, url: 'https://example.com/article?q=1', title: '文章', index: 1, active: false, pinned: true }
      ] },
      { id: 20, focused: false, tabs: [{ id: 21, url: 'https://other.example/', title: '另一页', index: 0 }] }
    ]
  };
}

class Folder {
  kind = 'directory';
  files = new Map();
  accessed = [];
  failWrite = false;
  handle(name) {
    const folder = this;
    return {
      kind: 'file', name,
      async getFile() {
        folder.accessed.push(['read', name]);
        if (!folder.files.has(name)) throw new DOMException('Missing file', 'NotFoundError');
        return { async text() { return folder.files.get(name); } };
      },
      async createWritable() {
        let draft;
        return {
          async write(value) { if (folder.failWrite) throw new DOMException('Disk full', 'QuotaExceededError'); draft = value; },
          async close() { folder.files.set(name, draft); folder.accessed.push(['write', name]); },
          async abort() { folder.accessed.push(['abort', name]); }
        };
      }
    };
  }
  async getFileHandle(name, { create = false } = {}) {
    this.accessed.push(['get', name]);
    if (!create && !this.files.has(name)) throw new DOMException('Missing file', 'NotFoundError');
    return this.handle(name);
  }
  async removeEntry(name) {
    this.accessed.push(['remove', name]);
    if (!this.files.delete(name)) throw new DOMException('Missing file', 'NotFoundError');
  }
  async *entries() {
    for (const name of this.files.keys()) yield [name, this.handle(name)];
    yield ['unrelated-directory', { kind: 'directory' }];
  }
  json(name) { return JSON.parse(this.files.get(name)); }
}

test('publish writes only one own metadata file and strips private and unapproved fields', async () => {
  const dir = new Folder();
  dir.files.set('unrelated.json', 'do not read');
  const input = archive();
  input.profileName = '保存时的名称';
  const original = structuredClone(input);
  assert.equal(await publish(dir, { ...from, settings: { apiKey: 'key' } }, [input]), true);
  assert.deepEqual(input, original);
  assert.equal(dir.files.size, 2);
  const document = dir.json(metadataName(from));
  assert.deepEqual(Object.keys(document).sort(), ['batches', 'browser', 'directory', 'id', 'name', 'schema', 'type']);
  assert.equal(document.id, from.id);
  assert.equal(document.batches[0].profileId, from.id);
  assert.equal(document.batches[0].profileName, '保存时的名称');
  const savedTab = document.batches[0].windows[0].tabs[0];
  assert.deepEqual(savedTab, { id: 11, url: 'https://example.com/', title: '首页', index: 0, active: true, pinned: false });
  assert.doesNotMatch(dir.files.get(metadataName(from)), /secret-key|private text|private summary|private note|apiKey|hasText/);
  await publish(dir, from, []);
  assert.deepEqual(dir.json(metadataName(from)).batches, []);
  assert.equal(dir.files.get('unrelated.json'), 'do not read');
  assert.ok(dir.accessed.every(([, name]) => name === metadataName(from)));
});

test('peers excludes self, skips malformed and identity-mismatched records, and strips injected data', async () => {
  const dir = new Folder();
  await publish(dir, from, [archive()]);
  await publish(dir, target, [archive(target)]);
  const good = dir.json(metadataName(target));
  good.apiKey = 'hidden';
  good.batches[0].windows[0].tabs[0].text = 'injected body';
  dir.files.set(metadataName(target), JSON.stringify(good));
  dir.files.set('unrelated.json', '{');
  dir.files.set(`tabloom-${UUIDS[3]}.json`, '{');
  dir.files.set(`tabloom-${UUIDS[4]}.json`, JSON.stringify(good));
  dir.files.set(`tabloom-request-${crypto.randomUUID()}.json`, '{}');
  dir.accessed.length = 0;
  const result = await peers(dir, from.id);
  assert.equal(result.length, 1);
  assert.equal(result[0].id, target.id);
  assert.equal(result[0].directory, 'Default');
  assert.equal(result[0].batches[0].windows[0].focused, true);
  assert.equal(result[0].batches[0].windows[0].tabs[0].text, undefined);
  assert.ok(!dir.accessed.some(([, name]) => name === 'unrelated.json' || name === metadataName(from) || name.startsWith('tabloom-request-')));
  good.batches[0].windows[0].tabs[0].url = 'javascript:alert(1)';
  dir.files.set(metadataName(target), JSON.stringify(good));
  assert.deepEqual(await peers(dir, from.id), []);
});

test('metadata validation rejects invalid URLs, profile mismatch, invalid IDs and ambiguous duplicates before writing', async () => {
  const dir = new Folder();
  for (const bad of ['javascript:alert(1)', 'chrome://settings', 'file:///secret', 'https://user:password@example.com/']) {
    const batch = archive();
    batch.windows[0].tabs[0].url = bad;
    await assert.rejects(publish(dir, from, [batch]), TypeError);
  }
  await assert.rejects(publish(dir, { ...from, id: '../escape' }, []), TypeError);
  await assert.rejects(publish(dir, { ...from, directory: '../Profile 2' }, []), TypeError);
  await assert.rejects(publish(dir, { ...from, browser: 'Firefox' }, []), TypeError);
  await assert.rejects(publish(dir, target, [archive()]), TypeError);
  const duplicate = archive();
  duplicate.windows[0].tabs.push({ ...duplicate.windows[0].tabs[0] });
  await assert.rejects(publish(dir, from, [duplicate]), TypeError);
  const invalidType = archive();
  invalidType.windows[0].tabs[0].active = 'yes';
  await assert.rejects(publish(dir, from, [invalidType]), TypeError);
  assert.equal(dir.files.size, 0);
});

test('requests contain original IDs only and are filtered by target, time and matching filename', async () => {
  const dir = new Folder();
  const sent = await sendRequest(dir, from, target, { batchId: UUIDS[2], winId: 10, tabId: 11,
    url: 'https://injected.example/', summary: 'private' });
  assert.deepEqual(Object.keys(sent).sort(), ['batchId', 'createdAt', 'fromId', 'fromName', 'id', 'tabId', 'targetId', 'winId']);
  assert.doesNotMatch(dir.files.get(requestName(sent)), /injected.example|private/);
  const incoming = await requests(dir, target.id);
  assert.deepEqual(incoming, [sent]);
  assert.deepEqual(await requests(dir, from.id), []);
  const old = { ...dir.json(requestName(sent)), id: UUIDS[3], createdAt: Date.now() - 24 * 60 * 60 * 1000 - 1000 };
  dir.files.set(requestName(old), JSON.stringify(old));
  const future = { ...old, id: UUIDS[4], createdAt: Date.now() + 60_000 };
  dir.files.set(requestName(future), JSON.stringify(future));
  dir.files.set(`tabloom-request-${crypto.randomUUID()}.json`, JSON.stringify({ ...old, createdAt: Date.now() }));
  dir.files.set('unrelated.json', 'malformed');
  dir.accessed.length = 0;
  assert.deepEqual(await requests(dir, target.id), [sent]);
  assert.ok(!dir.accessed.some(([, name]) => name === 'unrelated.json'));
  for (const selection of [
    { batchId: '../bad' }, { batchId: UUIDS[2], tabId: 11 }, { batchId: UUIDS[2], winId: '10' },
    { batchId: UUIDS[2], winId: -1 }, { batchId: UUIDS[2], winId: 10, tabId: Infinity }
  ]) await assert.rejects(sendRequest(dir, from, target, selection), TypeError);
  await assert.rejects(sendRequest(dir, from, from, { batchId: UUIDS[2] }), TypeError);
});

test('selectOriginal selects local IDs and ignores any URLs injected by sender or peer files', async () => {
  const dir = new Folder();
  const local = archive(target);
  const request = await sendRequest(dir, from, target, { batchId: local.id, winId: 10, tabId: 11 });
  request.url = 'https://evil.example/';
  const original = structuredClone(local);
  const selected = selectOriginal(request, target.id, [local]);
  assert.deepEqual(selected.map(win => win.tabs.map(tab => tab.id)), [[11]]);
  assert.equal(selected[0].tabs[0], local.windows[0].tabs[0]);
  assert.equal(selected[0].tabs[0].url, 'https://example.com/');
  assert.deepEqual(local, original);
  assert.deepEqual(selectOriginal(request, from.id, [local]), []);
  assert.deepEqual(selectOriginal(request, target.id, [{ ...local, profileId: from.id }]), []);
  assert.deepEqual(selectOriginal({ ...request, batchId: UUIDS[4] }, target.id, [local]), []);
  assert.deepEqual(selectOriginal({ ...request, tabId: 999 }, target.id, [local]), []);
  assert.deepEqual(selectOriginal({ ...request, winId: 999 }, target.id, [local]), []);
  const windowRequest = { ...request };
  delete windowRequest.tabId;
  assert.equal(selectOriginal(windowRequest, target.id, [local])[0].tabs.length, 2);
  delete windowRequest.winId;
  assert.equal(selectOriginal(windowRequest, target.id, [local]).length, 2);
});

test('dismiss and unpublish delete only namespaced UUID files, including corrupted own files', async () => {
  const dir = new Folder();
  await publish(dir, from, []);
  await publish(dir, target, []);
  const request = await sendRequest(dir, from, target, { batchId: UUIDS[2] });
  dir.files.set('unrelated.json', 'keep');
  assert.equal(await dismiss(dir, request), true);
  assert.equal(await dismiss(dir, request), false);
  dir.files.set(metadataName(from), 'corrupted');
  assert.equal(await unpublish(dir, from.id), true);
  assert.equal(await unpublish(dir, from.id), false);
  assert.ok(dir.files.has(metadataName(target)));
  assert.equal(dir.files.get('unrelated.json'), 'keep');
  await assert.rejects(dismiss(dir, { id: '../unrelated' }), TypeError);
  await assert.rejects(unpublish(dir, '../unrelated'), TypeError);
  assert.deepEqual(dir.accessed.filter(([op]) => op === 'remove').map(([, name]) => name), [
    requestName(request), requestName(request), metadataName(from), metadataName(from)
  ]);
});

test('failed writes reject and abort without replacing the previous profile file', async () => {
  const dir = new Folder();
  await publish(dir, from, [archive()]);
  const previous = dir.files.get(metadataName(from));
  dir.failWrite = true;
  await assert.rejects(publish(dir, from, []), { name: 'QuotaExceededError' });
  assert.equal(dir.files.get(metadataName(from)), previous);
  assert.ok(dir.accessed.some(([op]) => op === 'abort'));
});
