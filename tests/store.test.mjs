import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const storePath = fileURLToPath(new URL('../extension/store.js', import.meta.url));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function chromiumPath() {
  const direct = [process.env.TABLOOM_CHROMIUM];
  if (process.platform === 'win32') {
    const cache = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
    const installed = await readdir(cache).catch(() => []);
    for (const name of installed.filter(name => /^chromium-\d+$/.test(name)).sort().reverse()) {
      direct.push(path.join(cache, name, 'chrome-win', 'chrome.exe'));
      direct.push(path.join(cache, name, 'chrome-win64', 'chrome.exe'));
    }
    direct.push(path.join(process.env.PROGRAMFILES || '', 'Google/Chrome/Application/chrome.exe'));
    direct.push(path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe'));
  } else {
    direct.push('/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  }
  return direct.find(candidate => candidate && existsSync(candidate));
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  let id = 0;
  const pending = new Map();
  const events = [];
  const listeners = new Set();
  ws.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) {
      events.push(message);
      for (const listener of listeners) listener(message);
      return;
    }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(JSON.stringify(message.error)));
    else request.resolve(message.result);
  });
  return {
    waitFor(method, matches) {
      const existing = events.find(event => event.method === method && matches(event.params));
      if (existing) return Promise.resolve(existing.params);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          listeners.delete(listener);
          reject(new Error(`Timed out waiting for ${method}`));
        }, 10000);
        const listener = event => {
          if (event.method !== method || !matches(event.params)) return;
          clearTimeout(timer);
          listeners.delete(listener);
          resolve(event.params);
        };
        listeners.add(listener);
      });
    },
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        pending.set(++id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    close() { ws.close(); }
  };
}

