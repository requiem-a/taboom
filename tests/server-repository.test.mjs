import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Repository } from '../server/repository.mjs';

const profile = (browser = 'Chrome') => ({ id: randomUUID(), name: '工作', browser, directory: 'Profile 2' });
function batch(p, more = {}) {
  return { id: randomUUID(), profileId: p.id, createdAt: Date.now(), windows: [{ id: 1, focused: true,
    tabs: [{ id: 10, url: 'https://example.com/', title: '标签管理', index: 0, pinned: true, active: true,
      text: '中文正文与内存优化', contentStatus: 'saved', truncated: false }] }], ...more };
}
const status = code => error => error.status === code;

test('UUID spelling is canonical across profile, archive, filter, auth and cursor methods without mutating inputs', () => {
  const repo = new Repository({ dbPath: ':memory:' });
  try {
    const input = { ...profile(), id: 'ABCDEFAB-CDEF-4ABC-8DEF-ABCDEFABCDEF' };
    const original = structuredClone(input);
    const p = repo.registerProfile(input);
    assert.equal(p.id, input.id.toLowerCase());
    assert.deepEqual(input, original);
    assert.equal(repo.getProfile(input.id).id, p.id);
    repo.setAuthHash(input.id, 'hash');
    assert.equal(repo.getAuthHash(input.id), 'hash');
    repo.touchProfile(input.id, 2000);
    assert.equal(repo.getProfile(p.id).lastSeenAt, 2000);
    const first = batch(input, { id: 'BCDEFABC-DEFA-4BCD-8EFA-BCDEFABCDEFA', createdAt: 1000 });
    const before = structuredClone(first);
    const inserted = repo.insertBatch(first);
    assert.equal(inserted.id, first.id.toLowerCase());
    assert.equal(inserted.profileId, p.id);
    assert.deepEqual(first, before);
    assert.equal(repo.getBatch(first.id).id, inserted.id);
    assert.equal(repo.getTab(first.id, 1, 10).text, '中文正文与内存优化');
    assert.equal(repo.saveSummary(first.id,1,10,'保存摘要'),true);
    assert.equal(repo.getTab(inserted.id,1,10).summary,'保存摘要');
    const second = batch(input, { id: 'ACDEFABC-DEFA-4BCD-8EFA-BCDEFABCDEFA', createdAt: 1000 });
    repo.insertBatch(second);
    const page = repo.listBatches({ profileId: input.id, limit: 1 });
    const cursor = JSON.parse(Buffer.from(page.nextCursor,'base64url').toString());
    cursor[1] = cursor[1].toUpperCase();
    const next = repo.listBatches({ profileId: input.id, cursor: Buffer.from(JSON.stringify(cursor)).toString('base64url') });
    assert.equal(next.items[0].id, second.id.toLowerCase());
    assert.equal(repo.library({ profileId:input.id,query:'中文' }).counts.batches,2);
    assert.equal(repo.stats({ profileId:input.id }).counts.profiles,1);
    assert.equal(repo.deleteBatch(first.id),true);
    assert.equal(repo.getBatch(inserted.id),null);
  } finally { repo.close(); }
});

test('profile identity is stable, browser cannot change and credentials stay private', () => {
  const repo = new Repository({ dbPath: ':memory:' });
  try {
    const p = profile();
    const first = repo.registerProfile(p);
    assert.equal(first.id, p.id);
    assert.ok(Number.isSafeInteger(first.createdAt));
    assert.ok(first.lastSeenAt >= first.createdAt);
    repo.setAuthHash(p.id, 'sha256:private-hash');
    assert.equal(repo.getAuthHash(p.id), 'sha256:private-hash');
    const renamed = repo.registerProfile({ ...p, name: '个人', directory: 'Default' });
    assert.equal(renamed.createdAt, first.createdAt);
    assert.equal(renamed.name, '个人');
    assert.equal(repo.getAuthHash(p.id), 'sha256:private-hash');
    assert.doesNotMatch(JSON.stringify([repo.getProfile(p.id), repo.listProfiles()]), /private-hash|authHash|token/);
    assert.throws(() => repo.registerProfile({ ...p, browser: 'Edge' }), status(409));
    assert.equal(repo.touchProfile(p.id, 1234), true);
    assert.equal(repo.getProfile(p.id).lastSeenAt, 1234);
    assert.equal(repo.touchProfile(randomUUID()), false);
  } finally { repo.close(); }
});

