import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { createApplication } from '../server/app.mjs';
import { newControllerToken, EXTENSION_ORIGIN } from '../server/auth.mjs';

async function fixture(t, options = {}) {
  const controllerToken = newControllerToken();
  const app = createApplication({ dbPath: ':memory:', controllerToken,
    models: [{ id: 'mock', provider: 'openai', model: 'mock-model', endpoint: 'http://127.0.0.1:11434/v1/chat/completions', apiKey: 'private-provider-key' }],
    runner: async () => '简洁摘要', ...options });
  const origin = await app.listen(0);
  t.after(() => app.close());
  async function request(route, { token = controllerToken, method = 'GET', body, headers = {}, status = 200, raw } = {}) {
    const result = await fetch(origin + route, { method, headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined || raw !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers
    }, ...(body !== undefined ? { body: JSON.stringify(body) } : raw !== undefined ? { body: raw } : {}) });
    const text = await result.text();
    assert.equal(result.status, status, `${method} ${route}: ${text}`);
    const parsed = text ? JSON.parse(text) : null;
    if (parsed) {
      assert.equal(typeof parsed.requestId, 'string');
      assert.equal(result.headers.get('x-request-id'), parsed.requestId);
      assert.equal(result.headers.get('cache-control'), 'no-store');
      assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
    }
    return { data: parsed?.data, error: parsed?.error, headers: result.headers };
  }
  async function enroll(name = '工作', browser = 'Chrome') {
    const { data } = await request('/api/v1/profiles', { method: 'POST', status: 201,
      body: { id: randomUUID(), name, browser, directory: browser === 'Chrome' ? 'Profile 2' : 'Default' } });
    return { ...data.profile, token: data.token };
  }
  return { app, origin, request, enroll, controllerToken };
}
const makeBatch = (profile, more = {}) => ({ id: randomUUID(), profileId: profile.id, createdAt: Date.now(), browser: profile.browser,
  windows: [{ id: 1, focused: true, tabs: [{ id: 10, url: 'https://example.com/', title: '标签管理', index: 0,
    pinned: false, active: true, text: '中文正文内容与内存优化', contentStatus: 'saved', truncated: false }] }], ...more });
async function ingest(f, p, batch = makeBatch(p)) {
  const { data } = await f.request('/api/v1/batches', { token: p.token, method: 'POST', body: batch, status: 201 });
  assert.equal(data.persisted, true);
  assert.equal(data.batch.id, batch.id);
  return batch;
}
async function eventually(read, predicate) {
  const deadline = Date.now() + 3000;
  let value;
  do {
    value = await read();
    if (predicate(value)) return value;
    await new Promise(resolve => setTimeout(resolve, 10));
  } while (Date.now() < deadline);
  assert.fail(`Expected asynchronous state did not arrive: ${JSON.stringify(value)}`);
}

test('HTTP enrollment issues tokens once, protects hashes, isolates profiles and rotates credentials', async t => {
  const f = await fixture(t), a = await f.enroll(), b = await f.enroll('个人', 'Edge');
  assert.match(a.token, /^tp_/);
  assert.equal((await f.request('/health', { token: '' })).data.status, 'ok');
  assert.equal((await f.request('/api/v1/capabilities', { token: a.token })).data.restore.originalProfileOnly, true);
  assert.doesNotMatch(JSON.stringify((await f.request('/api/v1/profiles')).data), /tp_|authHash|tokenHash|private/);
  assert.deepEqual((await f.request('/api/v1/profiles', { token: a.token })).data.map(p => p.id), [a.id]);
  await f.request(`/api/v1/profiles/${b.id}`, { token: a.token, status: 403 });
  await f.request('/api/v1/profiles', { token: a.token, method: 'POST', body: { id: randomUUID(), name: '拒绝', browser: 'Chrome' }, status: 403 });
  const repeated = (await f.request('/api/v1/profiles', { method: 'POST', body: { id: a.id, name: '新名称', browser: 'Chrome', directory: 'Profile 3' } })).data;
  assert.equal(repeated.token, undefined);
  assert.equal(repeated.profile.id, a.id);
  await f.request('/api/v1/profiles', { method: 'POST', body: { id: a.id, name: '新名称', browser: 'Edge' }, status: 409 });
  const renamed = (await f.request(`/api/v1/profiles/${a.id}`, { token: a.token, method: 'PATCH', body: { name: '重命名' } })).data;
  assert.equal(renamed.name, '重命名');
  assert.equal((await f.request(`/api/v1/profiles/${a.id}/heartbeat`, { token: a.token, method: 'POST', body: {} })).data.id, a.id);
  await f.request(`/api/v1/profiles/${a.id}/heartbeat`, { method: 'POST', body: {}, status: 403 });
  const rotated = (await f.request(`/api/v1/profiles/${a.id}/token`, { method: 'POST', body: {} })).data.token;
  assert.notEqual(rotated, a.token);
  await f.request('/api/v1/profiles', { token: a.token, status: 401 });
  assert.equal((await f.request('/api/v1/profiles', { token: rotated })).data[0].id, a.id);
});

