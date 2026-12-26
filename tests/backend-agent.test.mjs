import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const BATCH = '44444444-4444-4444-8444-444444444444';
const token = `tp_${A}.${'x'.repeat(43)}`;
const command = () => ({ id: ID, profileId: A, type: 'capture', status: 'leased', leaseToken: 'l'.repeat(43), payload: { close: true, readText: true } });
let sequence = 0;

async function harness() {
  const storage = {};
  const calls = [];
  const stubs = {
    browserName: () => 'Chrome',
    previewWindows: async ids => ids === undefined ? [] : (stubs.previewResult ?? { windows: [], removedWindowIds: [] }),
    initProfile: async () => ({ id: A, name: '工作' }),
    listWindows: async () => { calls.push('list'); return [{ id: 1, tabs: [] }]; },
    capture: async (windows, options) => {
      calls.push('capture');
      const batch = { id: BATCH, createdAt: 1, browser: 'Chrome', windows };
      await options.commit(batch);
      calls.push('close');
      return { batch, closed: 1, kept: 0, skipped: 0 };
    },
    restoreWindows: async () => { calls.push('restore'); return 1; },
    renameProfile: async name => ({id:A,name}),
    putBatch: async batch => { calls.push('local'); assert.equal(batch.profileId, A); return true; }
  };
  globalThis.__backendAgentTest = stubs;
  globalThis.chrome = { storage: { local: {
    get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, storage[key]])),
    set: async values => Object.assign(storage, structuredClone(values)),
    remove: async key => { delete storage[key]; }
  } } };
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push(path);
    let data;
    if (path.endsWith('/claim')) data = null;
    else if (path.endsWith('/start') || path.endsWith(`/commands/${ID}/heartbeat`)) data = { ...command(), status: 'started' };
    else if (path.endsWith('/complete')) data = { id: ID, profileId: A, status: body.error === undefined ? 'succeeded' : 'failed' };
    else if (path.endsWith('/batches')) data = { persisted: true, batch: body };
    else data = { id: A, browser: 'Chrome' };
    return { ok: true, status: 200, json: async () => ({ data }) };
  };
  const sourceUrl = new URL('../extension/backend-agent.js', import.meta.url);
  let source = await readFile(sourceUrl, 'utf8');
  source = source.replace("'./backend-client.js'", JSON.stringify(new URL('../extension/backend-client.js', import.meta.url).href))
    .replace("import { browserName, capture, listWindows, previewWindows, restoreWindows } from './capture.js';", 'const { browserName, capture, listWindows, previewWindows, restoreWindows } = globalThis.__backendAgentTest;')
    .replace("import { initProfile, putBatch } from './store.js';", 'const { initProfile, putBatch, renameProfile } = globalThis.__backendAgentTest;');
  const agent = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${sequence++}`);
  return { agent, storage, calls, stubs };
}

test('agent import is inert; configure validates current Profile before storing or networking', async () => {
  const { agent, storage, calls } = await harness();
  assert.deepEqual(calls, []);
  await assert.rejects(agent.configureAgent({ profileId: B, token: `tp_${B}.${'x'.repeat(43)}` }), /Profile/);
  await assert.rejects(agent.configureAgent({ profileId: A, token, baseUrl: 'https://remote.test' }));
  assert.equal(storage.backendAgent, undefined);
  assert.deepEqual(calls, []);
  const configured = await agent.configureAgent({ profileId: A, token });
  assert.deepEqual(configured, { enabled: true, profileId: A, baseUrl: 'http://127.0.0.1:43127' });
  assert.equal(storage.backendAgent.token, token);
  assert.equal(JSON.stringify(await agent.agentStatus()).includes(token), false);
  await agent.clearAgent();
  assert.equal(storage.backendAgent, undefined);
  assert.equal((await agent.agentStatus()).enabled, false);
});

test('poll without settings is disabled and foreign stored Profile never contacts backend', async () => {
  const { agent, storage, calls } = await harness();
  assert.equal((await agent.pollOnce()).status, 'disabled');
  storage.backendAgent = { profileId: B, token: `tp_${B}.${'x'.repeat(43)}`, baseUrl: 'http://127.0.0.1:43127' };
  assert.equal((await agent.pollOnce()).status, 'failed');
  assert.equal((await agent.agentStatus()).enabled, false);
  assert.deepEqual(calls, []);
  assert.equal(JSON.stringify(storage.backendAgentLastOutcome).includes(token), false);
});

test('window reporting checks enrollment and sends a preview without claiming a command', async () => {
  const { agent, calls, storage } = await harness();
  await agent.reportWindows();
  assert.deepEqual(calls, []);
  await agent.configureAgent({ profileId: A, token });
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.deepEqual(JSON.parse(options.body), { windows: [] });
    return original(url, options);
  };
  await agent.reportWindows();
  assert.deepEqual(calls, [`/api/v1/profiles/${A}/heartbeat`]);
  assert.equal(storage.backendAgentLastOutcome, undefined);
});

test('window events upload only changed previews and keep the local cache coherent', async () => {
  const { agent, calls, stubs } = await harness();
  await agent.configureAgent({ profileId: A, token });
  const sent = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    sent.push(JSON.parse(options.body));
    return original(url, options);
  };
  await agent.reportWindows();
  assert.deepEqual(sent[0], { windows: [] });
  stubs.previewResult = {
    windows: [{ id: 7, focused: true, minimized: false, total: 1, tabs: [] }],
    removedWindowIds: [8]
  };
  await agent.reportWindows({ windowIds: [7, 8], removedWindowIds: [9] });
  assert.deepEqual(sent[1], {
    windowChanges: [{ id: 7, focused: true, minimized: false, total: 1, tabs: [] }],
    removedWindowIds: [9, 8]
  });
  assert.equal(calls.length, 2);
});

test('single poll heartbeats then claims, saves safe idle status and never starts timers', async () => {
  const { agent, calls, storage } = await harness();
  await agent.configureAgent({ profileId: A, token });
  const result = await agent.pollOnce();
  assert.equal(result.status, 'idle');
  assert.deepEqual(calls, [`/api/v1/profiles/${A}/heartbeat`, `/api/v1/profiles/${A}/commands/claim`]);
  assert.equal(storage.backendAgentLastOutcome.status, 'idle');
});

test('agent command flow confirms server and local persistence before closing', async () => {
  const { agent, calls, storage } = await harness();
  await agent.configureAgent({ profileId: A, token });
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/claim')) { calls.push(new URL(url).pathname); return { ok: true, json: async () => ({ data: command() }) }; }
    return original(url, options);
  };
  const result = await agent.pollOnce();
  assert.equal(result.status, 'succeeded');
  assert.equal(result.commandId, ID);
  assert.deepEqual(calls, [`/api/v1/profiles/${A}/heartbeat`, `/api/v1/profiles/${A}/commands/claim`, `/api/v1/commands/${ID}/start`, 'list', 'capture', '/api/v1/batches', 'local', 'close', `/api/v1/commands/${ID}/complete`]);
  assert.equal(storage.backendAgentLastOutcome.result.closed, 1);
  assert.equal(JSON.stringify(storage.backendAgentLastOutcome).includes(token), false);
});

test('poll concurrency is guarded without Web Locks', async () => {
  const { agent, calls } = await harness();
  await agent.configureAgent({ profileId: A, token });
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const original = globalThis.fetch;
  globalThis.fetch = async (...args) => { await waiting; return original(...args); };
  const first = agent.pollOnce();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal((await agent.pollOnce()).status, 'busy');
  release();
  assert.equal((await first).status, 'idle');
  assert.equal(calls.length, 2);
});

test('Web Locks uses backend-agent exclusive name and skips overlapping work', async () => {
  const { agent, calls } = await harness();
  await agent.configureAgent({ profileId: A, token });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (name, options, run) => {
    assert.equal(name, 'backend-agent');
    assert.deepEqual(options, { ifAvailable: true });
    return run(null);
  } } });
  try { assert.equal((await agent.pollOnce()).status, 'busy'); assert.deepEqual(calls, []); }
  finally { delete navigator.locks; }
});

test('network diagnostics and arbitrary backend outcomes never store raw secrets', async () => {
  const { agent, storage } = await harness();
  await agent.configureAgent({ profileId: A, token });
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ error: { message: `Leaked ${token}` } }) });
  const result = await agent.pollOnce();
  assert.equal(result.status, 'failed');
  assert.equal(JSON.stringify(result).includes(token), false);
  storage.backendAgentLastOutcome = { at: 1, status: 'failed', error: token, token, result: { token, opened: 1 } };
  const status = await agent.agentStatus();
  assert.equal(JSON.stringify(status).includes(token), false);
  assert.deepEqual(status.lastOutcome.result, { opened: 1 });
});

test('heartbeat identity/browser mismatch stops before claiming any command', async () => {
  for (const data of [{ id: B, browser: 'Chrome' }, { id: A, browser: 'Edge' }, { id: A }, null]) {
    const { agent, calls } = await harness();
    await agent.configureAgent({ profileId: A, token });
    globalThis.fetch = async url => { calls.push(url); return { ok: true, json: async () => ({ data }) }; };
    assert.equal((await agent.pollOnce()).status, 'failed');
    assert.equal(calls.length, 1);
    assert.ok(calls[0].endsWith('/heartbeat'));
  }
});

test('enrollment uses stable local UUID and browser, stores only Profile credential', async () => {
  const { agent, storage } = await harness();
  const controllerToken = 'tc_' + 'a'.repeat(43);
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    const path=new URL(url).pathname;
    const data=path.endsWith('/heartbeat')?{id:A,browser:'Chrome'}
      :path.endsWith('/profiles')?{profile:{id:A,browser:'Chrome'},token}
      :{id:A,browser:'Chrome'};
    return { ok: true, json: async () => ({ data }) };
  };
  const result = await agent.enrollAgent({ controllerToken, name: ' 日常 ', directory: 'Profile 2' });
  assert.deepEqual(JSON.parse(requests[0].options.body), { id: A, browser: 'Chrome', name: '日常', directory: 'Profile 2' });
  assert.equal(requests[0].url, 'http://127.0.0.1:43127/api/v1/profiles');
  assert.equal(requests[0].options.headers.Authorization, `Bearer ${controllerToken}`);
  assert.equal(requests[0].options.redirect, 'error');
  assert.equal(requests[0].options.credentials, 'omit');
  assert.equal(requests.at(-2).url, `http://127.0.0.1:43127/api/v1/profiles/${A}/heartbeat`);
  assert.equal(requests.at(-1).options.method, 'PATCH');
  assert.equal(storage.backendAgent.token, token);
  assert.equal(JSON.stringify(storage).includes(controllerToken), false);
  assert.equal(JSON.stringify(result).includes(token), false);
  assert.equal(JSON.stringify(result).includes(controllerToken), false);
});

