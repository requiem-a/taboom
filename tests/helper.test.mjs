import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { launchPlan, handleRequest, encodeMessage, readMessage, DASHBOARD_URL } from '../helper/host.mjs';

const env = { LOCALAPPDATA: 'C:\\Users\\Test\\AppData\\Local', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' };
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = 'C:\\Users\\Test\\AppData\\Local\\Google\\Chrome\\User Data\\Profile 2';
const edgeProfile = 'C:\\Users\\Test\\AppData\\Local\\Microsoft\\Edge\\User Data\\Default';
const deps = (files = [chrome, edge, profile, edgeProfile]) => ({ env, exists: value => files.includes(value), isDirectory: value => [profile, edgeProfile].includes(value), isFile: value => [chrome, edge].includes(value) });

test('launch plans use only standard executable paths and the fixed dashboard', () => {
  assert.deepEqual(launchPlan({ browser: 'Chrome', directory: 'Profile 2' }, deps()), { executable: chrome, args: ['--profile-directory=Profile 2', DASHBOARD_URL] });
  assert.deepEqual(launchPlan({ browser: 'Edge', directory: 'Default' }, deps()), { executable: edge, args: ['--profile-directory=Default', DASHBOARD_URL] });
  assert.match(DASHBOARD_URL, /^chrome-extension:\/\/idmhanbmflcepmihpaclmdiaekddehhm\/index.html#inbox$/);
});

test('requests cannot supply arbitrary URLs, flags, paths or nonexistent profiles', () => {
  for (const request of [null, [], {}, { browser: 'Other', directory: 'Default' }, { browser: 'Chrome', directory: '../Default' }, { browser: 'Chrome', directory: 'Profile 2 --new-window' }, { browser: 'Chrome', directory: 'Default', url: 'https://example.com' }, { browser: 'Chrome', directory: 'Default\n' }]) {
    assert.throws(() => launchPlan(request, deps()), /格式无效/);
  }
  assert.throws(() => launchPlan({ browser: 'Chrome', directory: 'Profile 9' }, deps()), /不存在/);
  assert.throws(() => launchPlan({ browser: 'Chrome', directory: 'Profile 2' }, deps([profile])), /没有找到/);
});

test('handler launches once, returns concise status and suppresses path details', async () => {
  const calls = [];
  assert.deepEqual(await handleRequest({ browser: 'Chrome', directory: 'Profile 2' }, { ...deps(), launch: async (...args) => calls.push(args) }), { ok: true });
  assert.deepEqual(calls, [[chrome, ['--profile-directory=Profile 2', DASHBOARD_URL]]]);
  assert.deepEqual(await handleRequest({ browser: 'Chrome', directory: 'Profile 9' }, deps()), { ok: false, error: '目标 Profile 不存在，请检查其目录名称' });
  const failed = await handleRequest({ browser: 'Chrome', directory: 'Profile 2' }, { ...deps(), launch: async () => { throw new Error('C:\\private\\details'); } });
  assert.equal(failed.ok, false);
  assert(!failed.error.includes('private'));
});

test('native frames handle partial reads and Unicode JSON', async () => {
  const request = { browser: 'Chrome', directory: 'Profile 2' };
  const frame = encodeMessage(request);
  assert.equal(frame.readUInt32LE(), frame.length - 4);
  const input = new PassThrough();
  const read = readMessage(input);
  input.write(frame.subarray(0, 2));
  input.write(frame.subarray(2, 9));
  input.write(frame.subarray(9));
  assert.deepEqual(await read, request);
  const encoded = encodeMessage({ ok: false, error: '无法启动' });
  assert.equal(encoded.readUInt32LE(), Buffer.byteLength(JSON.stringify({ ok: false, error: '无法启动' })));
});

test('native messages reject oversized, invalid and incomplete data', async () => {
  for (const frame of [Buffer.from([255, 255, 255, 127]), Buffer.from([0, 0, 0, 0]), Buffer.from([1, 0, 0, 0, 123]), Buffer.concat([encodeMessage({}), encodeMessage({})])]) {
    const input = new PassThrough();
    const read = readMessage(input);
    input.end(frame);
    await assert.rejects(read);
  }
  const input = new PassThrough();
  const read = readMessage(input);
  input.end(Buffer.from([4, 0, 0, 0, 123]));
  await assert.rejects(read, /不完整/);
});

test('native messages time out instead of leaving a helper process waiting', async () => {
  const input = new PassThrough();
  await assert.rejects(readMessage(input, { timeout: 5 }), /超时/);
});
