import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SummaryJobs } from '../server/jobs.mjs';
import { Repository } from '../server/repository.mjs';
import { randomUUID } from 'node:crypto';

const models = new Map([['local', { id: 'local', provider: 'ollama', endpoint: 'http://localhost:11434/api/chat', model: 'test-model', apiKey: 'secret-key-never-persist' }]]);
const request = { profileId: 'work', batchId: 'batch', windowId: 1, tabId: 2, modelId: 'local' };
const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(check) {
  for (let i = 0; i < 100; i++) { if (check()) return; await tick(); }
  assert(check(), 'expected asynchronous queue state');
}
function setup(filename = ':memory:') {
  const db = new DatabaseSync(filename);
  db.exec(`CREATE TABLE IF NOT EXISTS test_sources (id INTEGER PRIMARY KEY, body TEXT, summary TEXT);
    INSERT OR IGNORE INTO test_sources (id, body) VALUES (2, '完整的网页正文，支持持久队列和摘要取消。');`);
  const repository = {
    getBatch: id => id === 'batch' && db.prepare('SELECT id FROM test_sources LIMIT 1').get() ? { id, profileId: 'work' } : null,
    getTab: (batchId, winId, tabId, options) => {
      assert.equal(options.includeText, true);
      return batchId === 'batch' && winId === 1 ? db.prepare('SELECT id, body AS text, summary FROM test_sources WHERE id=?').get(tabId) || null : null;
    },
    saveSummary: (batchId, winId, tabId, summary) => Boolean(db.prepare('UPDATE test_sources SET summary=? WHERE id=?').run(summary, tabId).changes)
  };
  return { db, repository };
}

test('queued jobs survive restart, running jobs fail without implicit retry, and explicit retry deduplicates', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tabloom-jobs-'));
  const filename = path.join(dir, 'jobs.sqlite');
  let first;
  try {
    first = setup(filename);
    const queue = new SummaryJobs({ ...first, models });
    const interrupted = queue.enqueue({ ...request, idempotencyKey: 'interrupted' });
    const pending = queue.enqueue({ ...request, idempotencyKey: 'pending' });
    first.db.prepare("UPDATE summary_jobs SET status='running' WHERE id=?").run(interrupted.id);
    first.db.close(); first = null;
    const second = setup(filename);
    let calls = 0;
    const restarted = new SummaryJobs({ ...second, models, runner: async () => { calls++; return '恢复后的摘要'; } });
    restarted.start();
    await until(() => restarted.get(pending.id).status === 'succeeded');
    assert.equal(restarted.get(interrupted.id).status, 'failed');
    assert.match(restarted.get(interrupted.id).error, /重启/);
    assert.equal(calls, 1);
    const retry = restarted.retry(interrupted.id, { idempotencyKey: 'retry-once' });
    assert.equal(restarted.retry(interrupted.id, { idempotencyKey: 'retry-once' }).id, retry.id);
    assert.equal(retry.retryOf, interrupted.id);
    await until(() => restarted.get(retry.id).status === 'succeeded');
    assert.equal(calls, 2);
    restarted.stop(); second.db.close();
  } finally {
    first?.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cancel wins against a late provider result, never writes the summary and is idempotent', async () => {
  const state = setup();
  let finish, receivedSignal;
  const queue = new SummaryJobs({ ...state, models, runner: (text, settings, options) => {
    receivedSignal = options.signal;
    return new Promise(resolve => { finish = resolve; });
  } });
  queue.start();
  const job = queue.enqueue(request);
  await until(() => Boolean(finish));
  assert.equal(queue.get(job.id).status, 'running');
  assert.equal(queue.cancel(job.id).status, 'cancelled');
  assert(receivedSignal.aborted);
  assert.equal(queue.cancel(job.id).status, 'cancelled');
  finish('晚到的模型输出'); await tick();
  assert.equal(queue.get(job.id).status, 'cancelled');
  assert.equal(state.db.prepare('SELECT summary FROM test_sources').get().summary, null);
  queue.stop(); state.db.close();
});

