import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pageKey, siteKey } from '../extension/library.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase();
function fail(message, status = 400, code) { const error = new Error(message); error.status = status; if (code) error.code = code; throw error; }
function uuid(value) { if (typeof value !== 'string' || !UUID.test(value)) fail('Invalid UUID'); return value.toLowerCase(); }
function integer(value) { return Number.isSafeInteger(value) && value >= 0; }
function name(value) { if (typeof value !== 'string' || !value.trim() || value.trim().length > 100) fail('Invalid profile name'); return value.trim(); }
function directory(value = '') { if (typeof value !== 'string' || (value && !/^(Default|Profile [1-9]\d*)$/.test(value))) fail('Invalid profile directory'); return value; }
function publicProfile(row) {
  return row ? { id: row.id, name: row.name, browser: row.browser, directory: row.directory, createdAt: row.createdAt, lastSeenAt: row.lastSeenAt } : null;
}
function webpage(value) {
  if (typeof value !== 'string' || value.length > 16384 || !pageKey(value)) fail('Invalid HTTP(S) URL');
  const url = new URL(value);
  if (url.username || url.password) fail('URL credentials are not accepted');
  return value;
}
function publicTab(tab, includeText) {
  const result = { id: tab.id, url: tab.url, title: tab.title, index: tab.tabIndex,
    pinned: Boolean(tab.pinned), active: Boolean(tab.active), hasText: Boolean(tab.hasText), truncated: Boolean(tab.truncated) };
  if (tab.contentStatus !== null) result.contentStatus = tab.contentStatus;
  if (tab.summary) result.summary = tab.summary;
  if (includeText && typeof tab.text === 'string') result.text = tab.text;
  return result;
}

