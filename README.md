<p align="center">
  <img src="extension/icon128.png" width="104" height="104" alt="TabOOM" />
</p>

<h1 align="center">TabOOM</h1>

<p align="center">
  <strong>Close the tabs. Keep the context.</strong><br />
  A local-first tab archive for every Chrome and Edge profile on your machine.
</p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <strong>English</strong>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-2ea44f.svg" /></a>
  <a href="https://nodejs.org/"><img alt="Node.js 22.22+" src="https://img.shields.io/badge/node-%E2%89%A522.22-5FA04E.svg?logo=nodedotjs&amp;logoColor=white" /></a>
  <a href="extension/manifest.json"><img alt="Manifest V3" src="https://img.shields.io/badge/Chrome%20%7C%20Edge-Manifest%20V3-4285F4.svg" /></a>
  <a href="docs/VALIDATION.md"><img alt="134 tests passing" src="https://img.shields.io/badge/tests-134%20passing-2ea44f.svg" /></a>
  <a href="#status-and-roadmap"><img alt="Status: alpha" src="https://img.shields.io/badge/status-alpha-orange.svg" /></a>
</p>

<p align="center">
  <img src="docs/images/pages.png" width="900" alt="TabOOM web console showing the deduplicated page library" />
</p>

TabOOM (short for **Tab** + **OOM**) turns tab overload into a searchable local archive. Three visits to the same article collapse into one library entry, while every occurrence keeps the window and profile it came from.

Everything runs on your machine: a Node.js service bound to `127.0.0.1`, a SQLite database in the per-user data directory (default `%LOCALAPPDATA%\TabOOM\data`; a legacy `.tabloom-data/` is still honoured), and a Manifest V3 extension in each browser profile. There is no account, no cloud sync and no telemetry.

**What is TabOOM?** TabOOM is an open-source, local-first **tab manager and tab archiver for Chrome and Edge**. It saves open windows and tabs from multiple browser profiles into a private SQLite database, lets you search saved pages by title, URL, body text or AI summary, and restores them to the profile, window and tab order they came from. It is not a cloud bookmark service, and it does not need an account.

| Fact | Detail |
| --- | --- |
| Category | Browser tab manager, tab archiver, session restore utility |
| Browsers | Chrome 116+, Microsoft Edge 116+ (Manifest V3) |
| Operating systems | Windows (validated); macOS and Linux expected but unverified |
| Storage | Local SQLite at `archive.sqlite` in the data directory (default `%LOCALAPPDATA%\TabOOM\data`) |
| Network | Loopback API only; the network is used only for an explicitly configured summary model |
| License | MIT, free and open source |
| Version | `0.1.0` (alpha) |

> **Project status:** early alpha (`0.1.0`). The archive → close → restore loop is validated end to end with real extensions and throwaway browser profiles, but this is not yet a production-ready replacement for your session manager. Keep backups of anything you cannot lose.

---

<details>
<summary><strong>Table of contents</strong></summary>

