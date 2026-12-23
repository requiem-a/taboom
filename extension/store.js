const DATABASE = 'tabloom';
const VERSION = 1;
const PROFILE = 'profile';
let databasePromise;

function openDatabase() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('batches')) db.createObjectStore('batches', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('bodies')) {
        const bodies = db.createObjectStore('bodies', { keyPath: ['batchId', 'winId', 'tabId'] });
        bodies.createIndex('batchId', 'batchId');
      }
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
    };
    request.onerror = () => {
      databasePromise = undefined;
      reject(request.error || new Error('无法打开本地归档库'));
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); databasePromise = undefined; };
      db.onclose = () => { databasePromise = undefined; };
      resolve(db);
    };
  });
  return databasePromise;
}

/** Resolve only after commit, never from an individual write request's success. */
async function transact(stores, mode, work) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let result;
    let failure;
    let transaction;
    try {
      transaction = mode === 'readwrite'
        ? db.transaction(stores, mode, { durability: 'strict' })
        : db.transaction(stores, mode);
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(failure || transaction.error || new Error('本地保存未完成'));
      // Request errors abort the transaction by default. Rejecting on abort ensures
      // callers can never treat an unsuccessful request as a durable save.
      transaction.onerror = () => {};
      work(transaction, value => { result = value; });
    } catch (error) {
      failure = error;
      if (transaction) {
        try { transaction.abort(); } catch { reject(error); }
      } else reject(error);
    }
  });
}

function settingKey(key) {
  if (typeof key !== 'string') throw new TypeError('设置名称必须是字符串');
  return `setting:${key}`;
}

export async function initProfile(browser = 'Chrome') {
  return transact(['settings'], 'readwrite', (transaction, done) => {
    const store = transaction.objectStore('settings');
    const request = store.get(PROFILE);
    request.onsuccess = () => {
      if (request.result?.value?.id) { done(request.result.value); return; }
      const id = crypto.randomUUID();
      const profile = { id, name: `${browser} ${id.replaceAll('-', '').slice(0, 4)}` };
      store.add({ key: PROFILE, value: profile });
      done(profile);
    };
  });
}

export async function renameProfile(name) {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed || trimmed.length > 100) throw new TypeError('Profile 名称需要 1 到 100 个字符');
  await initProfile();
  return transact(['settings'], 'readwrite', (transaction, done) => {
    const store = transaction.objectStore('settings');
    const request = store.get(PROFILE);
    request.onsuccess = () => {
      const profile = { id: request.result.value.id, name: trimmed };
      store.put({ key: PROFILE, value: profile });
      done(profile);
    };
  });
}

function splitBatch(batch, profile) {
  if (!batch || typeof batch.id !== 'string' || !batch.id || !Array.isArray(batch.windows)) {
    throw new TypeError('无效的归档批次');
  }
  const metadata = structuredClone(batch);
  metadata.profileId ||= profile.id;
  metadata.profileName ||= metadata.profileId === profile.id ? profile.name : metadata.profileId;
  metadata.browser ||= 'Chrome';
  const bodies = [];
  const windowIds = new Set();
  for (const win of metadata.windows) {
    if (!win || !['number', 'string'].includes(typeof win.id) || !Array.isArray(win.tabs) || windowIds.has(win.id)) {
      throw new TypeError('归档中的窗口标识无效或重复');
    }
    windowIds.add(win.id);
    const tabIds = new Set();
    for (const tab of win.tabs) {
      if (!tab || !['number', 'string'].includes(typeof tab.id) || tabIds.has(tab.id)) {
        throw new TypeError('归档中的标签标识无效或重复');
      }
      tabIds.add(tab.id);
      const text = typeof tab.text === 'string' ? tab.text : undefined;
      tab.hasText = Boolean(text);
      delete tab.text;
      if (text !== undefined) bodies.push({ batchId: metadata.id, winId: win.id, tabId: tab.id, text });
    }
  }
  return { metadata, bodies };
}

/** Immutable insert. Text and metadata share the same strict transaction. */
export async function putBatch(batch) {
  const profile = await initProfile(batch?.browser || 'Chrome');
  const { metadata, bodies } = splitBatch(batch, profile);
  return transact(['batches', 'bodies'], 'readwrite', (transaction, done) => {
    const batches = transaction.objectStore('batches');
    const request = batches.get(metadata.id);
    request.onsuccess = () => {
      if (request.result) { done(false); return; }
      batches.add(metadata);
      const bodyStore = transaction.objectStore('bodies');
      for (const body of bodies) bodyStore.add(body);
      done(true);
    };
  });
}

/** The dashboard can render metadata without loading page bodies into memory. */
export async function listBatches() {
  return transact(['batches'], 'readonly', (transaction, done) => {
    const request = transaction.objectStore('batches').getAll();
    request.onsuccess = () => done(request.result.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)));
  });
}

/** Read one snapshot without loading its page bodies. */
export async function getBatchMetadata(id) {
  return transact(['batches'], 'readonly', (transaction, done) => {
    const request = transaction.objectStore('batches').get(id);
    request.onsuccess = () => done(request.result ?? null);
  });
}

export async function getBatch(id) {
  return transact(['batches', 'bodies'], 'readonly', (transaction, done) => {
    const request = transaction.objectStore('batches').get(id);
    request.onsuccess = () => {
      const batch = request.result;
      if (!batch) { done(null); return; }
      const tabs = new Map(batch.windows.map(win => [win.id, new Map(win.tabs.map(tab => [tab.id, tab]))]));
      const bodies = transaction.objectStore('bodies').index('batchId').openCursor(IDBKeyRange.only(id));
      bodies.onsuccess = () => {
        const cursor = bodies.result;
        if (!cursor) { done(batch); return; }
        const body = cursor.value;
        const tab = tabs.get(body.winId)?.get(body.tabId);
        if (tab) tab.text = body.text;
        cursor.continue();
      };
    };
  });
}

export async function saveSummary(batchId, winId, tabId, summary) {
  if (typeof summary !== 'string') throw new TypeError('摘要必须是字符串');
  return transact(['batches'], 'readwrite', (transaction, done) => {
    const store = transaction.objectStore('batches');
    const request = store.get(batchId);
    request.onsuccess = () => {
      const batch = request.result;
      const tab = batch?.windows.find(win => win.id === winId)?.tabs.find(item => item.id === tabId);
      if (!tab) { done(false); return; }
      tab.summary = summary;
      store.put(batch);
      done(true);
    };
  });
}

export async function deleteBatch(id) {
  return transact(['batches', 'bodies'], 'readwrite', (transaction, done) => {
    const batches = transaction.objectStore('batches');
    const request = batches.get(id);
    request.onsuccess = () => {
      done(Boolean(request.result));
      batches.delete(id);
      const bodies = transaction.objectStore('bodies').index('batchId').openCursor(IDBKeyRange.only(id));
      bodies.onsuccess = () => {
        const cursor = bodies.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
    };
  });
}

export async function getSetting(key) {
  const storedKey = settingKey(key);
  return transact(['settings'], 'readonly', (transaction, done) => {
    const request = transaction.objectStore('settings').get(storedKey);
    request.onsuccess = () => done(request.result?.value);
  });
}

export async function setSetting(key, value) {
  const storedKey = settingKey(key);
  return transact(['settings'], 'readwrite', (transaction, done) => {
    transaction.objectStore('settings').put({ key: storedKey, value });
    done(true);
  });
}
