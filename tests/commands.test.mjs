import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { assertProfileId, CommandService, validateCommandPayload } from '../server/commands.mjs';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const request = (key = 'once', changes = {}) => ({ profileId: A, type: 'restore', payload: { batchId: 'saved-batch' }, idempotencyKey: key, ...changes });
const setup = t => { const db = new DatabaseSync(':memory:'); t.after(() => db.close()); return { db, service: new CommandService(db) }; };
const status = expected => error => error.status === expected;

test('idempotency is scoped to immutable original Profile and rejects changed actions', t => {
  const { service } = setup(t);
  const cmd = service.enqueue(request(), 0);
  assert.equal(service.enqueue(request(), 1).id, cmd.id);
  assert.throws(() => service.enqueue(request('once', { payload: { batchId: 'other' } }), 1), status(409));
  assert.notEqual(service.enqueue(request('once', { profileId: B }), 1).id, cmd.id);
  assert.equal(service.get(cmd.id).profileId, A);
  assert.throws(() => service.enqueue(request('bad', { profileId: 'Chrome 工作' })), status(400));
  assert.throws(() => service.enqueue(request('url', { payload: { batchId: 'x', url: 'https://evil.test' } })), status(400));
  assert.throws(() => service.enqueue(request('tab', { payload: { batchId: 'x', tabId: 1 } })), status(400));
});

test('claims are exclusive across service instances and expired unstarted lease is reclaimed', t => {
  const { service, db } = setup(t);
  const second = new CommandService(db);
  const cmd = service.enqueue(request(), 0);
  const lease = service.claim(A, 1);
  assert.equal(lease.id, cmd.id);
  assert.equal(second.claim(A, 2), null);
  assert.equal(second.claim(B, 2), null);
  const next = second.claim(A, 30_001);
  assert.equal(next.id, cmd.id);
  assert.equal(next.attempts, 2);
  assert.notEqual(next.leaseToken, lease.leaseToken);
  assert.throws(() => service.start(A, cmd.id, lease.leaseToken, 30_002), status(403));
  assert.equal(service.start(A, cmd.id, next.leaseToken, 30_002).status, 'started');
});

test('lease tokens are hashed, hidden in projections and bound to target Profile', t => {
  const { service, db } = setup(t);
  const cmd = service.enqueue(request(), 0);
  const lease = service.claim(A, 1);
  assert.equal(lease.leaseToken.length, 43);
  const raw = db.prepare('SELECT * FROM commands WHERE id=?').get(cmd.id);
  assert.notEqual(raw.lease_hash, lease.leaseToken);
  for (const projection of [service.get(cmd.id), ...service.list({ profileId: A })]) {
    assert.equal('leaseToken' in projection, false);
    assert.equal('lease_hash' in projection, false);
    assert.equal('leaseHash' in projection, false);
  }
  assert.throws(() => service.start(B, cmd.id, lease.leaseToken, 2), status(404));
  assert.throws(() => service.start(A, cmd.id, 'wrong', 2), status(403));
  assert.throws(() => service.complete(B, cmd.id, lease.leaseToken, {}, 2), status(404));
});

test('start and completion acknowledgements are repeatable without executing again', t => {
  const { service } = setup(t);
  const cmd = service.enqueue(request(), 0);
  const lease = service.claim(A, 1);
  assert.throws(() => service.complete(A, cmd.id, lease.leaseToken, {}, 2), status(409));
  const started = service.start(A, cmd.id, lease.leaseToken, 2);
  assert.deepEqual(service.start(A, cmd.id, lease.leaseToken, 3), started);
  const done = service.complete(A, cmd.id, lease.leaseToken, { result: { opened: 5 } }, 4);
  assert.equal(done.status, 'succeeded');
  assert.deepEqual(service.complete(A, cmd.id, lease.leaseToken, { result: { opened: 5 } }, 5), done);
  assert.throws(() => service.complete(A, cmd.id, lease.leaseToken, { result: { opened: 6 } }, 6), status(409));
  assert.equal(service.claim(A, 999_999), null);
});