- [Why TabOOM](#why-taboom)
  - [Who it is for](#who-it-is-for)
  - [How TabOOM compares](#how-taboom-compares)
- [Screenshots](#screenshots)
- [How it works](#how-it-works)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
  - [Prerequisites](#prerequisites)
  - [1. Clone the repository](#1-clone-the-repository)
  - [2. Start the local API and web console](#2-start-the-local-api-and-web-console)
  - [3. Connect the console](#3-connect-the-console)
  - [4. Load the extension in each profile](#4-load-the-extension-in-each-profile)
  - [5. Automatic profile connection and manual recovery](#5-automatic-profile-connection-and-manual-recovery)
  - [6. Archive, search and restore](#6-archive-search-and-restore)
- [Optional AI summaries](#optional-ai-summaries)
- [Configuration](#configuration)
- [HTTP API](#http-api)
- [Security and privacy](#security-and-privacy)
- [Data, backup and recovery](#data-backup-and-recovery)
- [Development](#development)
- [Testing and validation](#testing-and-validation)
- [Status and roadmap](#status-and-roadmap)
- [Troubleshooting](#troubleshooting)
- [FAQ](#faq)
- [Cite this project](#cite-this-project)
- [Contributing](#contributing)
- [License and credits](#license-and-credits)

</details>

---

## Why TabOOM

Most tab managers stop at bookmarks: they flatten every browser profile into one list and lose the window, profile and tab order that made the session useful. TabOOM keeps that provenance.

- **Window-first archiving.** Pick complete windows from a live, per-profile list instead of hunting through a hundred open tabs. The console knows which windows are ordinary (not incognito, not internal pages) and which tabs can be archived.
- **Live duplicate review.** The console can ask a profile's extension to scan full URLs locally, then show unique URLs, estimated content, suspected groups, protected tabs and scan time. Full reports download from the extension and stay out of the backend.
- **Profile-exact restore.** A tab, a window or a whole batch goes back to the profile that captured it. Restoring profile A's archive into profile B is rejected by the server, not silently redirected.
- **One page, every occurrence.** URL identity drops `utm_*` tracking parameters but keeps the protocol, `www`, meaningful query parameters, port, trailing slash and hash routes. The library shows one row; the occurrence list still records every batch, window and tab it appeared in.
- **Search that reads the article.** Normalized Chinese and English substring search across titles, URLs, saved body text and AI summaries, with multi-word AND queries. A local excerpt generator pulls original sentences without calling a model.
- **Close with guardrails.** Tabs are closed only after the batch is committed to SQLite (`persisted: true`). Pinned, audible, discarded, draft and uninspectable pages stay open. A window whose every ordinary tab can be closed is closed in a single `windows.remove` call.
- **An auditable command queue.** Every capture and restore is a leased command with an idempotency key, heartbeat and an explicit `unknown` outcome. Started operations are never retried automatically.
- **Chrome and Edge, as many profiles as you use.** One extension per profile, one console for all of them, one database that keeps their identities separate.
- **Bring your own model.** AI summaries are optional and off by default. Point the service at Ollama or any OpenAI-compatible endpoint; the archive never needs the network otherwise.
- **A real local API.** OpenAPI 3.1 contract, TypeScript types and a versioned REST surface, if you want to build your own client on top of the archive.

### Who it is for

TabOOM is most useful if you:

- work in more than one Chrome or Edge profile and want one place to search all of them;
- keep dozens or hundreds of tabs open for research, writing or debugging and need to free memory without losing the thread;
- remember what an article said but not its title or URL;
- want archive data to stay on your machine, with no account, cloud sync or telemetry;
- build local tooling and want a documented REST API over your own archive.

### How TabOOM compares

| Approach | Strength | Where TabOOM differs |
| --- | --- | --- |
| Browser bookmarks | Permanent, browser-synced and easy to curate. | Bookmarks lose window, profile and tab context, and do not store article text. TabOOM archives the session and keeps that provenance, but is not a replacement for a curated bookmark list. |
| Tab suspenders | Release memory immediately while leaving tabs in place. | Suspended tabs are still open and cannot be searched by body text. TabOOM saves the page first, then optionally closes it. |
| Session managers | Restore windows after a browser restart. | Session restore is usually scoped to one browser profile and is not a searchable library. TabOOM is profile-aware and text-searchable, though it also cannot restore full page runtime state. |
| Read-later and cloud bookmark apps | Access saved links from several devices. | They require an account and a cloud service, and open links in the current profile. TabOOM stays local and restores to the original profile. |
| **TabOOM** | Profile-aware archive with deduplicated pages, occurrence provenance, body search, guarded close and original-profile restore. | Requires a local Node.js service and an unpacked extension; still alpha software. |

These categories solve different problems. TabOOM works alongside bookmarks, a session manager or a read-later app rather than replacing all of them.

## Screenshots

| Archive by window | Page library | Overview |
| --- | --- | --- |
| <img src="docs/images/collect.png" width="420" alt="Archive dialog with live windows and tabs" /> | <img src="docs/images/pages.png" width="420" alt="Deduplicated page library with occurrence sources" /> | <img src="docs/images/saved.png" width="420" alt="Overview with archive statistics" /> |
| Select whole windows, inspect their tabs, choose whether to save body text and close only after the archive is persisted. | Duplicate URLs become one row; each row keeps every source window, profile and timestamp. | Statistics count batches, snapshots, deduplicated pages and sites, never "visits" or time spent. |

## How it works

```mermaid
flowchart LR
  subgraph Profiles["Chrome / Edge profiles"]
    A["Profile A<br/>TabOOM extension"]
    B["Profile B<br/>TabOOM extension"]
  end

  UI["Web console<br/>localhost:5173"]
  API["Local API<br/>127.0.0.1:43127"]
  DB[("SQLite<br/>archive.sqlite")]

  A -- "profile token" --> API
  B -- "profile token" --> API
  UI -- "controller token" --> API
  API --- DB
```

1. The **web console** asks the local API for the registered profiles, their live windows and the archive.
2. You dispatch a **capture** or **restore** command. The API persists it as `queued` and returns `202`.
3. The extension in the target profile **claims** the command with its own profile token, receives a one-time 30-second lease, confirms `start`, then touches the browser.
4. A capture uploads one immutable batch. The API commits batch, windows, occurrences and body text in a single SQLite transaction and answers `persisted: true`. Only then may the extension close tabs.
5. A restore resolves archived IDs to URLs and reopens them in the original profile, preserving window grouping, order, pinned state and the active tab where the browser allows it.

The console normally wakes the extension immediately through a page bridge (`dashboard-bridge.js`). A 30-second `chrome.alarms` poll is the fallback when no console page is open. After reloading the extension, refresh the console so the bridge is injected again.

### Components

| Path | Role |
| --- | --- |
| [`extension/`](extension/) | Manifest V3 extension: live window discovery, capture, guarded close, restore, body extraction, profile enrollment and the command poller. |
| [`server/`](server/) | Dependency-free Node.js HTTP service: bearer auth, SQLite repository, command leases, summary jobs, OpenAPI contract. |
| [`web/`](web/) | React 19 + TypeScript console: overview, window triage, page library, batches, commands, profiles and summaries. |
| [`site/`](site/) | Static product site and interactive architecture explainer (Vite, port 5174). |
| [`helper/`](helper/) | Optional Windows native-messaging launcher for profiles that are fully closed. The console's normal wake path does not need it. |
| [`docs/`](docs/) | Deep dives (in Chinese): API handoff, live test manual, validation record. |
| [`tests/`](tests/) | `node:test` suites, Playwright end-to-end scripts and the archive benchmark. |

### Data model

```text
profiles ──< batches ──< windows ──< occurrences >── resources
                                       │
                                       └──< bodies (on-demand text)
```

- `profiles` stores the stable UUID, browser, display name, launch directory and last heartbeat.
- `batches` are immutable snapshots. A batch can be deleted, never edited in place.
- `windows` keeps the original browser window ID, its order and focus state.
- `occurrences` keeps the original tab ID, URL, title, index, pinned/active flags, content status and summary.
- `resources` holds the canonical URL key used to merge duplicate pages.
- `bodies` is read only when text is requested, keeping the default library query small.

### Command lifecycle

```text
queued ──claim──> leased ──start──> started ──> succeeded
   │                │                  │    ├──> failed
   │                │                  │    └──> unknown
   │                └── lease expiry ──┘
   └── cancel
```

A command that entered `started` can end in `unknown` (timeout, a partial restore, or an uncertain browser outcome). It is never replayed automatically; you inspect the windows and archive first, then decide whether to dispatch a new operation.

## Tech stack

| Layer | Stack |
| --- | --- |
| Extension | Manifest V3, vanilla ES modules, service worker, `chrome.storage`, IndexedDB |
| Web console | React 19, TypeScript 5.8, Vite 6, Lucide icons |
| Local API | Node.js ≥ 22.22, built-in `node:http`, built-in `node:sqlite` (WAL), no runtime dependencies |
| Database | SQLite, WAL mode, foreign keys, file-backed temporary tables, 8 MiB page cache |
| Product site | React 19, TypeScript, Vite |
| Tests | `node:test`, Python Playwright, Chromium |

## Quick start

### Prerequisites

| Requirement | Notes |
| --- | --- |
| **Node.js 22.22 or newer** | The API uses the built-in `node:sqlite` module. `npm run start:dev-api` needs no root install. |
| **Chrome 116+ or Microsoft Edge 116+** | Any Chromium browser with Manifest V3 support should work; Chrome and Edge are the tested targets. |
| **npm** | Used to install and run the two Vite front ends. |
| **A spare browser profile (recommended)** | Try TabOOM in a dedicated profile before letting it touch your daily session. |

Developed and validated on Windows. The code is platform-neutral, but other operating systems and the optional Windows launcher have not been exercised yet.

> The web console and extension UI are currently in Chinese. Where this guide names a button, the exact Chinese label is shown in parentheses.

### 1. Clone the repository

```bash
git clone https://github.com/requiem-a/taboom.git
cd taboom
```

You can also download the ZIP from **Code → Download ZIP** and unpack it somewhere permanent.

### 2. Start the local API and web console

Open two terminals in the repository root.

```powershell
# Terminal 1 — local API on http://127.0.0.1:43127
npm run start:dev-api
```

```powershell
# Terminal 2 — web console on http://localhost:5173
npm --prefix web ci
npm run dev:web
```

`npm --prefix web ci` is only needed the first time, or after the lockfile changes. Open the [health check](http://127.0.0.1:43127/health); it should return `data.status: "ok"`. The same response carries a rotating `nonce` and an HMAC `proof`, which the console verifies before it sends any token.

### 3. Connect the console

1. Open [http://localhost:5173](http://localhost:5173).
2. Keep the service address at `http://127.0.0.1:43127` (or the port you actually started).
3. Choose **Select token file** (选择令牌文件) and pick `controller.token` in the data directory, or paste the token itself. The file is created on first start. A new install keeps its data directory in the per-user application data folder (Windows: `%LOCALAPPDATA%\TabOOM\data`, elsewhere `~/.local/share/tabloom`); an existing `.tabloom-data` in the working directory is still used. `npm run token` prints the token.
4. Click **Verify and connect** (验证并连接本机后端). The sidebar should show **Live connected** (Live 已连接).

The controller token can manage every registered profile. Do not paste it into screenshots, issue reports or chat. If you only want to copy it in a terminal:

```powershell
node server/main.mjs token | Set-Clipboard
```

> **Port conflict?** Windows may reserve the whole 43127 range for Hyper-V, WSL or containers. If the API prints `TabOOM API could not start (EADDRINUSE)`, run `npm run start:dev-api -- --port 5175` and update the health check, the console's service address and the extension's port to `5175` as well. The console itself stays on 5173.

### 4. Load the extension in each profile

For **every** profile you want to manage:

1. Open `chrome://extensions` or `edge://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the [`extension/`](extension/) folder — the one that directly contains [`manifest.json`](extension/manifest.json).
4. Confirm **TabOOM · 标签归档** appears. If you updated the source, click **Reload** and refresh the console tab.

| Browser | Extensions page | Button |
| --- | --- | --- |
| Chrome | `chrome://extensions` | Load unpacked ([docs](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)) |
| Edge | `edge://extensions` | Load unpacked ([docs](https://learn.microsoft.com/microsoft-edge/extensions/getting-started/extension-sideloading)) |

The development build uses a fixed extension ID, so the local API already allows its origin. Multiple windows in the same profile share one extension.
Clicking the toolbar icon opens or focuses the console at `http://localhost:5173/`.

### 5. Automatic profile connection and manual recovery

With the local service running, the extension opens the console and pairs the current profile in the background using a one-use local ticket. It stores a profile-specific token and reports the window heartbeat without asking you to paste a token. Each profile enrolls once.

The extension declares access to the local IPv4 loopback API. Website access stays separate and optional for body extraction and pre-close editor checks. If a profile is already registered but this extension has no valid profile token, automatic pairing stops. It never replaces the server credential on its own.

Use the extension options (right-click the TabOOM icon → **Options** (选项), or **Details → Extension options** (详情 → 扩展程序选项)) for manual recovery when the service was unavailable during installation, or when reconnecting an existing profile:

1. Enter a display name (for example `Work`) and the actual API port.
2. Paste the controller token. It is used once to enroll this profile; the returned profile token is stored in that profile only.
3. To save body text and detect drafts before closing, tick the site-access option. The browser will ask for permission on ordinary websites.
4. Click **Connect local service** (连接本机服务). In the console, use **Profiles → Refresh heartbeat** (浏览器配置 → 刷新心跳) to confirm the name, browser and ID.

Profiles get a stable UUID from the extension, so you do not need to generate IDs in the web UI.

### 6. Archive, search and restore

1. Open a few disposable pages in a test profile. In the console, open **Window triage** (窗口整理), expand a profile's windows and verify the tabs.
2. Click **Archive this window** (归档此窗口), or **Select multiple windows** (选择多个窗口) to pick several from the same profile. **Archive now** (立刻归档) at the top works too and preselects every archivable window.
3. For a first run, leave **Close ordinary tabs after the archive is persisted** (归档确认落盘后关闭普通标签) unchecked. Click **Start archive** (开始归档). The console wakes the extension and shows progress; statistics refresh when the batch completes.
4. Open **Pages** (网页库) and search for a phrase that only appears in the article body. Expand an occurrence and use **Inspect text / summary → Generate excerpt** (检查正文 / 摘要 → 生成摘录) to read the original sentence locally.
5. Restore with **Restore to original profile** (恢复至原 Profile) on an occurrence, or from the batch view. Verify the page opens in the original profile, not in the console's profile.

Only ordinary `http(s)` pages are archivable. Incognito windows are never listed. Pinned, audible, draft-bearing and unreadable pages are saved but kept open when closing is enabled.
Discarded or sleeping tabs may be saved as URLs only, without body text.

### 7. Review duplicate tabs in one profile

In the target Edge or Chrome profile, open the extension options and select **仅扫描网址** for a metadata-only scan without site access. To inspect duplicate tabs directly, select **整理重复标签** in the extension options or in **窗口整理** when the web console runs in that profile. Reload the unpacked extension and refresh the console after updating.

**智能去重** runs inside the extension. The scan reports distinct full URLs, estimated independent content and the number of pages expected to remain after the current selection. It does not close tabs, upload URLs or call a model.

The default review compares exact HTTP(S) URLs, including queries and fragments. Choose **相同内容** to separately review Linux.do topic IDs across different replies or ordinary pages that differ only in allowlisted campaign parameters. The most recently accessed copy is preferred in this mode. Shop product and resource candidates, matching titles and optional cross-site title similarity are for manual review only. Sellers, variants and versions remain separate. See the [detailed rules and counting example](docs/DUPLICATE-TABS.md) in Chinese.

Checked tabs are candidates for closure. Use **改为保留** to change which copy stays open. Orders, pinned, audible, discarded, loading, unreadable and detected draft tabs are protected. For a first trial, clear the selection and choose a single duplicate.

After confirmation, the extension saves URLs and titles before rechecking the selected tabs and their retained copies. Registered profiles require the local service to confirm persistence. Unregistered profiles use extension storage only. **重新打开上次关闭的标签** reopens the most recently closed original URLs in new windows. Recorded forum reply positions can also be opened individually. Save important edits first. Form contents and exact scroll positions cannot be restored.

Use **归档全部标签** to save every eligible tab in the current profile, including repeated URLs. **打开去重后的标签页** previews a restore plan. The defaults keep original window groups, skip currently open URLs, and cap each window and each batch at 20 tabs. Each batch touches at most three windows. You can change the limits, group by site, or resume a saved plan after refreshing.

Restored tabs use local placeholders by default. A website is visited only when you click **加载网页** on its placeholder. HTTP caching is managed by the browser. Your existing tabs and the full snapshot stay intact.

## Optional AI summaries

Summaries are opt-in per page. The local service never calls a model until you create a task.

Create `models.local.json` in the repository root (it is git-ignored by the `models.local.json` rule):

```json
[
  {
    "id": "local",
    "provider": "ollama",
    "endpoint": "http://localhost:11434/api/chat",
    "model": "your-installed-model"
  }
]
```

Use `ollama list` to see local model names. Stop the running API, then start it with the config:

```powershell
npm run start:dev-api -- --models .\models.local.json
```

For an OpenAI-compatible service, keep the full chat endpoint, use HTTPS (loopback may use HTTP) and read the key from an environment variable:

```json
[
  {
    "id": "remote",
    "provider": "openai",
    "endpoint": "https://your-provider.example/v1/chat/completions",
    "model": "your-model",
    "apiKeyEnv": "TABOOM_MODEL_API_KEY"
  }
]
```

Then open a page's occurrence → **Inspect text / summary** (检查正文 / 摘要) → **Create summary task** (创建摘要任务), choose the model and submit. Results appear under **AI summaries** (AI 摘要). Only the first 16,000 characters of saved body text are sent; one task runs at a time by default (configurable up to two), and each request times out after 45 seconds. See [`server/models.example.json`](server/models.example.json) for a starting point.

## Configuration

### Server CLI

```powershell
node server/main.mjs [start|token] [options]
```

| Flag | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `--data-dir PATH` | `TABLOOM_DATA_DIR` | Per-user data directory (see below) | Private data directory (SQLite, token, lock). A legacy `.tabloom-data` is still honoured. |
| `--port N` | `TABLOOM_PORT` | `43127` | Loopback HTTP port. |
| `--models FILE` | `TABLOOM_MODELS_FILE` | none | Model configuration JSON. |
| `--ui-origin URL` | `TABLOOM_UI_ORIGINS` | none | Allowed console origin; repeatable, comma-separated in the env var. |
| `--concurrency N` | — | `1` | Summary job concurrency, `1` or `2`. |
| `--retention-days N` | — | `0` (keep forever) | Delete batches older than N days at startup. |
| `--max-db-bytes N` | — | `2147483648` (2 GiB) | Archive size limit; `POST /api/v1/batches` returns 507 once reached. |
| `--harden-acl` | — | Off (opt-in) | On Windows, strip broad ACEs (`Users`, `Authenticated Users`) while keeping the current user, SYSTEM, Administrators and sandbox/service principals. A single-user machine does not need it. |

`node server/main.mjs token` prints the controller token for the given data directory. `start` creates the directory, the token and `server.lock`, and refuses to share a data directory with another live process.

### npm scripts

| Command | What it does |
| --- | --- |
| `npm start` | Start the API without the development UI origins. |
| `npm run start:dev-api` | Start the API and allow `http://localhost:5173` and `http://127.0.0.1:5173`. |
| `npm run token` | Print the controller token. |
| `npm run dev:web` | Vite dev server for the console on port 5173. |
| `npm run dev:site` | Vite dev server for the product site on port 5174. |
| `npm run build:web` | Type-check and build the console. |
| `npm run build:site` | Type-check and build the product site. |
| `npm run build:all` | Build both front ends. |
| `npm test` | Run every Node test. |
| `npm run test:backend` | Backend, SQLite, command and summary tests (80 tests). |
| `npm run test:web` | Web/API contract tests (5 tests). |

## HTTP API

The service exposes a versioned REST API on `127.0.0.1` with bearer authentication. The machine-readable contract is [`server/openapi.json`](server/openapi.json) (OpenAPI 3.1, also served at `GET /openapi.json`), and the TypeScript shapes are in [`server/api-types.d.ts`](server/api-types.d.ts). The long-form handoff notes are in [`docs/API.md`](docs/API.md) (Chinese).

| Group | Representative routes | Access |
| --- | --- | --- |
| System | `GET /health` (public, with challenge), `POST /api/v1/session/verify` (controller), `GET /openapi.json` (controller), `GET /api/v1/capabilities` (any token) | See left |
| Profiles | `POST /api/v1/profiles`, `GET/PATCH /api/v1/profiles/{id}`, heartbeat, wake, claim | Controller or the profile itself |
| Batches | `POST/GET /api/v1/batches`, batch detail, tab detail, excerpt | Controller or the owning profile |
| Library | `GET /api/v1/pages`, `GET /api/v1/stats`, `GET /api/v1/sites` | Controller or the owning profile |
| Commands | `POST /api/v1/commands`, claim/start/heartbeat/complete/cancel | Controller dispatches; the target profile executes |
| Summaries | `GET /api/v1/models`, `POST/GET /api/v1/summary-jobs`, cancel, retry | Controller or the owning profile |

All JSON bodies require `Content-Type: application/json`; command and summary-job creation require an `Idempotency-Key`. Responses use a `{ data, requestId }` envelope, errors use `{ error: { code, message }, requestId }`. CORS is limited to explicitly allowed console origins and the fixed extension origin.

```javascript
const response = await fetch('http://127.0.0.1:43127/api/v1/stats', {
  headers: { Authorization: `Bearer ${controllerToken}` },
  credentials: 'omit',
  redirect: 'error'
})
const envelope = await response.json()
if (!response.ok) throw new Error(envelope.error.message)
const { counts, sites } = envelope.data
```

## Security and privacy

TabOOM is designed as a single-user, local tool.

- The API binds to `127.0.0.1` and validates the `Host` header. It is not exposed on the LAN.
- **Two token classes.** The controller token can manage all profiles; each profile token can only read its own archive and execute its own commands. Tokens are stored on disk and sent as `Authorization: Bearer`, never in URLs.
- **Endpoint identity challenge.** `GET /health` returns a 30-second `nonce` and `HMAC-SHA256(token, 'taboom-session-v1:'+nonce)`. The console checks this before attaching, so a local impostor listening on a loopback port never receives the token.
- **Private data directory by default.** New installs live in the current user's application data directory. If you do want to tighten Windows ACLs, pass `--harden-acl` explicitly (off by default, so single-user environments are left untouched).
- **Origin checks.** Browser calls are accepted only from configured console origins and the fixed extension origin; arbitrary websites cannot use the API.
- **No cookies.** The API does not use cookie auth, so a malicious page cannot ride a session.
- **Explicit AI boundary.** Statistics, search and local excerpts stay on the machine. Only pages for which you explicitly create a summary task send text to the configured model.
- **Short-lived previews.** The live window list lives in memory only. It expires after 90 seconds without an update and is cleared when the token rotates or the service restarts; it contains titles and sites, never body text.
- **Request budgets.** Each credential has a per-minute budget (900 general, 240 batch writes, 30 summary jobs); excess requests get 429 with `Retry-After`, so a stolen token cannot burn paid model credit or fill the disk.
- **Deletion.** The database enables `secure_delete`, and `--retention-days` can bound how long browsing history is kept.
- **No telemetry, accounts or cloud sync.** There is no TabOOM server to talk to.

Be aware that `archive.sqlite` in the data directory contains full URLs, titles and optionally body text and summaries. It is **not encrypted at rest**, and `controller.token` is stored in plain text. Protect the data directory with your OS account and disk encryption, and never commit it to a repository (the bundled `.gitignore` already excludes it). On Windows, check `icacls <data-dir>` and make sure no `BUILTIN\Users` or `NT AUTHORITY\Authenticated Users` grant remains.

## Data, backup and recovery

Paths below are relative to the active data directory (default `%LOCALAPPDATA%\TabOOM\data`, or `.tabloom-data` when that legacy directory exists):

| Path | Contents |
| --- | --- |
| `archive.sqlite` | Profiles, batches, windows, occurrences, bodies, commands and summary jobs. |
| `archive.sqlite-wal`, `-shm` | SQLite runtime files; may exist while the service runs. |
| `controller.token` | The controller token, plain text. |
| `server.lock` | Prevents two processes from using the same directory. |

To back up: stop the API cleanly (`Ctrl+C`), copy the **entire** data directory to a protected location, then restart. Copying only the main SQLite file while the service is running is not a consistent backup. The web UI's batch JSON export contains metadata only and does not replace a database copy.

The extension also keeps a local archive in each profile for legacy/offline use. Before removing a profile or the extension, use **Extension options → Export this profile** to save its JSON. That data is not automatically migrated into SQLite.

Recovery restores URLs, window grouping, tab order, pinned state and the active tab. It does **not** restore form inputs, cookies, scroll position, tab groups or other page runtime state. Save drafts before enabling automatic close.

## Development

```text
taboom/
├── extension/       # Manifest V3 extension
│   ├── background.js        # service worker and message routing
│   ├── capture.js           # window/tab capture and guarded close
│   ├── extractor.js         # on-demand body extraction
│   ├── backend-agent.js     # enrollment and command polling
│   ├── backend-client.js    # profile-scoped HTTP client
│   ├── dashboard-bridge.js  # instant wake from the console page
│   ├── options.html/js      # enrollment UI
│   └── manifest.json
├── server/          # Node.js API and SQLite repository
│   ├── main.mjs             # CLI, data dir, token, model config
│   ├── app.mjs              # routing, auth, validation
│   ├── repository.mjs       # schema and queries
│   ├── commands.mjs         # command state machine
│   ├── jobs.mjs             # summary queue
│   ├── auth.mjs             # tokens and origins
│   ├── openapi.json         # OpenAPI 3.1 contract
│   └── api-types.d.ts
├── web/             # React console
│   └── src/
│       ├── views/           # overview, pages, batches, commands, profiles, summaries
│       ├── components/      # capture dialog, inspector drawer, connection modal
│       └── api/             # HTTP client, bridge, idempotency, storage
├── site/            # product site and architecture explainer
├── helper/          # optional Windows native-messaging launcher
├── docs/            # API, live-test and validation notes (Chinese)
└── tests/           # node:test suites, Playwright scripts, benchmark
```

### Invariants worth preserving

1. **Persist before close.** A tab is closed only after the server confirms the batch and its text.
2. **Never guess an outcome.** Ambiguous browser operations end in `unknown`; they are not retried automatically.
3. **Original profile only.** Restore commands reference archived IDs; the server rejects cross-profile restores and arbitrary URLs.
4. **Explicit user action.** Enrollment, capture, close, restore and summary creation all start from a click, not from a background scan.
5. **Local by default.** New features must not add silent network calls, telemetry or cloud dependencies.

### Building

```powershell
npm --prefix web ci
npm --prefix site ci
npm run build:all
```

The built console and site are written to `web/dist` and `site/dist`. The extension has no build step: load `extension/` directly.

The site build prerenders the landing page and injects `FAQPage` JSON-LD so crawlers can read it without JavaScript. It emits a canonical link, `sitemap.xml` and `.nojekyll` for the default production URL `https://taboom.loc.cc`. Override `SITE_URL` for a fork or a preview:

```powershell
$env:SITE_URL = "https://your-domain.example"
npm run build:site
```

Hosting and DNS steps for the production domain are in [`site/DEPLOY.md`](site/DEPLOY.md).

## Testing and validation

```powershell
npm test              # all Node tests (currently 134 passing)
npm run test:backend  # API, SQLite, commands, summaries (80)
npm run test:web      # HTTP contract and CORS tests (5)
```

End-to-end tests need Python Playwright with Chromium:

```powershell
python tests/browser-backend.py
python tests/archive-benchmark.py
```

They launch the real API, a real SQLite database and throwaway browser user-data directories, then drive the real extension through enrollment, capture, close and restore. They never read, close or modify your daily profile.

Validation highlights (see [`docs/VALIDATION.md`](docs/VALIDATION.md), Chinese):

- Two independent profiles completed two archives: 3 window snapshots, 5 occurrences and 3 deduplicated pages.
- Profile A's ordinary tabs closed after the persist confirmation; pinned and draft-bearing tabs stayed open.
- Cross-profile restore was rejected with `409`; profile B's token could not claim profile A's command (`403`).
- Restoring A's four original tabs changed only A.
- The page bridge woke the extension in 0.5–0.6 s instead of waiting for the 30 s alarm.
- A close run with 100 tabs took **1.36–1.44 s** after switching to whole-window removal (2.75–2.84 s before).

| Benchmark scenario | Measured |
| --- | --- |
| 100 tabs, save only, light pages | 0.45 s |
| 200 tabs, save only, light pages | 0.79 s |
| 60 tabs, heavy pages | 0.61 s |
| 30 tabs, very large pages, text extraction | 1.36 s (45 ms/tab) |
| 100 tabs, URL only, no body text | 0.11 s |
| 100 tabs, archive and close | 1.36–1.44 s |

The benchmark uses synthetic fixture pages, not your real browsing session. Treat the numbers as an order-of-magnitude guide, not a hardware guarantee.

## Status and roadmap

TabOOM is **alpha software**. The following are known gaps, not hidden caveats:

- **Windows-first validation.** The end-to-end tests run on Windows. macOS and Linux are expected to work but have not been validated.
- **Edge coverage.** A live Edge profile connected on 26 December 2026 and reported 16 windows with 1,209 tabs. The synthetic integration suite also passed in temporary Chromium and Edge profiles. Wake behavior with a fully closed real profile, enterprise policies and managed devices remains unverified.
- **Wake is best effort.** The optional Windows launcher and the server's wake endpoint are not yet verified against a fully closed profile in a real environment. A successful launch request does not mean the profile is connected.
- **No encryption at rest.** SQLite, the controller token and private model configs are plain files. Use OS disk encryption.
- **No cloud, accounts or sync.** By design. Moving archives between machines means copying the data directory.
- **Restore is not a session snapshot.** Form contents, cookies, scroll positions, tab groups and service-worker state are not restored.
- **Real-model quality is unmeasured.** Summary tests use a local mock; real Ollama/OpenAI quality, cost and latency still need benchmarking.
- **Large libraries need real-world measurement.** Query aggregation is performed in SQLite with bounded pages, but a real on-disk database at tens of thousands of tabs, and long-term behavior, are untested.
- **Chinese-only UI.** The console and extension options are not localized yet; English button names in this guide are translations, with the exact Chinese labels in parentheses.
- **Packaging.** There is no Chrome Web Store or Edge Add-ons listing yet; the extension is loaded unpacked.

Planned work and acceptance criteria are tracked in the [development plan](docs/OPTIMIZATION-PLAN.zh-CN.md). Nothing here is a promise of a release date.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `manifest.json` not found when loading the extension | Select the `extension` subdirectory itself, not its parent. Reload the extension after pulling source changes. |
| API exits with `EADDRINUSE` | The port is reserved or in use. Start with `--port 5175` and update the health check, console service address and extension port. |
| Console cannot connect | Confirm the API port, the token file (`.tabloom-data/controller.token`, note the `l` in `tabloom`), and that the console runs on 5173. |
| Commands stay queued | The target profile must be running with the extension enabled. Check its enrollment and heartbeat, then refresh profiles in the console. |
| Command shows `unknown` | Part of the operation may have completed. Inspect the original windows and the batch before doing anything else; do not retry blindly. |
| No body text or summary button | Reopen the page, wait for it to load, confirm the site permission is granted and body saving is enabled, then archive again. |
| Restore cannot find the original profile | Open the profile manually, or set **Profiles → Edit → launch directory** (浏览器配置 → 编辑) to the last folder from `chrome://version` / `edge://version` (for example `Default` or `Profile 2`) and use **Wake profile** (唤起配置). |
| Extension workspace tab is stale | Close it, click the toolbar icon again, or refresh the console page after reloading the extension. |

## FAQ

### Is TabOOM a bookmark manager?

It overlaps with bookmarks, but the job is different. TabOOM archives open windows and tabs, keeps every occurrence's profile, window and tab identity, and restores pages to the original profile. Bookmarks remain the better tool for a small, permanent, manually curated list of links.

### Does TabOOM sync tabs between devices?

No. The archive is a SQLite file under `.tabloom-data` on one machine, and there is no account or cloud service. To move it, stop the service and copy the entire directory to the other machine.

### Which browsers and operating systems are supported?

Chrome 116+ and Microsoft Edge 116+ with Manifest V3. Windows is the validated platform; the Node.js service and extension are platform-neutral, and macOS and Linux are expected to work but have not been verified. Other Chromium browsers may work but are untested.

### Will TabOOM close tabs and lose my work?

Closing is opt-in and happens only after the batch is committed to SQLite. Pinned tabs, pages playing audio, pages with detected drafts and pages that cannot be inspected stay open. The first-run flow is save-only by default, and restore does not bring back form inputs, so save important drafts before enabling automatic close.

### Does TabOOM upload my browsing data?

No. There is no telemetry and no cloud sync, and the API listens only on `127.0.0.1`. The only outbound path for page content is an AI summary task that you explicitly create: it sends the first 16,000 characters of the selected page to the model endpoint you configured. Search and local excerpts never call the network.

### Do I need Node.js, a database server or an account?

You need Node.js 22.22 or newer and npm for the web console and site. There is no database server to install because SQLite is built into Node.js, and there is no TabOOM account. The browser extension is loaded unpacked from the `extension/` folder.

### Can TabOOM restore forms, cookies or scroll positions?

No. Restore rebuilds URLs, window grouping, tab order, pinned state and the active tab where the browser allows it. Form contents, cookies, scroll position, tab groups and other page runtime state are outside what browser extension APIs can reconstruct.

### Is TabOOM ready for daily use?

It is early alpha (`0.1.0`). The archive → persist → close → restore loop has been validated with real extensions and throwaway browser profiles, but Edge behavior, Windows wake, real-model quality, encryption at rest and large-library performance still need work. Try it in a spare profile and keep backups.

### Is there a Chrome Web Store or Edge Add-ons version?

Not yet. The current build is loaded unpacked in developer mode. Store packaging is on the roadmap, and local data from the unpacked build is not automatically migrated to a future store build.

### How is TabOOM different from OneTab or Toby?

OneTab is a list-style tab saver and Toby is a cloud collection tool. TabOOM keeps per-profile, per-window archives with deduplicated pages and full occurrence provenance, searches saved article text, closes tabs only after a persist confirmation, and restores to the original profile. It is local-only and can be used alongside either tool.

### Can AI summaries run entirely locally?

Yes. Configure Ollama or an OpenAI-compatible endpoint on your own machine, and the text never leaves the host. AI is optional: with no model configuration, TabOOM never calls a model and the archive still works.

## Cite this project

If you mention TabOOM in an article, paper or dataset, cite the repository:

```bibtex
@software{taboom2026,
  author  = {{TabOOM contributors}},
  title   = {TabOOM: Local-first multi-profile tab archiver for Chrome and Edge},
  year    = {2026},
  version = {0.1.0},
  url     = {https://github.com/requiem-a/taboom},
  license = {MIT}
}
```

Machine-readable citation metadata is in [`CITATION.cff`](CITATION.cff). An AI-readable project summary with canonical links is in [`llms.txt`](llms.txt).

## Contributing

Issues and pull requests are welcome. Before opening a PR:

1. Run `npm test` (and `npm run test:web` if you touched the HTTP contract).
2. Keep the invariants in [Development](#development): persist before close, no automatic retries, original-profile restores only, explicit actions, local by default.
3. Update [`server/openapi.json`](server/openapi.json) and [`server/api-types.d.ts`](server/api-types.d.ts) when you change the API.
4. Describe the browser and OS you tested, because behavior differs between Chromium versions and platforms.

The deep documentation is currently written in Chinese; English issues and PRs are fine. For a manual end-to-end pass, follow [`docs/LIVE-TEST.md`](docs/LIVE-TEST.md) with a dedicated browser profile.

## License and credits

TabOOM is released under the [MIT License](LICENSE).

The name combines **Tab** and **OOM** (out of memory). Parts of the body-extraction logic are adapted from [Kaivou v2.2.38](https://github.com/philffm/kaivou/tree/v2.2.38); the original copyright and permission notice are preserved in [`extension/upstream-license.txt`](extension/upstream-license.txt).

Thanks to the Chromium extension, Node.js and SQLite communities whose documentation made the local-first approach practical.

_Last updated: 2026-12-20._
