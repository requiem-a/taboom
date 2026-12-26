import { agentStatus, connectAgent, enrollAgent, redeemPairing, reportWindows } from './backend-agent.js';
import { browserName } from './capture.js';
import { openDashboard } from './dashboard.js';
import { getBatch, initProfile, listBatches, renameProfile } from './store.js';

const field = id => document.getElementById(id);
const submit = document.querySelector('button[type=submit]');
const sites = ['http://*/*', 'https://*/*'];
const PAIRING_KEY = 'tabloomPairing';
let pairingRequest;

function report(message, error = false) {
  field('status').textContent = message;
  field('status').toggleAttribute('data-error', error);
}

async function load() {
  const profile = await initProfile(browserName());
  const status = await agentStatus();
  const pending = (await chrome.storage.session.get(PAIRING_KEY))[PAIRING_KEY];
  field('name').value = profile.name;
  field('websites').checked = await chrome.permissions.contains({ origins: sites });
  if (status.enabled) {
    field('intro').hidden = true;
    field('port').value = new URL(status.baseUrl).port || '80';
    report(`已登记 · ${status.profileId}。请在网页控制台的「浏览器配置」查看心跳。`);
  }
  if (new URL(location.href).searchParams.has('taboom-pair') && !status.enabled && pending && typeof pending.ticket === 'string' && typeof pending.baseUrl === 'string'
    && pending.profileId === profile.id && Date.now() - pending.createdAt < 120_000) {
    pairingRequest = pending;
    field('name').value = status.name || profile.name;
    field('port').value = new URL(pending.baseUrl).port;
    field('pairing-description').textContent = `将当前 ${browserName()} 个人资料「${profile.name}」连接到 ${pending.baseUrl}。扩展会向本机报告窗口、网站与标签标题，并接收归档和恢复命令。`;
    field('approve-pairing').textContent = `授权并连接当前 ${browserName()}`;
    field('setup').hidden = true;
    field('intro').hidden = true;
    field('pairing-panel').hidden = false;
  } else if (pending && Date.now() - pending.createdAt >= 120_000) {
    await chrome.storage.session.remove(PAIRING_KEY);
    report('配对请求已过期或来自另一个浏览器 Profile，请返回控制台重新开始。', true);
  }
  submit.disabled = false;
}

field('approve-pairing').addEventListener('click', async () => {
  if (!pairingRequest) return;
  const approve = field('approve-pairing');
  approve.disabled = true;
  try {
    const port = new URL(pairingRequest.baseUrl).port;
    if (!port) throw new Error('本机服务端口无效。');
    const permitted = await chrome.permissions.request({ origins: ['http://127.0.0.1/*'] });
    if (!permitted) {
      report('没有授予本机访问权限，配对尚未完成。可再次点击连接，或在 Edge 扩展详情中允许本机访问。', true);
      return;
    }
    const current = (await chrome.storage.session.get(PAIRING_KEY))[PAIRING_KEY];
    if (current?.ticket !== pairingRequest.ticket || (await agentStatus()).enabled)
      throw new Error('连接请求已变更，请回到控制台。');
    const connected = await redeemPairing(pairingRequest);
    await chrome.storage.session.remove(PAIRING_KEY);
    pairingRequest = undefined;
    field('pairing-panel').hidden = true;
    field('port').value = port;
    report(`已连接当前 ${browserName()} 个人资料「${connected.name}」。以后将自动重连。`);
    await reportWindows().catch(()=>{});
    await openDashboard().catch(()=>{});
  } catch (error) {
    report(error instanceof Error ? error.message : '配对失败，请返回控制台重新开始。', true);
  } finally {
    approve.disabled = false;
  }
});

field('cancel-pairing').addEventListener('click', async () => {
  if ((await chrome.storage.session.get(PAIRING_KEY))[PAIRING_KEY]?.ticket === pairingRequest?.ticket)
    await chrome.storage.session.remove(PAIRING_KEY);
  pairingRequest = undefined;
  field('pairing-panel').hidden = true;
  report('已取消本次配对。');
  field('setup').hidden = false;
  field('intro').hidden = false;
});

field('setup').addEventListener('submit', async event => {
  event.preventDefault();
  const name = field('name').value.trim();
  const controllerToken = field('token').value.trim();
  const port = field('port').valueAsNumber;
  if (!name || !/^(tc_[A-Za-z0-9_-]{43}|tp_[a-f0-9-]{36}\.[A-Za-z0-9_-]{43})$/.test(controllerToken)) {
    report('请检查个人资料名称和控制令牌格式。', true);
    return;
  }
  submit.disabled = true;
  try {
    const origins = field('websites').checked ? sites : ['http://127.0.0.1/*'];
    if (!await chrome.permissions.request({ origins })) {
      report('未获得访问权限，登记已取消。', true);
      return;
    }
    const baseUrl = `http://127.0.0.1:${port}`;
    const result = controllerToken.startsWith('tp_')
      ? await connectAgent({ name, profileId:(await initProfile(browserName())).id, token:controllerToken, baseUrl })
      : await enrollAgent({ name, controllerToken, baseUrl });
    await renameProfile(name);
    report(`已登记 · ${result.profileId}。在网页控制台选择「浏览器配置 → 刷新心跳」。`);
  } catch (error) {
    report(error.code === 'PROFILE_TOKEN_REPLACEMENT_REQUIRED'
      ? '此资料已有登记，请核对原来的服务和个人资料，已有令牌未被替换。'
      : '连接失败，请检查本机服务端口、控制令牌和网站权限。', true);
  } finally {
    field('token').value = '';
    submit.disabled = false;
  }
});

field('guide').addEventListener('click', openDashboard);
field('open').addEventListener('click', openDashboard);
field('duplicates').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('duplicates.html') }));
field('export').addEventListener('click', async () => {
  try {
    const parts = ['{"format":"tabloom-1","batches":['];
    for (const { id } of await listBatches()) {
      const batch = await getBatch(id);
      if (!batch) continue;
      if (parts.length > 1) parts.push(',');
      parts.push(new Blob([JSON.stringify(batch)]));
    }
    parts.push(']}');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(parts, { type: 'application/json' }));
    link.download = `TabOOM-${Date.now()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  } catch {
    report('导出失败，请检查当前资料的本地归档。', true);
  }
});
load().catch(() => report('无法读取当前个人资料，请重新加载扩展。', true));