test('batch metadata/body split preserves all duplicate occurrences and summaries', () => {
  const repo = new Repository({ dbPath: ':memory:' });
  try {
    const p = profile(); repo.registerProfile(p);
    const input = batch(p);
    input.windows[0].tabs.push({ ...input.windows[0].tabs[0], id: 11, text: '' });
    input.windows.push({ id: 2, tabs: [{ ...input.windows[0].tabs[0] }] });
    const before = structuredClone(input);
    const saved = repo.insertBatch(input);
    assert.deepEqual(input, before);
    assert.equal(saved.windows.length, 2);
    assert.equal(saved.windows[0].tabs.length, 2);
    assert.equal(saved.windows[0].tabs[0].hasText, true);
    assert.equal(saved.windows[0].tabs[1].hasText, false);
    assert.equal('text' in saved.windows[0].tabs[0], false);
    assert.equal(repo.getBatch(input.id, { includeText: true }).windows[0].tabs[1].text, '');
    assert.equal(repo.getTab(input.id, 1, 10).text, '中文正文与内存优化');
    assert.equal(repo.getTab(input.id, 1, 999), null);
    assert.equal(repo.saveSummary(input.id, 1, 10, 'AI 摘要'), true);
    assert.equal(repo.saveSummary(input.id, 1, 999, 'missing'), false);
    assert.equal(repo.getTab(input.id, 1, 10).summary, 'AI 摘要');
    assert.equal(repo.getTab(input.id, 1, 10).text, '中文正文与内存优化');
    assert.equal(repo.db.prepare('SELECT count(*) AS n FROM resources').get().n, 1);
    assert.equal(repo.db.prepare('SELECT count(*) AS n FROM occurrences').get().n, 3);
    assert.throws(() => repo.insertBatch({ ...input, windows: [{ id: 5, tabs: [{ id: 1, url: 'https://new.example/' }] }] }), status(409));
    assert.equal(repo.getTab(input.id, 1, 10).summary, 'AI 摘要');
    const stats = repo.stats();
    assert.deepEqual(stats.counts, { tabs: 3, pages: 1, sites: 1, batches: 1, windows: 2, profiles: 1 });
    assert.equal(stats.sites[0].windows, 2);
  } finally { repo.close(); }
});

test('invalid uploads never create partial rows, even on a mid-transaction database error', () => {
  const repo = new Repository({ dbPath: ':memory:' });
  try {
    const p = profile(); repo.registerProfile(p);
    for (const invalid of ['javascript:alert(1)', 'chrome://settings', 'file:///c:/secret', 'https://u:p@example.com/']) {
      const input = batch(p); input.windows[0].tabs[0].url = invalid;
      assert.throws(() => repo.insertBatch(input), status(400));
    }
    const long = batch(p); long.windows[0].tabs[0].text = 'x'.repeat(120001);
    assert.throws(() => repo.insertBatch(long), status(400));
    const duplicate = batch(p); duplicate.windows[0].tabs.push({ ...duplicate.windows[0].tabs[0] });
    assert.throws(() => repo.insertBatch(duplicate), status(400));
    const tooMany = batch(p); tooMany.windows = Array.from({ length: 101 }, (_, id) => ({ id, tabs: [{ id: 1, url: 'https://a.example/' }] }));
    assert.throws(() => repo.insertBatch(tooMany), status(400));
    const input = batch(p);
    repo.db.exec("CREATE TRIGGER body_failure BEFORE INSERT ON bodies BEGIN SELECT RAISE(ABORT,'simulated body failure'); END");
    assert.throws(() => repo.insertBatch(input), /simulated body failure/);
    for (const table of ['batches', 'windows', 'occurrences', 'resources', 'bodies']) {
      assert.equal(repo.db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0, `${table} rolls back`);
    }
    assert.equal(repo.getBatch(input.id), null);
  } finally { repo.close(); }
});

test('keyset pagination remains stable for identical timestamps and filters profiles', () => {
  const repo = new Repository({ dbPath: ':memory:' });
  try {
    const p = profile(), other = profile('Edge'); repo.registerProfile(p); repo.registerProfile(other);
    const inputs = Array.from({ length: 5 }, () => batch(p, { createdAt: 1000 }));
    inputs.forEach(input => repo.insertBatch(input));
    repo.insertBatch(batch(other, { createdAt: 2000 }));
    let cursor = '', ids = [];
    do {
      const page = repo.listBatches({ profileId: p.id, limit: 2, cursor });
      ids.push(...page.items.map(item => item.id));
      assert.ok(page.items.every(item => item.profileId === p.id && !('text' in item.windows[0].tabs[0])));
      cursor = page.nextCursor;
    } while (cursor);
    assert.deepEqual(ids, inputs.map(input => input.id).sort().reverse());
    assert.equal(new Set(ids).size, 5);
    assert.throws(() => repo.listBatches({ cursor: 'not-a-cursor' }), status(400));
    assert.throws(() => repo.listBatches({ limit: 201 }), status(400));
  } finally { repo.close(); }
});

