import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const HOST_NAME = 'com.tabloom.launcher';
export const EXTENSION_ID = 'idmhanbmflcepmihpaclmdiaekddehhm';
export const ALLOWED_ORIGIN = `chrome-extension://${EXTENSION_ID}/`;
export const DASHBOARD_URL = `${ALLOWED_ORIGIN}index.html#inbox`;
const MAX_MESSAGE = 8192;

function validRequest(request) {
  return request && typeof request === 'object' && !Array.isArray(request)
    && Object.keys(request).length === 2 && Object.hasOwn(request, 'browser') && Object.hasOwn(request, 'directory')
    && ['Chrome', 'Edge'].includes(request.browser)
    && typeof request.directory === 'string' && /^(Default|Profile [0-9]{1,9})$/.test(request.directory);
}

/** Only the standard installation and User Data locations are supported. */
export function launchPlan(request, { env = process.env, exists = fs.existsSync, isDirectory = value => fs.statSync(value).isDirectory(), isFile = value => fs.statSync(value).isFile() } = {}) {
  if (!validRequest(request)) throw new Error('浏览器或 Profile 目录格式无效');
  const local = env.LOCALAPPDATA;
  if (!local || !path.win32.isAbsolute(local)) throw new Error('无法找到本机应用数据目录');
  const product = request.browser === 'Chrome' ? ['Google', 'Chrome'] : ['Microsoft', 'Edge'];
  const profile = path.win32.join(local, ...product, 'User Data', request.directory);
  if (!exists(profile) || !isDirectory(profile)) throw new Error('目标 Profile 不存在，请检查其目录名称');
  const executableName = request.browser === 'Chrome' ? 'chrome.exe' : 'msedge.exe';
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], local].filter(root => root && path.win32.isAbsolute(root));
  const candidates = [...new Set(roots.map(root => path.win32.join(root, ...product, 'Application', executableName)))];
  const executable = candidates.find(candidate => exists(candidate) && isFile(candidate));
  if (!executable) throw new Error(`没有找到标准位置安装的 ${request.browser}`);
  return { executable, args: [`--profile-directory=${request.directory}`, DASHBOARD_URL] };
}

export async function handleRequest(request, dependencies = {}) {
  try {
    const plan = launchPlan(request, dependencies);
    const launch = dependencies.launch || launchBrowser;
    await launch(plan.executable, plan.args);
    return { ok: true };
  } catch (error) {
    const known = ['浏览器或 Profile 目录格式无效', '无法找到本机应用数据目录', '目标 Profile 不存在，请检查其目录名称', '没有找到标准位置安装的 Chrome', '没有找到标准位置安装的 Edge'];
    return { ok: false, error: known.includes(error?.message) ? error.message : '无法启动目标浏览器，请手动打开对应 Profile' };
  }
}

function launchBrowser(executable, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { shell: false, detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

export function encodeMessage(value) {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
}

/** One native messaging request, with a bounded length and deadline. */
export function readMessage(input, { timeout = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    let pending = Buffer.alloc(0);
    let length;
    const timer = setTimeout(() => finish(new Error('请求读取超时')), timeout);
    function finish(error, value) {
      clearTimeout(timer);
      input.removeListener('data', data);
      input.removeListener('end', end);
      input.removeListener('error', fail);
      input.pause();
      if (error) reject(error); else resolve(value);
    }
    function data(chunk) {
      if (pending.length + chunk.length > MAX_MESSAGE + 4) { finish(new Error('请求过大')); return; }
      pending = Buffer.concat([pending, chunk]);
      if (length === undefined && pending.length >= 4) {
        length = pending.readUInt32LE(0);
        if (!length || length > MAX_MESSAGE) { finish(new Error('请求长度无效')); return; }
      }
      if (length !== undefined && pending.length >= length + 4) {
        if (pending.length !== length + 4) { finish(new Error('一次只能发送一条请求')); return; }
        let request;
        try { request = JSON.parse(pending.subarray(4).toString('utf8')); }
        catch { finish(new Error('请求格式无效')); return; }
        finish(null, request);
      }
    }
    function end() { finish(new Error('请求不完整')); }
    function fail() { finish(new Error('请求读取失败')); }
    input.on('data', data);
    input.once('end', end);
    input.once('error', fail);
  });
}

async function main() {
  let result;
  if (process.platform !== 'win32') result = { ok: false, error: '本机助手仅支持 Windows' };
  else if (process.argv[2] !== ALLOWED_ORIGIN) result = { ok: false, error: '扩展来源不匹配' };
  else {
    try { result = await handleRequest(await readMessage(process.stdin)); }
    catch { result = { ok: false, error: '助手没有收到有效的启动请求' }; }
  }
  process.stdout.write(encodeMessage(result), () => process.exit(0));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