test('native IndexedDB commits text atomically and keeps profile and summary changes', { timeout: 30000 }, async t => {
  const executable = await chromiumPath();
  if (!executable) {
    t.skip('Set TABLOOM_CHROMIUM to a Chromium executable to run the native IndexedDB test');
    return;
  }
  const source = await readFile(storePath);
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', request.url === '/store.js' ? 'text/javascript' : 'text/html');
    response.end(request.url === '/store.js' ? source : '<!doctype html><title>TabOOM storage test</title>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const directory = await mkdtemp(path.join(tmpdir(), 'tabloom-store-test-'));
  const browser = spawn(executable, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${directory}`, origin
  ], { windowsHide: true, stdio: 'ignore' });
  let startupError;
  browser.on('error', error => { startupError = error; });
  let client;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (startupError) throw startupError;
      const data = await readFile(path.join(directory, 'DevToolsActivePort'), 'utf8').catch(() => '');
      if (data) { port = Number(data.split('\n')[0]); break; }
      await pause(100);
    }
    assert.ok(port, 'Chromium debugging endpoint becomes available');
    let target;
    for (let attempt = 0; attempt < 50; attempt++) {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json());
      target = targets.find(item => item.type === 'page' && item.url.startsWith(origin));
      if (target) break;
      await pause(100);
    }
    assert.ok(target, 'isolated test page opens');
    client = await connect(target.webSocketDebuggerUrl);
    await client.send('Page.enable');
    await client.send('Page.setLifecycleEventsEnabled', { enabled: true });
    // A target's URL can change before its initial execution context exists.
    // Navigate explicitly and wait for this exact document's load lifecycle event.
    const navigation = await client.send('Page.navigate', { url: `${origin}/?ready=${crypto.randomUUID()}` });
    assert.equal(navigation.errorText, undefined);
    assert.ok(navigation.loaderId, 'test navigation creates a document');
    await client.waitFor('Page.lifecycleEvent', event => event.name === 'load'
      && event.frameId === navigation.frameId && event.loaderId === navigation.loaderId);
    const result = await client.send('Runtime.evaluate', {
      awaitPromise: true, returnByValue: true,
      expression: `(async () => {
        const S = await import('${origin}/store.js');
        const check = (condition, message) => { if (!condition) throw new Error(message); };
        const same = (actual, expected, message) => check(JSON.stringify(actual) === JSON.stringify(expected), message);
        const transactions = [];
        const completed = [];
        const originalTransaction = IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction = function(stores, mode, options) {
          const tx = originalTransaction.call(this, stores, mode, options);
          const description = { stores: Array.from(tx.objectStoreNames), mode, durability: options?.durability };
          transactions.push(description);
          tx.addEventListener('complete', () => completed.push(description));
          return tx;
        };
        const [profile, concurrent] = await Promise.all([S.initProfile('Chrome'), S.initProfile('Edge')]);
        check(profile.id === concurrent.id, 'concurrent initialization must use the same profile');
        check(/^Chrome [a-f0-9]{4}$/.test(profile.name), 'profile has a useful unique default name');
        same(await S.initProfile('Edge'), profile, 'profile survives repeated initialization');
        const renamed = await S.renameProfile('工作');
        check(renamed.id === profile.id && renamed.name === '工作', 'rename preserves identity');
        const first = {id:'first', createdAt:10, browser:'Chrome', windows:[{id:7, tabs:[
          {id:1, url:'https://example.com/', title:'标题', text:'正文内容', summary:'旧摘要'},
          {id:2, url:'https://example.com/two', title:'第二页'},
          {id:3, url:'https://example.com/empty', text:''}
        ]}]};
        const before = JSON.stringify(first);
        check(await S.putBatch(first) === true, 'initial insert succeeds');
        check(completed.some(tx => tx.stores.includes('batches') && tx.stores.includes('bodies')),
          'insert resolves only after its metadata-and-body transaction completes');
        check(JSON.stringify(first) === before, 'saving does not mutate the capture');
        const listStart = transactions.length;
        const list = await S.listBatches();
        check(transactions.slice(listStart).every(tx => !tx.stores.includes('bodies')), 'listing never loads text bodies');
        check(list.length === 1 && list[0].profileId === profile.id && list[0].profileName === '工作', 'profile is attached at capture');
        check(list[0].windows[0].tabs[0].hasText && !('text' in list[0].windows[0].tabs[0]), 'list has a text flag without body');
        check(list[0].windows[0].tabs[1].hasText === false, 'missing text is marked accurately');
        const restored = await S.getBatch('first');
        check(restored.windows[0].tabs[0].text === '正文内容', 'detail lazily loads body');
        check(restored.windows[0].tabs[2].text === '', 'empty captured text round trips');
        check(!('text' in restored.windows[0].tabs[1]), 'no text is invented for uncaptured pages');
        const duplicates = await Promise.all([S.putBatch({...first, id:'parallel'}), S.putBatch({...first, id:'parallel'})]);
        same(duplicates.slice().sort(), [false,true], 'concurrent duplicate inserts cannot overwrite');
        check(await S.putBatch({...first, windows:[{id:7,tabs:[{id:1,text:'替换'}]}]}) === false, 'duplicate insert returns false');
        check((await S.getBatch('first')).windows[0].tabs[0].text === '正文内容', 'original body remains immutable');
        check(await S.saveSummary('first',7,1,'新摘要') === true, 'summary update finds exact tab');
        check(await S.saveSummary('first',7,999,'不存在') === false, 'missing summary target returns false');
        const summarized = await S.getBatch('first');
        check(summarized.windows[0].tabs[0].summary === '新摘要' && summarized.windows[0].tabs[0].text === '正文内容',
          'summary update preserves body');
        await S.renameProfile('个人');
        check((await S.getBatch('first')).profileName === '工作', 'past source name stays unchanged after rename');
        const settings = {date:new Date(1000), values:new Map([['a',1]]), bytes:new Uint8Array([1,2])};
        await S.setSetting('rich', settings);
        const loaded = await S.getSetting('rich');
        check(loaded.date instanceof Date && loaded.values.get('a') === 1 && loaded.bytes[1] === 2, 'settings preserve structured-clone types');
        const folder = await navigator.storage.getDirectory();
        await S.setSetting('folder', folder);
        check((await S.getSetting('folder')).kind === 'directory', 'settings preserve directory handles');
        check(await S.getSetting('missing') === undefined, 'missing setting returns undefined');
        let failBody = true;
        const originalAdd = IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add = function(value, key) {
          if (this.name === 'bodies' && failBody) { failBody = false; this.transaction.abort(); return; }
          return key === undefined ? originalAdd.call(this, value) : originalAdd.call(this, value, key);
        };
        let rejected = false;
        try { await S.putBatch({...first,id:'aborted'}); } catch { rejected = true; }
        IDBObjectStore.prototype.add = originalAdd;
        check(rejected, 'body failure rejects the durable commit');
        check(await S.getBatch('aborted') === null, 'body failure rolls metadata back too');
        // This throw happens in putBatch's asynchronous get.onsuccess callback,
        // outside transact's synchronous try/catch. Native IDB must still abort.
        IDBObjectStore.prototype.add = function(value, key) {
          if (this.name === 'bodies') throw new DOMException('Simulated clone failure', 'DataCloneError');
          return key === undefined ? originalAdd.call(this, value) : originalAdd.call(this, value, key);
        };
        let callbackFailure = false;
        try { await S.putBatch({...first,id:'callback-aborted'}); } catch { callbackFailure = true; }
        IDBObjectStore.prototype.add = originalAdd;
        check(callbackFailure, 'a synchronous throw in a request callback rejects via transaction abort');
        check(await S.getBatch('callback-aborted') === null, 'callback exception cannot commit partial metadata');
        check(await S.deleteBatch('first') === true, 'delete reports an existing batch');
        check(await S.getBatch('first') === null, 'deleted detail is missing');
        check(await S.deleteBatch('first') === false, 'delete of missing batch reports false');
        const db = await new Promise((resolve,reject) => { const request=indexedDB.open('tabloom'); request.onsuccess=()=>resolve(request.result); request.onerror=()=>reject(request.error); });
        const orphaned = await new Promise((resolve,reject) => { const request=db.transaction('bodies').objectStore('bodies').getAll(); request.onsuccess=()=>resolve(request.result); request.onerror=()=>reject(request.error); });
        check(orphaned.every(body => body.batchId === 'parallel'), 'delete and failed commit leave no orphaned text');
        db.close();
        check(transactions.filter(tx => tx.mode === 'readwrite').every(tx => tx.durability === 'strict'), 'all writes request strict durability');
        const final = await S.listBatches();
        check(final.length === 1 && final[0].id === 'parallel', 'unrelated archive remains');
        return {checks:'profile, duplicate, atomicity, callback-abort, lazy-body, summary, deletion, structured-clone, durability', remaining:final.length};
      })()`
    });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    assert.equal(result.result?.value?.remaining, 1);
  } finally {
    client?.close();
    browser.kill();
    await new Promise(resolve => browser.exitCode !== null ? resolve() : browser.once('exit', resolve));
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
});
