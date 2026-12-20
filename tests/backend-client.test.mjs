import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackendClient, executeCommand } from '../extension/backend-client.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const BATCH = '44444444-4444-4444-8444-444444444444';
const token = `tp_${A}.${'x'.repeat(43)}`;
const command = (changes = {}) => ({ id: ID, profileId: A, type: 'restore', status: 'leased', leaseToken: 'l'.repeat(43), payload: { batchId: BATCH }, ...changes });
const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => ({ data }) });
const batch = () => ({ id: BATCH, profileId: A, windows: [{ id: 5, tabs: [{ id: 1, url: 'https://original.test' }, { id: 2, url: 'https://original.test/second' }] }, { id: 6, tabs: [{ id: 3, url: 'https://other.test' }] }] });

function clientMock() {
  const calls = [];
  const client = {
    profileId: A,
    start: async cmd => { calls.push('start'); return { ...cmd, status: 'started' }; },
    fetchBatch: async () => { calls.push('fetch'); return batch(); },
    heartbeatCommand: async cmd => ({ ...cmd, status: 'started' }),
    uploadBatch: async value => { calls.push('upload'); return { persisted: true, batch: value }; },
    complete: async (cmd, outcome) => { calls.push('complete'); return { ...cmd, status: outcome.error === undefined ? 'succeeded' : 'failed' }; }
  };
  return { client, calls };
}

test('backend accepts only loopback HTTP and matching Profile tokens, never serializes secret', () => {
  for (const baseUrl of ['https://127.0.0.1', 'http://example.com', 'http://127.0.0.1.evil.test', 'http://user@localhost', 'http://localhost/path', 'http://localhost/?x=1', 'http://localhost/#x']) {
    assert.throws(() => new BackendClient({ baseUrl, profileId: A, token }));
  }
  for (const baseUrl of ['http://127.0.0.1:43127', 'http://localhost:1234', 'http://[::1]:43127']) assert.doesNotThrow(() => new BackendClient({ baseUrl, profileId: A, token }));
  assert.throws(() => new BackendClient({ profileId: B, token }));
  assert.throws(() => new BackendClient({ profileId: A, token: 'bad\r\nsecret' }));
  const client = new BackendClient({ profileId: A, token });
  assert.equal(JSON.stringify(client).includes(token), false);
  assert.throws(() => { client.profileId = B; });
});

test('HTTP calls use bearer token, correct paths, omit credentials and forbid redirects', async () => {
  const requests = [];
  const client = new BackendClient({ profileId: A, token, fetch: async (url, options) => { requests.push({ url, options }); return response(url.includes('/claim') ? command() : {}); } });
  await client.heartbeat();
  await client.claim();
  await client.start(command());
  await client.heartbeatCommand(command());
  await client.complete(command(), { result: { opened: 1 } });
  assert.deepEqual(requests.map(req => req.url.replace(client.baseUrl + '/api/v1', '')), [`/profiles/${A}/heartbeat`, `/profiles/${A}/commands/claim`, `/commands/${ID}/start`, `/commands/${ID}/heartbeat`, `/commands/${ID}/complete`]);
  for (const { options } of requests) {
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'POST');
  }
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), { leaseToken: command().leaseToken, result: { opened: 1 } });
});

test('malformed, wrong-target and URL-bearing commands are rejected before browser execution', async () => {
  for (const invalid of [command({ profileId: B }), command({ type: 'arbitrary' }), command({ payload: { batchId: BATCH, urls: ['https://evil.test'] } }), command({ status: 'started' }), command({ payload: { batchId: BATCH, tabId: 1 } })]) {
    const { client, calls } = clientMock();
    const result = await executeCommand(client, invalid, { restoreWindows: () => assert.fail('Must not restore') });
    assert.equal(result.status, 'failed');
    assert.deepEqual(calls, []);
  }
  const client = new BackendClient({ profileId: A, token, fetch: async () => response(command({ profileId: B })) });
  await assert.rejects(client.claim(), /Profile/);
});