test('live previews are temporary, scoped by Profile and independent of archives and command leases', async t => {
  const f = await fixture(t);
  const a = await f.enroll('A'), b = await f.enroll('B');
  const tab = { site: 'example.org', title: 'Article', active: true, pinned: false, audible: false };
  const win = { id: 7, focused: true, minimized: false, total: 2, tabs: [tab] };
  const report = (p, windows, status = 200) => f.request(`/api/v1/profiles/${p.id}/heartbeat`,
    { token: p.token, method: 'POST', body: { windows }, status });
  const list = async (token) => (await f.request('/api/v1/windows', { token })).data;
  assert.deepEqual(await list(), []);
  await report(a, [win]);
  await report(b, [{ ...win, tabs: [] }]);
  await report({ ...a, token: b.token }, [], 403);
  await report({ ...a, token: f.controllerToken }, [], 403);
  await report(a, [win, win], 400);
  await report(a, [{ ...win, total: 0 }], 400);
  await report(a, [{ ...win, tabs: [{ ...tab, url: 'https://example.org/private' }] }], 400);
  await f.request(`/api/v1/profiles/${a.id}/commands/claim`, { token: a.token, method: 'POST', body: { windows: [] }, status: 400 });
  await f.request(`/api/v1/windows?profileId=${b.id}`, { token: a.token, status: 403 });
  assert.equal((await list()).length, 2);
  const mine = await list(a.token);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].profileId, a.id);
  assert.ok(mine[0].updatedAt > 0);
  assert.deepEqual(mine[0].windows, [win]);
  const etag = (await f.request('/api/v1/windows')).headers.get('etag');
  const unchanged = await fetch(f.origin + '/api/v1/windows', { headers: {
    Authorization: `Bearer ${f.controllerToken}`, 'If-None-Match': etag
  } });
  assert.equal(unchanged.status, 304);
  assert.equal(unchanged.headers.get('etag'), etag);
  const changed = { ...win, id: 8, focused: false };
  await f.request(`/api/v1/profiles/${a.id}/heartbeat`, { token: a.token, method: 'POST',
    body: { windowChanges: [changed], removedWindowIds: [7] } });
  const incremental = await list(a.token);
  assert.deepEqual(incremental[0].windows, [changed]);
  assert.notEqual((await f.request('/api/v1/windows')).headers.get('etag'), etag);
  await f.request(`/api/v1/profiles/${a.id}/heartbeat`, { token: a.token, method: 'POST',
    body: { windows: [], windowChanges: [] }, status: 400 });
  assert.equal((await f.request('/api/v1/stats')).data.counts.windows, 0);
  await report(a, []);
  assert.deepEqual((await list(a.token))[0].windows, []);
  await f.request(`/api/v1/profiles/${a.id}/token`, { method: 'POST', body: {} });
  assert.deepEqual((await list()).map(item => item.profileId), [b.id]);
});

