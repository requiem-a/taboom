import { BackendClient, executeCommand } from './backend-client.js';
import { browserName, capture, listWindows, previewWindows, restoreWindows } from './capture.js';
import { initProfile, putBatch } from './store.js';

const CONFIG = 'backendAgent';
const OUTCOME = 'backendAgentLastOutcome';
const LOCK = 'backend-agent';
let running;
let clientCache;
let previewCache;

async function exclusive(work, skipBusy = false) {
  const locks = globalThis.navigator?.locks;
  if (locks?.request) {
    return locks.request(LOCK, ...(skipBusy ? [{ ifAvailable: true }] : []), lock => {
      if (!lock) return { status: 'busy' };
      return work();
    });
  }
  if (running) {
    if (skipBusy) return { status: 'busy' };
    await running;
    return exclusive(work, skipBusy);
  }
  const task = Promise.resolve().then(work);
  running = task;
  try { return await task; }
  finally { if (running === task) running = undefined; }
}

function clientFor(config) {
  if (clientCache?.config?.baseUrl === config.baseUrl && clientCache.config.profileId === config.profileId && clientCache.config.token === config.token) return clientCache.client;
  const client = new BackendClient(config);
  clientCache = { config: { baseUrl: client.baseUrl, profileId: client.profileId, token: config.token }, client };
  return client;
}

async function currentProfile(config) {
  const me = await initProfile(browserName());
  if (!config || config.profileId !== me.id) throw new Error('后端配置与当前 Profile 不匹配');
  return me;
}

function safeOutcome(value) {
  if (!value || typeof value !== 'object') return null;
  const result = {};
  if (value.result && typeof value.result === 'object') {
    for (const key of ['opened', 'closed', 'kept', 'skipped']) {
      const n = value.result[key];
      if (Number.isSafeInteger(n) && n >= 0) result[key] = n;
    }
    if (typeof value.result.batchId === 'string' && /^[0-9a-f-]{36}$/i.test(value.result.batchId)) result.batchId = value.result.batchId;
  }
  return {
    at: Number.isSafeInteger(value.at) ? value.at : Date.now(),
    status: ['succeeded', 'failed', 'unknown', 'idle', 'disabled'].includes(value.status) ? value.status : 'unknown',
    ...(typeof value.commandId === 'string' && /^[0-9a-f-]{36}$/i.test(value.commandId) ? { commandId: value.commandId } : {}),
    ...(['capture', 'restore'].includes(value.type) ? { type: value.type } : {}),
    ...(Object.keys(result).length ? { result } : {}),
    ...(value.error || value.acknowledgementError ? { error: '操作结果未能完整确认，请检查本地服务与命令状态。' } : {})
  };
}

async function record(value) {
  const safe = safeOutcome({ ...value, at: Date.now() });
  await chrome.storage.local.set({ [OUTCOME]: safe });
  return safe;
}

export async function configureAgent({ baseUrl = 'http://127.0.0.1:43127', profileId, token } = {}) {
  return exclusive(async () => {
    await currentProfile({ profileId });
    const client = new BackendClient({ baseUrl, profileId, token });
    await chrome.storage.local.set({ [CONFIG]: { baseUrl: client.baseUrl, profileId: client.profileId, token, configuredAt: Date.now() } });
    clientCache = undefined;
    return { enabled: true, baseUrl: client.baseUrl, profileId: client.profileId };
  });
}

/** Validate an existing Profile credential against the same stable local identity before enabling polling. */
export async function connectAgent({ baseUrl = 'http://127.0.0.1:43127', profileId, token, name, directory = '' } = {}) {
  return exclusive(async () => {
    const browser = browserName();
    const me = await currentProfile({ profileId });
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100
      || typeof directory !== 'string' || (directory && !/^(Default|Profile [1-9]\d*)$/.test(directory))) {
      throw new Error('Profile 名称或启动目录无效');
    }
    const client = new BackendClient({ baseUrl, profileId, token });
    const registered = await client.heartbeat();
    if (registered?.id !== me.id || registered.browser !== browser) {
      throw new Error('Profile 令牌与当前浏览器配置不匹配');
    }
    await client.request(`/profiles/${me.id}`, {
      method: 'PATCH',
      body: { name: name.trim(), directory }
    });
    await chrome.storage.local.set({
      [CONFIG]: { baseUrl: client.baseUrl, profileId: client.profileId, token, configuredAt: Date.now() }
    });
    clientCache = undefined;
    return { enabled: true, baseUrl: client.baseUrl, profileId: client.profileId, name: name.trim(), directory };
  });
}

