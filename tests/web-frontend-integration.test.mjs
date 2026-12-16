import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../server/app.mjs';
import { newControllerToken } from '../server/auth.mjs';

const WEB_ORIGIN = 'http://localhost:5173';
const EVIL_ORIGIN = 'http://evil.local:5173';

async function createWebFixture(t, options = {}) {
  const tempDir = mkdtempSync(join(tmpdir(), 'taboom-web-int-'));
  const dbPath = join(tempDir, 'archive.sqlite');
  const controllerToken = newControllerToken();
  const launcherCalls = [];
  const runnerCalls = [];

  const app = createApplication({
    dbPath,
    controllerToken,
    uiOrigins: [WEB_ORIGIN],
    models: options.models ?? [
      {
        id: 'local-qwen',
        provider: 'ollama',
        model: 'qwen2.5:7b',
        endpoint: 'http://127.0.0.1:11434/api/chat',
        apiKey: '',
      },
      {
        id: 'cloud-gpt',
        provider: 'openai',
        model: 'gpt-4o-mini',
        endpoint: 'https://api.openai.com/v1/chat/completions',
        apiKey: 'sk-secret-provider-key',
      },
    ],
    runner:
      options.runner ??
      (async (text, settings) => {
        runnerCalls.push({ text, model: settings.model, provider: settings.provider });
        return '前端集成测试生成的中文摘要';
      }),
    launcher:
      options.launcher ??
      (async selection => {
        launcherCalls.push(selection);
        return { ok: true };
      }),
  });

  const baseUrl = await app.listen(0);
  t.after(async () => {
    try {
      await app.close();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  async function api(
    path,
    {
      method = 'GET',
      token = controllerToken,
      body,
      idempotencyKey,
      origin = WEB_ORIGIN,
      expectedStatus = 200,
    } = {}
  ) {
    const headers = {};
    if (origin !== null) headers.Origin = origin;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (method === 'POST' || method === 'PATCH') {
      headers['Content-Type'] = 'application/json';
    }
    if (idempotencyKey !== undefined) {
      headers['Idempotency-Key'] = idempotencyKey;
    }

    const serializedBody =
      method === 'POST' || method === 'PATCH'
        ? JSON.stringify(body === undefined ? {} : body)
        : undefined;

    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: serializedBody,
      credentials: 'omit',
      redirect: 'error',
    });

    const rawText = await response.text();
    assert.equal(response.status, expectedStatus, `${method} ${path} -> ${response.status}: ${rawText}`);

    const parsed = rawText ? JSON.parse(rawText) : null;
    if (parsed) {
      assert.equal(typeof parsed.requestId, 'string');
      assert.equal(response.headers.get('x-request-id'), parsed.requestId);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    }
    if (origin === WEB_ORIGIN) {
      assert.equal(response.headers.get('access-control-allow-origin'), WEB_ORIGIN);
      assert.equal(response.headers.get('access-control-expose-headers'), 'X-Request-Id');
      assert.match(response.headers.get('vary') || '', /Origin/i);
    }

    return {
      status: response.status,
      headers: response.headers,
      data: parsed?.data,
      error: parsed?.error,
      requestId: parsed?.requestId,
    };
  }

  async function registerProfile({
    id = randomUUID(),
    name = '研发主力',
    browser = 'Chrome',
    directory = 'Profile 2',
  } = {}) {
    const res = await api('/api/v1/profiles', {
      method: 'POST',
      body: { id, name, browser, directory },
      expectedStatus: 201,
    });
    return { ...res.data.profile, token: res.data.token };
  }

  return {
    app,
    baseUrl,
    controllerToken,
    launcherCalls,
    runnerCalls,
    api,
    registerProfile,
  };
}

async function eventually(read, predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await read();
    if (predicate(lastValue)) return lastValue;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  assert.fail(`Condition not met within ${timeoutMs}ms. Last value: ${JSON.stringify(lastValue)}`);
}

test('CORS preflight allows web frontend origin and headers while rejecting disallowed origins', async t => {
  const f = await createWebFixture(t);

  const preflight = await fetch(`${f.baseUrl}/api/v1/commands`, {
    method: 'OPTIONS',
    headers: {
      Origin: WEB_ORIGIN,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Authorization, Content-Type, Idempotency-Key',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), WEB_ORIGIN);
  assert.equal(preflight.headers.get('access-control-expose-headers'), 'X-Request-Id');
  assert.match(preflight.headers.get('vary') || '', /Origin/i);

  const allowHeaders = (preflight.headers.get('access-control-allow-headers') || '')
    .split(',')
    .map(h => h.trim().toLowerCase());
  assert.ok(allowHeaders.includes('authorization'));
  assert.ok(allowHeaders.includes('content-type'));
  assert.ok(allowHeaders.includes('idempotency-key'));

  const allowMethods = (preflight.headers.get('access-control-allow-methods') || '')
    .split(',')
    .map(m => m.trim().toUpperCase());
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS']) {
    assert.ok(allowMethods.includes(method), `Expected ${method} in Access-Control-Allow-Methods`);
  }

  const rejectedPreflight = await fetch(`${f.baseUrl}/api/v1/profiles`, {
    method: 'OPTIONS',
    headers: { Origin: EVIL_ORIGIN },
  });
  assert.equal(rejectedPreflight.status, 403);
  const rejectedPreflightJson = await rejectedPreflight.json();
  assert.equal(rejectedPreflightJson.error.code, 'ORIGIN_REJECTED');

  const rejectedGet = await f.api('/api/v1/profiles', {
    origin: EVIL_ORIGIN,
    expectedStatus: 403,
  });
  assert.equal(rejectedGet.error.code, 'ORIGIN_REJECTED');
});

test('Health, capabilities, and full Profile lifecycle match HttpTabOomClient contract', async t => {
  const f = await createWebFixture(t);

  const health = await f.api('/health', { token: '' });
  assert.equal(health.data.status, 'ok');
  assert.equal(typeof health.data.version, 'string');

  const unauthCaps = await f.api('/api/v1/capabilities', { token: '', expectedStatus: 401 });
  assert.equal(unauthCaps.error.code, 'UNAUTHORIZED');

  const caps = await f.api('/api/v1/capabilities');
  assert.equal(caps.data.apiVersion, 'v1');
  assert.equal(caps.data.restore.originalProfileOnly, true);
  assert.equal(caps.data.restore.automaticRetryAfterStart, false);
  assert.equal(caps.data.summaries.automaticPaidRetry, false);
  assert.equal(caps.data.storage.local, true);
  assert.equal(caps.data.storage.engine, 'SQLite');
  assert.equal(caps.data.storage.textLoadedOnDemand, true);

  const profileId = randomUUID();
  const created = await f.api('/api/v1/profiles', {
    method: 'POST',
    body: { id: profileId, name: '架构设计', browser: 'Chrome', directory: 'Profile 2' },
    expectedStatus: 201,
  });
  assert.equal(created.data.profile.id, profileId);
  assert.equal(created.data.profile.name, '架构设计');
  assert.equal(created.data.profile.browser, 'Chrome');
  assert.equal(created.data.profile.directory, 'Profile 2');
  assert.match(created.data.token, /^tp_/);
  const initialToken = created.data.token;

  const list = await f.api('/api/v1/profiles');
  assert.equal(list.data.length, 1);
  assert.equal(list.data[0].id, profileId);
  assert.doesNotMatch(JSON.stringify(list.data), /tp_|authHash|tokenHash/);

  const updated = await f.api(`/api/v1/profiles/${encodeURIComponent(profileId)}`, {
    method: 'PATCH',
    body: { name: '研发主账号', directory: 'Profile 5' },
  });
  assert.equal(updated.data.name, '研发主账号');
  assert.equal(updated.data.directory, 'Profile 5');

  const rotated = await f.api(`/api/v1/profiles/${encodeURIComponent(profileId)}/token`, {
    method: 'POST',
    body: {},
  });
  assert.equal(rotated.data.profileId, profileId);
  assert.match(rotated.data.token, /^tp_/);
  assert.notEqual(rotated.data.token, initialToken);

  await f.api('/api/v1/profiles', { token: initialToken, expectedStatus: 401 });
  const scopedProfile = await f.api('/api/v1/profiles', { token: rotated.data.token });
  assert.equal(scopedProfile.data.length, 1);
  assert.equal(scopedProfile.data[0].id, profileId);

  const wake = await f.api(`/api/v1/profiles/${encodeURIComponent(profileId)}/wake`, {
    method: 'POST',
    body: {},
    expectedStatus: 202,
  });
  assert.deepEqual(wake.data, {
    requested: true,
    profileId,
    browser: 'Chrome',
    directory: 'Profile 5',
  });
  assert.deepEqual(f.launcherCalls, [{ browser: 'Chrome', directory: 'Profile 5' }]);
});

test('Batches, on-demand text, local excerpt, Chinese page search, stats, sites and batch deletion', async t => {
  const f = await createWebFixture(t);
  const chrome = await f.registerProfile({ name: '工作 Chrome', browser: 'Chrome', directory: 'Profile 1' });
  const edge = await f.registerProfile({ name: '个人 Edge', browser: 'Edge', directory: 'Default' });

  const longChineseText =
    '标签内存治理需要把浏览状态与正文检索分层处理。SQLite 事务写入成功后才返回持久化确认，避免浏览器崩溃造成数据丢失。正文按需加载可以大幅降低控制台列表传输体积。';

  const batch1 = {
    id: randomUUID(),
    profileId: chrome.id,
    browser: chrome.browser,
    createdAt: 1_700_000_001_000,
    windows: [
      {
        id: 1,
        focused: true,
        tabs: [
          {
            id: 101,
            url: 'https://docs.example.cn/taboom/memory-guide',
            title: '多标签内存治理指南',
            index: 0,
            pinned: true,
            active: true,
            text: longChineseText,
            contentStatus: 'saved',
            truncated: false,
          },
          {
            id: 102,
            url: 'https://blog.example.org/sqlite-fts',
            title: 'SQLite 本地检索实践',
            index: 1,
            pinned: false,
            active: false,
            text: '全文索引与游标分页保证归档列表稳定翻页。',
            contentStatus: 'saved',
            truncated: false,
          },
        ],
      },
    ],
  };

  const batch2 = {
    id: randomUUID(),
    profileId: edge.id,
    browser: edge.browser,
    createdAt: 1_700_000_002_000,
    windows: [
      {
        id: 2,
        focused: true,
        tabs: [
          {
            id: 201,
            url: 'https://docs.example.cn/taboom/memory-guide',
            title: '多标签内存治理指南',
            index: 0,
            pinned: false,
            active: true,
            text: 'Edge 个人账号再次访问了同一篇内存治理文档。',
            contentStatus: 'saved',
            truncated: false,
          },
          {
            id: 202,
            url: 'https://news.example.net/browser-release',
            title: '浏览器版本更新日志',
            index: 1,
            pinned: false,
            active: false,
            text: '最新内核改进了后台标签休眠策略。',
            contentStatus: 'saved',
            truncated: false,
          },
        ],
      },
    ],
  };

  const ingested1 = await f.api('/api/v1/batches', {
    token: chrome.token,
    method: 'POST',
    body: batch1,
    expectedStatus: 201,
  });
  assert.equal(ingested1.data.persisted, true);
  assert.equal(ingested1.data.batch.id, batch1.id);

  const ingested2 = await f.api('/api/v1/batches', {
    token: edge.token,
    method: 'POST',
    body: batch2,
    expectedStatus: 201,
  });
  assert.equal(ingested2.data.persisted, true);

  // List batches with pagination
  const listedPage1 = await f.api('/api/v1/batches?limit=1');
  assert.equal(listedPage1.data.items.length, 1);
  assert.equal(listedPage1.data.items[0].id, batch2.id);
  assert.ok(listedPage1.data.nextCursor);

  const listedPage2 = await f.api(
    `/api/v1/batches?limit=1&cursor=${encodeURIComponent(listedPage1.data.nextCursor)}`
  );
  assert.equal(listedPage2.data.items.length, 1);
  assert.equal(listedPage2.data.items[0].id, batch1.id);
  assert.equal(listedPage2.data.nextCursor, null);

  // Get batch excludes text by default, includes text only when includeText=true
  const withoutText = await f.api(`/api/v1/batches/${encodeURIComponent(batch1.id)}`);
  assert.equal(withoutText.data.windows[0].tabs[0].hasText, true);
  assert.equal(withoutText.data.windows[0].tabs[0].text, undefined);

  const withText = await f.api(`/api/v1/batches/${encodeURIComponent(batch1.id)}?includeText=true`);
  assert.equal(withText.data.windows[0].tabs[0].text, longChineseText);

  // Single tab text on demand and local extractive excerpt
  const tabWithText = await f.api(
    `/api/v1/batches/${encodeURIComponent(batch1.id)}/windows/1/tabs/101?includeText=true`
  );
  assert.equal(tabWithText.data.text, longChineseText);

  const excerpt = await f.api(
    `/api/v1/batches/${encodeURIComponent(batch1.id)}/windows/1/tabs/101/excerpt`
  );
  assert.equal(excerpt.data.kind, 'extractive');
  assert.equal(excerpt.data.hasText, true);
  assert.equal(excerpt.data.truncated, false);
  assert.ok(typeof excerpt.data.text === 'string' && excerpt.data.text.length > 0);
  assert.match(excerpt.data.text, /内存治理|持久化确认/);

  // Deduplicated pages: Chinese full-text query
  const searchChinese = await f.api(
    `/api/v1/pages?query=${encodeURIComponent('持久化确认 内存治理')}`
  );
  assert.equal(searchChinese.data.items.length, 1);
  assert.equal(searchChinese.data.items[0].url, 'https://docs.example.cn/taboom/memory-guide');
  assert.equal(searchChinese.data.items[0].occurrences.length, 2);
  assert.equal(searchChinese.data.items[0].batches, 2);
  assert.doesNotMatch(JSON.stringify(searchChinese.data), /大幅降低控制台列表传输体积/);

  // Deduplicated pages: site filter
  const bySite = await f.api(`/api/v1/pages?site=${encodeURIComponent('blog.example.org')}`);
  assert.equal(bySite.data.items.length, 1);
  assert.equal(bySite.data.items[0].site, 'blog.example.org');

  // Deduplicated pages: cursor pagination walks all 3 unique pages without duplication
  const collectedKeys = [];
  let cursor = null;
  do {
    const qs = cursor
      ? `/api/v1/pages?limit=1&cursor=${encodeURIComponent(cursor)}`
      : '/api/v1/pages?limit=1';
    const page = await f.api(qs);
    assert.equal(page.data.items.length, 1);
    collectedKeys.push(page.data.items[0].key);
    cursor = page.data.nextCursor;
  } while (cursor);
  assert.equal(collectedKeys.length, 3);
  assert.equal(new Set(collectedKeys).size, 3);

  // Stats & sites
  const stats = await f.api('/api/v1/stats');
  assert.equal(stats.data.counts.profiles, 2);
  assert.equal(stats.data.counts.batches, 2);
  assert.equal(stats.data.counts.tabs, 4);
  assert.equal(stats.data.counts.pages, 3);
  assert.equal(stats.data.counts.sites, 3);

  const sites = await f.api('/api/v1/sites?limit=2');
  assert.equal(sites.data.total, 3);
  assert.equal(sites.data.items.length, 2);
  assert.equal(sites.data.items[0].site, 'docs.example.cn');
  assert.equal(sites.data.items[0].tabs, 2);

  // Delete batch
  const deleted = await f.api(`/api/v1/batches/${encodeURIComponent(batch2.id)}`, {
    method: 'DELETE',
  });
  assert.deepEqual(deleted.data, { deleted: true, id: batch2.id });

  const afterDelete = await f.api(`/api/v1/batches/${encodeURIComponent(batch2.id)}`, {
    expectedStatus: 404,
  });
  assert.equal(afterDelete.error.code, 'BATCH_NOT_FOUND');
});

test('Commands enforce original-profile restore, idempotency, listing and cancellation', async t => {
  const f = await createWebFixture(t);
  const chrome = await f.registerProfile({ name: '主工作区', browser: 'Chrome', directory: 'Profile 2' });
  const edge = await f.registerProfile({ name: '副工作区', browser: 'Edge', directory: 'Default' });

  const batch = {
    id: randomUUID(),
    profileId: chrome.id,
    browser: chrome.browser,
    createdAt: Date.now(),
    windows: [
      {
        id: 10,
        focused: true,
        tabs: [
          {
            id: 501,
            url: 'https://example.com/architecture',
            title: '系统架构',
            index: 0,
            pinned: false,
            active: true,
            text: '原 Profile 恢复约束测试正文。',
            contentStatus: 'saved',
            truncated: false,
          },
        ],
      },
    ],
  };

  await f.api('/api/v1/batches', {
    token: chrome.token,
    method: 'POST',
    body: batch,
    expectedStatus: 201,
  });

  // Enqueue capture command with Idempotency-Key
  const captureKey = 'web-cmd-capture-001';
  const captureCmd = await f.api('/api/v1/commands', {
    method: 'POST',
    idempotencyKey: captureKey,
    body: {
      profileId: chrome.id,
      type: 'capture',
      payload: { close: false, readText: true },
    },
    expectedStatus: 202,
  });
  assert.equal(captureCmd.data.type, 'capture');
  assert.equal(captureCmd.data.status, 'queued');

  // Re-submitting with identical Idempotency-Key returns same command idempotently
  const captureReplay = await f.api('/api/v1/commands', {
    method: 'POST',
    idempotencyKey: captureKey,
    body: {
      profileId: chrome.id,
      type: 'capture',
      payload: { close: false, readText: true },
    },
    expectedStatus: 202,
  });
  assert.equal(captureReplay.data.id, captureCmd.data.id);

  // Cross-profile restore must be rejected
  const crossProfileRestore = await f.api('/api/v1/commands', {
    method: 'POST',
    idempotencyKey: 'web-cmd-restore-bad',
    body: {
      profileId: edge.id,
      type: 'restore',
      payload: { batchId: batch.id, windowId: 10, tabId: 501 },
    },
    expectedStatus: 409,
  });
  assert.equal(crossProfileRestore.error.code, 'RESTORE_PROFILE_MISMATCH');

  // Original-profile restore succeeds
  const restoreCmd = await f.api('/api/v1/commands', {
    method: 'POST',
    idempotencyKey: 'web-cmd-restore-ok',
    body: {
      profileId: chrome.id,
      type: 'restore',
      payload: { batchId: batch.id, windowId: 10, tabId: 501 },
    },
    expectedStatus: 202,
  });
  assert.equal(restoreCmd.data.type, 'restore');
  assert.equal(restoreCmd.data.profileId, chrome.id);
  assert.equal(restoreCmd.data.status, 'queued');

  // List commands filtered by profileId
  const listed = await f.api(`/api/v1/commands?profileId=${encodeURIComponent(chrome.id)}&limit=10`);
  assert.equal(listed.data.length, 2);
  const ids = listed.data.map(item => item.id);
  assert.ok(ids.includes(captureCmd.data.id));
  assert.ok(ids.includes(restoreCmd.data.id));

  // Cancel queued command
  const cancelled = await f.api(`/api/v1/commands/${encodeURIComponent(restoreCmd.data.id)}/cancel`, {
    method: 'POST',
    body: {},
  });
  assert.equal(cancelled.data.status, 'cancelled');
});

test('Models and summary jobs support listing, idempotent enqueue, cancel and explicit retry', async t => {
  let attempts = 0;
  const f = await createWebFixture(t, {
    runner: async (text, settings, { signal }) => {
      attempts += 1;
      if (attempts === 1) {
        return new Promise((_resolve, reject) => {
          const onAbort = () => reject(new DOMException('Cancelled by controller', 'AbortError'));
          if (signal.aborted) onAbort();
          else signal.addEventListener('abort', onAbort, { once: true });
        });
      }
      return `模型 ${settings.model} 摘要：${text.slice(0, 12)}`;
    },
  });

  const chrome = await f.registerProfile({ name: '摘要测试', browser: 'Chrome', directory: 'Profile 3' });
  const batch = {
    id: randomUUID(),
    profileId: chrome.id,
    browser: chrome.browser,
    createdAt: Date.now(),
    windows: [
      {
        id: 1,
        focused: true,
        tabs: [
          {
            id: 77,
            url: 'https://example.com/ai-summary',
            title: 'AI 摘要队列设计',
            index: 0,
            pinned: false,
            active: true,
            text: '持久化摘要队列支持取消和显式重试，绝不自动重复扣费。',
            contentStatus: 'saved',
            truncated: false,
          },
        ],
      },
    ],
  };

  await f.api('/api/v1/batches', {
    token: chrome.token,
    method: 'POST',
    body: batch,
    expectedStatus: 201,
  });

  // List models without leaking credentials
  const models = await f.api('/api/v1/models');
  assert.equal(models.data.length, 2);
  assert.equal(models.data[0].id, 'local-qwen');
  assert.equal(models.data[0].credentialConfigured, false);
  assert.equal(models.data[1].id, 'cloud-gpt');
  assert.equal(models.data[1].credentialConfigured, true);
  assert.doesNotMatch(JSON.stringify(models.data), /sk-secret-provider-key/);

  // Enqueue summary job with Idempotency-Key
  const firstJob = await f.api('/api/v1/summary-jobs', {
    method: 'POST',
    idempotencyKey: 'web-summary-job-1',
    body: { batchId: batch.id, windowId: 1, tabId: 77, modelId: 'local-qwen' },
    expectedStatus: 202,
  });
  assert.ok(['queued', 'running'].includes(firstJob.data.status));

  // Wait until running
  await eventually(
    async () => (await f.api(`/api/v1/summary-jobs/${encodeURIComponent(firstJob.data.id)}`)).data,
    job => job.status === 'running'
  );

  // List summary jobs
  const jobsBeforeCancel = await f.api(`/api/v1/summary-jobs?profileId=${encodeURIComponent(chrome.id)}&limit=10`);
  assert.equal(jobsBeforeCancel.data.length, 1);
  assert.equal(jobsBeforeCancel.data[0].id, firstJob.data.id);

  // Cancel running summary job
  const cancelled = await f.api(`/api/v1/summary-jobs/${encodeURIComponent(firstJob.data.id)}/cancel`, {
    method: 'POST',
    body: {},
  });
  assert.equal(cancelled.data.status, 'cancelled');

  // Retry without Idempotency-Key fails with 400
  const missingKey = await f.api(`/api/v1/summary-jobs/${encodeURIComponent(firstJob.data.id)}/retry`, {
    method: 'POST',
    body: {},
    expectedStatus: 400,
  });
  assert.equal(missingKey.error.code, 'IDEMPOTENCY_KEY_REQUIRED');

  // Retry with fresh Idempotency-Key creates a new job and persists summary on completion
  const retried = await f.api(`/api/v1/summary-jobs/${encodeURIComponent(firstJob.data.id)}/retry`, {
    method: 'POST',
    idempotencyKey: 'web-summary-job-retry-1',
    body: {},
    expectedStatus: 202,
  });
  assert.notEqual(retried.data.id, firstJob.data.id);
  assert.equal(retried.data.retryOf, firstJob.data.id);

  const succeeded = await eventually(
    async () => (await f.api(`/api/v1/summary-jobs/${encodeURIComponent(retried.data.id)}`)).data,
    job => job.status === 'succeeded'
  );
  assert.match(succeeded.summary, /qwen2\.5:7b/);
  assert.equal(attempts, 2);

  // Verify summary was saved back to the archived tab
  const tab = await f.api(`/api/v1/batches/${encodeURIComponent(batch.id)}/windows/1/tabs/77`);
  assert.equal(tab.data.summary, succeeded.summary);
});
