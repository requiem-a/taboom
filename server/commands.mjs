import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LEASE_MS = 30_000;
const RUN_MS = { capture: 600_000, restore: 120_000 };
const MAX_RUN_MS = 3_600_000;
const fail = (status, message) => { const e = new Error(message); e.status = e.statusCode = status; e.code = `COMMAND_${status}`; throw e; };
const hash = value => createHash('sha256').update(value).digest('hex');
const validNow = now => { if (!Number.isSafeInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER - MAX_RUN_MS) fail(400, 'Invalid command time'); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const keys = (value, allowed) => { if (!object(value) || Object.keys(value).some(key => !allowed.includes(key))) fail(400, 'Invalid command fields'); };
const uuid = value => { if (typeof value !== 'string' || !UUID.test(value)) fail(400, 'A target Profile UUID is required'); return value.toLowerCase(); };
export const assertProfileId = uuid;
const identity = value => {
  if (!(typeof value === 'string' && value.length > 0 && value.length <= 200) && !Number.isSafeInteger(value)) fail(400, 'Invalid record identifier');
  return value;
};

export function validateCommandPayload(type, payload) {
  if (type === 'restore') {
    keys(payload, ['batchId', 'windowId', 'tabId']);
    const result = { batchId: identity(payload.batchId) };
    if (typeof result.batchId !== 'string') fail(400, 'batchId must be a string');
    if (payload.windowId !== undefined) result.windowId = identity(payload.windowId);
    if (payload.tabId !== undefined) {
      if (payload.windowId === undefined) fail(400, 'tabId requires windowId');
      result.tabId = identity(payload.tabId);
    }
    return result;
  }
  if (type !== 'capture') fail(400, 'Unsupported command type');
  keys(payload, ['close', 'readText', 'windowIds']);
  if (typeof payload.close !== 'boolean' || typeof payload.readText !== 'boolean') fail(400, 'Capture flags must be booleans');
  const result = { close: payload.close, readText: payload.readText };
  if (payload.windowIds !== undefined) {
    if (!Array.isArray(payload.windowIds) || !payload.windowIds.length || payload.windowIds.length > 1000 || payload.windowIds.some(id => !Number.isSafeInteger(id) || id < 0)) fail(400, 'Invalid window selection');
    result.windowIds = [...new Set(payload.windowIds)].sort((a, b) => a - b);
  }
  return result;
}

function outcomeFor(outcome) {
  keys(outcome, ['result', 'error', 'uncertain']);
  if (outcome.error !== undefined && outcome.result !== undefined) fail(400, 'Provide result or error');
  if (outcome.error !== undefined && (typeof outcome.error !== 'string' || !outcome.error.trim() || outcome.error.length > 4000)) fail(400, 'Invalid command error');
  if (Object.hasOwn(outcome, 'uncertain') && (outcome.uncertain !== true || typeof outcome.error !== 'string' || !outcome.error.trim())) fail(400, 'An uncertain outcome requires uncertain=true and a nonempty error');
  let json;
  try { json = JSON.stringify(outcome); } catch { fail(400, 'Invalid command outcome'); }
  if (Buffer.byteLength(json) > 64 * 1024) fail(413, 'Command outcome too large');
  return json;
}

function project(row) {
  if (!row) return null;
  return {
    id: row.id, profileId: row.profile_id, type: row.type, payload: JSON.parse(row.payload),
    status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
    leaseExpiresAt: row.lease_expires_at, startedAt: row.started_at, deadline: row.deadline,
    completedAt: row.completed_at, attempts: row.attempts,
    ...(row.outcome ? JSON.parse(row.outcome) : {})
  };
}

export class CommandService {
  constructor(db) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS commands (
      id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL,
      idempotency_key TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, lease_hash TEXT, lease_expires_at INTEGER, started_at INTEGER,
      deadline INTEGER, completed_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0, outcome TEXT,
      UNIQUE(profile_id, idempotency_key)
    ); CREATE INDEX IF NOT EXISTS commands_queue ON commands(profile_id, status, created_at);`);
  }

  transaction(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = work(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  enqueue(input, now = Date.now()) {
    validNow(now);
    keys(input, ['profileId', 'type', 'payload', 'idempotencyKey']);
    const profileId = uuid(input.profileId);
    if (typeof input.idempotencyKey !== 'string' || !input.idempotencyKey.trim() || input.idempotencyKey.length > 200) fail(400, 'An idempotency key is required');
    const payload = JSON.stringify(validateCommandPayload(input.type, input.payload));
    return this.transaction(() => {
      const existing = this.db.prepare('SELECT * FROM commands WHERE profile_id=? AND idempotency_key=?').get(profileId, input.idempotencyKey);
      if (existing) {
        if (existing.type !== input.type || existing.payload !== payload) fail(409, 'Idempotency key already used for another command');
        return project(existing);
      }
      const id = randomUUID();
      this.db.prepare('INSERT INTO commands(id,profile_id,type,payload,idempotency_key,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(id, profileId, input.type, payload, input.idempotencyKey, 'queued', now, now);
      return this.get(id);
    });
  }

  expire(now = Date.now()) {
    validNow(now);
    return this.db.prepare("UPDATE commands SET status='unknown',updated_at=?,completed_at=? WHERE status='started' AND deadline<=?").run(now, now, now).changes;
  }

  claim(profileId, now = Date.now()) {
    profileId = uuid(profileId); validNow(now);
    return this.transaction(() => {
      this.expire(now);
      const row = this.db.prepare("SELECT * FROM commands WHERE profile_id=? AND (status='queued' OR (status='leased' AND lease_expires_at<=?)) ORDER BY created_at,rowid LIMIT 1").get(profileId, now);
      if (!row) return null;
      const token = randomBytes(32).toString('base64url');
      this.db.prepare("UPDATE commands SET status='leased',lease_hash=?,lease_expires_at=?,updated_at=?,attempts=attempts+1 WHERE id=?").run(hash(token), now + LEASE_MS, now, row.id);
      return { ...this.get(row.id), leaseToken: token };
    });
  }

  authenticate(profileId, id, token) {
    profileId = uuid(profileId);
    const row = this.db.prepare('SELECT * FROM commands WHERE id=?').get(id);
    if (!row || row.profile_id !== profileId) fail(404, 'Command not found for this Profile');
    // timingSafeEqual throws on unequal length, so a corrupted hash must be
    // rejected as an invalid lease instead of surfacing as a 500.
    if (typeof token !== 'string' || token.length > 200 || typeof row.lease_hash !== 'string' || !/^[0-9a-f]{64}$/.test(row.lease_hash)) fail(403, 'Invalid command lease');
    if (!timingSafeEqual(Buffer.from(hash(token), 'hex'), Buffer.from(row.lease_hash, 'hex'))) fail(403, 'Invalid command lease');
    return row;
  }

  start(profileId, id, token, now = Date.now()) {
    validNow(now);
    this.expire(now);
    return this.transaction(() => {
      const row = this.authenticate(profileId, id, token);
      if (row.status === 'started') return project(row);
      if (row.status !== 'leased' || row.lease_expires_at <= now) fail(409, 'Command lease is no longer startable');
      this.db.prepare("UPDATE commands SET status='started',started_at=?,deadline=?,updated_at=? WHERE id=?").run(now, now + RUN_MS[row.type], now, id);
      return this.get(id);
    });
  }

  complete(profileId, id, token, outcome = {}, now = Date.now()) {
    validNow(now);
    const encoded = outcomeFor(outcome);
    this.expire(now);
    return this.transaction(() => {
      const row = this.authenticate(profileId, id, token);
      if (['succeeded', 'failed'].includes(row.status) || (row.status === 'unknown' && row.outcome !== null)) {
        if (row.outcome !== encoded) fail(409, 'Command already completed with a different outcome');
        return project(row);
      }
      if (row.status !== 'started') fail(409, 'Command is not running');
      const status = outcome.uncertain === true ? 'unknown' : outcome.error === undefined ? 'succeeded' : 'failed';
      this.db.prepare('UPDATE commands SET status=?,outcome=?,completed_at=?,updated_at=? WHERE id=?').run(status, encoded, now, now, id);
      return this.get(id);
    });
  }

  heartbeat(profileId, id, token, now = Date.now()) {
    validNow(now);
    this.expire(now);
    return this.transaction(() => {
      const row = this.authenticate(profileId, id, token);
      if (row.status !== 'started') fail(409, 'Only a running command can extend its deadline');
      const deadline = Math.min(Math.max(row.deadline, now + RUN_MS[row.type]), row.started_at + MAX_RUN_MS);
      this.db.prepare('UPDATE commands SET deadline=?,updated_at=? WHERE id=?').run(deadline, now, id);
      return this.get(id);
    });
  }

  revokeProfile(profileId, now = Date.now()) {
    profileId = uuid(profileId); validNow(now);
    return this.transaction(() => {
      const cancelled = this.db.prepare("UPDATE commands SET status='cancelled',updated_at=?,completed_at=? WHERE profile_id=? AND status IN ('queued','leased')").run(now, now, profileId).changes;
      const unknown = this.db.prepare("UPDATE commands SET status='unknown',updated_at=?,completed_at=? WHERE profile_id=? AND status='started'").run(now, now, profileId).changes;
      return { cancelled, unknown };
    });
  }

  get(id) { return project(this.db.prepare('SELECT * FROM commands WHERE id=?').get(id)); }

  list({ profileId, limit = 100 } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail(400, 'Invalid command list limit');
    const rows = profileId === undefined
      ? this.db.prepare('SELECT * FROM commands ORDER BY created_at DESC,rowid DESC LIMIT ?').all(limit)
      : this.db.prepare('SELECT * FROM commands WHERE profile_id=? ORDER BY created_at DESC,rowid DESC LIMIT ?').all(uuid(profileId), limit);
    return rows.map(project);
  }

  cancel(id, now = Date.now()) {
    validNow(now);
    return this.transaction(() => {
      const row = this.db.prepare('SELECT * FROM commands WHERE id=?').get(id);
      if (!row) fail(404, 'Command not found');
      if (row.status === 'cancelled') return project(row);
      if (!['queued', 'leased'].includes(row.status)) fail(409, 'Only unstarted commands can be cancelled');
      this.db.prepare("UPDATE commands SET status='cancelled',updated_at=?,completed_at=? WHERE id=?").run(now, now, id);
      return this.get(id);
    });
  }
}