test('existing Profile never rotates token unless replacement explicitly requested', async () => {
  const { agent, storage } = await harness();
  const requests = [];
  globalThis.fetch = async url => {
    requests.push(url);
    const data = url.endsWith('/token') ? { profileId: A, token }
      : url.endsWith('/heartbeat') ? { id:A, browser:'Chrome' }
      : { profile: { id: A, browser: 'Chrome' } };
    return { ok: true, json: async () => ({ data }) };
  };
  const input = { controllerToken: 'tc_' + 'a'.repeat(43), name: '工作' };
  await assert.rejects(agent.enrollAgent(input), error => error.code === 'PROFILE_TOKEN_REPLACEMENT_REQUIRED');
  assert.equal(requests.length, 1);
  assert.equal(storage.backendAgent, undefined);
  await agent.enrollAgent({ ...input, replaceToken: true });
  assert.equal(requests.length, 5);
  assert.equal(requests[2], `http://127.0.0.1:43127/api/v1/profiles/${A}/token`);
  assert.equal(requests.at(-2), `http://127.0.0.1:43127/api/v1/profiles/${A}/heartbeat`);
  assert.equal(storage.backendAgent.token, token);
});

test('enrollment rejects wrong origin, metadata and registration response, redacts all failure details', async () => {
  const controllerToken = 'tc_' + 'a'.repeat(43);
  for (const mode of ['origin', 'metadata', 'profile', 'browser', 'token', 'server']) {
    const { agent, storage, calls } = await harness();
    globalThis.fetch = async url => {
      calls.push(url);
      if (mode === 'server') throw new Error(`Secret ${controllerToken}`);
      return { ok: true, json: async () => ({ data: { profile: { id: mode === 'profile' ? B : A, browser: mode === 'browser' ? 'Edge' : 'Chrome' }, token: mode === 'token' ? `tp_${B}.${'b'.repeat(43)}` : token } }) };
    };
    const input = { controllerToken, name: '工作', ...(mode === 'origin' ? { baseUrl: 'http://evil.test' } : {}), ...(mode === 'metadata' ? { directory: '../Profile 2' } : {}) };
    await assert.rejects(agent.enrollAgent(input), error => !error.message.includes(controllerToken) && !error.message.includes(token) && /登记未完成/.test(error.message));
    assert.equal(storage.backendAgent, undefined);
    if (['origin', 'metadata'].includes(mode)) assert.deepEqual(calls, []);
  }
});

