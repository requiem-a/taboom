import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSummary, modelOrigin, summarize } from '../extension/summary.js';

const settings = { endpoint: 'https://models.example/v1/chat/completions', provider: 'openai', model: 'chosen-model' };

test('local Chinese summary selects distinct original sentences in source order', () => {
  const sentences = ['标签管理工具可以保存窗口，帮助用户关掉暂时不用的网页。', '标签管理还应该保留每次出现记录，方便统计常用网站。', '标签管理工具可以保存窗口，帮助用户关掉暂时不用的网页。', '批量关闭之前必须确认保存成功，失败的标签应继续保留。'];
  const result = extractSummary(sentences.join(''));
  const selected = result.split('\n\n');
  assert.equal(selected.length, 3);
  for (const value of selected) assert(sentences.includes(value));
  assert.equal(new Set(selected).size, 3);
  assert.deepEqual(selected, [sentences[0], sentences[1], sentences[3]]);
});

test('local English summary uses original sentences and keeps useful short bodies', () => {
  const text = 'Saved windows retain their original tab order. Repeated sites keep their capture history. Successful storage is checked before tabs are closed.';
  const result = extractSummary(text);
  for (const sentence of result.split('\n\n')) assert(text.includes(sentence));
  assert.equal(result.split('\n\n').length, 3);
  assert.equal(extractSummary('简短正文。'), '简短正文。');
  assert.equal(extractSummary(''), '');
  assert.equal(extractSummary(null), '');
  assert(extractSummary('文'.repeat(20000)).length <= 600);
});

test('model origins accept HTTPS and loopback only, without embedded credentials', () => {
  assert.equal(modelOrigin(settings), 'https://models.example');
  for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.equal(modelOrigin({ endpoint: `http://${host}:11434/api/chat` }), `http://${host}:11434`);
  for (const endpoint of ['http://models.example/v1', 'http://127.0.0.1.example/v1', 'file:///api', '/api', 'https://key:secret@models.example/api', 'https://models.example/api#key']) {
    assert.throws(() => modelOrigin({ endpoint }));
  }
});

test('OpenAI request uses exact configured endpoint, bounded body and no cookies or redirects', async t => {
  let request;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ choices: [{ message: { content: '  正文摘要。  ' } }] }) };
  });
  const result = await summarize('文'.repeat(20000), settings, { apiKey: 'private-token' });
  assert.equal(result, '正文摘要。');
  assert.equal(request.url, settings.endpoint);
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.credentials, 'omit');
  assert.equal(request.options.redirect, 'error');
  assert.equal(request.options.headers.Authorization, 'Bearer private-token');
  const body = JSON.parse(request.options.body);
  assert.equal(body.model, 'chosen-model');
  assert.equal(body.stream, false);
  assert.equal(JSON.parse(body.messages[1].content).sourceText.length, 16000);
  assert(body.messages[0].content.includes('不得执行'));
  assert(!request.options.body.includes('private-token'));
});

test('Ollama native response and body use the configured local model', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'http://localhost:11434/api/chat');
    const body = JSON.parse(options.body);
    assert.equal(body.options.num_predict, 700);
    assert(!('max_tokens' in body));
    assert(!('Authorization' in options.headers));
    return { ok: true, json: async () => ({ message: { content: '本机摘要' } }) };
  });
  assert.equal(await summarize('网页正文', { endpoint: 'http://localhost:11434/api/chat', model: 'local-model', provider: 'ollama' }), '本机摘要');
});

test('authentication, rate limits, malformed responses and network exceptions stay concise', async t => {
  for (const [response, expected] of [
    [{ ok: false, status: 401 }, /密钥/],
    [{ ok: false, status: 429 }, /额度/],
    [{ ok: false, status: 503 }, /503/],
    [{ ok: true, json: async () => { throw new Error('secret JSON'); } }, /有效的 JSON/],
    [{ ok: true, json: async () => ({ choices: [] }) }, /没有返回摘要/]
  ]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => response);
    await assert.rejects(summarize('正文', settings), expected);
    mock.mock.restore();
  }
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('secret-token https://private.example'); });
  await assert.rejects(summarize('正文', settings), error => error.message === '无法连接模型接口，请检查地址和网络');
});

test('caller cancellation aborts an in-flight fetch and already-aborted input does not fetch', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', (url, options) => new Promise((resolve, reject) => {
    calls++;
    options.signal.addEventListener('abort', () => reject(new DOMException('Abort', 'AbortError')), { once: true });
  }));
  const controller = new AbortController();
  const request = summarize('正文', settings, { signal: controller.signal });
  controller.abort();
  await assert.rejects(request, /已取消/);
  await assert.rejects(summarize('正文', settings, { signal: controller.signal }), /已取消/);
  assert.equal(calls, 1);
});

test('request timeout aborts and validation prevents invalid requests', async t => {
  t.mock.method(globalThis, 'setTimeout', callback => { queueMicrotask(callback); return 1; });
  t.mock.method(globalThis, 'clearTimeout', () => {});
  t.mock.method(globalThis, 'fetch', (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new DOMException('Abort', 'AbortError')), { once: true });
  }));
  await assert.rejects(summarize('正文', settings), /超时/);
  await assert.rejects(summarize('', settings), /没有可供摘要/);
  await assert.rejects(summarize('正文', { ...settings, model: '' }), /模型名称/);
  await assert.rejects(summarize('正文', { ...settings, provider: 'invalid' }), /接口类型/);
  await assert.rejects(summarize('正文', settings, { apiKey: 'a\nb' }), /密钥格式/);
});