test('HTTP uppercase UUID enrollment returns a usable canonical profile credential', async t => {
  const f = await fixture(t);
  const upper = 'ABCDEFAB-CDEF-4ABC-8DEF-ABCDEFABCDEF';
  const registered = (await f.request('/api/v1/profiles',{method:'POST',status:201,
    body:{id:upper,name:'大写 ID',browser:'Chrome',directory:'Profile 2'}})).data;
  assert.equal(registered.profile.id,upper.toLowerCase());
  assert.equal((await f.request('/api/v1/profiles',{token:registered.token})).data[0].id,upper.toLowerCase());
  assert.equal((await f.request(`/api/v1/profiles/${upper}`,{token:registered.token})).data.id,upper.toLowerCase());
  const reEnrolled = (await f.request('/api/v1/profiles',{method:'POST',
    body:{id:upper,name:'新名称',browser:'Chrome'}})).data;
  assert.equal(reEnrolled.token,undefined);
  assert.equal(reEnrolled.profile.id,upper.toLowerCase());
});

test('one-use browser pairing tickets bind a Profile and issue its credential only on redemption', async t => {
  const f = await fixture(t);
  const id = randomUUID();
  const input = { id, browser: 'Edge', name: 'Edge 工作', directory: 'Profile 2' };
  await f.request('/api/v1/pairings', { token: '', method: 'POST', body: input, status: 401 });
  await f.request('/api/v1/pairings', { method: 'POST', body: { ...input, directory: 'Profile 0' }, status: 400 });
  const pairing = (await f.request('/api/v1/pairings', { method: 'POST', status: 201, body: input })).data;
  assert.equal(pairing.profileId, id);
  assert.match(pairing.ticket, /^[-_A-Za-z0-9]{43}$/);
  assert.ok(pairing.expiresAt > Date.now());
  assert.deepEqual((await f.request('/api/v1/profiles')).data, []);

  const redeemed = (await f.request('/api/v1/pairings/redeem', { token: '', method: 'POST', status: 201,
    headers: { Origin: EXTENSION_ORIGIN }, body: { ticket: pairing.ticket } })).data;
  assert.equal(redeemed.profile.id, id);
  assert.equal(redeemed.profile.browser, 'Edge');
  assert.equal(redeemed.profile.name, 'Edge 工作');
  assert.ok(redeemed.token.startsWith(`tp_${id}.`));
  assert.equal((await f.request('/api/v1/profiles', { token: redeemed.token })).data[0].id, id);
  await f.request('/api/v1/pairings/redeem', { token: '', method: 'POST', body: { ticket: pairing.ticket }, status: 410 });
  await f.request('/api/v1/pairings', { method: 'POST', body: input, status: 409 });
});

test('browser pairing tickets expire and cannot be redeemed by another Profile twice', async t => {
  const f = await fixture(t, { pairingTtlMs: 1 });
  const pairing = (await f.request('/api/v1/pairings', { method: 'POST', status: 201,
    body: { id: randomUUID(), browser: 'Chrome', name: '短期', directory: '' } })).data;
  await new Promise(resolve => setTimeout(resolve, 5));
  await f.request('/api/v1/pairings/redeem', { token: '', method: 'POST', body: { ticket: pairing.ticket }, status: 410 });
  await f.request('/api/v1/pairings/redeem', { token: '', method: 'POST', body: { ticket: 'invalid' }, status: 400 });
});

