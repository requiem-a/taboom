import {spawnSync} from 'node:child_process';
import {chmodSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

/**
 * Where credentials and the archive live by default.
 *
 * The server writes the controller token next to the database, so the directory
 * has to be private to the current user. A project folder (the historical
 * `.tabloom-data`) inherits its parent, and on Windows that is frequently
 * readable by every local account. New installations therefore default to the
 * per-user application data directory; an existing project directory is still
 * honoured so upgrades keep their archive.
 */
export function defaultDataDirectory({env = process.env, platform = process.platform, legacyExists = false} = {}) {
  if (env.TABLOOM_DATA_DIR) return env.TABLOOM_DATA_DIR;
  if (legacyExists) return '.tabloom-data';
  if (platform === 'win32' && env.LOCALAPPDATA) return join(env.LOCALAPPDATA, 'TabOOM', 'data');
  if (platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'TabOOM', 'data');
  return join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'tabloom');
}

/**
 * Principals that mean "any account on this machine". `Authenticated Users`
 * covers every local user and every service identity, which is exactly the
 * exposure this audit found on a project directory inside a Desktop folder.
 */
const BROAD_PRINCIPALS = new Set([
  'everyone', 'builtin\\users', 'builtin\\guests', 'nt authority\\authenticated users',
  'nt authority\\anonymous logon', 'nt authority\\network', 's-1-1-0', 's-1-5-11', 's-1-5-32-545', 's-1-5-32-546',
]);
const ACE = /([^:()\r\n]+?)\s*:\s*((?:\((?:[A-Z]+|[IO]|[A-Z]+)\))+)/g;

/**
 * Turn `icacls` output into ACEs. Principal names may contain spaces and never
 * contain a colon. `icacls` prefixes the printed ACL with the queried path, so
 * the caller strips the paths it already knows before the principals are read.
 */
export function parseAcl(output, knownPaths = []) {
  let text = String(output ?? '');
  for (const known of knownPaths) {
    if (!known) continue;
    text = text.split(`"${known}"`).join(' ').split(known).join(' ');
  }
  const aces = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    for (const match of line.matchAll(ACE)) {
      const principal = match[1].trim();
      if (!principal || principal.startsWith('\\') || /^[A-Za-z]:\\/.test(principal)) continue;
      const flags = [...match[2].matchAll(/\(([^)]+)\)/g)].map(item => item[1].toUpperCase());
      if (!flags.some(flag => ['F', 'M', 'RX', 'R', 'W', 'D'].includes(flag))) continue;
      aces.push({principal, flags});
    }
  }
  return aces;
}

export function broadPrincipals(output, knownPaths = []) {
  const found = new Set();
  for (const ace of parseAcl(output, knownPaths)) {
    if (BROAD_PRINCIPALS.has(ace.principal.toLowerCase())) found.add(ace.principal);
  }
  return [...found];
}

function identity(env) {
  const name = env.USERNAME;
  if (!name) return null;
  return env.USERDOMAIN ? `${env.USERDOMAIN}\\${name}` : name;
}

function acl(directory, run) {
  const result = run('icacls', [directory], {windowsHide: true, encoding: 'utf8'});
  return {ok: result?.status === 0, output: String(result?.stdout ?? '')};
}

/** Read-only: does this directory still grant access to every local account? */
export function auditDataDirectory(directory, {platform = process.platform, env = process.env, run = spawnSync} = {}) {
  if (platform !== 'win32') return {ok: true, platform, broad: [], enforced: 'posix'};
  const current = acl(directory, run);
  if (!current.ok) return {ok: false, platform, broad: [], enforced: 'unknown'};
  return {ok: true, platform, broad: broadPrincipals(current.output, [directory]), enforced: 'ntfs'};
}

function sensitiveFiles(directory) {
  try {
    return readdirSync(directory).filter(name => /^(controller\.token|archive\.sqlite(-wal|-shm)?|server\.lock|models\.local\.json)$/.test(name));
  } catch {
    return [];
  }
}

function stillOwnedByCurrentProcess(directory) {
  try {
    const token = join(directory, 'controller.token');
    readFileSync(token);
  } catch {}
  const probe = join(directory, '.acl-probe');
  try {
    writeFileSync(probe, 'ok', {flag: 'wx'});
    rmSync(probe);
    return true;
  } catch {
    try { rmSync(probe, {force: true}); } catch {}
    return false;
  }
}

/**
 * Opt-in repair for a data directory that grants access to every local account.
 *
 * Only the broad grants are removed: inheritance is first converted to explicit
 * ACEs (`/inheritance:d`) so sandbox, capability and service principals survive
 * untouched, then each broad group is stripped with `/remove:g`. Rebuilding the
 * ACL from scratch would drop those principals and lock a restricted process out
 * of its own archive, so the result is verified and rolled back if access is lost.
 */
export function hardenDataDirectory(directory, {platform = process.platform, env = process.env, run = spawnSync, log = () => {}} = {}) {
  if (platform !== 'win32') {
    try {
      chmodSync(directory, 0o700);
      return {ok: true, mode: '0700'};
    } catch {
      log({code: 'STORAGE_PERMISSION', message: 'The data directory mode could not be restricted'});
      return {ok: false};
    }
  }
  const user = identity(env);
  const current = acl(directory, run);
  if (!user || !current.ok) {
    log({code: 'STORAGE_PERMISSION', message: 'The data directory ACL could not be read'});
    return {ok: false};
  }
  const removed = broadPrincipals(current.output, [directory]);
  if (!removed.length) return {ok: true, removed: []};
  const icacls = args => run('icacls', [...args, '/Q'], {windowsHide: true, encoding: 'utf8'});
  const rollback = () => {
    icacls([directory, '/reset']);
    for (const name of sensitiveFiles(directory)) icacls([join(directory, name), '/reset']);
  };
  // Keep every other principal as an explicit ACE, then drop only the broad grants.
  if (icacls([directory, '/inheritance:d'])?.status !== 0) {
    log({code: 'STORAGE_PERMISSION', message: 'The data directory ACL could not be isolated from its parent'});
    return {ok: false, removed};
  }
  for (const principal of removed) {
    icacls([directory, '/remove:g', principal]);
  }
  for (const name of sensitiveFiles(directory)) {
    const target = join(directory, name);
    const fileAcl = run('icacls', [target], {windowsHide: true, encoding: 'utf8'});
    if (fileAcl?.status !== 0) continue;
    for (const principal of broadPrincipals(fileAcl.stdout, [target])) icacls([target, '/remove:g', principal]);
  }
  const remaining = auditDataDirectory(directory, {platform, env, run});
  if (!stillOwnedByCurrentProcess(directory)) {
    rollback();
    log({code: 'STORAGE_PERMISSION', message: 'The ACL change would block this process, so the previous ACL was restored'});
    return {ok: false, rolledBack: true, removed};
  }
  if (remaining.broad.length) {
    log({code: 'STORAGE_PERMISSION', message: 'Some broad access grants could not be removed', principals: remaining.broad});
    return {ok: false, removed, remaining: remaining.broad};
  }
  return {ok: true, removed};
}