test('concurrency is bounded and requests with the same idempotency key do not spend twice', async () => {
  const state = setup();
  let running = 0, highest = 0, calls = 0;
  const waiting = [];
  const queue = new SummaryJobs({ ...state, models, concurrency: 2, runner: () => {
    calls++; running++; highest = Math.max(highest, running);
    return new Promise(resolve => waiting.push(() => { running--; resolve('摘要'); }));
  } });
  queue.start();
  const first = queue.enqueue({ ...request, idempotencyKey: 'one' });
  assert.equal(queue.enqueue({ ...request, idempotencyKey: 'one' }).id, first.id);
  assert.throws(() => queue.enqueue({ ...request, tabId: 5, idempotencyKey: 'one' }), failure => failure.status === 409);
  const second = queue.enqueue(request), third = queue.enqueue(request);
  await until(() => waiting.length === 2);
  assert.equal(queue.get(third.id).status, 'queued');
  assert.throws(() => queue.retry(first.id), failure => failure.status === 409);
  waiting.shift()();
  await until(() => calls === 3);
  while (waiting.length) waiting.shift()();
  await until(() => queue.get(third.id).status === 'succeeded');
  assert.equal(queue.get(second.id).status, 'succeeded');
  assert.equal(highest, 2);
  queue.stop(); state.db.close();
});

test('ownership, body availability and model validation prevent invalid queued work', () => {
  const state = setup();
  const queue = new SummaryJobs({ ...state, models });
  assert.throws(() => queue.enqueue({ ...request, profileId: 'personal' }), failure => failure.status === 404);
  assert.throws(() => queue.enqueue({ ...request, tabId: 999 }), failure => failure.status === 404);
  assert.throws(() => queue.enqueue({ ...request, modelId: 'unknown' }), /尚未配置/);
  assert.throws(() => queue.enqueue({ ...request, windowId: -1 }), /窗口 ID/);
  state.db.prepare("UPDATE test_sources SET body=' '").run();
  assert.throws(() => queue.enqueue(request), /正文/);
  assert.equal(queue.list().length, 0);
  state.db.close();
});

test('credentials, endpoints and provider exception details do not enter persistent or public jobs', async () => {
  const state = setup();
  state.db.prepare('UPDATE test_sources SET body=?').run('文'.repeat(20000));
  const reports = [];
  const queue = new SummaryJobs({ ...state, models, onError: item => reports.push(item), runner: async (text, settings, options) => {
    assert.equal(text.length, 16000);
    assert.equal(options.apiKey, 'secret-key-never-persist');
    throw new Error('secret-key-never-persist http://private.example provider-body');
  } });
  const job = queue.enqueue(request);
  assert.equal(job.inputChars, 20000);
  assert.equal(job.sentChars, 16000);
  assert.equal(job.truncated, true);
  queue.start();
  await until(() => queue.get(job.id).status === 'failed');
  const output = JSON.stringify([queue.get(job.id), queue.list(), reports, state.db.prepare('SELECT * FROM summary_jobs').all()]);
  assert(!output.includes('secret-key-never-persist'));
  assert(!output.includes('private.example'));
  assert(!output.includes('localhost:11434'));
  assert(!output.includes('provider-body'));
  queue.stop(); state.db.close();
});

test('deleted source makes completion fail and transaction rollback keeps summary and job consistent', async () => {
  const state = setup();
  let finish;
  const queue = new SummaryJobs({ ...state, models, runner: () => new Promise(resolve => { finish = resolve; }) });
  queue.start();
  const job = queue.enqueue(request);
  await until(() => Boolean(finish));
  state.db.prepare('DELETE FROM test_sources').run();
  finish('不存在记录的摘要');
  await until(() => queue.get(job.id).status === 'failed');
  assert.match(queue.get(job.id).error, /已被删除/);
  queue.stop(); state.db.close();
});

test('stop marks interruption before abort and a late response cannot overwrite it', async () => {
  const state = setup();
  let finish, signal;
  const queue = new SummaryJobs({ ...state, models, runner: (text, settings, options) => {
    signal = options.signal;
    return new Promise(resolve => { finish = resolve; });
  } });
  queue.start();
  const job = queue.enqueue(request);
  const pending = queue.enqueue(request);
  await until(() => Boolean(finish));
  queue.stop();
  assert(signal.aborted);
  assert.equal(queue.get(job.id).status, 'failed');
  assert.equal(queue.get(pending.id).status, 'queued');
  finish('停止后返回'); await tick();
  assert.equal(queue.get(job.id).summary, null);
  assert.equal(state.db.prepare('SELECT summary FROM test_sources').get().summary, null);
  state.db.close();
});