test('HTTP ingest confirms durable data, excludes bodies by default, rejects invalid or cross-profile uploads atomically', async t => {
  const f = await fixture(t), a = await f.enroll(), b = await f.enroll('其他');
  const batch = await ingest(f, a);
  const record = (await f.request(`/api/v1/batches/${batch.id}`, { token: a.token })).data;
  assert.equal(record.profileName, '工作');
  assert.equal(record.windows[0].tabs[0].hasText, true);
  assert.equal(record.windows[0].tabs[0].text, undefined);
  assert.equal((await f.request(`/api/v1/batches/${batch.id}?includeText=true`, { token: a.token })).data.windows[0].tabs[0].text, batch.windows[0].tabs[0].text);
  assert.equal((await f.request(`/api/v1/batches/${batch.id}/windows/1/tabs/10?includeText=true`, { token: a.token })).data.text, batch.windows[0].tabs[0].text);
  assert.equal((await f.request(`/api/v1/batches/${batch.id}/windows/1/tabs/10/excerpt`, { token: a.token })).data.kind, 'extractive');
  await f.request(`/api/v1/batches/${batch.id}`, { token: b.token, status: 403 });
  await f.request(`/api/v1/batches/${batch.id}`, { token: b.token, method: 'DELETE', status: 403 });
  await f.request('/api/v1/batches', { token: a.token, method: 'POST', body: makeBatch(b), status: 403 });
  await f.request('/api/v1/batches', { token: a.token, method: 'POST', body: batch, status: 409 });
  const invalid = makeBatch(a); invalid.windows[0].tabs.push({ id: 99, url: 'javascript:alert(1)' });
  await f.request('/api/v1/batches', { token: a.token, method: 'POST', body: invalid, status: 400 });
  await f.request(`/api/v1/batches/${invalid.id}`, { token: a.token, status: 404 });
  const oversized = makeBatch(a); oversized.windows[0].tabs[0].text = 'x'.repeat(120001);
  await f.request('/api/v1/batches', { token: a.token, method: 'POST', body: oversized, status: 400 });
  await f.request(`/api/v1/batches/${batch.id}?includeText=1`, { token: a.token, status: 400 });
  await f.request(`/api/v1/batches/${batch.id}/windows/1/tabs/999`, { token: a.token, status: 404 });
  assert.equal((await f.request('/api/v1/batches', { token: a.token })).data.items.length, 1);
  assert.equal((await f.request(`/api/v1/batches/${batch.id}`, { token: a.token, method: 'DELETE' })).data.deleted, true);
  await f.request(`/api/v1/batches/${batch.id}`, { token: a.token, status: 404 });
});

test('HTTP library deduplicates display while preserving recurrence, supports Chinese body search and stable pagination', async t => {
  const f = await fixture(t), a = await f.enroll(), b = await f.enroll('其他', 'Edge');
  const first = makeBatch(a, { createdAt: 1000 });
  first.windows[0].tabs.push({ ...first.windows[0].tabs[0], id: 11 });
  await ingest(f, a, first);
  const second = makeBatch(b, { createdAt: 2000 }); second.windows[0].tabs[0].text = '不同正文';
  await ingest(f, b, second);
  const pages = (await f.request('/api/v1/pages?query=' + encodeURIComponent('中文 内存优化'))).data;
  assert.equal(pages.items.length, 1);
  assert.equal(pages.items[0].occurrences.length, 3);
  assert.equal(pages.items[0].batches, 2);
  assert.doesNotMatch(JSON.stringify(pages), /中文正文|不同正文/);
  assert.equal((await f.request('/api/v1/stats')).data.counts.profiles, 2);
  assert.equal((await f.request('/api/v1/stats', { token: a.token })).data.counts.tabs, 2);
  assert.equal((await f.request('/api/v1/sites')).data.items[0].batches, 2);
  assert.equal((await f.request('/api/v1/pages?query=' + encodeURIComponent('中文'), { token: b.token })).data.items.length, 0);
  await f.request(`/api/v1/pages?profileId=${b.id}`, { token: a.token, status: 403 });
  await f.request(`/api/v1/batches?profileId=${b.id}`, { token: a.token, status: 403 });
  const third = makeBatch(a, { createdAt: 2000 }); third.windows[0].tabs[0].url = 'https://another.example/';
  await ingest(f, a, third);
  const batchIds = [], pageKeys = [];
  for (const [route, collect, field] of [['batches', batchIds, 'id'], ['pages', pageKeys, 'key']]) {
    let cursor = '';
    do {
      const data = (await f.request(`/api/v1/${route}?limit=1${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`)).data;
      collect.push(...data.items.map(item => item[field])); cursor = data.nextCursor;
    } while (cursor);
  }
  assert.equal(new Set(batchIds).size, 3);
  assert.equal(batchIds.length, 3);
  assert.equal(new Set(pageKeys).size, 2);
  assert.equal(pageKeys.length, 2);
  await f.request('/api/v1/pages?cursor=malformed', { status: 400 });
  await f.request('/api/v1/batches?limit=201', { status: 400 });
});

