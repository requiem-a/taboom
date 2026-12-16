const PROFILE_PREFIX = 'tabloom-';
const PROFILE_SUFFIX = '.json';
const REQUEST_PREFIX = 'tabloom-request-';
const REQUEST_SUFFIX = '.json';
const SCHEMA = 1;
const REQUEST_MAX_AGE = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BROWSERS = new Set(['Chrome', 'Edge']);

function assertDirectory(handle) {
  if (!handle || handle.kind !== 'directory' || typeof handle.getFileHandle !== 'function'
      || typeof handle.removeEntry !== 'function' || typeof handle.entries !== 'function') {
    throw new TypeError('请选择有效的归档目录');
  }
}

function validUUID(value) {
  return typeof value === 'string' && UUID.test(value);
}

function safeName(value, field = '名称', max = 100) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new TypeError(`${field}无效`);
  return value.trim();
}

function validBrowser(value) {
  if (!BROWSERS.has(value)) throw new TypeError('仅支持 Chrome 或 Edge');
  return value;
}

function validDirectoryLabel(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || !/^(Default|Profile [1-9]\d*)$/.test(value)) {
    throw new TypeError('Profile 文件夹名称无效');
  }
  return value;
}

function safeWebURL(value) {
  if (typeof value !== 'string' || value.length > 16_384) return false;
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol) && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function validTabId(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function validSelection(selection) {
  if (!selection || !validUUID(selection.batchId)) return false;
  if (selection.winId !== undefined && !validTabId(selection.winId)) return false;
  if (selection.tabId !== undefined && (!validTabId(selection.tabId) || selection.winId === undefined)) return false;
  return true;
}

function batchTime(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 8.64e15;
}

function cleanTab(tab) {
  if (!tab || typeof tab !== 'object' || !validTabId(tab.id) || !safeWebURL(tab.url)) throw new TypeError('标签记录无效');
  if ((tab.title !== undefined && typeof tab.title !== 'string')
      || (tab.index !== undefined && !validTabId(tab.index))
      || (tab.active !== undefined && typeof tab.active !== 'boolean')
      || (tab.pinned !== undefined && typeof tab.pinned !== 'boolean')) throw new TypeError('标签字段无效');
  const result = { id: tab.id, url: tab.url };
  if (typeof tab.title === 'string') result.title = tab.title.slice(0, 1000);
  if (Number.isSafeInteger(tab.index) && tab.index >= 0) result.index = tab.index;
  result.active = Boolean(tab.active);
  result.pinned = Boolean(tab.pinned);
  return result;
}

function cleanBatch(batch, profile) {
  if (!batch || typeof batch !== 'object' || !validUUID(batch.id) || !batchTime(batch.createdAt)
      || batch.profileId !== profile.id || batch.browser !== profile.browser || !Array.isArray(batch.windows)) {
    throw new TypeError('批次与当前 Profile 不匹配或格式无效');
  }
  const windows = [];
  const seenWindows = new Set();
  for (const window of batch.windows) {
    if (!window || !validTabId(window.id) || seenWindows.has(window.id) || !Array.isArray(window.tabs)
        || (window.focused !== undefined && typeof window.focused !== 'boolean')) {
      throw new TypeError('窗口记录无效');
    }
    seenWindows.add(window.id);
    const seenTabs = new Set();
    const tabs = window.tabs.map(tab => {
      if (seenTabs.has(tab?.id)) throw new TypeError('窗口中的标签 ID 重复');
      seenTabs.add(tab?.id);
      return cleanTab(tab);
    });
    windows.push({ id: window.id, focused: Boolean(window.focused), tabs });
  }
  return {
    id: batch.id, createdAt: batch.createdAt, browser: profile.browser,
    profileId: profile.id, profileName: safeName(batch.profileName ?? profile.name, '来源 Profile 名称'),
    windows
  };
}

function profileRecord(data) {
  try {
    if (!data || data.schema !== SCHEMA || data.type !== 'profile' || !validUUID(data.id)
        || !Array.isArray(data.batches)) return null;
    const profile = { id: data.id, name: safeName(data.name), browser: validBrowser(data.browser),
      directory: validDirectoryLabel(data.directory) };
    const seen = new Set();
    const batches = data.batches.map(batch => {
      if (seen.has(batch?.id)) throw new TypeError('重复批次');
      seen.add(batch?.id);
      return cleanBatch(batch, profile);
    });
    return { ...profile, batches };
  } catch { return null; }
}

async function writeJSON(dir, name, value) {
  const file = await dir.getFileHandle(name, { create: true });
  const writer = await file.createWritable();
  try {
    await writer.write(JSON.stringify(value));
    await writer.close();
  } catch (error) {
    try { await writer.abort(); } catch { /* preserve the original write failure */ }
    throw error;
  }
}

async function* namedEntries(dir, prefix, suffix) {
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind === 'file' && name.startsWith(prefix) && name.endsWith(suffix)) yield [name, handle];
  }
}

/** Write the caller's metadata file. Other profile files and non-TabOOM files are untouched. */
export async function publish(dir, profile, batches) {
  assertDirectory(dir);
  if (!profile || !validUUID(profile.id)) throw new TypeError('Profile ID 必须是 UUID');
  const cleanProfile = {
    id: profile.id, name: safeName(profile.name, 'Profile 名称'),
    browser: validBrowser(profile.browser), directory: validDirectoryLabel(profile.directory)
  };
  if (!Array.isArray(batches)) throw new TypeError('批次列表必须是数组');
  const cleanBatches = [];
  const seenBatches = new Set();
  for (const batch of batches) {
    const clean = cleanBatch(batch, cleanProfile);
    if (seenBatches.has(clean.id)) throw new TypeError('批次 ID 重复');
    seenBatches.add(clean.id);
    cleanBatches.push(clean);
  }
  const document = { schema: SCHEMA, type: 'profile', ...cleanProfile, batches: cleanBatches };
  await writeJSON(dir, `${PROFILE_PREFIX}${cleanProfile.id}${PROFILE_SUFFIX}`, document);
  return true;
}

