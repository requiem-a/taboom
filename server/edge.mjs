import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifySessionProof} from './auth.mjs';
import {defaultDataDirectory} from './hardening.mjs';
import {createUiServer} from './ui.mjs';
import {startDesktop} from './desktop.mjs';
import {openEdge} from './browser-launch.mjs';

const root = fileURLToPath(new URL('../web/dist/', import.meta.url));
const legacy = fileURLToPath(new URL('../.tabloom-data/', import.meta.url));
const dataDir = process.env.TABLOOM_DATA_DIR || (existsSync(legacy) ? legacy : defaultDataDirectory());
const tokenFile = join(dataDir, 'controller.token');

async function existingService() {
  if (!existsSync(tokenFile)) return;
  const controllerToken = readFileSync(tokenFile, 'utf8').trim();
  for (const port of [5175, 43127, 5176, 5177]) {
    const apiUrl = 'http://127.0.0.1:' + port;
    try {
      const res = await fetch(apiUrl + '/health', {redirect:'error', signal:AbortSignal.timeout(900)});
      const {data} = await res.json();
      if (data?.status === 'ok' && verifySessionProof(controllerToken, data.nonce, data.proof)) {
        return {apiUrl, controllerToken};
      }
    } catch { /* Try the next local service. */ }
  }
}

async function run() {
  if (!existsSync(join(root,'index.html'))) throw new Error('Run npm run build:web first');
  const existing = await existingService();
  const desktop = existing ? null : await startDesktop({dataDir,root});
  const ui = desktop?.ui ?? createUiServer({root, ...existing});
  try {
    if (!desktop) await ui.listen(5173);
    console.log('TabOOM UI http://127.0.0.1:5173/');
    if (!process.argv.includes('--serve-only')) await openEdge(ui.launchUrl());
  } catch (err) {
    await (desktop || ui).close();
    throw err;
  }
}
run().catch(err => { console.error('TabOOM startup failed:', err.code || err.message); process.exitCode=1; });