test('existing Profile-token onboarding verifies local identity, updates metadata, and stores only its credential', async () => {
  const { agent, storage, calls } = await harness();
  const result = await agent.connectAgent({
    baseUrl:'http://127.0.0.1:43127', profileId:A, token, name:'  工作 Profile  ', directory:'Profile 2'
  });
  assert.deepEqual(calls, [
    `/api/v1/profiles/${A}/heartbeat`,
    `/api/v1/profiles/${A}`
  ]);
  assert.equal(result.profileId,A);
  assert.equal(result.name,'工作 Profile');
  assert.equal(storage.backendAgent.profileId,A);
  assert.equal(storage.backendAgent.token,token);
  assert.equal(JSON.stringify(result).includes(token),false);
});

test('one-use local pairing stores only the issued Profile credential and never sends the controller credential', async () => {
  const { agent, storage } = await harness();
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    const path = new URL(url).pathname;
    const data = path.endsWith('/pairings/redeem')
      ? { profile: { id: A, browser: 'Chrome', name: '本机 Chrome', directory: 'Profile 2' }, token }
      : path.endsWith('/heartbeat') ? { id: A, browser: 'Chrome' }
      : { id: A, browser: 'Chrome' };
    return { ok: true, status: path.endsWith('/pairings/redeem') ? 201 : 200, json: async () => ({ data }) };
  };
  const result = await agent.redeemPairing({ baseUrl: 'http://127.0.0.1:43127', ticket: 'q'.repeat(43) });
  assert.equal(requests[0].url, 'http://127.0.0.1:43127/api/v1/pairings/redeem');
  assert.equal(requests[0].options.headers.Authorization, undefined);
  assert.equal(JSON.parse(requests[0].options.body).ticket, 'q'.repeat(43));
  assert.equal(requests[1].url, `http://127.0.0.1:43127/api/v1/profiles/${A}/heartbeat`);
  assert.equal(storage.backendAgent.token, token);
  assert.equal(result.name, '本机 Chrome');
  assert.equal(JSON.stringify(result).includes(token), false);
});