/** Caller grants the selected loopback host permission first. The controller token is used once, never persisted. */
export async function enrollAgent({ baseUrl = 'http://127.0.0.1:43127', controllerToken, name, directory = '', replaceToken = false } = {}) {
  try {
    const browser = browserName();
    const me = await initProfile(browser);
    if (typeof controllerToken !== 'string' || !/^tc_[A-Za-z0-9_-]{43}$/.test(controllerToken)) throw new Error('Invalid controller credential');
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100 || typeof directory !== 'string'
      || (directory && !/^(Default|Profile [1-9]\d*)$/.test(directory)) || typeof replaceToken !== 'boolean') throw new Error('Invalid enrollment metadata');
    const validated = new BackendClient({ baseUrl, profileId: me.id, token: `tp_${me.id}.${'0'.repeat(43)}` });
    async function adminPost(path, body) {
      const response = await fetch(`${validated.baseUrl}/api/v1${path}`, {
        method: 'POST', headers: { Authorization: `Bearer ${controllerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body), credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000)
      });
      if (!response.ok) throw new Error('Enrollment request rejected');
      const envelope = await response.json();
      if (!envelope?.data || typeof envelope.data !== 'object') throw new Error('Invalid enrollment response');
      return envelope.data;
    }
    const registered = await adminPost('/profiles', { id: me.id, browser, name: name.trim(), directory });
    if (registered.profile?.id !== me.id || registered.profile.browser !== browser) throw new Error('Enrollment Profile mismatch');
    let token = registered.token;
    if (!token) {
      const current = (await chrome.storage.local.get(CONFIG))[CONFIG];
      if (current?.profileId === me.id && typeof current.token === 'string') {
        try {
          return await connectAgent({ baseUrl: validated.baseUrl, profileId: me.id, token: current.token, name: name.trim(), directory });
        } catch { /* A stale token needs an explicit replacement below. */ }
      }
      if (!replaceToken) {
        const error = new Error('这个 Profile 已登记，服务端不会再次显示令牌。如需替换旧令牌，请明确设置 replaceToken 为 true。');
        error.code = 'PROFILE_TOKEN_REPLACEMENT_REQUIRED';
        throw error;
      }
      const rotated = await adminPost(`/profiles/${me.id}/token`, {});
      if (rotated.profileId !== me.id) throw new Error('Token Profile mismatch');
      token = rotated.token;
    }
    return await connectAgent({ baseUrl: validated.baseUrl, profileId: me.id, token, name: name.trim(), directory });
  } catch (error) {
    if (error?.code === 'PROFILE_TOKEN_REPLACEMENT_REQUIRED') throw error;
    throw new Error('登记未完成，请检查本机服务、控制令牌、Profile 信息和网站权限。');
  }
}

export async function clearAgent() {
  return exclusive(async () => {
    await chrome.storage.local.remove(CONFIG);
    clientCache = undefined;
    previewCache = undefined;
    return { enabled: false };
  });
}

export async function agentStatus() {
  const me = await initProfile(browserName());
  const stored = await chrome.storage.local.get([CONFIG, OUTCOME]);
  const config = stored[CONFIG];
  let enabled = false;
  let baseUrl;
  let profileId;
  try {
    await currentProfile(config);
    const client = new BackendClient(config);
    enabled = true;
    baseUrl = client.baseUrl;
    profileId = client.profileId;
  } catch { /* Invalid or foreign config must never be reported as enabled. */ }
  return {
    enabled,
    browser: browserName(),
    profileId: me.id,
    name: me.name,
    ...(enabled ? { baseUrl, profileId } : {}),
    lastOutcome: safeOutcome(stored[OUTCOME])
  };
}

/** Redeem a 2-minute, single-use ticket minted by the authenticated console. */
export async function redeemPairing({ baseUrl = 'http://127.0.0.1:43127', ticket } = {}) {
  const me = await initProfile(browserName());
  if (typeof ticket !== 'string' || !/^[-_A-Za-z0-9]{43}$/.test(ticket)) throw new Error('配对请求已失效，请从网页控制台重新开始。');
  const validated = new BackendClient({ baseUrl, profileId: me.id, token: `tp_${me.id}.${'0'.repeat(43)}` });
  let response;
  try {
    response = await fetch(`${validated.baseUrl}/api/v1/pairings/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket }),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000)
    });
  } catch {
    throw Object.assign(new Error('无法连接本机服务，请重新从网页控制台发起配对。'), { code: 'PAIRING_NETWORK_ERROR' });
  }
  let payload;
  try { payload = await response.json(); } catch {
    throw Object.assign(new Error('本机服务返回了无效的配对结果。'), { code: 'PAIRING_INVALID_RESPONSE' });
  }
  if (!response.ok) {
    const code = typeof payload?.error?.code === 'string' ? payload.error.code : 'PAIRING_REJECTED';
    const message = code === 'PROFILE_ALREADY_REGISTERED'
      ? '此 Profile 已登记。请从网页控制台的「浏览器配置」为它轮换令牌后重新连接。'
      : code === 'PAIRING_TICKET_EXPIRED'
        ? '配对请求已过期，请返回网页控制台重新连接。'
        : '配对未完成，请返回网页控制台重试。';
    throw Object.assign(new Error(message), { code, status: response.status });
  }
  const result = payload?.data;
  if (result?.profile?.id !== me.id || result.profile.browser !== browserName()
    || typeof result.token !== 'string' || !result.token.startsWith(`tp_${me.id}.`)) {
    throw Object.assign(new Error('配对返回的个人资料与当前浏览器不匹配。'), { code: 'PAIRING_PROFILE_MISMATCH' });
  }
  // Keep the one-time credential even if the service goes down before its first heartbeat.
  const config = {baseUrl: validated.baseUrl, profileId: me.id, token: result.token};
  await configureAgent(config);
  const registered = await clientFor(config).heartbeat();
  if (registered?.id !== me.id || registered.browser !== browserName()) throw new Error('心跳未能确认当前个人资料。');
  return {enabled:true,baseUrl:validated.baseUrl,profileId:me.id,name:result.profile.name};
}

