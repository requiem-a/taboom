import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';

export function openEdge(url) {
  const exe = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter(Boolean).map(root => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find(file => existsSync(file));
  if (process.platform !== 'win32' || !exe) throw new Error('Edge unavailable');
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [url], {stdio:'ignore', detached:true, windowsHide:false});
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

// The requester gets only a status. The launch URL goes to the local browser.
export function createBrowserLaunch(open = openEdge, now = Date.now) {
  let next = 0;
  return async (req, res, origin, issue) => {
    res.setHeader('Cache-Control', 'no-store');
    const finish = code => { res.writeHead(code); res.end(); };
    if (req.method !== 'POST' || !/^http:\/\/(localhost|127\.0\.0\.1):5173$/.test(origin)
        || req.headers.host !== new URL(origin).host || req.headers.origin !== origin
        || req.headers['sec-fetch-site'] !== 'same-origin' || req.headers['x-taboom-launch'] !== '1') return finish(403);
    if (now() < next) return finish(429);
    next = now() + 10000;
    try {
      const url = issue();
      if (!url) return finish(503);
      if (new URL(url).origin !== origin) return finish(403);
      await open(url);
      finish(204);
    } catch { finish(502); }
  };
}
