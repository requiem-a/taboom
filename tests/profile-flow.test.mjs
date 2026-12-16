import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function chromiumPath() {
  const candidates = [process.env.TABLOOM_CHROMIUM];
  if (process.platform === 'win32') {
    const cache = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
    const names = await readdir(cache).catch(() => []);
    for (const name of names.filter(name => /^chromium-\d+$/.test(name)).sort().reverse()) {
      candidates.push(path.join(cache, name, 'chrome-win', 'chrome.exe'), path.join(cache, name, 'chrome-win64', 'chrome.exe'));
    }
    candidates.push(path.join(process.env.PROGRAMFILES || '', 'Google/Chrome/Application/chrome.exe'),
      path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe'));
  } else {
    candidates.push('/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  }
  return candidates.find(candidate => candidate && existsSync(candidate));
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const pending = new Map();
  const events = [];
  const listeners = new Set();
  let id = 0;
  socket.addEventListener('message', ({ data }) => {
    const result = JSON.parse(data);
    if (!result.id) {
      events.push(result);
      for (const listener of listeners) listener(result);
      return;
    }
    const callbacks = pending.get(result.id);
    if (!callbacks) return;
    pending.delete(result.id);
    if (result.error) callbacks.reject(new Error(JSON.stringify(result.error)));
    else callbacks.resolve(result.result);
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
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close() { socket.close(); }
  };
}

async function evaluate(client, expression) {
  const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
  return result.result?.value;
}

// The two origins share only this fake directory. They have separate real
// IndexedDB stores, and the actual store.js and bridge.js run in each page.
async function serverFor(files, modules) {
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (url.pathname === '/folder') {
        response.setHeader('Content-Type', 'application/json');
        const name = url.searchParams.get('name');
        if (!name) {
          response.end(JSON.stringify([...files.keys()]));
          return;
        }
        if (request.method === 'PUT') {
          let text = '';
          for await (const chunk of request) text += chunk;
          files.set(name, text);
          response.end('{}');
          return;
        }
        if (!files.has(name)) {
          response.statusCode = 404;
          response.end('{}');
          return;
        }
        if (request.method === 'DELETE') {
          files.delete(name);
          response.end('{}');
          return;
        }
        response.end(files.get(name));
        return;
      }
      response.setHeader('Content-Type', modules.has(url.pathname) ? 'text/javascript' : 'text/html');
      response.end(modules.get(url.pathname) || '<!doctype html><title>Isolated TabOOM installation</title>');
    } catch (error) {
      response.statusCode = 500;
      response.end(String(error));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

const setupInstallation = `(async () => {
  globalThis.S = await import('/store.js');
  globalThis.B = await import('/bridge.js');
  const api = async (name, options) => {
    const response = await fetch('/folder' + (name ? '?name=' + encodeURIComponent(name) : ''), options);
    if (response.status === 404) throw new DOMException('Missing file', 'NotFoundError');
    if (!response.ok) throw new Error('Shared-folder mock failed');
    return response;
  };
  const handle = name => ({
    kind:'file', name,
    async getFile() { const response = await api(name); return {text:() => response.text()}; },
    async createWritable() {
      let text;
      return {
        async write(value) { text = value; },
        async close() { await api(name, {method:'PUT',body:text}); },
        async abort() { text = undefined; }
      };
    }
  });
  globalThis.dir = {
    kind:'directory',
    async getFileHandle(name, options = {}) { if (!options.create) await api(name); return handle(name); },
    async removeEntry(name) { await api(name,{method:'DELETE'}); },
    async *entries() { for (const name of await (await api()).json()) yield [name,handle(name)]; }
  };
  return location.origin;
})()`;

test('two isolated installations share metadata and restore requests while keeping private archives local', { timeout: 45000 }, async t => {
  const executable = await chromiumPath();
  if (!executable) {
    t.skip('Set TABLOOM_CHROMIUM to run the native cross-origin archive flow');
    return;
  }
  const modules = new Map(await Promise.all(['store', 'bridge'].map(async name => [
    `/${name}.js`, await readFile(new URL(`../extension/${name}.js`, import.meta.url))
  ])));
  const sharedFiles = new Map([['unrelated.txt', 'keep untouched']]);
  const installations = await Promise.all([serverFor(sharedFiles, modules), serverFor(sharedFiles, modules)]);
  const directory = await mkdtemp(path.join(tmpdir(), 'tabloom-profile-flow-'));
  const browser = spawn(executable, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${directory}`, installations[0].origin
  ], { windowsHide: true, stdio: 'ignore' });
  let startupError;
  browser.on('error', error => { startupError = error; });
  const clients = [];
  let browserClient;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (startupError) throw startupError;
      const text = await readFile(path.join(directory, 'DevToolsActivePort'), 'utf8').catch(() => '');
      if (text) { port = Number(text.split('\n')[0]); break; }
      await pause(100);
    }
    assert.ok(port, 'temporary Chromium starts');
    const version = await fetch(`http://127.0.0.1:${port}/json/version`).then(response => response.json());
    browserClient = await connect(version.webSocketDebuggerUrl);
    await browserClient.send('Target.createTarget', { url: installations[1].origin });
    for (const { origin } of installations) {
      let target;
      for (let attempt = 0; attempt < 50; attempt++) {
        const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json());
        target = targets.find(target => target.type === 'page' && target.url.startsWith(origin));
        if (target) break;
        await pause(100);
      }
      assert.ok(target, `installation ${origin} opens`);
      const client = await connect(target.webSocketDebuggerUrl);
      clients.push(client);
      await client.send('Page.enable');
      await client.send('Page.setLifecycleEventsEnabled', { enabled: true });
      const navigation = await client.send('Page.navigate', { url: `${origin}/?ready=${crypto.randomUUID()}` });
      assert.equal(navigation.errorText, undefined);
      assert.ok(navigation.loaderId, 'installation navigation creates a document');
      await client.waitFor('Page.lifecycleEvent', event => event.name === 'load'
        && event.frameId === navigation.frameId && event.loaderId === navigation.loaderId);
      assert.equal(await evaluate(client, setupInstallation), origin);
    }
    const [a, b] = clients;
    const profiles = await Promise.all(clients.map((client, i) => evaluate(client, `(async () => {
      const browser = '${i ? 'Edge' : 'Chrome'}';
      await S.initProfile(browser);
      globalThis.profile = {...await S.renameProfile('${i ? '个人' : '工作'}'), browser, directory:'${i ? 'Default' : 'Profile 2'}'};
      return profile;
    })()`)));
    assert.notEqual(profiles[0].id, profiles[1].id, 'origins have independent installation identities');
    const batchIds = ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'];
    for (let index = 0; index < clients.length; index++) {
      const batch = {
        id: batchIds[index], browser: profiles[index].browser, createdAt: Date.now(),
        windows: [{ id: 17, focused: true, tabs: [
          { id: 101, url: 'https://example.com/', title: `相同网址 ${index}`, index: 0, active: true, pinned: false,
            text: `private-body-${index}`, summary: `private-summary-${index}`, note: `private-note-${index}` },
          { id: 102, url: 'https://example.com/', title: `同窗重复 ${index}`, index: 1, active: false, pinned: false,
            text: `second-private-body-${index}` }
        ] }]
      };
      assert.equal(await evaluate(clients[index], `(async () => {
        await S.setSetting('api-key','private-api-key-${index}');
        await S.putBatch(${JSON.stringify(batch)});
        await B.publish(dir,profile,await S.listBatches());
        return (await S.listBatches()).length;
      })()`), 1);
    }
    for (let index = 0; index < clients.length; index++) {
      const peer = await evaluate(clients[index], '(async () => (await B.peers(dir,profile.id))[0])()');
      assert.equal(peer.id, profiles[1 - index].id);
      assert.equal(peer.batches[0].id, batchIds[1 - index]);
      assert.doesNotMatch(JSON.stringify(peer), /private-body|private-summary|private-note|private-api-key/);
      assert.equal(await evaluate(clients[index], `S.getBatch('${batchIds[1 - index]}')`), null,
        'publishing metadata never imports the peer archive into the local database');
    }
    assert.doesNotMatch([...sharedFiles.values()].join('\n'), /private-body|private-summary|private-note|private-api-key/);

    const sent = await evaluate(a, `(async () => {
      const peer=(await B.peers(dir,profile.id))[0];
      return B.sendRequest(dir,profile,peer,{batchId:'${batchIds[1]}',winId:17,tabId:102});
    })()`);
    const resolved = await evaluate(b, `(async () => {
      const request=(await B.requests(dir,profile.id))[0];
      const full=await S.getBatch(request.batchId);
      return {request,windows:B.selectOriginal(request,profile.id,[full])};
    })()`);
    assert.equal(resolved.request.id, sent.id);
    assert.deepEqual(resolved.windows.map(win => [win.id, win.tabs.map(tab => tab.id)]), [[17, [102]]]);
    assert.equal(resolved.windows[0].tabs[0].text, 'second-private-body-1', 'selection uses target local body and original IDs');
    assert.equal(await evaluate(a, `(async () => B.selectOriginal(${JSON.stringify(sent)},profile.id,await S.listBatches()).length)()`), 0,
      'sender cannot resolve target requests against its own matching numeric IDs and URL');
    assert.deepEqual(await evaluate(a, 'B.requests(dir,profile.id)'), [], 'request delivery is target-specific');

    const renamed = await evaluate(b, `(async () => {
      globalThis.profile={...profile,...await S.renameProfile('个人资料库')};
      await B.publish(dir,profile,await S.listBatches());
      return {profile,original:(await S.getBatch('${batchIds[1]}')).profileName};
    })()`);
    assert.equal(renamed.profile.id, profiles[1].id);
    assert.equal(renamed.original, '个人', 'renaming does not rewrite historic source labels');
    const seenRename = await evaluate(a, '(async () => (await B.peers(dir,profile.id))[0])()');
    assert.equal(seenRename.name, '个人资料库');
    assert.equal(seenRename.batches[0].profileName, '个人');

    assert.equal(await evaluate(b, `(async () => {
      await B.dismiss(dir,(await B.requests(dir,profile.id))[0]);
      await S.deleteBatch('${batchIds[1]}');
      await B.publish(dir,profile,await S.listBatches());
      return (await S.getBatch('${batchIds[1]}'))===null && (await B.requests(dir,profile.id)).length===0;
    })()`), true);
    assert.equal((await evaluate(a, '(async () => (await B.peers(dir,profile.id))[0])()')).batches.length, 0,
      'local deletion propagates only when metadata is republished');
    assert.equal((await evaluate(a, `S.getBatch('${batchIds[0]}')`)).windows[0].tabs[0].text, 'private-body-0',
      'deleting one installation leaves the other local archive intact');
    assert.equal(await evaluate(b, `(async () => B.selectOriginal(${JSON.stringify(sent)},profile.id,await S.listBatches()).length)()`), 0,
      'a stale request cannot restore a deleted local archive');
    await evaluate(b, 'B.unpublish(dir,profile.id)');
    assert.deepEqual(await evaluate(a, 'B.peers(dir,profile.id)'), []);
    assert.equal(sharedFiles.get('unrelated.txt'), 'keep untouched');
  } finally {
    clients.forEach(client => client.close());
    browserClient?.close();
    browser.kill();
    await new Promise(resolve => browser.exitCode !== null ? resolve() : browser.once('exit', resolve));
    await Promise.all(installations.map(({ server }) => new Promise(resolve => server.close(resolve))));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
});