// Window changes must not claim queued commands or delay the command lock.
export async function reportWindows({ windowIds, removedWindowIds = [] } = {}) {
  const config = (await chrome.storage.local.get(CONFIG))[CONFIG];
  if (!config) return false;
  await currentProfile(config);
  const key = config.baseUrl + ':' + config.profileId;
  const old = previewCache?.key === key ? previewCache.windows : undefined;
  const client = clientFor(config);
  const windows = windowIds === undefined ? await previewWindows() : undefined;
  const reportAll = async () => {
    const full = windows ?? await previewWindows();
    const result = await client.heartbeat(full);
    previewCache = { key, windows: new Map(full.map(win => [win.id, JSON.stringify(win)])) };
    return result?.previewKnown !== false;
  };
  if (!old || windowIds === undefined) return reportAll();
  const partial = await previewWindows(windowIds);
  const removed = new Set([...removedWindowIds, ...partial.removedWindowIds]);
  const changes = partial.windows;
  if (!changes.length && !removed.size) {
    const heartbeat = await client.heartbeat();
    if (heartbeat?.previewKnown === false) return reportAll();
    return false;
  }
  const next = new Map(old);
  for (const id of removed) next.delete(id);
  for (const win of changes) next.set(win.id, JSON.stringify(win));
  const heartbeat = await client.heartbeat({ windowChanges: changes, removedWindowIds: [...removed] });
  if (heartbeat?.previewKnown === false) return reportAll();
  previewCache = { key, windows: next };
  return true;
}

// Run from the extension review page under the same Web Lock as capture/restore.
// A configured service must confirm persistence. Never silently switch to local storage.
export function withDuplicateArchive(profileId, work) {
  return exclusive(async () => {
    await currentProfile({ profileId });
    const config = (await chrome.storage.local.get(CONFIG))[CONFIG];
    if (config && config.profileId !== profileId) throw new Error('个人资料已更改，请重新扫描。');
    const client = config && clientFor(config);
    return work(async batch => {
      batch.profileId = profileId;
      if (client) await client.uploadBatch(batch);
      if (!await putBatch(batch)) throw new Error('扩展未确认保存，已停止整理。');
    }, Boolean(client));
  });
}

/** Explicit single poll. The background chooses when to call it. No timers or network run at import. */
export async function pollOnce() {
  return exclusive(async () => {
    let command;
    try {
      const stored = await chrome.storage.local.get(CONFIG);
      const config = stored[CONFIG];
      if (!config) return { status: 'disabled' };
      await currentProfile(config);
      const client = clientFor(config);
      const heartbeat = await client.heartbeat();
      if (heartbeat?.id !== config.profileId || heartbeat.browser !== browserName()) throw new Error('服务端 Profile 身份与本地浏览器不匹配');
      command = await client.claim();
      if (!command) return record({ status: 'idle' });
      const outcome = await executeCommand(client, command, {
        capture, listWindows, restoreWindows,
        commitLocal: async batch => putBatch(batch)
      });
      return record({ ...outcome, commandId: command.id, type: command.type });
    } catch {
      return record({ status: command ? 'unknown' : 'failed', commandId: command?.id, type: command?.type, error: true });
    }
  }, true);
}
