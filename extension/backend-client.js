const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_.-]{32,256}$/;
const LEASE = /^[A-Za-z0-9_-]{32,128}$/;
const executions = new WeakMap();
const fail = message => { throw new Error(message); };
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const identifier = value => (typeof value === 'string' && value.length > 0 && value.length <= 200) || Number.isSafeInteger(value);
const exact = (value, allowed) => plain(value) && Object.keys(value).every(key => allowed.includes(key));

function payloadFor(type, payload) {
  if (type === 'restore') {
    if (!exact(payload, ['batchId', 'windowId', 'tabId']) || typeof payload.batchId !== 'string' || !identifier(payload.batchId)
      || (payload.windowId !== undefined && !identifier(payload.windowId))
      || (payload.tabId !== undefined && (!identifier(payload.tabId) || payload.windowId === undefined))) fail('恢复命令引用无效');
  } else if (type === 'capture') {
    if (!exact(payload, ['close', 'readText', 'windowIds']) || typeof payload.close !== 'boolean' || typeof payload.readText !== 'boolean'
      || (payload.windowIds !== undefined && (!Array.isArray(payload.windowIds) || !payload.windowIds.length || payload.windowIds.length > 1000 || payload.windowIds.some(id => !Number.isSafeInteger(id) || id < 0)))) fail('保存命令参数无效');
  } else fail('不支持的浏览器命令');
  return structuredClone(payload);
}

function validateCommand(command, profileId) {
  if (!plain(command) || typeof command.id !== 'string' || !UUID.test(command.id) || command.profileId !== profileId || !LEASE.test(command.leaseToken || '')) fail('命令与当前 Profile 不匹配或租约无效');
  return { ...command, payload: payloadFor(command.type, command.payload) };
}

