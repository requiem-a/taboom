import { createBrowserLaunch } from '../server/browser-launch.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const CONTROLLER_TOKEN = /^tc_[A-Za-z0-9_-]{43}$/;

/**
 * Mirrors server/hardening.mjs: an explicit override wins, an existing project
 * directory keeps working, otherwise the per-user application data directory is
 * used so credentials never live in a folder that other local accounts inherit.
 */
function resolveDataDirectory(): string {
  const configured = process.env.TABLOOM_DATA_DIR;
  if (configured) return path.resolve(configured);
  for (const base of [process.cwd(), path.resolve(process.cwd(), '..')]) {
    const candidate = path.join(base, '.tabloom-data');
    if (fs.existsSync(candidate)) return candidate;
  }
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) return path.join(process.env.LOCALAPPDATA, 'TabOOM', 'data');
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'tabloom');
}

function sameSecret(candidate: string, expected: string): boolean {
  if (typeof candidate !== 'string' || typeof expected !== 'string' || candidate.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(candidate), Buffer.from(expected));
}

// A fresh single-use launch is delivered only to the locally started Edge process.
function injectedDevToken(): Plugin {
  const launch = createBrowserLaunch();
  let sessionKey = '';
  let expires = 0;
  return {
    name: 'taboom-dev-token',
    apply: 'serve',
    enforce: 'pre',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url !== '/__taboom/open') return next();
        const addr = server.httpServer?.address();
        if (!addr || typeof addr === 'string' || addr.port !== 5173 ||
            !['127.0.0.1', '::1'].includes(addr.address)) {
          res.writeHead(403); res.end(); return;
        }
        const origin = addr.address === '::1' ? 'http://localhost:5173' : 'http://127.0.0.1:5173';
        void launch(req, res, origin, () => {
          if (!fs.existsSync(path.join(resolveDataDirectory(), 'controller.token'))) return null;
          sessionKey = randomBytes(24).toString('base64url');
          expires = Date.now() + 60000;
          return origin + '/?taboom-dev-key=' + sessionKey;
        });
      });
    },
    transformIndexHtml(_html, ctx) {
      if (!sessionKey || Date.now() >= expires) return [];
      let presented = '';
      try { presented = new URL(ctx.originalUrl || ctx.path || '/', 'http://localhost').searchParams.get('taboom-dev-key') || ''; }
      catch { presented = ''; }
      if (!sameSecret(presented, sessionKey)) return [];
      sessionKey = '';
      let token: string;
      try { token = fs.readFileSync(path.join(resolveDataDirectory(), 'controller.token'), 'utf8').trim(); }
      catch { return []; }
      if (!CONTROLLER_TOKEN.test(token)) return [];
      return [{
        tag: 'meta',
        injectTo: 'head-prepend',
        attrs: { name: 'taboom-controller-token', content: token },
      }];
    },
  };
}

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self' http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:*",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** `frame-ancestors` is only honoured as a header; keep it out of the meta tag. */
const META_CONTENT_SECURITY_POLICY = CONTENT_SECURITY_POLICY
  .split('; ')
  .filter(directive => !directive.startsWith('frame-ancestors'))
  .join('; ');

/** Static builds have no dev server, so the policy travels with the document. */
function buildCspMeta(): Plugin {
  return {
    name: 'taboom-build-csp',
    apply: 'build',
    transformIndexHtml() {
      return [{
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: META_CONTENT_SECURITY_POLICY },
        injectTo: 'head-prepend',
      }];
    },
  };
}

/**
 * The console drives restore and delete actions, so it must not be framed. A
 * strict policy is applied to the production preview only: the dev server needs
 * the React refresh preamble, which is an inline script.
 */
function securityHeaders(): Plugin {
  const install = (server: { middlewares: { use: (handler: unknown) => void } }, policy: boolean) => {
    server.middlewares.use((request: { url?: string }, response: { setHeader: (name: string, value: string) => void }, next: () => void) => {
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('X-Frame-Options', 'DENY');
      response.setHeader('Referrer-Policy', 'no-referrer');
      if (policy) response.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
      next();
    });
  };
  return {
    name: 'taboom-security-headers',
    configureServer(server) {
      install(server, false);
    },
    configurePreviewServer(server) {
      install(server, true);
    },
  };
}

export default defineConfig({
  plugins: [react(), injectedDevToken(), securityHeaders(), buildCspMeta()],
  server: {
    port: 5173,
    strictPort: true,
  },
  preview: {
    port: 5173,
    strictPort: false,
  },
});