test('HTTP commands enforce original profile, controller-only creation and target-only execution with leases', async t => {
  const f = await fixture(t), a = await f.enroll(), b = await f.enroll('其他');
  const batch = await ingest(f,a);
  const commandBody = { profileId: a.id, type: 'restore', payload: { batchId: batch.id, windowId: 1, tabId: 10 } };
  const headers = { 'Idempotency-Key': 'restore-1' };
  await f.request('/api/v1/commands', { method: 'POST', body: { ...commandBody, profileId: b.id }, headers, status: 409 });
  await f.request('/api/v1/commands', { token: a.token, method: 'POST', body: commandBody, headers, status: 403 });
  await f.request('/api/v1/commands', { method: 'POST', body: commandBody, status: 400 });
  const cmd = (await f.request('/api/v1/commands', { method: 'POST', body: commandBody, headers, status: 202 })).data;
  assert.equal(cmd.status, 'queued');
  assert.equal((await f.request('/api/v1/commands', { method: 'POST', body: commandBody, headers, status: 202 })).data.id, cmd.id);
  await f.request('/api/v1/commands', { method: 'POST', body: { ...commandBody, payload: { batchId: batch.id } }, headers, status: 409 });
  await f.request(`/api/v1/commands/${cmd.id}`, { token: b.token, status: 403 });
  await f.request(`/api/v1/profiles/${a.id}/commands/claim`, { method: 'POST', body: {}, status: 403 });
  assert.equal((await f.request(`/api/v1/profiles/${b.id}/commands/claim`, { token: b.token, method: 'POST', body: {} })).data, null);
  const claim = (await f.request(`/api/v1/profiles/${a.id}/commands/claim`, { token: a.token, method: 'POST', body: {} })).data;
  assert.equal(claim.id, cmd.id); assert.equal(claim.status, 'leased');
  assert.equal(typeof claim.leaseToken, 'string');
  assert.doesNotMatch(JSON.stringify((await f.request(`/api/v1/commands/${cmd.id}`)).data), /leaseToken|lease_hash/);
  for (const action of ['start','heartbeat','complete']) {
    await f.request(`/api/v1/commands/${cmd.id}/${action}`, { method: 'POST', body: { leaseToken: claim.leaseToken }, status: 403 });
  }
  await f.request(`/api/v1/commands/${cmd.id}/start`, { token: a.token, method: 'POST', body: { leaseToken: 'wrong' }, status: 403 });
  const started = (await f.request(`/api/v1/commands/${cmd.id}/start`, { token: a.token, method: 'POST', body: { leaseToken: claim.leaseToken } })).data;
  assert.equal(started.status,'started');
  assert.equal((await f.request(`/api/v1/commands/${cmd.id}/heartbeat`, { token: a.token, method: 'POST', body: { leaseToken: claim.leaseToken } })).data.status,'started');
  await f.request(`/api/v1/commands/${cmd.id}/cancel`, { method: 'POST', body: {}, status: 409 });
  const completion = { leaseToken: claim.leaseToken, result: { opened: 1 } };
  assert.equal((await f.request(`/api/v1/commands/${cmd.id}/complete`, { token: a.token, method: 'POST', body: completion })).data.status,'succeeded');
  assert.equal((await f.request(`/api/v1/commands/${cmd.id}/complete`, { token: a.token, method: 'POST', body: completion })).data.status,'succeeded');
  await f.request(`/api/v1/commands/${cmd.id}/complete`, { token: a.token, method: 'POST', body: { ...completion, result: { opened: 2 } }, status: 409 });
  assert.equal((await f.request(`/api/v1/profiles/${a.id}/commands/claim`, { token: a.token, method: 'POST', body: {} })).data,null);
  const pending = (await f.request('/api/v1/commands', { method: 'POST', headers: { 'Idempotency-Key':'capture-1' }, status: 202,
    body: { profileId:a.id, type:'capture', payload:{ close:false, readText:true } } })).data;
  assert.equal((await f.request(`/api/v1/commands/${pending.id}/cancel`, { method:'POST', body:{} })).data.status,'cancelled');
});