test('upload requires durable true and exact original id/profile, fetch checks original ownership', async () => {
  for (const value of [{ persisted: false, batch: batch() }, { persisted: true, batch: { ...batch(), profileId: B } }, { persisted: true, batch: { ...batch(), id: ID } }]) {
    const client = new BackendClient({ profileId: A, token, fetch: async () => response(value) });
    await assert.rejects(client.uploadBatch(batch()), /完整保存/);
  }
  let request;
  const client = new BackendClient({ profileId: A, token, fetch: async (url, options) => { request = { url, options }; return response(batch()); } });
  await client.fetchBatch(BATCH);
  assert.equal(request.url, `http://127.0.0.1:43127/api/v1/batches/${BATCH}?includeText=false`);
  assert.equal(request.options.method, 'GET');
  await assert.rejects(client.uploadBatch({ ...batch(), profileId: B }), /Profile/);
});

test('native browser fetch is called with the global receiver', async () => {
  const client = new BackendClient({ profileId: A, token, fetch: function () {
    assert.equal(this, globalThis);
    return Promise.resolve(response({ id: A, browser: 'Chrome' }));
  } });
  assert.equal((await client.heartbeat()).id, A);
});

test('restore starts first and resolves only selected original server records', async () => {
  const { client, calls } = clientMock();
  const result = await executeCommand(client, command({ payload: { batchId: BATCH, windowId: 5, tabId: 2 } }), { restoreWindows: async windows => {
    calls.push('restore');
    assert.deepEqual(windows, [{ id: 5, tabs: [{ id: 2, url: 'https://original.test/second' }] }]);
    return 1;
  } });
  assert.deepEqual(calls, ['start', 'fetch', 'restore', 'complete']);
  assert.deepEqual(result, { status: 'succeeded', result: { opened: 1, batchId: BATCH } });
});

test('wrong original Profile or missing original selection never restores', async () => {
  for (const mode of ['profile', 'window', 'tab']) {
    const { client } = clientMock();
    if (mode === 'profile') client.fetchBatch = async () => ({ ...batch(), profileId: B });
    const payload = mode === 'window' ? { batchId: BATCH, windowId: 99 } : mode === 'tab' ? { batchId: BATCH, windowId: 5, tabId: 99 } : { batchId: BATCH };
    const result = await executeCommand(client, command({ payload }), { restoreWindows: () => assert.fail('Wrong target') });
    assert.equal(result.status, 'failed');
  }
});

test('capture fresh windows uses durable server commit then local commit before closing', async () => {
  const { client, calls } = clientMock();
  const fresh = [{ id: 5, tabs: [{ id: 1 }] }, { id: 6, tabs: [{ id: 2 }] }];
  const result = await executeCommand(client, command({ type: 'capture', payload: { close: true, readText: true, windowIds: [6] } }), {
    listWindows: async () => { calls.push('list'); return fresh; },
    capture: async (windows, options) => {
      calls.push('capture');
      assert.deepEqual(windows, [fresh[1]]);
      assert.equal(options.close, true);
      const saved = { id: BATCH, windows };
      await options.commit(saved);
      assert.equal(saved.profileId, A);
      calls.push('close');
      return { batch: saved, closed: 1, kept: 0, skipped: 0 };
    },
    commitLocal: async () => { calls.push('local'); return true; }
  });
  assert.deepEqual(calls, ['start', 'list', 'capture', 'upload', 'local', 'close', 'complete']);
  assert.equal(result.status, 'succeeded');
});

test('a disappeared selected window stops capture without broadening the scope', async () => {
  const { client, calls } = clientMock();
  const result = await executeCommand(client, command({
    type: 'capture', payload: { close: true, readText: false, windowIds: [5, 6] }
  }), {
    listWindows: async () => [{ id: 5, tabs: [{ id: 1 }] }, { id: 7, tabs: [{ id: 2 }] }],
    capture: () => assert.fail('Must not capture a partial selection')
  });
  assert.equal(result.status, 'failed');
  assert.match(result.error, /窗口已不存在/);
  assert.deepEqual(calls, ['start', 'complete']);
});

