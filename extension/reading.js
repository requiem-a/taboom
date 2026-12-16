import { getBatch, getSetting, setSetting, saveSummary } from './store.js';
import { extractSummary, modelOrigin, summarize } from './summary.js';
import { box, el, span, help, hint, button, field, input, select, modal, dlg, closeBtn, date, toast } from './ui.js';

let secret = { endpoint: '', key: '' };
const defaultEndpoint = 'http://localhost:11434/api/chat';

function endpointIdentity(settings) {
  modelOrigin(settings);
  return new URL(settings.endpoint.trim()).href;
}

async function savedModel() {
  const saved = await getSetting('model');
  return {
    provider: saved?.provider === 'openai' ? 'openai' : 'ollama',
    endpoint: typeof saved?.endpoint === 'string' ? saved.endpoint : defaultEndpoint,
    model: typeof saved?.model === 'string' ? saved.model : ''
  };
}

async function showConfiguration(afterSave) {
  const current = await savedModel();
  const provider = select([['ollama', 'Ollama 本机模型'], ['openai', 'OpenAI 兼容接口']], current.provider);
  const endpoint = input(current.endpoint, 'https://你的服务地址/v1/chat/completions', 'url');
  const model = input(current.model, '填写接口提供的完整模型名称');
  const key = input('', '本机接口通常可以留空', 'password');
  let identity = '';
  try { identity = endpointIdentity(current); } catch { /* Invalid saved settings remain editable. */ }
  if (identity && secret.endpoint === identity) key.value = secret.key;
  const clearInput = () => { key.value = ''; dlg.removeEventListener('close', clearInput); };
  endpoint.addEventListener('input', () => {
    // A key is never silently carried to another endpoint.
    try { key.value = endpointIdentity({ endpoint: endpoint.value }) === secret.endpoint ? secret.key : ''; }
    catch { key.value = ''; }
  });
  provider.addEventListener('change', () => {
    if (provider.value === 'ollama' && !endpoint.value.trim()) endpoint.value = defaultEndpoint;
  });
  const save = button('保存设置', async () => {
    const settings = { provider: provider.value, endpoint: endpoint.value.trim(), model: model.value.trim() };
    const target = endpointIdentity(settings);
    if (!settings.model || settings.model.length > 200) throw new Error('请填写有效的模型名称');
    if (/[\r\n]/.test(key.value)) throw new Error('API 密钥格式无效');
    await setSetting('model', settings);
    secret = { endpoint: target, key: key.value.trim() };
    clearInput();
    toast('模型设置已保存，密钥仅保留在当前面板内存中');
    if (afterSave) await afterSave(); else dlg.close();
  }, 'primary');
  const cancel = button('取消', async () => {
    clearInput();
    if (afterSave) await afterSave(); else dlg.close();
  });
  const content = box('',
    help('点击生成摘要时，才会把已保存的正文发送给你配置的接口。常用网站统计和本地摘录不需要模型。'),
    field('接口类型', provider),
    field('完整聊天接口地址', endpoint, 'Ollama 使用 /api/chat，OpenAI 兼容接口通常使用 /v1/chat/completions。远程地址需使用 HTTPS。'),
    field('模型名称', model),
    field('API 密钥（可选）', key, '只保留在当前面板内存中，并绑定到完整接口地址。刷新或关闭面板后需要重新填写。'),
    hint('保存设置不会发送正文或测试接口。生成摘要时会单独申请访问对应服务的权限。')
  );
  // No credential is written to settings or retained by a closed input element.
  dlg.addEventListener('close', clearInput);
  modal('配置摘要模型', content, [cancel, save]);
}

/** Configure one explicit model endpoint. The API key never enters persistent storage. */
export async function configureModel() {
  await showConfiguration();
}