/** Local SQLite archive. Every occurrence keeps its original profile/window/tab identity. */
export class Repository {
  #db;
  #dbPath;
  #maxDbBytes;
  constructor({ dbPath, maxDbBytes } = {}) {
    if (typeof dbPath !== 'string' || !dbPath) fail('dbPath is required');
    if (dbPath !== ':memory:') mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    this.#dbPath = dbPath;
    this.#maxDbBytes = Number.isInteger(maxDbBytes) && maxDbBytes > 0 ? maxDbBytes : 0;
    this.#db = new DatabaseSync(dbPath);
    this.#db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      PRAGMA secure_delete=ON;
      PRAGMA cache_size=-8192; PRAGMA temp_store=FILE;
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, browser TEXT NOT NULL, directory TEXT NOT NULL,
        createdAt INTEGER NOT NULL, lastSeenAt INTEGER NOT NULL, authHash TEXT
      );
      CREATE TABLE IF NOT EXISTS batches (
        id TEXT PRIMARY KEY, profileId TEXT NOT NULL REFERENCES profiles(id), createdAt INTEGER NOT NULL,
        profileName TEXT NOT NULL, browser TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS batch_order ON batches(createdAt DESC,id DESC);
      CREATE INDEX IF NOT EXISTS batch_profile ON batches(profileId,createdAt DESC,id DESC);
      CREATE TABLE IF NOT EXISTS windows (
        batchId TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE, id INTEGER NOT NULL,
        position INTEGER NOT NULL, focused INTEGER NOT NULL,
        PRIMARY KEY(batchId,id)
      );
      CREATE TABLE IF NOT EXISTS resources (key TEXT PRIMARY KEY, site TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS occurrences (
        batchId TEXT NOT NULL, winId INTEGER NOT NULL, id INTEGER NOT NULL, position INTEGER NOT NULL,
        resourceKey TEXT NOT NULL REFERENCES resources(key), url TEXT NOT NULL, title TEXT NOT NULL,
        tabIndex INTEGER NOT NULL, pinned INTEGER NOT NULL, active INTEGER NOT NULL,
        contentStatus TEXT, truncated INTEGER NOT NULL, hasText INTEGER NOT NULL, summary TEXT NOT NULL DEFAULT '', search TEXT NOT NULL,
        PRIMARY KEY(batchId,winId,id), FOREIGN KEY(batchId,winId) REFERENCES windows(batchId,id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS occurrence_resource ON occurrences(resourceKey);
      CREATE TABLE IF NOT EXISTS bodies (
        batchId TEXT NOT NULL, winId INTEGER NOT NULL, tabId INTEGER NOT NULL, text TEXT NOT NULL, search TEXT NOT NULL,
        PRIMARY KEY(batchId,winId,tabId), FOREIGN KEY(batchId,winId,tabId) REFERENCES occurrences(batchId,winId,id) ON DELETE CASCADE
      );`);
    this.#db.exec('DROP INDEX IF EXISTS occurrence_resource; CREATE INDEX IF NOT EXISTS occurrence_resource_batch ON occurrences(resourceKey,batchId,winId,position); CREATE INDEX IF NOT EXISTS occurrence_batch_position ON occurrences(batchId,winId,position)');
    this.#db.exec('CREATE TEMP TABLE IF NOT EXISTS taboom_query_resources(key TEXT PRIMARY KEY) WITHOUT ROWID');
  }
  get db() { return this.#db; }
  close() { this.#db.close(); }
  #storedBytes() {
    if (this.#dbPath === ':memory:' || !this.#maxDbBytes) return 0;
    const { bytes } = this.#db.prepare('SELECT page_count*page_size AS bytes FROM pragma_page_count(), pragma_page_size()').get();
    let writeAhead = 0;
    try { writeAhead = statSync(this.#dbPath + '-wal').size; } catch {}
    return bytes + writeAhead;
  }
  #assertCapacity() {
    if (!this.#maxDbBytes) return;
    if (this.#storedBytes() > this.#maxDbBytes) fail('Archive storage limit reached', 507, 'STORAGE_LIMIT');
  }
  /** Retention is opt-in; the caller decides how long browsing history may persist. */
  pruneOlderThan(days, now = Date.now()) {
    if (!Number.isInteger(days) || days < 1) fail('Retention days must be a positive integer');
    const cutoff = now - days * 86_400_000;
    return this.#transaction(() => {
      const removed = this.#db.prepare('DELETE FROM batches WHERE createdAt<?').run(cutoff).changes;
      this.#db.exec('DELETE FROM resources WHERE NOT EXISTS(SELECT 1 FROM occurrences WHERE resourceKey=resources.key)');
      return removed;
    });
  }
  #transaction(run) {
    this.#db.exec('BEGIN IMMEDIATE');
    try { const value = run(); this.#db.exec('COMMIT'); return value; }
    catch (error) { this.#db.exec('ROLLBACK'); throw error; }
  }
  registerProfile(input) {
    if (!input || typeof input !== 'object') fail('Profile is required');
    const id = uuid(input.id), cleanName = name(input.name), folder = directory(input.directory);
    if (!['Chrome', 'Edge'].includes(input.browser)) fail('Unsupported browser');
    return this.#transaction(() => {
      const old = this.#db.prepare('SELECT * FROM profiles WHERE id=?').get(id);
      if (old && old.browser !== input.browser) fail('Profile browser cannot change', 409);
      const now = Date.now();
      if (old) this.#db.prepare('UPDATE profiles SET name=?,directory=?,lastSeenAt=? WHERE id=?').run(cleanName, folder, now, id);
      else this.#db.prepare('INSERT INTO profiles(id,name,browser,directory,createdAt,lastSeenAt) VALUES(?,?,?,?,?,?)')
        .run(id, cleanName, input.browser, folder, now, now);
      return this.getProfile(id);
    });
  }
  getProfile(id) { id = uuid(id); return publicProfile(this.#db.prepare('SELECT * FROM profiles WHERE id=?').get(id)); }
  listProfiles() { return this.#db.prepare('SELECT * FROM profiles ORDER BY lastSeenAt DESC,id').all().map(publicProfile); }
  touchProfile(id, now = Date.now()) {
    id = uuid(id);
    if (!integer(now) || now > 8.64e15) fail('Invalid heartbeat time');
    return this.#db.prepare('UPDATE profiles SET lastSeenAt=? WHERE id=?').run(now,id).changes > 0;
  }
  setAuthHash(id, hash) {
    id = uuid(id);
    if (hash !== null && (typeof hash !== 'string' || !hash || hash.length > 1024)) fail('Invalid authentication hash');
    if (!this.getProfile(id)) fail('Profile not found', 404);
    this.#db.prepare('UPDATE profiles SET authHash=? WHERE id=?').run(hash, id);
    return true;
  }
  getAuthHash(id) { id = uuid(id); return this.#db.prepare('SELECT authHash FROM profiles WHERE id=?').get(id)?.authHash ?? null; }
  insertBatch(input) {
    if (!input || typeof input !== 'object') fail('Batch is required');
    input = { ...input, id: uuid(input.id), profileId: uuid(input.profileId) };
    if (!integer(input.createdAt) || input.createdAt > 8.64e15 || !Array.isArray(input.windows) || !input.windows.length || input.windows.length > 100) fail('Invalid batch');
    // A future timestamp would pin a page at the top of every "most recent"
    // query forever, so the archive time can never run ahead of the server.
    input.createdAt = Math.min(input.createdAt, Date.now());
    const profile = this.getProfile(input.profileId);
    if (!profile) fail('Profile not found', 404);
    if (input.browser !== undefined && input.browser !== profile.browser) fail('Batch browser mismatch');
    const seenWindows = new Set();
    let totalTabs = 0;
    for (const win of input.windows) {
      if (!win || !integer(win.id) || seenWindows.has(win.id) || !Array.isArray(win.tabs) || !win.tabs.length
        || (win.focused !== undefined && typeof win.focused !== 'boolean')) fail('Invalid or duplicate window');
      seenWindows.add(win.id);
      totalTabs += win.tabs.length;
      if (totalTabs > 2000) fail('A batch may contain at most 2000 tabs');
      const seenTabs = new Set();
      for (const tab of win.tabs) {
        if (!tab || !integer(tab.id) || seenTabs.has(tab.id)) fail('Invalid or duplicate tab');
        seenTabs.add(tab.id); webpage(tab.url);
        if ((tab.title !== undefined && (typeof tab.title !== 'string' || tab.title.length > 10000))
          || (tab.index !== undefined && !integer(tab.index))
          || ['pinned', 'active', 'truncated'].some(field => tab[field] !== undefined && typeof tab[field] !== 'boolean')
          || (tab.text !== undefined && (typeof tab.text !== 'string' || tab.text.length > 120000))
          || (tab.contentStatus !== undefined && !['saved','skipped','discarded','unavailable'].includes(tab.contentStatus))) fail('Invalid tab fields');
      }
    }
    return this.#transaction(() => {
      this.#assertCapacity();
      if (this.#db.prepare('SELECT 1 FROM batches WHERE id=?').get(input.id)) fail('Batch ID already exists', 409);
      this.#db.prepare('INSERT INTO batches VALUES(?,?,?,?,?)').run(input.id, profile.id, input.createdAt, profile.name, profile.browser);
      const addWindow = this.#db.prepare('INSERT INTO windows VALUES(?,?,?,?)');
      const addResource = this.#db.prepare('INSERT OR IGNORE INTO resources VALUES(?,?)');
      const addTab = this.#db.prepare(`INSERT INTO occurrences(batchId,winId,id,position,resourceKey,url,title,tabIndex,pinned,active,
        contentStatus,truncated,hasText,search) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      const addBody = this.#db.prepare('INSERT INTO bodies VALUES(?,?,?,?,?)');
      input.windows.forEach((win, wi) => {
        addWindow.run(input.id, win.id, wi, Number(Boolean(win.focused)));
        win.tabs.forEach((tab, ti) => {
          const key = pageKey(tab.url), site = siteKey(tab.url), title = tab.title ?? tab.url;
          addResource.run(key, site);
          addTab.run(input.id, win.id, tab.id, ti, key, tab.url, title, tab.index ?? ti,
            Number(Boolean(tab.pinned)), Number(Boolean(tab.active)), tab.contentStatus ?? null,
            Number(Boolean(tab.truncated)), Number(Boolean(tab.text)), normalize(`${title}\n${tab.url}\n${site}`));
          if (tab.text !== undefined) addBody.run(input.id, win.id, tab.id, tab.text, normalize(tab.text));
        });
      });
      this.#db.prepare('UPDATE profiles SET lastSeenAt=? WHERE id=?').run(Date.now(), profile.id);
      return this.getBatch(input.id);
    });
  }
  putBatch(input) { return this.insertBatch(input); }
  #getBatches(ids,{includeText=false}={}) {
    if(!ids.length)return [];
    const query=this.#db.prepare(`SELECT b.id AS batchId,b.profileId,b.createdAt,b.profileName,b.browser,
      w.id AS winId,w.position AS windowPosition,w.focused,
      o.id AS tabId,o.url,o.title,o.tabIndex,o.pinned,o.active,o.contentStatus,o.truncated,o.hasText,o.summary
      ${includeText?',body.text AS text':''}
      FROM batches b JOIN windows w ON w.batchId=b.id
      JOIN occurrences o ON o.batchId=w.batchId AND o.winId=w.id
      ${includeText?'LEFT JOIN bodies body ON body.batchId=o.batchId AND body.winId=o.winId AND body.tabId=o.id':''}
      WHERE b.id IN (${ids.map(()=>'?').join(',')})
      ORDER BY b.createdAt DESC,b.id DESC,w.position,o.position`);
    const batches=new Map(),windows=new Map();
    for(const row of query.all(...ids)){
      let batch=batches.get(row.batchId);
      if(!batch){
        batch={id:row.batchId,profileId:row.profileId,createdAt:row.createdAt,
          profileName:row.profileName,browser:row.browser,windows:[]};
        batches.set(row.batchId,batch);
      }
      const key=row.batchId+':'+row.winId;
      let win=windows.get(key);
      if(!win){
        win={id:row.winId,focused:Boolean(row.focused),tabs:[]};
        windows.set(key,win);batch.windows.push(win);
      }
      win.tabs.push(publicTab({id:row.tabId,...row,text:row.text},includeText));
    }
    return ids.map(id=>batches.get(id)).filter(Boolean);
  }
  getBatch(id, { includeText = false } = {}) {
    id = uuid(id);
    return this.#getBatches([id],{includeText})[0]??null;
  }
  listBatches({ profileId = '', limit = 50, cursor = '' } = {}) {
    if (profileId) profileId = uuid(profileId);
    if (!integer(limit) || limit < 1 || limit > 200) fail('limit must be between 1 and 200');
    const clauses = [], values = [];
    if (profileId) { clauses.push('profileId=?'); values.push(profileId); }
    if (cursor) {
      let decoded;
      try { decoded = JSON.parse(Buffer.from(cursor,'base64url').toString()); } catch { fail('Invalid pagination cursor'); }
      if (!Array.isArray(decoded) || decoded.length !== 2 || !integer(decoded[0])) fail('Invalid pagination cursor');
      const cursorId = uuid(decoded[1]); clauses.push('(createdAt<? OR (createdAt=? AND id<?))'); values.push(decoded[0], decoded[0], cursorId);
    }
    const rows = this.#db.prepare(`SELECT id,createdAt FROM batches ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
      ORDER BY createdAt DESC,id DESC LIMIT ?`).all(...values,limit+1);
    const more = rows.length > limit, selected = rows.slice(0,limit), last = selected.at(-1);
    return { items: this.#getBatches(selected.map(row=>row.id)), nextCursor: more ? Buffer.from(JSON.stringify([last.createdAt,last.id])).toString('base64url') : null };
  }
  deleteBatch(id) {
    id = uuid(id);
    return this.#transaction(() => {
      const deleted = this.#db.prepare('DELETE FROM batches WHERE id=?').run(id).changes > 0;
      this.#db.exec('DELETE FROM resources WHERE NOT EXISTS(SELECT 1 FROM occurrences WHERE resourceKey=resources.key)');
      return deleted;
    });
  }
  getTab(batchId, winId, tabId, { includeText = true } = {}) {
    batchId = uuid(batchId);
    if (!integer(winId) || !integer(tabId)) fail('Invalid tab ID');
    const row = this.#db.prepare(`SELECT o.*${includeText ? ',b.text' : ''} FROM occurrences o ${includeText
      ? 'LEFT JOIN bodies b ON b.batchId=o.batchId AND b.winId=o.winId AND b.tabId=o.id' : ''}
      WHERE o.batchId=? AND o.winId=? AND o.id=?`).get(batchId,winId,tabId);
    return row ? publicTab(row,includeText) : null;
  }
  saveSummary(batchId, winId, tabId, summary) {
    batchId = uuid(batchId);
    if (!integer(winId) || !integer(tabId) || typeof summary !== 'string' || summary.length > 100000) fail('Invalid summary');
    const tab = this.getTab(batchId,winId,tabId,{includeText:false});
    if (!tab) return false;
    const search = normalize(`${tab.title}\n${tab.url}\n${siteKey(tab.url)}\n${summary}`);
    return this.#db.prepare('UPDATE occurrences SET summary=?,search=? WHERE batchId=? AND winId=? AND id=?').run(summary,search,batchId,winId,tabId).changes > 0;
  }
  #librarySelection({ profileId = '', query = '', site = '' } = {}) {
    if (profileId) profileId = uuid(profileId);
    if (typeof query !== 'string' || query.length > 1000 || typeof site !== 'string' || site.length > 255) fail('Invalid library filter');
    const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
    if (terms.length > 32) fail('Search queries may contain at most 32 terms');
    const where = [
      'EXISTS (SELECT 1 FROM occurrences o JOIN batches b ON b.id=o.batchId LEFT JOIN bodies body ON body.batchId=o.batchId AND body.winId=o.winId AND body.tabId=o.id WHERE o.resourceKey=r.key AND (?=\'\' OR b.profileId=?) AND (instr(o.search,?)>0 OR instr(body.search,?)>0))'
    ];
    const parameters = [];
    for (const term of terms) {
      where.push('EXISTS (SELECT 1 FROM occurrences o JOIN batches b ON b.id=o.batchId LEFT JOIN bodies body ON body.batchId=o.batchId AND body.winId=o.winId AND body.tabId=o.id WHERE o.resourceKey=r.key AND (?=\'\' OR b.profileId=?) AND (instr(o.search,?)>0 OR instr(body.search,?)>0))');
      parameters.push(profileId,profileId,term,term);
    }
    return {
      profileId,site,terms,where: terms.length ? where.slice(1).join(' AND ') : '1=1',
      parameters,filterParameters: profileId ? [profileId] : [],
      scoped: profileId ? 'b.profileId=?' : '1=1'
    };
  }
  #populateLibraryMatches(selection) {
    this.#db.exec('DELETE FROM temp.taboom_query_resources');
    this.#db.prepare(`INSERT INTO temp.taboom_query_resources(key)
      SELECT r.key FROM resources r WHERE ${selection.site ? 'r.site=? AND ' : ''}${selection.where}`)
      .run(...(selection.site ? [selection.site] : []),...selection.parameters);
  }
  #libraryTotals(selection,{includeSites=true}={}) {
    const counts=this.#db.prepare(`SELECT COUNT(*) AS tabs,COUNT(DISTINCT o.resourceKey) AS pages,
      COUNT(DISTINCT r.site) AS sites,COUNT(DISTINCT o.batchId) AS batches,
      COUNT(DISTINCT o.batchId||':'||o.winId) AS windows,COUNT(DISTINCT b.profileId) AS profiles
      FROM occurrences o JOIN batches b ON b.id=o.batchId JOIN windows w ON w.batchId=o.batchId AND w.id=o.winId
      JOIN resources r ON r.key=o.resourceKey JOIN temp.taboom_query_resources m ON m.key=o.resourceKey
      WHERE ${selection.scoped}`).get(...selection.filterParameters);
    const publicCounts={tabs:counts.tabs,pages:counts.pages,sites:counts.sites,batches:counts.batches,
      windows:counts.windows,profiles:counts.profiles};
    const sites=includeSites?this.#db.prepare(`SELECT r.site,MAX(b.createdAt) AS latest,COUNT(*) AS tabs,
      COUNT(DISTINCT o.resourceKey) AS pages,COUNT(DISTINCT o.batchId) AS batches,
      COUNT(DISTINCT o.batchId||':'||o.winId) AS windows,
      COUNT(DISTINCT strftime('%Y-%m-%d',b.createdAt / 1000.0,'unixepoch')) AS days,
      COUNT(DISTINCT b.profileId) AS profiles
      FROM occurrences o JOIN batches b ON b.id=o.batchId JOIN resources r ON r.key=o.resourceKey
      JOIN temp.taboom_query_resources m ON m.key=o.resourceKey
      WHERE ${selection.scoped} GROUP BY r.site`)
      .all(...selection.filterParameters).map(row=>({
        site:row.site,latest:row.latest,tabs:row.tabs,pages:row.pages,batches:row.batches,
        windows:row.windows,days:row.days,profiles:row.profiles
      })):undefined;
    if(sites)sites.sort((a,b)=>b.batches-a.batches||b.windows-a.windows||b.days-a.days||b.latest-a.latest||a.site.localeCompare(b.site));
    return {counts:publicCounts,sites};
  }
  library({limit=200,cursor=null,includeSites=true,...options} = {}) {
    const selection = this.#librarySelection(options);
    if(!integer(limit)||limit<1||limit>200)fail('limit must be between 1 and 200');
    if(cursor!==null&&(!cursor||!integer(cursor.latest)||typeof cursor.key!=='string'||cursor.key.length>16384))fail('Invalid page cursor');
    this.#populateLibraryMatches(selection);
    try {
      const {counts,sites:siteRows}=this.#libraryTotals(selection,{includeSites});
    if(!counts.pages)return { pages: [], ...(siteRows?{sites:siteRows}:{}), counts, totalPages: 0, nextCursor: null };
    const cursorSql=cursor
      ? 'AND (latest<? OR (latest=? AND key COLLATE BINARY>?))'
      : '';
    const cursorParameters=cursor?[cursor.latest,cursor.latest,cursor.key]:[];
    const summaries=this.#db.prepare(`WITH ranked AS (
      SELECT o.resourceKey AS key,r.site,o.url,o.title,b.createdAt AS latest,
        ROW_NUMBER() OVER(PARTITION BY o.resourceKey ORDER BY b.createdAt DESC,b.id DESC,w.position,o.position) AS rownum
      FROM occurrences o JOIN batches b ON b.id=o.batchId JOIN windows w ON w.batchId=o.batchId AND w.id=o.winId
      JOIN resources r ON r.key=o.resourceKey
      JOIN temp.taboom_query_resources m ON m.key=o.resourceKey
      WHERE ${selection.scoped}
    ),page_rows AS (SELECT key,site,url,title,latest FROM ranked WHERE rownum=1)
      SELECT key,site,url,title,latest FROM page_rows WHERE 1=1 ${cursorSql}
      ORDER BY latest DESC,key COLLATE BINARY LIMIT ?`)
      .all(...selection.filterParameters,...cursorParameters,limit+1)
      .map(row=>({...row,occurrences:[]}));
    const hasMore=summaries.length>limit;
    const selected=summaries.slice(0,limit);
    const nextCursor=hasMore&&selected.length?{latest:selected.at(-1).latest,key:selected.at(-1).key}:null;
    const summaryByKey=new Map(selected.map(page=>[page.key,page]));
    const windows=new Map(),batches=new Map();
    const occurrences=this.#db.prepare(`SELECT o.*,b.createdAt,b.profileId,b.profileName,b.browser,w.position AS windowPosition,w.focused
      FROM occurrences o JOIN batches b ON b.id=o.batchId JOIN windows w ON w.batchId=o.batchId AND w.id=o.winId
      WHERE ${selection.scoped} AND o.resourceKey IN (${selected.map(()=>'?').join(',')})
      ORDER BY b.createdAt DESC,b.id DESC,w.position,o.position`)
      .all(...selection.filterParameters,...selected.map(page=>page.key));
    for(const occurrence of occurrences){
      const page=summaryByKey.get(occurrence.resourceKey);
      if(!page)continue;
      let batch=batches.get(occurrence.batchId);
      if(!batch){
        batch={id:occurrence.batchId,profileId:occurrence.profileId,profileName:occurrence.profileName,
          browser:occurrence.browser,createdAt:occurrence.createdAt,windows:[]};
        batches.set(occurrence.batchId,batch);
      }
      const windowKey=occurrence.batchId+':'+occurrence.winId;
      let win=windows.get(windowKey);
      if(!win){
        win={id:occurrence.winId,focused:Boolean(occurrence.focused),tabs:[]};
        windows.set(windowKey,win);batch.windows.push(win);
      }
      const tab=publicTab(occurrence,false);
      win.tabs.push(tab);
      page.occurrences.push({batch,win,tab});
      if(batch.windows[0]!==win) { /* A batch reference keeps other windows reachable in occurrence records. */ }
    }
    for(const page of selected){
      page.windows=new Set(page.occurrences.map(({batch,win})=>batch.id+':'+win.id)).size;
      page.batches=new Set(page.occurrences.map(({batch})=>batch.id)).size;
      page.days=new Set(page.occurrences.map(({batch})=>new Date(batch.createdAt).toISOString().slice(0,10))).size;
    }
      return {pages:selected,...(siteRows?{sites:siteRows}:{}),counts,totalPages:counts.pages,nextCursor};
    } finally { this.#db.exec('DELETE FROM temp.taboom_query_resources'); }
  }
  stats(options = {}) {
    const selection=this.#librarySelection(options);
    this.#populateLibraryMatches(selection);
    try { return this.#libraryTotals(selection); }
    finally { this.#db.exec('DELETE FROM temp.taboom_query_resources'); }
  }
}