test('started crashes become unknown and never automatically replay destructive actions', t => {
  const { service } = setup(t);
  const cmd = service.enqueue(request('capture', { type: 'capture', payload: { close: true, readText: true } }), 0);
  const lease = service.claim(A, 1);
  const started = service.start(A, cmd.id, lease.leaseToken, 2);
  assert.equal(started.deadline, 600_002);
  assert.equal(service.claim(A, 40_000), null);
  assert.equal(service.expire(started.deadline), 1);
  assert.equal(service.get(cmd.id).status, 'unknown');
  assert.equal(service.claim(A, 999_999), null);
  assert.equal(service.enqueue(request('capture', { type: 'capture', payload: { close: true, readText: true } }), 1_000_000).status, 'unknown');
  assert.throws(() => service.complete(A, cmd.id, lease.leaseToken, {}, 999_999), status(409));
});

test('cancellation works before start and prevents late agent start', t => {
  const { service } = setup(t);
  const queued = service.enqueue(request('queued'), 0);
  assert.equal(service.cancel(queued.id, 1).status, 'cancelled');
  const cmd = service.enqueue(request('leased'), 2);
  const lease = service.claim(A, 3);
  assert.equal(service.cancel(cmd.id, 4).status, 'cancelled');
  assert.throws(() => service.start(A, cmd.id, lease.leaseToken, 5), status(409));
  const running = service.enqueue(request('running'), 6);
  const runLease = service.claim(A, 7);
  service.start(A, running.id, runLease.leaseToken, 8);
  assert.throws(() => service.cancel(running.id, 9), status(409));
});

test('oldest command claimed, failed outcomes projected, payload canonical and limits enforced', t => {
  const { service } = setup(t);
  const cmd = service.enqueue(request('first', { type: 'capture', payload: { windowIds: [3, 1, 3], readText: false, close: false } }), 0);
  assert.equal(service.enqueue(request('first', { type: 'capture', payload: { close: false, readText: false, windowIds: [1, 3] } }), 1).id, cmd.id);
  service.enqueue(request('second'), 1);
  const lease = service.claim(A, 2);
  assert.equal(lease.id, cmd.id);
  service.start(A, cmd.id, lease.leaseToken, 3);
  assert.equal(service.complete(A, cmd.id, lease.leaseToken, { error: 'Browser disconnected' }, 4).status, 'failed');
  assert.equal(service.get(cmd.id).error, 'Browser disconnected');
  assert.equal(service.list({ profileId: A, limit: 1 }).length, 1);
  assert.throws(() => service.list({ limit: 501 }), status(400));
  assert.throws(() => service.enqueue(request('bad', { type: 'capture', payload: { close: 'yes', readText: true } })), status(400));
  assert.throws(() => service.complete(A, cmd.id, lease.leaseToken, { result: 'x'.repeat(70_000) }, 5), status(413));
});

test('heartbeat extends only running commands, targets original Profile, and caps runs at one hour', t => {
  const { service } = setup(t);
  const cmd = service.enqueue(request('long', { type: 'capture', payload: { close: true, readText: true } }), 0);
  const lease = service.claim(A, 1);
  assert.throws(() => service.heartbeat(A, cmd.id, lease.leaseToken, 2), status(409));
  service.start(A, cmd.id, lease.leaseToken, 2);
  assert.throws(() => service.heartbeat(B, cmd.id, lease.leaseToken, 3), status(404));
  let current;
  for (let now = 500_000; now <= 3_500_000; now += 500_000) current = service.heartbeat(A, cmd.id, lease.leaseToken, now);
  assert.equal(current.deadline, 3_600_002);
  assert.throws(() => service.heartbeat(A, cmd.id, lease.leaseToken, current.deadline), status(409));
  assert.equal(service.get(cmd.id).status, 'unknown');
  assert.equal(service.claim(A, 4_000_000), null);
});

test('late completion persists unknown even when acknowledgement is rejected', t => {
  const { service } = setup(t);
  const cmd = service.enqueue(request(), 0);
  const lease = service.claim(A, 1);
  const started = service.start(A, cmd.id, lease.leaseToken, 2);
  assert.throws(() => service.complete(A, cmd.id, lease.leaseToken, {}, started.deadline), status(409));
  assert.equal(service.get(cmd.id).status, 'unknown');
});