/** Read one locally saved occurrence, loading its captured body only when requested. */
export async function readPage({ batch, win, tab }, onUpdate = async () => {}) {
  const full = await getBatch(batch.id);
  const savedWindow = full?.windows.find(item => item.id === win.id);
  const savedTab = savedWindow?.tabs.find(item => item.id === tab.id);
  if (!full || !savedWindow || !savedTab) throw new Error('这条归档已经不存在，请刷新列表');
  const text = typeof savedTab.text === 'string' ? savedTab.text : '';
  const local = text.trim() ? extractSummary(text) : '';
  let settings = await savedModel();
  let generated = typeof savedTab.summary === 'string' ? savedTab.summary : '';

  async function render() {
    settings = await savedModel();
    const source = el('p', 'help', `${full.profileName || full.browser || '本地归档'} · ${date(full.createdAt)}`);
    const address = el('p', 'help', savedTab.url || '');
    address.style.overflowWrap = 'anywhere';
    const content = box('', source, address);
    if (local) {
      content.append(span('summary-kind', '本地正文摘录'), el('p', 'summary-copy', local));
      if (savedTab.truncated) content.append(help('这次保存的正文已截取，本地摘录只基于已保存的内容。'));
      const body = el('details', '', el('summary', '', `查看已保存正文（${text.length.toLocaleString('zh-CN')} 字符）`));
      const copy = el('pre', 'reading-body', text);
      copy.style.whiteSpace = 'pre-wrap';
      copy.style.overflowWrap = 'anywhere';
      body.append(copy);
      content.append(body);
    } else {
      content.append(hint('这条记录保存了网址，没有可供摘录或摘要的正文。以后保存时勾选正文即可在这里阅读。'));
    }
    const aiBlock = box('');
    const showGenerated = () => {
      aiBlock.replaceChildren();
      if (generated) aiBlock.append(span('summary-kind', '已保存的 AI 摘要'), el('p', 'summary-copy', generated));
    };
    showGenerated();
    content.append(aiBlock);
    const endpointLine = help('尚未设置模型。先配置自己的接口或 Ollama，再生成 AI 摘要。');
    try {
      modelOrigin(settings);
      if (settings.model) endpointLine.textContent = `使用 ${settings.model}，正文将发送到 ${settings.endpoint}。`;
    } catch { /* Show configuration guidance for an invalid endpoint. */ }
    content.append(endpointLine);
    if (text.trim()) content.append(help(`每次最多使用已保存正文的前 16,000 字符${text.length > 16000 ? '，这篇正文超出部分不会发送' : ''}。AI 摘要可能有遗漏，请结合正文查看。`));
    const configure = button('配置模型', () => showConfiguration(render), '', 'settings');
    const generate = button(generated ? '重新生成 AI 摘要' : '生成 AI 摘要', async () => {
      const endpoint = endpointIdentity(settings);
      if (!settings.model.trim()) throw new Error('请先配置模型名称');
      const controller = new AbortController();
      const abort = () => controller.abort();
      dlg.addEventListener('close', abort, { once: true });
      configure.disabled = true;
      const progress = help('正在根据已保存的正文生成摘要…');
      try {
        // Request directly within the explicit click before any asynchronous work.
        const granted = await chrome.permissions.request({ origins: [`${modelOrigin(settings)}/*`] });
        if (controller.signal.aborted || !dlg.open || !dlg.contains(content)) return;
        if (!granted) throw new Error('未允许访问模型接口，正文没有发送');
        content.append(progress);
        const answer = await summarize(text, settings, { apiKey: secret.endpoint === endpoint ? secret.key : '', signal: controller.signal });
        if (controller.signal.aborted || !dlg.open || !dlg.contains(content)) return;
        const written = await saveSummary(full.id, savedWindow.id, savedTab.id, answer);
        if (!written) throw new Error('原归档已被删除，摘要未保存');
        generated = answer;
        if (dlg.contains(content)) { showGenerated(); toast('AI 摘要已保存到本地'); }
        await onUpdate();
      } finally {
        progress.remove();
        configure.disabled = false;
        dlg.removeEventListener('close', abort);
      }
    }, 'primary', 'sparkle');
    generate.disabled = !text.trim();
    modal(savedTab.title || '已保存的网页', content, [closeBtn('关闭'), configure, generate]);
  }
  await render();
}