test('HTTP summary jobs use configured models, save results, enforce isolation and idempotency', async t => {
  const calls = [];
  const f = await fixture(t, { runner: async (text, settings) => { calls.push({text,settings}); return '正文的摘要'; } });
  const a = await f.enroll(), b = await f.enroll('其他'), batch = await ingest(f,a);
  const models = (await f.request('/api/v1/models')).data;
  assert.equal(models[0].credentialConfigured,true);
  assert.doesNotMatch(JSON.stringify(models),/private-provider-key/);
  const body = { batchId:batch.id, windowId:1, tabId:10, modelId:'mock' }, headers = { 'Idempotency-Key':'summary-1' };
  await f.request('/api/v1/summary-jobs', { token:b.token, method:'POST', body, headers, status:403 });
  const queued = (await f.request('/api/v1/summary-jobs', { token:a.token, method:'POST', body, headers, status:202 })).data;
  const complete = await eventually(async () => (await f.request(`/api/v1/summary-jobs/${queued.id}`,{token:a.token})).data, job => job.status === 'succeeded');
  assert.equal(complete.summary,'正文的摘要');
  assert.equal(calls.length,1);
  assert.equal(calls[0].text,batch.windows[0].tabs[0].text);
  assert.equal((await f.request(`/api/v1/batches/${batch.id}/windows/1/tabs/10`,{token:a.token})).data.summary,'正文的摘要');
  assert.equal((await f.request('/api/v1/summary-jobs', { token:a.token, method:'POST', body, headers, status:202 })).data.id,queued.id);
  await f.request('/api/v1/summary-jobs', { token:a.token, method:'POST', body:{...body,modelId:'another'}, headers, status:409 });
  await f.request(`/api/v1/summary-jobs/${queued.id}`,{token:b.token,status:403});
  assert.deepEqual((await f.request('/api/v1/summary-jobs',{token:b.token})).data,[]);
  assert.equal((await f.request('/api/v1/summary-jobs',{token:a.token})).data.length,1);
});

test('HTTP summary cancellation prevents late persistence and retry requires a fresh explicit key', async t => {
  let attempts = 0;
  const f = await fixture(t, { runner: async (_text,_settings,{signal}) => {
    attempts++;
    if (attempts === 1) return new Promise((resolve,reject) => {
      const aborted = () => reject(new DOMException('Aborted','AbortError'));
      if (signal.aborted) aborted(); else signal.addEventListener('abort',aborted,{once:true});
    });
    return '重试后的摘要';
  } });
  const a = await f.enroll(), batch = await ingest(f,a);
  const first = (await f.request('/api/v1/summary-jobs',{method:'POST',headers:{'Idempotency-Key':'cancel-first'},status:202,
    body:{batchId:batch.id,windowId:1,tabId:10,modelId:'mock'}})).data;
  await eventually(async () => (await f.request(`/api/v1/summary-jobs/${first.id}`)).data, job => job.status==='running');
  await f.request(`/api/v1/summary-jobs/${first.id}/retry`,{method:'POST',body:{},headers:{'Idempotency-Key':'too-early'},status:409});
  assert.equal((await f.request(`/api/v1/summary-jobs/${first.id}/cancel`,{method:'POST',body:{}})).data.status,'cancelled');
  assert.equal((await f.request(`/api/v1/batches/${batch.id}/windows/1/tabs/10`)).data.summary,undefined);
  await f.request(`/api/v1/summary-jobs/${first.id}/retry`,{method:'POST',body:{},status:400});
  const retry = (await f.request(`/api/v1/summary-jobs/${first.id}/retry`,{method:'POST',body:{},headers:{'Idempotency-Key':'explicit-retry'},status:202})).data;
  assert.notEqual(retry.id,first.id); assert.equal(retry.retryOf,first.id);
  const result = await eventually(async () => (await f.request(`/api/v1/summary-jobs/${retry.id}`)).data, job => job.status==='succeeded');
  assert.equal(result.summary,'重试后的摘要'); assert.equal(attempts,2);
});

