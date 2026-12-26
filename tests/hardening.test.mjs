import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../server/app.mjs';
import { newControllerToken, verifySessionProof, SESSION_LABEL } from '../server/auth.mjs';
import { auditDataDirectory, broadPrincipals, defaultDataDirectory, hardenDataDirectory, parseAcl } from '../server/hardening.mjs';

async function fixture(t, options = {}) {
  const controllerToken = newControllerToken();
  const app = createApplication({
    dbPath: ':memory:',
    controllerToken,
    models: [{ id: 'mock', provider: 'openai', model: 'mock-model', endpoint: 'http://127.0.0.1:11434/v1/chat/completions', apiKey: 'private-provider-key' }],
    runner: async () => '简洁摘要',
    ...options,
  });
  const origin = await app.listen(0);
  t.after(() => app.close());
  async function request(route, { token = controllerToken, method = 'GET', body, idempotencyKey, status = 200, headers = {} } = {}) {
    const response = await fetch(origin + route, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    assert.equal(response.status, status, `${method} ${route}: ${text}`);
    const parsed = text ? JSON.parse(text) : null;
    return { data: parsed?.data, error: parsed?.error, headers: response.headers };
  }
  async function enroll(name = '工作') {
    const { data } = await request('/api/v1/profiles', { method: 'POST', status: 201, body: { id: randomUUID(), name, browser: 'Chrome', directory: 'Default' } });
    return { ...data.profile, token: data.token };
  }
  async function archive(profile, url = 'https://example.com/secret') {
    const batch = {
      id: randomUUID(), profileId: profile.id, profileName: profile.name, browser: profile.browser,
      createdAt: Date.now(),
      windows: [{ id: 0, focused: true, tabs: [{ id: 7, url, title: 'ARTICLE', text: '可被摘要的中文正文' }] }],
    };
    await request('/api/v1/batches', { token: profile.token, method: 'POST', body: batch, status: 201 });
    return batch;
  }
  return { app, origin, request, enroll, archive, controllerToken };
}

test('health publishes a challenge that only the real controller token can prove', async t => {
  const f = await fixture(t);
  const { data } = await f.request('/health', { token: '', status: 200 });
  assert.equal(data.status, 'ok');
  assert.match(data.nonce, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(verifySessionProof(f.controllerToken, data.nonce, data.proof), true);
  assert.equal(verifySessionProof(newControllerToken(), data.nonce, data.proof), false, 'another token cannot reproduce the proof');
  assert.equal(verifySessionProof(f.controllerToken, data.nonce, data.proof.replace(/^./, 'A')), false, 'a tampered proof is rejected');
});

test('the OpenAPI document requires the controller credential', async t => {
  const f = await fixture(t);
  await f.request('/openapi.json', { token: '', status: 401 });
  const profile = await f.enroll();
  await f.request('/openapi.json', { token: profile.token, status: 403 });
  const response = await fetch(`${f.origin}/openapi.json`, { headers: { Authorization: `Bearer ${f.controllerToken}` } });
  assert.equal(response.status, 200);
  const schema = await response.json();
  assert.ok(schema.paths['/api/v1/session/verify'].post);
});

test('session verification answers only the controller and only for a well formed challenge', async t => {
  const f = await fixture(t);
  const profile = await f.enroll();
  await f.request('/api/v1/session/verify', { token: profile.token, method: 'POST', body: { challenge: 'c'.repeat(32) }, status: 403 });
  await f.request('/api/v1/session/verify', { method: 'POST', body: {}, status: 400 });
  await f.request('/api/v1/session/verify', { method: 'POST', body: { challenge: 'short' }, status: 400 });
  await f.request('/api/v1/session/verify', { method: 'POST', body: { challenge: 'c'.repeat(32), extra: 1 }, status: 400 });
  const challenge = 'challenge-'.padEnd(32, 'x');
  const { data } = await f.request('/api/v1/session/verify', { method: 'POST', body: { challenge } });
  assert.equal(data.verified, true);
  assert.equal(verifySessionProof(f.controllerToken, challenge, data.proof), true, 'the console can authenticate the endpoint before sending its token');
  assert.equal(verifySessionProof(newControllerToken(), challenge, data.proof), false);
});

test('per-credential budgets stop paid model calls and upload floods', async t => {
  const f = await fixture(t, { rateLimits: { general: 3, jobs: 2 } });
  const profile = await f.enroll();
  for (let index = 0; index < 3; index++) await f.request('/api/v1/profiles', { token: profile.token });
  const blocked = await f.request('/api/v1/profiles', { token: profile.token, status: 429 });
  assert.equal(blocked.error.code, 'RATE_LIMITED');
  assert.match(blocked.headers.get('retry-after'), /^\d+$/);
  assert.equal((blocked.headers.get('cache-control')), 'no-store');

  const job = await fixture(t, { rateLimits: { jobs: 2 } });
  const worker = await job.enroll('摘要');
  const batch = await job.archive(worker);
  const enqueue = index => job.request('/api/v1/summary-jobs', {
    token: worker.token, method: 'POST', idempotencyKey: `job-${index}`,
    body: { batchId: batch.id, windowId: 0, tabId: 7, modelId: 'mock' }, status: index < 2 ? 202 : 429,
  });
  await enqueue(0);
  await enqueue(1);
  const refused = await enqueue(2);
  assert.equal(refused.error.code, 'RATE_LIMITED');
});

test('a future archive timestamp cannot outrank real history', async t => {
  const f = await fixture(t);
  const profile = await f.enroll();
  const future = {
    id: randomUUID(), profileId: profile.id, profileName: profile.name, browser: profile.browser,
    createdAt: Date.now() + 365 * 86_400_000,
    windows: [{ id: 0, focused: true, tabs: [{ id: 1, url: 'https://forged.example/', title: 'FORGED' }] }],
  };
  const { data } = await f.request('/api/v1/batches', { token: profile.token, method: 'POST', body: future, status: 201 });
  assert.ok(data.batch.createdAt <= Date.now(), 'the server clamps the archive time to its own clock');
});

test('the archive refuses to grow past its configured size limit', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'taboom-capacity-'));
  const controllerToken = newControllerToken();
  const app = createApplication({ dbPath: join(directory, 'archive.sqlite'), controllerToken, maxDbBytes: 1 });
  const origin = await app.listen(0);
  t.after(async () => { await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const profile = await fetch(`${origin}/api/v1/profiles`, {
    method: 'POST', headers: { Authorization: `Bearer ${controllerToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: randomUUID(), name: '满', browser: 'Chrome', directory: 'Default' }),
  }).then(response => response.json());
  const response = await fetch(`${origin}/api/v1/batches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${profile.data.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: randomUUID(), profileId: profile.data.profile.id, profileName: '满', browser: 'Chrome', createdAt: Date.now(),
      windows: [{ id: 0, tabs: [{ id: 1, url: 'https://example.com/' }] }],
    }),
  });
  assert.equal(response.status, 507);
  assert.equal((await response.json()).error.code, 'STORAGE_LIMIT');
});

test('secure_delete is enabled and retention pruning is bounded by age', async t => {
  const f = await fixture(t);
  assert.equal(f.app.repository.db.prepare('PRAGMA secure_delete').get().secure_delete, 1);
  const profile = await f.enroll();
  const old = {
    id: randomUUID(), profileId: profile.id, profileName: profile.name, browser: profile.browser,
    createdAt: Date.now() - 40 * 86_400_000,
    windows: [{ id: 0, tabs: [{ id: 1, url: 'https://old.example/', title: 'OLD' }] }],
  };
  const recent = await f.archive(profile, 'https://recent.example/');
  await f.request('/api/v1/batches', { token: profile.token, method: 'POST', body: old, status: 201 });
  assert.equal(f.app.repository.pruneOlderThan(30), 1);
  assert.equal(f.app.repository.getBatch(old.id), null);
  assert.ok(f.app.repository.getBatch(recent.id));
  assert.throws(() => f.app.repository.pruneOlderThan(0), /positive integer/);
});

test('a corrupted command lease hash is rejected as a lease, not surfaced as server failure', async t => {
  const f = await fixture(t);
  const profile = await f.enroll();
  const { data } = await f.request('/api/v1/commands', {
    method: 'POST', idempotencyKey: 'lease-corruption',
    body: { profileId: profile.id, type: 'capture', payload: { close: false, readText: false } }, status: 202,
  });
  const claimed = await f.request(`/api/v1/profiles/${profile.id}/commands/claim`, { token: profile.token, method: 'POST', body: {} });
  assert.equal(claimed.data.id, data.id);
  f.app.commands.db.prepare('UPDATE commands SET lease_hash=? WHERE id=?').run('not-a-hash', data.id);
  const refused = await f.request(`/api/v1/commands/${data.id}/start`, {
    token: profile.token, method: 'POST', body: { leaseToken: 'l'.repeat(43) }, status: 403,
  });
  assert.equal(refused.error.code, 'COMMAND_403');
});

test('data directory auditing keeps sandbox principals and flags broad ones', () => {
  const output = [
    'C:\\data NT AUTHORITY\\Authenticated Users:(I)(OI)(CI)(RX)',
    '       NT AUTHORITY\\SYSTEM:(I)(OI)(CI)(F)',
    '       BUILTIN\\Administrators:(I)(OI)(CI)(F)',
    '       BUILTIN\\Users:(I)(OI)(CI)(F)',
    '       LAPTOP\\SandboxUsers:(I)(OI)(CI)(M)',
    '',
  ].join('\r\n');
  const aces = parseAcl(output, ['C:\\data']);
  assert.deepEqual(aces.map(ace => ace.principal), [
    'NT AUTHORITY\\Authenticated Users', 'NT AUTHORITY\\SYSTEM', 'BUILTIN\\Administrators',
    'BUILTIN\\Users', 'LAPTOP\\SandboxUsers',
  ]);
  assert.deepEqual(broadPrincipals(output, ['C:\\data']), ['NT AUTHORITY\\Authenticated Users', 'BUILTIN\\Users']);
  const audit = auditDataDirectory('C:\\data', { platform: 'win32', run: () => ({ status: 0, stdout: output }) });
  assert.equal(audit.ok, true);
  assert.deepEqual(audit.broad, ['NT AUTHORITY\\Authenticated Users', 'BUILTIN\\Users']);
  assert.deepEqual(auditDataDirectory('C:\\data', { platform: 'win32', run: () => ({ status: 0, stdout: 'C:\\data BUILTIN\\Users:(F)' }) }).broad, ['BUILTIN\\Users']);
  const privateAcl = 'C:\\data NT AUTHORITY\\SYSTEM:(F)\r\n       BUILTIN\\Administrators:(F)\r\n       DESKTOP\\me:(F)';
  assert.deepEqual(auditDataDirectory('C:\\data', { platform: 'win32', run: () => ({ status: 0, stdout: privateAcl }) }).broad, []);
});

test('default data directory prefers the per-user location unless a project directory exists', () => {
  const windows = { platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', USERNAME: 'me' } };
  assert.equal(defaultDataDirectory(windows), join('C:\\Users\\me\\AppData\\Local', 'TabOOM', 'data'));
  assert.equal(defaultDataDirectory({ ...windows, legacyExists: true }), '.tabloom-data');
  assert.equal(defaultDataDirectory({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\x', TABLOOM_DATA_DIR: 'D:\\archive' } }), 'D:\\archive');
  assert.match(defaultDataDirectory({ platform: 'linux', env: { HOME: '/home/me' } }), /tabloom$/);
});

test('ACL repair keeps every viable principal, drops broad groups and verifies itself', () => {
  const directory = mkdtempSync(join(tmpdir(), 'taboom-acl-'));
  writeFileSync(join(directory, 'controller.token'), 'tc_placeholder\n');
  const calls = [];
  const output = `${directory} BUILTIN\\Users:(I)(F)\r\n       NT AUTHORITY\\Authenticated Users:(I)(RX)\r\n       DESKTOP\\me:(I)(F)\r\n       LAPTOP\\SandboxUsers:(I)(OI)(CI)(M)`;
  const hardened = `${directory} DESKTOP\\me:(F)\r\n       LAPTOP\\SandboxUsers:(OI)(CI)(M)\r\n       NT AUTHORITY\\SYSTEM:(F)`;
  let directoryReads = 0;
  const run = (command, args) => {
    calls.push(args);
    if (args.length === 1) {
      if (args[0] === directory) {
        directoryReads++;
        return { status: 0, stdout: directoryReads === 1 ? output : hardened };
      }
      return { status: 0, stdout: hardened };
    }
    return { status: 0, stdout: '' };
  };
  const result = hardenDataDirectory(directory, { platform: 'win32', env: { USERNAME: 'me', USERDOMAIN: 'DESKTOP' }, run });
  assert.equal(result.ok, true);
  assert.deepEqual(result.removed, ['BUILTIN\\Users', 'NT AUTHORITY\\Authenticated Users']);
  const isolate = calls.find(args => args.includes('/inheritance:d'));
  assert.ok(isolate, 'inherited ACEs become explicit before anything is removed');
  const removals = calls.filter(args => args.includes('/remove:g')).map(args => args[args.indexOf('/remove:g') + 1]);
  assert.deepEqual([...new Set(removals)], ['BUILTIN\\Users', 'NT AUTHORITY\\Authenticated Users']);
  assert.ok(!calls.some(args => args.includes('/grant') || args.includes('/inheritance:r')), 'other principals are never rebuilt or dropped');
  rmSync(directory, { recursive: true, force: true });
});

test('a failed ACL rewrite is reported without touching the archive', () => {
  const run = () => ({ status: 1, stdout: '' });
  const result = hardenDataDirectory('C:\\data', { platform: 'win32', env: { USERNAME: 'me' }, run });
  assert.equal(result.ok, false);
  assert.equal(result.rolledBack, undefined);
});

test('the console never receives the controller token over an unauthenticated HTTP endpoint', () => {
  const vite = readFileSync(new URL('../web/vite.config.ts', import.meta.url), 'utf8');
  const devSession = readFileSync(new URL('../web/src/api/devSession.ts', import.meta.url), 'utf8');
  const discovery = readFileSync(new URL('../web/src/api/discovery.ts', import.meta.url), 'utf8');
  assert.ok(!vite.includes("'/__taboom/dev-session'"), 'no route serves the token');
  assert.ok(!/readFileSync\(tokenFile/.test(vite), 'the dev server no longer reads a token per request');
  assert.match(vite, /apply:\s*'serve'/);
  assert.match(vite, /transformIndexHtml/);
  assert.match(vite, /taboom-dev-key/, 'the dev document needs a boot-time secret before it receives the token');
  assert.match(vite, /timingSafeEqual/);
  assert.ok(!devSession.includes('fetch('), 'the console does not fetch a token');
  assert.match(devSession, /__TABOOM_DEV_TOKEN__/);
  assert.ok(discovery.includes(`'${SESSION_LABEL}'`), 'the console and the server derive the same challenge proof');
  assert.match(discovery, /crypto\.subtle\.sign/);
  assert.match(discovery, /trustedBackendBaseUrl/);
});
