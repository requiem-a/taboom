import { randomUUID, createHash } from 'node:crypto';
import { modelOrigin, summarize } from '../extension/summary.js';

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);
const INPUT_LIMIT = 16000;

function error(message, status = 400, code = 'INVALID_JOB') {
  return Object.assign(new Error(message), { status, statusCode: status, code });
}

function identifier(value, name, { optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === '')) return null;
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\u0000-\u001f]/.test(value)) {
    throw error(`${name}无效`);
  }
  return value;
}

function sourceId(value, name) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  return identifier(value, name);
}

function publicJob(row) {
  if (!row) return null;
  return {
    id: row.id, profileId: row.profile_id, batchId: row.batch_id,
    windowId: JSON.parse(row.window_id), tabId: JSON.parse(row.tab_id), modelId: row.model_id,
    status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
    startedAt: row.started_at, finishedAt: row.finished_at,
    inputChars: row.input_chars, sentChars: row.sent_chars, truncated: Boolean(row.truncated),
    summary: row.summary, error: row.error, retryOf: row.retry_of,
    idempotencyKey: row.idempotency_key
  };
}

/** One process owns this queue. All persistent state uses the supplied SQLite connection. */
export class SummaryJobs {
  constructor({ db, repository, models, concurrency = 1, runner = summarize, onError } = {}) {
    if (!db?.prepare || !repository?.getTab || !repository?.getBatch || !repository?.saveSummary) throw new TypeError('摘要任务需要数据库和归档仓库');
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 2) throw new TypeError('摘要并发需要为 1 或 2');
    if (typeof runner !== 'function') throw new TypeError('摘要执行器无效');
    this.db = db;
    this.repository = repository;
    this.models = models || {};
    this.concurrency = concurrency;
    this.runner = runner;
    this.onError = onError;
    this.active = new Map();
    this.started = false;
    this.scheduled = false;
    if (!(this.models instanceof Map) && (typeof this.models !== 'object' || this.models === null || Array.isArray(this.models))) throw new TypeError('模型配置需要为 Map 或对象');
    for (const id of this.models instanceof Map ? this.models.keys() : Object.keys(this.models)) {
      identifier(id, '模型 ID');
      this.model(id);
    }
    db.exec(`CREATE TABLE IF NOT EXISTS summary_jobs (
      id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, batch_id TEXT NOT NULL,
      window_id TEXT NOT NULL, tab_id TEXT NOT NULL, model_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('queued','running','succeeded','failed','cancelled')),
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER,
      input_chars INTEGER NOT NULL, sent_chars INTEGER NOT NULL, truncated INTEGER NOT NULL,
      summary TEXT, error TEXT, retry_of TEXT, idempotency_key TEXT, model_fingerprint TEXT,
      UNIQUE(profile_id, idempotency_key)
    ); CREATE INDEX IF NOT EXISTS summary_jobs_queue ON summary_jobs(status, created_at);
    CREATE INDEX IF NOT EXISTS summary_jobs_profile ON summary_jobs(profile_id, created_at);`);
    if (!db.prepare('PRAGMA table_info(summary_jobs)').all().some(column => column.name === 'model_fingerprint')) {
      db.exec('ALTER TABLE summary_jobs ADD COLUMN model_fingerprint TEXT');
    }
  }

  start() {
    if (this.started) return;
    const now = Date.now();
    this.db.prepare("UPDATE summary_jobs SET status='failed', error=?, updated_at=?, finished_at=? WHERE status='running'").run('服务已重启，上次摘要已中断。请手动重试。', now, now);
    this.started = true;
    this.schedule();
  }

  stop() {
    this.started = false;
    const now = Date.now();
    for (const [id, controller] of this.active) {
      this.db.prepare("UPDATE summary_jobs SET status='failed', error=?, updated_at=?, finished_at=? WHERE id=? AND status='running'").run('服务已停止，摘要已中断。请手动重试。', now, now, id);
      controller.abort();
    }
    // A provider may ignore AbortSignal. Late results cannot pass the running CAS.
  }

  get(id) {
    identifier(id, '任务 ID');
    return publicJob(this.db.prepare('SELECT * FROM summary_jobs WHERE id=?').get(id));
  }

  list({ profileId, limit = 50 } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw error('任务数量需要为 1 到 200');
    if (profileId !== undefined) {
      identifier(profileId, 'Profile ID');
      return this.db.prepare('SELECT * FROM summary_jobs WHERE profile_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(profileId, limit).map(publicJob);
    }
    return this.db.prepare('SELECT * FROM summary_jobs ORDER BY created_at DESC, rowid DESC LIMIT ?').all(limit).map(publicJob);
  }

  model(id) {
    const settings = this.models instanceof Map ? this.models.get(id) : Object.hasOwn(this.models, id) ? this.models[id] : undefined;
    if (!settings || !['ollama', 'openai'].includes(settings.provider) || typeof settings.model !== 'string' || !settings.model.trim() || settings.model.length > 200
        || (settings.apiKey !== undefined && (typeof settings.apiKey !== 'string' || /[\r\n]/.test(settings.apiKey)))) {
      throw error('指定模型尚未配置', 400, 'MODEL_NOT_CONFIGURED');
    }
    try { modelOrigin(settings); }
    catch { throw error('指定模型的接口配置无效', 400, 'MODEL_NOT_CONFIGURED'); }
    return { provider: settings.provider, endpoint: settings.endpoint, model: settings.model, apiKey: settings.apiKey || '' };
  }

  fingerprint(settings) {
    // Persist a digest only. Endpoint queries can contain private provider keys.
    return createHash('sha256').update(JSON.stringify([settings.provider, new URL(settings.endpoint).href, settings.model])).digest('hex');
  }

  source(request) {
    const batch = this.repository.getBatch(request.batchId);
    if (!batch || batch.profileId !== request.profileId) throw error('找不到这个 Profile 的原始归档', 404, 'SOURCE_NOT_FOUND');
    const tab = this.repository.getTab(request.batchId, request.windowId, request.tabId, { includeText: true });
    if (!tab) throw error('原标签记录不存在', 404, 'SOURCE_NOT_FOUND');
    if (typeof tab.text !== 'string' || !tab.text.trim()) throw error('这条记录没有可供摘要的正文', 400, 'BODY_MISSING');
    return tab.text.trim();
  }

  enqueue(request) {
    return this.insert(request);
  }

  insert(request, retryOf = null) {
    if (!request || typeof request !== 'object') throw error('摘要任务参数无效');
    const clean = {
      profileId: identifier(request.profileId, 'Profile ID'), batchId: identifier(request.batchId, '批次 ID'),
      windowId: sourceId(request.windowId, '窗口 ID'), tabId: sourceId(request.tabId, '标签 ID'),
      modelId: identifier(request.modelId, '模型 ID'), idempotencyKey: identifier(request.idempotencyKey, '幂等键', { optional: true })
    };
    if (clean.idempotencyKey) {
      const existing = publicJob(this.db.prepare('SELECT * FROM summary_jobs WHERE profile_id=? AND idempotency_key=?').get(clean.profileId, clean.idempotencyKey));
      if (existing) {
        if (existing.batchId !== clean.batchId || existing.windowId !== clean.windowId || existing.tabId !== clean.tabId || existing.modelId !== clean.modelId || existing.retryOf !== retryOf) {
          throw error('同一幂等键已用于其他任务', 409, 'IDEMPOTENCY_CONFLICT');
        }
        return existing;
      }
    }
    const settings = this.model(clean.modelId);
    const text = this.source(clean);
    const id = randomUUID(), now = Date.now();
    this.db.prepare(`INSERT INTO summary_jobs
      (id, profile_id, batch_id, window_id, tab_id, model_id, status, created_at, updated_at,
       input_chars, sent_chars, truncated, retry_of, idempotency_key, model_fingerprint)
      VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, clean.profileId, clean.batchId, JSON.stringify(clean.windowId), JSON.stringify(clean.tabId), clean.modelId,
      now, now, text.length, Math.min(INPUT_LIMIT, text.length), Number(text.length > INPUT_LIMIT), retryOf, clean.idempotencyKey, this.fingerprint(settings)
    );
    this.schedule();
    return this.get(id);
  }

  cancel(id) {
    const job = this.get(id);
    if (!job) throw error('摘要任务不存在', 404, 'JOB_NOT_FOUND');
    if (TERMINAL.has(job.status)) return job;
    const now = Date.now();
    this.db.prepare("UPDATE summary_jobs SET status='cancelled', error=NULL, updated_at=?, finished_at=? WHERE id=? AND status IN ('queued','running')").run(now, now, id);
    this.active.get(id)?.abort();
    this.schedule();
    return this.get(id);
  }

  retry(id, { idempotencyKey } = {}) {
    const original = this.get(id);
    if (!original) throw error('摘要任务不存在', 404, 'JOB_NOT_FOUND');
    if (!TERMINAL.has(original.status)) throw error('任务仍在等待或执行，不能重试', 409, 'JOB_NOT_TERMINAL');
    return this.insert({ ...original, idempotencyKey }, original.id);
  }

  schedule() {
    if (!this.started || this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (!this.started) return;
      try { this.pump(); }
      catch { this.report('QUEUE_ERROR', '摘要队列暂不可用'); }
    });
  }

  report(code, message) {
    try { this.onError?.({ code, message }); } catch { /* Logging cannot mutate queue state. */ }
  }

  pump() {
    while (this.started && this.active.size < this.concurrency) {
      const row = this.db.prepare("SELECT * FROM summary_jobs WHERE status='queued' ORDER BY created_at, rowid LIMIT 1").get();
      if (!row) return;
      const now = Date.now();
      const claimed = this.db.prepare("UPDATE summary_jobs SET status='running', started_at=?, updated_at=? WHERE id=? AND status='queued'").run(now, now, row.id);
      if (!claimed.changes) continue;
      const controller = new AbortController();
      this.active.set(row.id, controller);
      this.run(publicJob(row), controller).finally(() => {
        this.active.delete(row.id);
        this.schedule();
      });
    }
  }

  async run(job, controller) {
    try {
      const settings = this.model(job.modelId);
      const fingerprint = this.db.prepare('SELECT model_fingerprint FROM summary_jobs WHERE id=?').get(job.id)?.model_fingerprint;
      if (!fingerprint || fingerprint !== this.fingerprint(settings)) throw error('模型配置已经变化', 409, 'MODEL_CHANGED');
      const text = this.source(job);
      const answer = await this.runner(text.slice(0, INPUT_LIMIT), settings, { apiKey: settings.apiKey, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (typeof answer !== 'string' || !answer.trim()) throw error('模型没有返回摘要', 502, 'EMPTY_SUMMARY');
      const summary = answer.trim().slice(0, 8000);
      // Repository updates and job completion use the same SQLite transaction.
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const current = this.get(job.id);
        if (current?.status !== 'running' || controller.signal.aborted) { this.db.exec('ROLLBACK'); return; }
        if (!this.repository.saveSummary(job.batchId, job.windowId, job.tabId, summary)) throw error('原标签记录已被删除', 404, 'SOURCE_NOT_FOUND');
        const now = Date.now();
        this.db.prepare("UPDATE summary_jobs SET status='succeeded', summary=?, error=NULL, updated_at=?, finished_at=? WHERE id=? AND status='running'").run(summary, now, now, job.id);
        this.db.exec('COMMIT');
      } catch (failure) {
        this.db.exec('ROLLBACK');
        throw failure;
      }
    } catch (failure) {
      if (controller.signal.aborted) return;
      const message = failure?.code === 'SOURCE_NOT_FOUND' ? '原归档或标签记录已被删除，摘要未保存'
        : failure?.code === 'BODY_MISSING' ? '原记录没有可供摘要的正文'
        : failure?.code === 'MODEL_NOT_CONFIGURED' ? '模型配置不可用，请检查后手动重试'
        : failure?.code === 'MODEL_CHANGED' ? '模型配置已变化，未发送正文。请明确创建新任务或手动重试。'
        : '摘要未完成，请检查模型配置和网络后手动重试';
      try {
        const now = Date.now();
        this.db.prepare("UPDATE summary_jobs SET status='failed', error=?, updated_at=?, finished_at=? WHERE id=? AND status='running'").run(message, now, now, job.id);
      } catch { this.report('JOB_WRITE_ERROR', '摘要任务状态保存失败'); }
      this.report('SUMMARY_FAILED', message);
    }
  }
}