test('HTTP edge validation rejects unauthorized, cross-origin, DNS rebinding and malformed requests', async t => {
  const f = await fixture(t);
  assert.equal((await f.request('/api/v1/profiles',{token:'',status:401})).headers.get('www-authenticate'),'Bearer');
  await f.request('/api/v1/profiles',{token:'invalid',status:401});
  assert.equal((await f.request('/api/v1/profiles',{headers:{Origin:'https://evil.example'},status:403})).error.code,'ORIGIN_REJECTED');
  const allowed = await f.request('/api/v1/profiles',{headers:{Origin:EXTENSION_ORIGIN}});
  assert.equal(allowed.headers.get('access-control-allow-origin'),EXTENSION_ORIGIN);
  const preflight = await fetch(f.origin+'/api/v1/profiles',{method:'OPTIONS',headers:{Origin:EXTENSION_ORIGIN}});
  assert.equal(preflight.status,204);
  const rebound = await new Promise((resolve,reject) => {
    const request=http.get(f.origin+'/health',{headers:{Host:'evil.example'}},response=>{
      let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>resolve({status:response.statusCode,body:JSON.parse(text)}));
    }); request.on('error',reject);
  });
  assert.equal(rebound.status,403); assert.equal(rebound.body.error.code,'HOST_REJECTED');
  await f.request('/api/v1/unknown',{status:404});
  await f.request('/not-an-api',{token:'',status:404});
  await f.request('/api/v1/profiles',{method:'POST',raw:'{}',headers:{'Content-Type':'text/plain'},status:415});
  assert.equal((await f.request('/api/v1/profiles',{method:'POST',raw:'{broken',status:400})).error.code,'INVALID_JSON');
  await f.request('/api/v1/profiles',{method:'POST',body:{id:randomUUID(),name:'test',browser:'Chrome',apiKey:'injected'},status:400});
  await f.request('/api/v1/batches?limit=1&limit=2',{status:400});
  await f.request('/api/v1/pages?unrecognized=true',{status:400});
  await f.request('/api/v1/profiles/not-a-uuid',{status:400});
});

test('HTTP summary failure does not retry automatically or expose provider errors', async t => {
  let attempts=0;
  const f=await fixture(t,{runner:async()=>{attempts++;if(attempts===1)throw new Error('private-provider-key rejected');return '人工重试成功';}});
  const a=await f.enroll(),batch=await ingest(f,a);
  const body={batchId:batch.id,windowId:1,tabId:10,modelId:'mock'};
  const job=(await f.request('/api/v1/summary-jobs',{method:'POST',body,headers:{'Idempotency-Key':'failure'},status:202})).data;
  const failed=await eventually(async()=>(await f.request(`/api/v1/summary-jobs/${job.id}`)).data,value=>value.status==='failed');
  assert.equal(attempts,1);
  assert.doesNotMatch(JSON.stringify(failed),/private-provider-key/);
  assert.equal((await f.request(`/api/v1/batches/${batch.id}/windows/1/tabs/10`)).data.summary,undefined);
  const retry=(await f.request(`/api/v1/summary-jobs/${job.id}/retry`,{method:'POST',body:{},headers:{'Idempotency-Key':'failure-retry'},status:202})).data;
  assert.equal((await eventually(async()=>(await f.request(`/api/v1/summary-jobs/${retry.id}`)).data,value=>value.status==='succeeded')).summary,'人工重试成功');
  assert.equal(attempts,2);
});

test('HTTP token rotation revokes pending leases and prevents a stale agent from starting', async t=>{
  const f=await fixture(t),a=await f.enroll();
  const command=(await f.request('/api/v1/commands',{method:'POST',headers:{'Idempotency-Key':'before-rotation'},status:202,
    body:{profileId:a.id,type:'capture',payload:{close:true,readText:true}}})).data;
  const claimed=(await f.request(`/api/v1/profiles/${a.id}/commands/claim`,{token:a.token,method:'POST',body:{}})).data;
  const rotated=(await f.request(`/api/v1/profiles/${a.id}/token`,{method:'POST',body:{}})).data.token;
  await f.request(`/api/v1/commands/${command.id}/start`,{token:a.token,method:'POST',body:{leaseToken:claimed.leaseToken},status:401});
  assert.equal((await f.request(`/api/v1/commands/${command.id}`,{token:rotated})).data.status,'cancelled');
  await f.request(`/api/v1/commands/${command.id}/start`,{token:rotated,method:'POST',body:{leaseToken:claimed.leaseToken},status:409});
});