/** Read only namespaced profile files and treat all their contents as untrusted display data. */
export async function peers(dir, myId) {
  assertDirectory(dir);
  if (!validUUID(myId)) throw new TypeError('本地 Profile ID 必须是 UUID');
  const result = [];
  for await (const [filename, handle] of namedEntries(dir, PROFILE_PREFIX, PROFILE_SUFFIX)) {
    const idFromName = filename.slice(PROFILE_PREFIX.length, -PROFILE_SUFFIX.length);
    if (!validUUID(idFromName) || idFromName === myId) continue;
    try {
      const profile = profileRecord(await (await handle.getFile()).text().then(JSON.parse));
      if (profile && profile.id === idFromName) result.push(profile);
    } catch { /* malformed and concurrently written peers are ignored */ }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function cleanParticipant(participant) {
  if (!participant || !validUUID(participant.id)) throw new TypeError('Profile ID 无效');
  return { id: participant.id, name: safeName(participant.name, 'Profile 名称'), browser: validBrowser(participant.browser) };
}

/** Send a request using original IDs only. The receiver resolves the IDs locally. */
export async function sendRequest(dir, from, target, selection) {
  assertDirectory(dir);
  const sender = cleanParticipant(from);
  const recipient = cleanParticipant(target);
  if (sender.id === recipient.id) throw new TypeError('不能向当前 Profile 发送请求');
  if (!validSelection(selection)) throw new TypeError('选择的批次、窗口或标签无效');
  const request = {
    id: crypto.randomUUID(), fromId: sender.id, fromName: sender.name,
    targetId: recipient.id, batchId: selection.batchId, createdAt: Date.now(),
    ...(selection.winId !== undefined ? { winId: selection.winId } : {}),
    ...(selection.tabId !== undefined ? { tabId: selection.tabId } : {})
  };
  await writeJSON(dir, `${REQUEST_PREFIX}${request.id}${REQUEST_SUFFIX}`, { schema: SCHEMA, type: 'request', ...request });
  return request;
}

function requestRecord(data) {
  if (!data || data.schema !== SCHEMA || data.type !== 'request'
      || !validUUID(data.id) || !validUUID(data.fromId) || !validUUID(data.targetId)
      || data.fromId === data.targetId || typeof data.fromName !== 'string' || !data.fromName.trim()
      || data.fromName.length > 100
      || !Number.isSafeInteger(data.createdAt) || !validSelection(data)) return null;
  return { id: data.id, fromId: data.fromId, fromName: data.fromName,
    targetId: data.targetId, batchId: data.batchId,
    ...(data.winId !== undefined ? { winId: data.winId } : {}),
    ...(data.tabId !== undefined ? { tabId: data.tabId } : {}), createdAt: data.createdAt };
}

/** Return unexpired incoming requests only. A shared file cannot grant any local browser capability. */
export async function requests(dir, myId) {
  assertDirectory(dir);
  if (!validUUID(myId)) throw new TypeError('本地 Profile ID 必须是 UUID');
  const now = Date.now();
  const result = [];
  for await (const [filename, handle] of namedEntries(dir, REQUEST_PREFIX, REQUEST_SUFFIX)) {
    const idFromName = filename.slice(REQUEST_PREFIX.length, -REQUEST_SUFFIX.length);
    if (!validUUID(idFromName)) continue;
    try {
      const request = requestRecord(await (await handle.getFile()).text().then(JSON.parse));
      if (!request || request.id !== idFromName || request.targetId !== myId
          || request.createdAt > now || now - request.createdAt > REQUEST_MAX_AGE) continue;
      result.push(request);
    } catch { /* malformed requests are ignored */ }
  }
  return result.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** Dismiss a request by a UUID-derived filename. Never accept a supplied path. */
export async function dismiss(dir, request) {
  assertDirectory(dir);
  if (!request || !validUUID(request.id)) throw new TypeError('请求 ID 无效');
  const name = `${REQUEST_PREFIX}${request.id}${REQUEST_SUFFIX}`;
  try {
    await dir.removeEntry(name);
    return true;
  } catch (error) {
    if (error?.name === 'NotFoundError') return false;
    throw error;
  }
}

/** Remove just this installation's profile file. */
export async function unpublish(dir, myId) {
  assertDirectory(dir);
  if (!validUUID(myId)) throw new TypeError('本地 Profile ID 必须是 UUID');
  const name = `${PROFILE_PREFIX}${myId}${PROFILE_SUFFIX}`;
  try {
    await dir.removeEntry(name);
    return true;
  } catch (error) {
    if (error?.name === 'NotFoundError') return false;
    throw error;
  }
}

/** Resolve a request solely against local archived IDs. URLs always come from local storage. */
export function selectOriginal(request, myId, localBatches) {
  if (!requestRecord({ schema: SCHEMA, type: 'request', ...request })
      || request.targetId !== myId || !Array.isArray(localBatches)) return [];
  const batch = localBatches.find(item => item?.id === request.batchId && item.profileId === myId);
  if (!batch || !Array.isArray(batch.windows)) return [];
  const windows = request.winId === undefined
    ? batch.windows
    : batch.windows.filter(window => window?.id === request.winId);
  return windows.flatMap(window => {
    if (!window || !Array.isArray(window.tabs)) return [];
    const tabs = request.tabId === undefined
      ? window.tabs
      : window.tabs.filter(tab => tab?.id === request.tabId);
    return tabs.length ? [{ ...window, tabs }] : [];
  });
}