test('revocation cancels only target unstarted commands and marks its running commands unknown', t => {
  const { service } = setup(t);
  const run = service.enqueue(request('run'), 0);
  const lease = service.claim(A, 1);
  service.start(A, run.id, lease.leaseToken, 2);
  service.enqueue(request('queued'), 3);
  service.enqueue(request('other', { profileId: B }), 4);
  assert.deepEqual(service.revokeProfile(A, 5), { cancelled: 1, unknown: 1 });
  assert.equal(service.get(run.id).status, 'unknown');
  assert.equal(service.claim(A, 6), null);
  assert.notEqual(service.claim(B, 6), null);
  assert.throws(() => service.complete(A, run.id, lease.leaseToken, {}, 6), status(409));
});

test('public validators return canonical fields and reject unrecognized target or URL controls', () => {
  assert.equal(assertProfileId(A.toUpperCase()), A);
  assert.throws(() => assertProfileId('not-a-uuid'), status(400));
  assert.deepEqual(validateCommandPayload('restore', { batchId: 'batch', windowId: 1, tabId: 2 }), { batchId: 'batch', windowId: 1, tabId: 2 });
  assert.deepEqual(validateCommandPayload('capture', { close: false, readText: true, windowIds: [2, 1, 2] }), { close: false, readText: true, windowIds: [1, 2] });
  assert.throws(() => validateCommandPayload('restore', { batchId: 'batch', profileId: B }), status(400));
  assert.throws(() => validateCommandPayload('restore', { batchId: 'batch', urls: ['https://example.com'] }), status(400));
});

test('partially applied browser actions end unknown, acknowledge idempotently and cannot replay or cancel', t => {
  const { service } = setup(t);
  const input = request('partial');
  const cmd = service.enqueue(input,0);
  const lease = service.claim(A,1);
  service.start(A,cmd.id,lease.leaseToken,2);
  const outcome = {error:'Some tabs may already have opened',uncertain:true};
  const completed = service.complete(A,cmd.id,lease.leaseToken,outcome,3);
  assert.equal(completed.status,'unknown');
  assert.equal(completed.uncertain,true);
  assert.equal(completed.error,outcome.error);
  assert.equal(completed.completedAt,3);
  assert.deepEqual(service.complete(A,cmd.id,lease.leaseToken,outcome,4),completed);
  assert.equal(service.enqueue(input,5).id,cmd.id);
  assert.equal(service.enqueue(input,5).status,'unknown');
  assert.equal(service.claim(A,999999),null);
  assert.throws(()=>service.cancel(cmd.id,5),status(409));
  assert.throws(()=>service.start(A,cmd.id,lease.leaseToken,5),status(409));
  assert.throws(()=>service.heartbeat(A,cmd.id,lease.leaseToken,5),status(409));
  assert.throws(()=>service.complete(A,cmd.id,lease.leaseToken,{error:'Different failure',uncertain:true},5),status(409));
});

test('uncertain completion strictly requires the true flag and error without a result', t=>{
  const {service}=setup(t);
  const cmd=service.enqueue(request('validation'),0),lease=service.claim(A,1);
  service.start(A,cmd.id,lease.leaseToken,2);
  for(const outcome of [
    {uncertain:true},{uncertain:true,error:''},{uncertain:true,error:'   '},
    {uncertain:true,error:123},{uncertain:true,error:'failure',result:{}},
    {uncertain:'true',error:'failure'},{uncertain:false,error:'failure'},
    {uncertain:null,error:'failure'},{uncertain:undefined,error:'failure'}
  ]) {
    assert.throws(()=>service.complete(A,cmd.id,lease.leaseToken,outcome,3),status(400));
    assert.equal(service.get(cmd.id).status,'started');
  }
  const started=service.get(cmd.id);
  service.expire(started.deadline);
  assert.throws(()=>service.complete(A,cmd.id,lease.leaseToken,{error:'Late report',uncertain:true},started.deadline+1),status(409));
});