test('existing Profile-token onboarding rejects a different UUID or browser before saving', async () => {
  for(const profile of [{id:B,browser:'Chrome'},{id:A,browser:'Edge'}]){
    const {agent,storage}=await harness();
    globalThis.fetch=async()=>({ok:true,status:200,json:async()=>({data:profile})});
    await assert.rejects(agent.connectAgent({profileId:A,token,name:'工作'}),/不匹配/);
    assert.equal(storage.backendAgent,undefined);
  }
});

test('reconnecting an enrolled extension reuses its live Profile token without rotating it', async () => {
  const {agent,storage,calls}=await harness();
  await agent.configureAgent({profileId:A,token});
  calls.length=0;
  const requests=[];
  globalThis.fetch=async(url,options)=>{
    requests.push({url,method:options.method,body:options.body});
    const path=new URL(url).pathname;
    const data=path.endsWith('/heartbeat')?{id:A,browser:'Chrome'}
      :path.endsWith('/token')?{profileId:A,token:`tp_${A}.${'y'.repeat(43)}`}
      :path.endsWith('/profiles')?{profile:{id:A,browser:'Chrome'}}
      :{id:A,browser:'Chrome'};
    return {ok:true,status:200,json:async()=>({data})};
  };
  await agent.enrollAgent({controllerToken:'tc_'+'a'.repeat(43),name:'工作改名'});
  assert.equal(requests.some(request=>request.url.endsWith('/token')),false);
  assert.equal(storage.backendAgent.token,token);
  assert.equal(storage.backendAgent.profileId,A);
});