test('profile-scoped listing respects limits and successful summary is committed with the job', async () => {
  const state = setup();
  const queue = new SummaryJobs({ ...state, models, runner: async () => '  本地保存的摘要  ' });
  const job = queue.enqueue(request);
  queue.start();
  await until(() => queue.get(job.id).status === 'succeeded');
  assert.equal(queue.get(job.id).summary, '本地保存的摘要');
  assert.equal(state.db.prepare('SELECT summary FROM test_sources').get().summary, '本地保存的摘要');
  assert.equal(queue.list({ profileId: 'personal' }).length, 0);
  assert.equal(queue.list({ profileId: 'work', limit: 1 }).length, 1);
  assert.throws(() => queue.list({ limit: 201 }), /任务数量/);
  queue.stop(); state.db.close();
});

test('model fingerprint prevents a queued body being sent to a changed endpoint or model', async () => {
  const state = setup();
  const configured = new Map([['local', { ...models.get('local'), endpoint: 'https://models.example/chat?key=query-secret' }]]);
  let calls = 0;
  const queue = new SummaryJobs({ ...state, models: configured, runner: async () => { calls++; return '摘要'; } });
  const job = queue.enqueue(request);
  assert.equal(calls, 0, 'constructor and enqueue never start paid work');
  const rows = JSON.stringify(state.db.prepare('SELECT * FROM summary_jobs').all());
  assert(!rows.includes('query-secret'));
  assert(!rows.includes('models.example'));
  configured.get('local').endpoint = 'https://other.example/chat';
  queue.start();
  await until(() => queue.get(job.id).status === 'failed');
  assert.match(queue.get(job.id).error, /配置已变化/);
  assert.equal(calls, 0);
  const explicit = queue.retry(job.id);
  await until(() => queue.get(explicit.id).status === 'succeeded');
  assert.equal(calls, 1);
  queue.stop(); state.db.close();
});

test('restart checks the persisted fingerprint before dispatching queued jobs', async () => {
  const state = setup();
  const first = new SummaryJobs({ ...state, models });
  const job = first.enqueue(request);
  const changed = { local: { ...models.get('local'), model: 'different-model' } };
  let calls = 0;
  const restarted = new SummaryJobs({ ...state, models: changed, runner: async () => { calls++; return '不应生成'; } });
  restarted.start();
  await until(() => restarted.get(job.id).status === 'failed');
  assert.equal(calls, 0);
  assert.match(restarted.get(job.id).error, /配置已变化/);
  restarted.stop(); state.db.close();
});

test('constructor rejects invalid model settings without exposing credentials', () => {
  const state = setup();
  assert.throws(() => new SummaryJobs({ ...state, models: { bad: { provider: 'openai', endpoint: 'http://remote.example?secret=private', model: 'x', apiKey: 'secret' } } }), failure => {
    assert(!failure.message.includes('private'));
    assert(!failure.message.includes('secret'));
    return /配置无效/.test(failure.message);
  });
  state.db.close();
});

test('queue integrates with the production repository and commits summary search metadata', async () => {
  const repository = new Repository({ dbPath: ':memory:' });
  const p = { id: randomUUID(), name: '工作', browser: 'Chrome', directory: 'Profile 2' };
  repository.registerProfile(p);
  const batch = { id: randomUUID(), profileId: p.id, createdAt: Date.now(), windows: [{ id: 1, tabs: [{ id: 2, url: 'https://example.com/', title: '归档', text: '保存正文后再异步生成摘要。' }] }] };
  repository.putBatch(batch);
  const queue = new SummaryJobs({ db: repository.db, repository, models, runner: async () => '异步摘要已保存' });
  const job = queue.enqueue({ ...request, profileId: p.id, batchId: batch.id });
  queue.start();
  await until(() => queue.get(job.id).status === 'succeeded');
  assert.equal(repository.getTab(batch.id, 1, 2).summary, '异步摘要已保存');
  assert.equal(queue.get(job.id).summary, '异步摘要已保存');
  queue.stop(); repository.close();
});
