import { agentStatus, enrollAgent } from './backend-agent.js';
import { browserName } from './capture.js';
import { openDashboard } from './dashboard.js';
import { getBatch, initProfile, listBatches, renameProfile } from './store.js';

const field = id => document.getElementById(id);
const submit = document.querySelector('button[type=submit]');
const sites = ['http://*/*', 'https://*/*'];

function report(message, error = false) {
  field('status').textContent = message;
  field('status').toggleAttribute('data-error', error);
}

async function load() {
  const profile = await initProfile(browserName());
  const status = await agentStatus();
  field('name').value = profile.name;
  field('websites').checked = await chrome.permissions.contains({ origins: sites });
  if (status.enabled) {
    field('port').value = new URL(status.baseUrl).port || '80';
    report(`已登记 · ${status.profileId}。请在网页控制台的「浏览器配置」查看心跳。`);
  }
  submit.disabled = false;
}

field('setup').addEventListener('submit', async event => {
  event.preventDefault();
  const name = field('name').value.trim();
  const controllerToken = field('token').value.trim();
  const port = field('port').valueAsNumber;
  if (!name || !/^tc_[A-Za-z0-9_-]{43}$/.test(controllerToken)) {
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
    const result = await enrollAgent({ name, controllerToken, baseUrl: `http://127.0.0.1:${port}` });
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