export class BackendClient {
  #token;
  #fetch;
  constructor({ baseUrl = 'http://127.0.0.1:43127', profileId, token, fetch: fetchImpl = globalThis.fetch } = {}) {
    let url;
    try { url = new URL(baseUrl); } catch { fail('本地后端地址无效'); }
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash || url.pathname !== '/') fail('后端地址必须为本机 HTTP 地址');
    if (typeof profileId !== 'string' || !UUID.test(profileId)) fail('Profile 标识无效');
    profileId = profileId.toLowerCase();
    if (typeof token !== 'string' || !TOKEN.test(token) || !token.startsWith(`tp_${profileId}.`)) fail('Profile 令牌无效');
    if (typeof fetchImpl !== 'function') fail('网络请求功能不可用');
    Object.defineProperty(this, 'profileId', { value: profileId, enumerable: true });
    Object.defineProperty(this, 'baseUrl', { value: url.origin, enumerable: true });
    this.#token = token;
    this.#fetch = fetchImpl;
  }

  async request(path, { method = 'GET', body } = {}) {
    let response;
    try {
      response = await this.#fetch.call(globalThis, `${this.baseUrl}/api/v1${path}`, {
        method, headers: { Authorization: `Bearer ${this.#token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000)
      });
    } catch { fail('无法连接本地后端，请检查服务状态'); }
    let envelope;
    try { envelope = await response.json(); } catch { fail('本地后端返回了无效响应'); }
    if (!response.ok) {
      const error = new Error(typeof envelope?.error?.message === 'string' ? envelope.error.message : '本地后端请求失败');
      error.status = response.status;
      error.code = envelope?.error?.code;
      error.requestId = envelope?.requestId;
      throw error;
    }
    if (!plain(envelope) || !Object.hasOwn(envelope, 'data')) fail('本地后端缺少响应数据');
    return envelope.data;
  }

  heartbeat(update) {
    const body = update === undefined ? {} : Array.isArray(update) ? { windows: update } : update;
    return this.request(`/profiles/${this.profileId}/heartbeat`, { method: 'POST', body });
  }

  async uploadBatch(batch) {
    if (!plain(batch) || batch.profileId !== this.profileId || typeof batch.id !== 'string' || !UUID.test(batch.id)) fail('归档来源与当前 Profile 不匹配');
    const data = await this.request('/batches', { method: 'POST', body: batch });
    if (!data?.persisted || data.persisted !== true || data.batch?.id !== batch.id || data.batch?.profileId !== this.profileId) fail('后端未确认归档完整保存，保持标签打开');
    return data;
  }

  async claim() {
    const data = await this.request(`/profiles/${this.profileId}/commands/claim`, { method: 'POST', body: {} });
    if (data === null) return null;
    const command = validateCommand(data, this.profileId);
    if (command.status !== 'leased') fail('后端返回的命令不处于领取状态');
    return command;
  }

  commandRequest(command, action, extra = {}) {
    const validated = validateCommand(command, this.profileId);
    return this.request(`/commands/${validated.id}/${action}`, { method: 'POST', body: { leaseToken: validated.leaseToken, ...extra } });
  }
  start(command) { return this.commandRequest(command, 'start'); }
  heartbeatCommand(command) { return this.commandRequest(command, 'heartbeat'); }
  complete(command, outcome) {
    if (!exact(outcome, ['result', 'error', 'uncertain']) || (outcome.result !== undefined && outcome.error !== undefined)
      || (outcome.uncertain !== undefined && (outcome.uncertain !== true || typeof outcome.error !== 'string'))) fail('命令结果无效');
    return this.commandRequest(command, 'complete', outcome);
  }
  async fetchBatch(id) {
    if (typeof id !== 'string' || !identifier(id)) fail('归档标识无效');
    const batch = await this.request(`/batches/${encodeURIComponent(id)}?includeText=false`);
    if (!plain(batch) || batch.id !== id || batch.profileId !== this.profileId || !Array.isArray(batch.windows)) fail('归档不属于当前 Profile');
    return batch;
  }
}

/** Executes once in this client lifetime. Never retry browser effects after an uncertain acknowledgement. */
export function executeCommand(client, command, dependencies) {
  let cache = executions.get(client);
  if (!cache) executions.set(client, cache = new Map());
  const key = typeof command?.id === 'string' ? command.id : '';
  if (cache.has(key)) return cache.get(key);
  const run = executeOnce(client, command, dependencies);
  cache.set(key, run);
  return run;
}

async function executeOnce(client, command, { capture, listWindows, restoreWindows, commitLocal, onProgress } = {}) {
  let validated;
  try {
    validated = validateCommand(command, client.profileId);
    if (validated.status !== 'leased') fail('仅能执行新领取的命令');
  } catch (error) { return { status: 'failed', error: error.message }; }
  let started;
  try {
    started = await client.start(validated);
    if (started?.id !== validated.id || started.profileId !== client.profileId || started.status !== 'started') fail('后端未确认命令启动');
  } catch (error) { return { status: 'unknown', error: error.message }; }
  let heartbeatError;
  let beating = false;
  const timer = setInterval(async () => {
    if (beating) return;
    beating = true;
    try {
      const response = await client.heartbeatCommand(validated);
      if (response?.id !== validated.id || response.profileId !== client.profileId || response.status !== 'started') fail('命令租约状态无效');
    } catch (error) { heartbeatError = error; }
    finally { beating = false; }
  }, 20_000);
  let outcome;
  let restoreAttempted = false;
  try {
    if (validated.type === 'restore') {
      if (typeof restoreWindows !== 'function') fail('恢复功能不可用');
      const original = await client.fetchBatch(validated.payload.batchId);
      if (original.profileId !== client.profileId || original.id !== validated.payload.batchId) fail('恢复来源与当前 Profile 不匹配');
      let windows = original.windows;
      if (validated.payload.windowId !== undefined) {
        windows = windows.filter(win => win.id === validated.payload.windowId);
        if (!windows.length) fail('原归档窗口不存在');
      }
      if (validated.payload.tabId !== undefined) {
        windows = windows.map(win => ({ ...win, tabs: win.tabs.filter(tab => tab.id === validated.payload.tabId) }));
        if (!windows.some(win => win.tabs.length)) fail('原归档标签不存在');
      }
      if (!windows.length || !windows.some(win => win.tabs?.length)) fail('归档没有可恢复的标签');
      if (heartbeatError) throw heartbeatError;
      restoreAttempted = true;
      outcome = { result: { opened: await restoreWindows(windows), batchId: original.id } };
    } else {
      if (typeof capture !== 'function' || typeof listWindows !== 'function') fail('保存功能不可用');
      const fresh = await listWindows();
      const windows = validated.payload.windowIds === undefined ? fresh : fresh.filter(win => validated.payload.windowIds.includes(win.id));
      if (validated.payload.windowIds?.some(id => !windows.some(win => win.id === id))) fail('部分目标窗口已不存在，请重新选择');
      const result = await capture(windows, {
        close: validated.payload.close, readText: validated.payload.readText, onProgress,
        async commit(batch) {
          if (heartbeatError) throw heartbeatError;
          batch.profileId = client.profileId;
          const stored = await client.uploadBatch(batch);
          if (stored?.persisted !== true || stored.batch?.id !== batch.id || stored.batch?.profileId !== client.profileId) fail('后端未确认归档完整保存，保持标签打开');
          if (heartbeatError) throw heartbeatError;
          if (commitLocal) {
            const saved = await commitLocal(batch);
            if (saved === false) fail('本机归档未确认保存，保持标签打开');
          }
        }
      });
      outcome = { result: { batchId: result.batch?.id, closed: result.closed, kept: result.kept, skipped: result.skipped } };
    }
  } catch (error) { outcome = { error: error.message || '浏览器操作未完成', ...(restoreAttempted ? { uncertain: true } : {}) }; }
  finally { clearInterval(timer); }
  try {
    const acknowledged = await client.complete(validated, outcome);
    const expected = outcome.uncertain ? 'unknown' : outcome.error === undefined ? 'succeeded' : 'failed';
    if (acknowledged?.id !== validated.id || acknowledged.profileId !== client.profileId || acknowledged.status !== expected) fail('后端未确认执行结果');
    return { status: expected, ...outcome };
  } catch (error) {
    return { status: 'unknown', ...outcome, acknowledgementError: error.message };
  }
}