test('Chinese body search returns metadata and preserves recurrence across profiles', () => {
  const repo = new Repository({ dbPath: ':memory:' });
  try {
    const p = profile(), other = profile('Edge'); repo.registerProfile(p); repo.registerProfile(other);
    const first = batch(p, { createdAt: Date.UTC(2026,11,15) }); repo.insertBatch(first);
    const second = batch(other, { createdAt: Date.UTC(2026,11,16) });
    second.windows[0].tabs[0].text = '另一份文字'; second.windows[0].tabs[0].title = '第二次打开'; repo.insertBatch(second);
    const result = repo.library({ query: '中文 内存优化' });
    assert.equal(result.pages.length, 1);
    assert.equal(result.pages[0].occurrences.length, 2);
    assert.deepEqual(result.counts, { tabs: 2, pages: 1, sites: 1, batches: 2, windows: 2, profiles: 2 });
    assert.doesNotMatch(JSON.stringify(result), /中文正文|另一份文字/);
    assert.equal(repo.library({ profileId: other.id, query: '中文' }).pages.length, 0);
    assert.equal(repo.library({ site: 'other.example' }).pages.length, 0);
    repo.saveSummary(second.id,1,10,'复习知识');
    assert.equal(repo.library({ query: '复习' }).pages[0].occurrences.length, 2);
  } finally { repo.close(); }
});

test('library page aggregation uses bounded keyset pages while totals and site statistics remain complete', () => {
  const repo = new Repository({ dbPath: ':memory:' });
  try {
    const p = profile(); repo.registerProfile(p);
    const input = batch(p, {
      createdAt: 1000,
      windows: [{ id:1,tabs:Array.from({length:250},(_,index)=>({
        id:index,url:`https://page-${String(index).padStart(3,'0')}.example/`,title:`页面 ${index}`,index,text:`第 ${index} 页正文`
      })) }]
    });
    repo.insertBatch(input);
    let cursor=null, keys=[], pageCalls=0;
    do {
      const result=repo.library({limit:50,cursor});
      pageCalls++;
      assert.ok(result.pages.length<=50);
      assert.equal(result.counts.pages,250);
      assert.equal(result.counts.tabs,250);
      assert.equal(result.sites[0].site,'page-000.example');
      keys.push(...result.pages.map(page=>page.key));
      cursor=result.nextCursor;
    } while(cursor);
    assert.equal(pageCalls,5);
    assert.equal(keys.length,250);
    assert.equal(new Set(keys).size,250);
    assert.equal(repo.stats().counts.pages,250);
  } finally { repo.close(); }
});

test('file-backed data survives reopening and deleting one archive leaves other profile data', () => {
  const directory = mkdtempSync(path.join(tmpdir(),'tabloom-repository-'));
  const dbPath = path.join(directory,'nested','archive.sqlite');
  let repo = new Repository({ dbPath });
  try {
    const p = profile(), other = profile('Edge'); repo.registerProfile(p); repo.registerProfile(other);
    const first = batch(p), second = batch(other);
    repo.insertBatch(first); repo.insertBatch(second); repo.setAuthHash(p.id,'private');
    assert.equal(repo.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    assert.equal(repo.db.prepare('PRAGMA synchronous').get().synchronous, 2);
    repo.close(); repo = new Repository({ dbPath });
    assert.equal(repo.getAuthHash(p.id), 'private');
    assert.equal(repo.getTab(first.id,1,10).text,'中文正文与内存优化');
    assert.equal(repo.deleteBatch(first.id),true);
    assert.equal(repo.deleteBatch(first.id),false);
    assert.equal(repo.getBatch(first.id),null);
    assert.equal(repo.getTab(second.id,1,10).text,'中文正文与内存优化');
    assert.equal(repo.db.prepare('SELECT count(*) AS n FROM bodies').get().n,1);
    assert.equal(repo.db.prepare('SELECT count(*) AS n FROM resources').get().n,1);
    repo.deleteBatch(second.id);
    assert.equal(repo.db.prepare('SELECT count(*) AS n FROM resources').get().n,0);
  } finally { repo.close(); rmSync(directory,{recursive:true,force:true}); }
});

test('SQLite uses a bounded page cache and file-backed temporary query tables', () => {
  const repo=new Repository({dbPath:':memory:'});
  try {
    assert.equal(repo.db.prepare('PRAGMA cache_size').get().cache_size,-8192);
    assert.equal(repo.db.prepare('PRAGMA temp_store').get().temp_store,1);
    assert.equal(repo.db.prepare('PRAGMA synchronous').get().synchronous,2);
  } finally {repo.close();}
});