test('upload mismatch or local save failure prevents capture closing', async () => {
  for (const mode of ['upload', 'local']) {
    const { client } = clientMock();
    if (mode === 'upload') client.uploadBatch = async () => ({ persisted: true, batch: { id: BATCH, profileId: B } });
    let closed = false;
    const result = await executeCommand(client, command({ type: 'capture', payload: { close: true, readText: false } }), {
      listWindows: async () => [{ id: 1, tabs: [] }],
      capture: async (_windows, options) => { await options.commit({ id: BATCH, windows: [] }); closed = true; },
      commitLocal: async () => false
    });
    assert.equal(result.status, 'failed');
    assert.equal(closed, false);
  }
});

test('repeat execution and uncertain ack never repeat browser effects', async () => {
  const { client } = clientMock();
  let restored = 0;
  client.complete = async () => { throw new Error('Connection lost after ack'); };
  const dependencies = { restoreWindows: async () => { restored++; return 1; } };
  const first = executeCommand(client, command(), dependencies);
  const simultaneous = executeCommand(client, command(), dependencies);
  assert.equal(first, simultaneous);
  const result = await first;
  assert.equal(result.status, 'unknown');
  assert.match(result.acknowledgementError, /Connection lost/);
  assert.deepEqual(await executeCommand(client, command(), dependencies), result);
  assert.equal(restored, 1);
});

test('partially attempted restoration is acknowledged as unknown and never replayed', async () => {
  const { client } = clientMock();
  let opened = 0, completion;
  client.complete = async (cmd, outcome) => {
    completion = outcome;
    return { ...cmd, status: 'unknown' };
  };
  const dependencies = { restoreWindows: async () => { opened++; throw new Error('Second window failed'); } };
  const result = await executeCommand(client, command(), dependencies);
  assert.equal(result.status, 'unknown');
  assert.equal(completion.uncertain, true);
  assert.equal(completion.error, 'Second window failed');
  assert.equal((await executeCommand(client, command(), dependencies)).status, 'unknown');
  assert.equal(opened, 1);
});

test('unconfirmed start never performs side effects and server errors retain safe diagnostics', async () => {
  const { client, calls } = clientMock();
  client.start = async () => { throw new Error('No backend'); };
  assert.equal((await executeCommand(client, command(), { restoreWindows: () => assert.fail('No start') })).status, 'unknown');
  assert.deepEqual(calls, []);
  const http = new BackendClient({ profileId: A, token, fetch: async () => ({ ok: false, status: 409, json: async () => ({ error: { code: 'COMMAND_409', message: 'Lease expired' }, requestId: 'req-1' }) }) });
  await assert.rejects(http.heartbeat(), error => error.status === 409 && error.code === 'COMMAND_409' && error.requestId === 'req-1');
});

test('command heartbeat runs during long effects and stops afterwards', async () => {
  const { client } = clientMock();
  const originalSet = globalThis.setInterval;
  const originalClear = globalThis.clearInterval;
  let beat;
  let cleared = false;
  globalThis.setInterval = (fn, ms) => { assert.equal(ms, 20_000); beat = fn; return 123; };
  globalThis.clearInterval = id => { assert.equal(id, 123); cleared = true; };
  let heartbeats = 0;
  client.heartbeatCommand = async cmd => { heartbeats++; return { ...cmd, status: 'started' }; };
  try {
    const result = await executeCommand(client, command(), { restoreWindows: async () => { await beat(); return 1; } });
    assert.equal(result.status, 'succeeded');
    assert.equal(heartbeats, 1);
    assert.equal(cleared, true);
  } finally { globalThis.setInterval = originalSet; globalThis.clearInterval = originalClear; }
});