test('HTTP wake uses registered original profile only and acknowledges launch without claiming agent readiness', async t=>{
  const calls=[];
  let ok=true;
  const f=await fixture(t,{launcher:async selection=>{calls.push(selection);return {ok};}});
  const chrome=await f.enroll(),edge=await f.enroll('个人','Edge');
  const before=(await f.request(`/api/v1/profiles/${chrome.id}`)).data;
  const accepted=(await f.request(`/api/v1/profiles/${chrome.id}/wake`,{method:'POST',body:{},status:202})).data;
  assert.deepEqual(calls,[{browser:'Chrome',directory:'Profile 2'}]);
  assert.deepEqual(accepted,{requested:true,profileId:chrome.id,browser:'Chrome',directory:'Profile 2'});
  assert.equal(accepted.ready,undefined);
  assert.equal(accepted.connected,undefined);
  assert.equal((await f.request(`/api/v1/profiles/${chrome.id}`)).data.lastSeenAt,before.lastSeenAt,
    'requesting launch is not a heartbeat from the profile agent');
  await f.request(`/api/v1/profiles/${edge.id}/wake`,{method:'POST',body:{},status:202});
  assert.deepEqual(calls[1],{browser:'Edge',directory:'Default'});
  await f.request(`/api/v1/profiles/${chrome.id}/wake`,{token:chrome.token,method:'POST',body:{},status:403});
  for(const body of [{url:'https://injected.example/'},{browser:'Edge'},{directory:'Profile 99'},{args:['--remote-debugging-port=9222']}]) {
    await f.request(`/api/v1/profiles/${chrome.id}/wake`,{method:'POST',body,status:400});
  }
  assert.equal(calls.length,2,'rejected wake requests never invoke a launcher');
  await f.request(`/api/v1/profiles/${chrome.id}`,{method:'PATCH',body:{directory:''}});
  assert.equal((await f.request(`/api/v1/profiles/${chrome.id}/wake`,{method:'POST',body:{},status:409})).error.code,'PROFILE_DIRECTORY_REQUIRED');
  assert.equal(calls.length,2);
  ok=false;
  assert.equal((await f.request(`/api/v1/profiles/${edge.id}/wake`,{method:'POST',body:{},status:503})).error.code,'PROFILE_LAUNCH_FAILED');
  assert.deepEqual(calls[2],{browser:'Edge',directory:'Default'});
});

test('HTTP partial browser effects are unknown and repeat acknowledgements never replay a command', async t=>{
  const f=await fixture(t),a=await f.enroll(),batch=await ingest(f,a);
  const body={profileId:a.id,type:'restore',payload:{batchId:batch.id}};
  const headers={'Idempotency-Key':'partial-restore'};
  const cmd=(await f.request('/api/v1/commands',{method:'POST',body,headers,status:202})).data;
  const lease=(await f.request(`/api/v1/profiles/${a.id}/commands/claim`,{token:a.token,method:'POST',body:{}})).data;
  await f.request(`/api/v1/commands/${cmd.id}/start`,{token:a.token,method:'POST',body:{leaseToken:lease.leaseToken}});
  for(const invalid of [{uncertain:true},{uncertain:true,error:'',result:{}},{uncertain:'true',error:'partial'}]) {
    await f.request(`/api/v1/commands/${cmd.id}/complete`,{token:a.token,method:'POST',body:{leaseToken:lease.leaseToken,...invalid},status:400});
  }
  const outcome={leaseToken:lease.leaseToken,error:'Some windows may already have opened',uncertain:true};
  const finished=(await f.request(`/api/v1/commands/${cmd.id}/complete`,{token:a.token,method:'POST',body:outcome})).data;
  assert.equal(finished.status,'unknown');
  assert.equal(finished.uncertain,true);
  assert.deepEqual((await f.request(`/api/v1/commands/${cmd.id}/complete`,{token:a.token,method:'POST',body:outcome})).data,finished);
  assert.equal((await f.request('/api/v1/commands',{method:'POST',body,headers,status:202})).data.status,'unknown');
  assert.equal((await f.request(`/api/v1/profiles/${a.id}/commands/claim`,{token:a.token,method:'POST',body:{}})).data,null);
  await f.request(`/api/v1/commands/${cmd.id}/cancel`,{method:'POST',body:{},status:409});
});
