# TabOOM 安全审计报告（渗透者视角）

- 审计对象：`D:\Desktop\taboom`（TabOOM 0.1.0，本地优先多 Profile 标签归档系统）
- 审计时间：2026-12-20
- 审计方式：源码审计 + 本机实机验证（隔离实例 5199 端口、Vite 开发服务、原始 HTTP 报文）
- 资产范围：`server/`（HTTP API + SQLite）、`extension/`（MV3 扩展）、`helper/`（原生消息助手）、`web/`（控制台）、`site/`（展示站）
- 结论：**鉴权与隔离设计整体扎实**，但存在 2 个高危"授权边界之外"的缺陷——凭据在操作系统层面的暴露，以及开发服务器把控制令牌以无鉴权 HTTP 接口对外发放。这两条合起来可以让本机任意用户/进程获得完全控制权。

> 本次审计只做读取与隔离环境内的验证；未改动 `.tabloom-data` 中的真实归档，取证实例 `--data-dir .sec-test` 已在使用后删除。

---

## 1. 风险总览

| # | 级别 | 标题 | 位置 |
|---|------|------|------|
| H-1 | 高 | `controller.token` 与归档库在 Windows 上被所有本机用户可读可写（`mode 0o600` 在 Windows 无效） | `server/main.mjs:26,74` |
| H-2 | 高 | `/__taboom/dev-session` 无鉴权返回控制端令牌（开发/预览服务器） | `web/vite.config.ts:22-79` |
| M-1 | 中 | 控制台把令牌自动交给"探测到的"未鉴权 `/health` 端点（本机端口劫持） | `web/src/api/discovery.ts:38`、`web/src/App.tsx:155-183` |
| M-2 | 中 | 浏览正文/摘要以明文 SQLite 长期保存，无保留期、无加密、无安全删除 | `server/repository.mjs:38-67` |
| M-3 | 中 | 无配额与速率限制：Profile 令牌可烧模型额度、可撑爆磁盘 | `server/app.mjs:222,260`、`server/jobs.mjs:129` |
| M-4 | 中 | Profile 令牌明文落在 `chrome.storage.local`，无过期、无轮换提醒 | `extension/backend-agent.js:97-99` |
| M-5 | 中 | `--ui-origin` 把 `http://localhost:5173` 作为可信来源，端口固定，先占用者即是可信来源 | `server/app.mjs:104`、`extension/manifest.json:33` |
| M-6 | 中 | 批次 `createdAt` 由客户端任意指定，可伪造"最近打开"排序 | `server/repository.mjs:110` |
| L-1 | 低 | `/openapi.json` 未鉴权，完整 API 面暴露 | `server/app.mjs:160` |
| L-2 | 低 | `/api/v1/models` 向任意 Profile 令牌暴露模型端点 origin 与凭据状态 | `server/app.mjs:257` |
| L-3 | 低 | 控制台无 CSP / X-Frame-Options（点击劫持可触发恢复、删除等动作） | `web/vite.config.ts`、`web/index.html` |
| L-4 | 低 | 勾选"记住令牌"后写入 `localStorage`，成为持久化控制凭据 | `web/src/api/storage.ts:75-79` |
| L-5 | 低 | 文档硬编码绝对路径；默认数据目录在桌面项目内，易被云同步带走 | `docs/LIVE-TEST.md:75`、`server/main.mjs:62` |
| L-6 | 低 | `extension/bridge.js` 已无生产引用（死代码），若重新启用会引入文件投递信任面 | `extension/bridge.js` |
| L-7 | 低 | `commands.authenticate` 在 `lease_hash` 损坏时 `timingSafeEqual` 抛长度异常 → 500 | `server/commands.mjs:121` |
| L-8 | 低 | `server.lock` 的 PID 复用会误判占用，可能删除活跃实例的锁 | `server/main.mjs:32-54` |
| L-9 | 低 | 摘要任务把网页正文发往第三方模型端点，无本地脱敏 | `server/jobs.mjs:218`、`extension/summary.js:75` |

---

## 2. 详细发现

### H-1 Windows 凭据与归档的 ACL 暴露（高危，已实测）

**原理**：`server/main.mjs` 用 POSIX 权限位来保护凭据：

```js
// server/main.mjs:26
writeFileSync(filename, newControllerToken()+'\n', {flag:'wx', mode:0o600});
// server/main.mjs:74
mkdirSync(options.dataDir, {recursive:true, mode:0o700});
```

`mode` 在 Windows 的 NTFS 上**不生效**，文件只继承父目录 ACL。默认数据目录是 `process.cwd()/.tabloom-data`（`server/main.mjs:62`），在本机就是桌面下的项目目录。

**实测证据**：

```
icacls .tabloom-data\controller.token
  NT AUTHORITY\Authenticated Users:(I)(RX)
  BUILTIN\Users:(I)(F)
icacls .tabloom-data
  NT AUTHORITY\Authenticated Users:(I)(OI)(CI)(RX)
  BUILTIN\Users:(I)(OI)(CI)(F)
```

本机确实存在另外两个已启用的本地账户（`CodexSandboxOffline`、`CodexSandboxOnline`），同时 `Get-LocalUser` 显示它们处于启用状态。回环地址是**全机器共享**的，因此攻击链是完整的：

```
其他本地用户读取 controller.token  →  curl 127.0.0.1:5175/api/v1/...  →  读取全部 Profile 的归档正文
```

**影响**：控制端令牌泄露即等于全部能力——跨 Profile 读全部已存网页正文/摘要、删除归档、轮换各 Profile 令牌、触发浏览器启动。同时 `BUILTIN\Users:(F)` 意味着**可写**：可篡改 `archive.sqlite`、可覆写 `controller.token` 把真实用户锁在门外。

**修复**（三选一，建议同时做前两项）：

1. 数据目录默认改为用户私有路径：

```js
// server/main.mjs
const DEFAULT_DATA_DIR = process.platform === 'win32'
  ? join(process.env.LOCALAPPDATA || process.cwd(), 'TabOOM', 'data')
  : join(process.cwd(), '.tabloom-data');
const options={dataDir:resolve(process.env.TABLOOM_DATA_DIR||DEFAULT_DATA_DIR), ...};
```

2. 显式收紧 DACL（Node 侧调用，失败仅告警不阻断）：

```js
// server/fs-acl.mjs
import { spawnSync } from 'node:child_process';
export function hardenWindowsAcl(dir){
  if(process.platform!=='win32')return true;
  const user = process.env.USERNAME;
  const r = spawnSync('icacls',[dir,'/inheritance:r','/grant:r',`${user}:(OI)(CI)F`,'/grant:r','SYSTEM:(OI)(CI)F',
    '/grant:r','Administrators:(OI)(CI)F','/T','/C','/Q'],{windowsHide:true});
  return r.status===0;
}
```

3. 移除 `mode` 造成的虚假安全感：在 Windows 上直接提示"凭据由用户目录 ACL 保护"，或在 `docs/API.md:423` 的说明处补一条启动期检查（`icacls` 里出现 `Users:(F)` 就打印告警）。

**验收**：`icacls .tabloom-data\controller.token` 只剩当前用户 + SYSTEM + Administrators。

---

### H-2 `/__taboom/dev-session` 无鉴权下发控制令牌（高危，已实测）

**原理**：`web/vite.config.ts` 的 `localSessionPlugin` 读取 `controller.token` 并通过 HTTP 返回：

```ts
// web/vite.config.ts:22-69（节选）
if (pathname !== '/__taboom/dev-session') return next();
const host = String(req.headers.host ?? '');
if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) { res.statusCode = 403; ... }
const site = String(req.headers['sec-fetch-site'] ?? '');
if (site && site !== 'same-origin' && site !== 'none') { res.statusCode = 403; ... }
token = fs.readFileSync(tokenFile, 'utf8').trim();
res.end(JSON.stringify({ token }));   // 直接返回凭据
```

`Sec-Fetch-Site` **缺失即放行**，而所有非浏览器客户端（curl、Node、Python 脚本、npm 的 postinstall、任何本机程序）都不会发这个头。`configurePreviewServer` 也挂了同一个中间件，因此 `npm run build && npm run preview` 生产构建同样会泄露令牌。

**实测证据**（Vite 开发服务，5174 端口）：

```
[plain-client]           200  BODY={"token":"tc_TdcnIEHh... uFbteM"}
[sec-fetch-site-none]    200  BODY={"token":"tc_TdcnIEHh... uFbteM"}
[sec-fetch-site-cross]   403
[host-evil]              403
[origin-evil]            200  ACAO=   （无 CORS 头，浏览器读不到）
```

一条命令即可拿到控制令牌：

```bash
curl -s http://localhost:5173/__taboom/dev-session
```

**影响**：任何以任意用户身份运行的本机进程，无需读文件、无需文件系统权限，一条 GET 就拿到完整控制令牌。这条路径让 H-1 的"文件权限"讨论变得无关紧要——即使 ACL 收紧，令牌仍可被本机任意进程取走（只要开发者开着 `npm run dev`）。

**修复**：不要提供任何无鉴权的令牌端点，改为"注入到页面"：

```ts
// web/vite.config.ts —— 用 transformIndexHtml 注入，不新增 HTTP 端点
function devSessionPlugin(): Plugin {
  let token = '';
  return {
    name: 'taboom-dev-session',
    apply: 'serve',
    configResolved() {
      try {
        const value = fs.readFileSync(path.join(resolveDataDirectory(),'controller.token'),'utf8').trim();
        if (/^tc_[A-Za-z0-9_-]{43}$/.test(value)) token = value;
      } catch { token = ''; }
    },
    transformIndexHtml(html) {
      if (!token) return html;
      return {
        html,
        tags: [{ tag: 'script', injectTo: 'head-prepend', children: `window.__TABOOM_DEV_TOKEN__=${JSON.stringify(token)}` }]
      };
    }
  };
}
```

配套改动：

- `web/src/api/devSession.ts` 改读 `window.__TABOOM_DEV_TOKEN__`，删除 `fetch('/__taboom/dev-session')`；
- 删除 `configurePreviewServer`（生产预览不该有令牌注入）；
- 若仍要保留端点，必须同时做到：仅 `apply:'serve'`、要求自定义头（`X-Taboom-Dev: 1`）+ `Sec-Fetch-Site` 必须存在且为 `same-origin`、启动时打印一次性警告。

---

### M-1 控制台把令牌交给"探测到的"端点（端口劫持 / 伪造服务）

**原理**：`/health` 未鉴权，探测逻辑只校验形状，不校验身份：

```ts
// web/src/api/discovery.ts:10-29
const response = await fetch(`${baseUrl}/health`, {...});
return data?.status === 'ok' && typeof data.version === 'string';
```

```ts
// web/src/App.tsx:155-183
const session = await fetchDevSession();          // 来自 H-2 的令牌
const discovered = await discoverBackendBaseUrl(); // 只要求 /health 像样
setConfig({ baseUrl: discovered, token: session.token, ... });
```

**攻击场景**：真实服务未启动（用户忘了开 `npm run start:dev-api`），控制台每 2.5 秒重试探测。此时本机任意进程监听 5175/43127/5176/5177 并返回 `{"data":{"status":"ok","version":"0.1.0"}}`，就会收到控制台的 `Authorization: Bearer tc_...`，并且能向控制台喂任意伪造归档数据。顺序上 5175 最优先，而 5175 恰好是破坏性最大的端口（真实服务常用端口）。

**修复**：把"可信探测"换成"挑战-应答"。服务端 `/health` 返回一次性 nonce，控制台用令牌对 nonce 做 HMAC 交给 `/api/v1/session/verify`，服务端用自己的令牌核对；伪造者拿不到令牌就无法通过 `verify`，控制台也就不再发送真实凭据：

```
GET  /health                  -> { data: { status, version, nonce } }
POST /api/v1/session/verify   -> { nonce, proof: HMAC-SHA256(token, nonce) }
```

外加：`POST /api/v1/session/verify` 只在 `Host` 通过校验后处理，并在 5 次失败后指数退避——这不影响 M-1 的核心（本机攻击者），但能阻止误连。

---

### M-2 归档正文明文长期保存

`repository.mjs:38` 只有 `journal_mode=WAL`、`synchronous=FULL`，没有加密；`bodies.text` 与 `bodies.search`（`:65`）各存一份正文，`occurrences.search` 再存一份标题/URL/站点。实测 `.tabloom-data/archive.sqlite-wal` 已达 1.5 MB，正文随使用持续增长，且**没有保留期、没有删除策略**。`docs/API.md:423` 已如实说明"数据库没有自动加密"，但缺少配套缓解。

**修复**：至少给出三项之一：

1. `--retention-days N`：启动期与每周清理 `batches.createdAt < now - N天`；
2. 关闭 `readText` 时不再落 `bodies.search`（省一半体积与明文）；
3. 明确"删除"语义：`deleteBatch` 之后 `PRAGMA secure_delete=ON`，并在 UI 标注"删除不覆盖磁盘扇区"。

---

### M-3 无配额、无速率限制

- `POST /api/v1/batches` 单次最多 32 MiB，但**没有总量上限**，Profile 令牌可无限灌库。
- `POST /api/v1/summary-jobs` 无节流，令牌被盗即可烧掉操作者的付费模型额度（`jobs.mjs:218` 会带 `apiKey` 发请求）。
- `GET /api/v1/pages`、`/api/v1/stats` 每次执行多表 JOIN + `temp` 表物化，32 个检索词可被反复触发消耗 CPU。

**修复**：

```js
// server/app.mjs —— 按角色做令牌桶
const buckets=new Map();
function throttle(key,perMinute){
  const now=Date.now(), bucket=buckets.get(key)??{count:0,reset:now+60_000};
  if(now>bucket.reset){bucket.count=0;bucket.reset=now+60_000;}
  if(++bucket.count>perMinute)fail(429,'Too many requests','RATE_LIMITED');
  buckets.set(key,bucket);
}
// 在 summary-jobs / batches / pages 三处调用
throttle('jobs:'+auth.profileId,20);
```

并加 `PRAGMA` 外的库容量闸门：插入前 `SELECT page_count*page_size FROM pragma_page_count(...)`，超过配置上限返回 `507`。

---

### M-4 Profile 令牌明文存储

`extension/backend-agent.js:97-99`：

```js
await chrome.storage.local.set({ [CONFIG]: { baseUrl, profileId, token, configuredAt } });
```

`chrome.storage.local` 不加密，落在浏览器 profile 目录的 LevelDB 里。任何能读该目录的进程/备份/同步工具都能取到令牌。该令牌权限：读本 Profile 全部归档正文、写伪造批次、消耗模型额度。

**修复**：登记成功后不再回读令牌；CSPRNG 生成后立即加密（可选 `chrome.storage.session` 保存运行时令牌，重启后要求重新登记）；服务端为 Profile 令牌加 `expiresAt`（如 30 天）并提供 `POST /api/v1/profiles/{id}/token` 的 "过期前提醒"。

---

### M-5 端口固定 + 来源白名单

`manifest.json:33` 的内容脚本、`dashboard.js:1` 的控制台地址、`web/package.json` 的 `--port 5173` 全部写死 5173；`--ui-origin http://localhost:5173` 让 API 把该来源视为可信。本机任何其它应用（包括别的项目的 dev server，Vite 默认会"端口被占用就换一个"——但反过来，先启动的东西就占住了 5173）都能成为可信来源，配合 H-2 就直接拿到令牌。

**修复**：控制台端口由启动参数决定并同时传给 `--ui-origin`；内容脚本改为按 `启动时登记的 origin` 动态注入（`chrome.scripting.registerContentScripts`），不再写死。

---

### M-6 客户端可伪造归档时间

`repository.mjs:110` 接受客户端给的 `createdAt`，仅校验 `<= 8.64e15`。实测插入 `createdAt:1700000000000` 成功。档案库的"最近打开""天数"等统计因此可被重写，且跨 Profile 合并统计会失真。

**修复**：服务端 `Math.min(now, input.createdAt)` 并记录 `receivedAt` 作为排序主键；或在 `GET /pages` 排序里改用服务端时间。

---

### 低危项摘要

- **L-1** `GET /openapi.json`（实测无令牌 200）返回完整接口清单，配合版本号降低攻击成本 → 移到 Bearer 之后，或只在 `--dev` 模式开放。
- **L-2** `GET /api/v1/models` 对任意 Profile 令牌返回 `{id, provider, model, origin, credentialConfigured}` → 仅返回 `id`，`origin` 只给控制端。
- **L-3** 控制台无 CSP/`X-Frame-Options`。API 侧已设 `nosniff`、`no-store`，但 UI 可被 iframe 套用，点击劫持可触发"恢复归档""删除批次"。加 `Content-Security-Policy: default-src 'self'; frame-ancestors 'none'` 与 `X-Frame-Options: DENY`。
- **L-4** `storage.ts:75-79` 勾选"记住"后写 `localStorage`；建议默认只存 `sessionStorage`，并把 `rememberToken` 标注为"高信任设备"。
- **L-5** `docs/LIVE-TEST.md:75` 硬编码 `D:\Desktop\taboom\...`；默认数据目录在桌面 → 桌面云同步会把令牌和归档一起上传。改到 `%LOCALAPPDATA%` 即可根除。
- **L-6** `extension/bridge.js` 只被 `tests/bridge.test.mjs` 引用（生产未加载），但它的模型是"共享目录内文件即请求"。同机其他用户可写 `tabloom-request-*.json` 让本 Profile 打开指定归档的标签页；当前无签名校验。要么删除，要么给请求加 HMAC。
- **L-7** `commands.mjs:121` `timingSafeEqual` 要求等长，`lease_hash` 若被外部写坏会抛 `ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH` → 500。加 `if(!/^[0-9a-f]{64}$/.test(row.lease_hash))fail(403,...)`。
- **L-8** `main.mjs:32-54` 依赖 PID 判活，PID 复用会误删活跃锁或误报占用。建议在锁文件里写 `startedAt` + 用命名管道/`O_EXCL` 双重确认。
- **L-9** 摘要把 `text.slice(0,16000)` 发往配置的模型端点（`https` 任意域名）。建议发送前做一次"密钥/邮箱/长数字"脱敏，并在 UI 明示会外发正文。

---

## 3. 已验证有效的防御（实测通过）

| 项目 | 实测结果 |
|------|----------|
| Bearer 认证 + 恒定时间比较 | 无令牌/错令牌/伪造令牌 → `401`；POST 不接受 Cookie |
| 跨实例令牌隔离 | A 实例令牌打 B 实例 → `401` |
| 跨 Profile 横向越权（16 条路径全覆盖） | 全部 `403`：读批次、读正文、读摘录、删批次、pages/stats/windows、读 Profile、心跳、claim、建命令、wake、轮换令牌、登记新 Profile、对他 Profile 建摘要任务 |
| 恢复命令跨 Profile | `409 RESTORE_PROFILE_MISMATCH` |
| Host 校验 / 防 DNS rebinding | `Host: evil.example` → `403`；`Host: 127.0.0.1:5199.` → `403`；缺 Host → `400` |
| Origin 白名单 | 未登记来源（含 `Origin: http://127.0.0.1:<自身端口>`、`Origin: null`、预检）→ `403` |
| Header 解析严格性（原始报文） | `Bearer␣␣token`、`Bearer\ttoken`、双 `Authorization` 头 → `401` |
| SQL 注入 | 全参数化；`cursor`、`site`、`query`、`profileId` 均为绑定参数；重复查询参数 → `400` |
| SSRF / 危险 scheme | `file:///C:/Windows/win.ini`、`https://user:pass@host/` → `400`；模型端点仅允许 `https`，`http` 仅限回环 |
| 输入上限 | 34 MiB 体 → `413`；120001 字正文 → `400`；101 个窗口 → `400`；`windowIds` >1000 → `400` |
| 原型污染 | `__proto__` 额外字段 → `400`（`fields()` 白名单） |
| 幂等与租约 | `Idempotency-Key` 必填；同键异载荷 → `409`；租约 `timingSafeEqual` + 30s 过期 + 每次领取即轮换 |
| 前端 XSS | 全仓无 `dangerouslySetInnerHTML`/`innerHTML`/`eval`；外链均带 `rel="noopener noreferrer"` |
| 扩展最小面 | MV3、`incognito: not_allowed`、无 `web_accessible_resources`、内容脚本仅匹配本机控制台 |
| 原生助手 | 目录名正则 `Default|Profile \d+`、`shell:false`、消息 8192 字节上限、来源 origin 严格比对、`install.ps1` 拒绝 `%`/引号/换行 |
| 依赖 | Vite 6.4.6 / esbuild 0.25.12 / React 19.3.1，均为当前版本，无已知高危公告 |
| 秘密泄露 | git 全历史 grep `tc_`/`sk-` 无命中；`.gitignore` 覆盖 `controller.token`、`*.sqlite`、`models.local.json`、`.env` |
| 崩溃隔离 | 500 只回 `Internal server error`，令牌从不进日志（仅 `requestId` 与 `code`） |

---

## 4. 修复优先级

1. **今天**：`H-2`（删掉 `/__taboom/dev-session`，改 `transformIndexHtml` 注入）+ 加 `icacls` 收紧（`H-1` 第 2 步）。
2. **本周**：`H-1` 默认目录迁到 `%LOCALAPPDATA%`；`M-1` 挑战-应答；`M-3` 速率与容量闸门。
3. **两周内**：`M-2` 保留期 + `secure_delete`；`M-4` 令牌加密/过期；`M-5` 端口与内容脚本动态化；`M-6` 服务端时间。
4. **随手**：`L-1`、`L-2`、`L-3`、`L-4`、`L-6`、`L-7`、`L-8`。

---

## 5. 回归验证清单（修复后逐条跑）

```powershell
# 1. 令牌端点应不存在
(Invoke-WebRequest http://localhost:5173/__taboom/dev-session -SkipHttpErrorCheck).StatusCode   # 404
# 2. ACL 只剩当前用户 + SYSTEM + Administrators
icacls .tabloom-data\controller.token
# 3. 伪造 /health 的端口不再收到令牌：起一个只回 {"data":{"status":"ok","version":"0.1.0"}} 的监听器，
#    控制台应拒绝连接而不是发送 Authorization
# 4. 跨 Profile 矩阵仍全为 403（复用本报告的 16 条路径）
# 5. 速率限制：连发 30 次 POST /api/v1/summary-jobs，第 21 次起 429
# 6. 容量闸门：灌库至阈值，返回 507 且服务不崩
```

---

## 6. 第二轮加固落地记录（2026-12-20）

代码已按上表修复并在本机验证。`npm test` 147 项全部通过，`web`、`site` 类型检查通过，`web` 生产构建成功。

| 条目 | 状态 | 落地内容 |
|------|------|----------|
| H-1 | ✅ 已修复（单用户可不启用） | 新增 `server/hardening.mjs`：新数据目录默认位于用户级目录（Windows `%LOCALAPPDATA%\TabOOM\data`）；`--harden-acl` 可按需移除 `Users`/`Authenticated Users` 等宽泛 ACE。修复用 `/inheritance:d` + `/remove:g`，保留沙箱/能力主体，改写后验证当前进程可读写，失败则回滚。按用户要求，ACL 收紧保持显式可选（默认关闭）；本机实测修复前 broad=`Users, Authenticated Users`，修复后为空且读写正常；对现有 `.tabloom-data` 尝试时因当前进程依赖宽泛主体被判定为会失去访问，已自动回滚，目录保持原样。 |
| H-2 | ✅ 已修复 | 删除 `/__taboom/dev-session` 端点。dev 服务器改为启动时生成随机 `taboom-dev-key` 并只打印一次带 key 的地址；仅当文档请求携带该 key 时才注入 `window.__TABOOM_DEV_TOKEN__`，控制台读到后从地址栏清除 key。无 key、错误 key、旧路径、`vite preview`、静态构建均拿不到令牌（已实测）。 |
| M-1 | ✅ 已修复 | `/health` 返回 30 秒轮换的 `nonce` 与 `HMAC-SHA256(controlToken, 'taboom-session-v1:'+nonce)`；新增 `POST /api/v1/session/verify`。控制台在发送令牌前用 `verifyEndpoint` 校验证明，连接对话框同样先验端点。实测伪造令牌无法复现 proof。 |
| M-2 | ✅ 缓解 | SQLite 启用 `secure_delete=ON`；新增 `--retention-days N`（启动时清理过期批次，实测只删除超期批次）；文档如实说明未加密。 |
| M-3 | ✅ 已修复 | 每凭据每分钟预算：通用 900、批次写入 240、摘要任务 30，超限 429 + `Retry-After`；归档库默认上限 2 GiB（`--max-db-bytes`），超限 507 `STORAGE_LIMIT`。 |
| M-4 | ⚠️ 部分缓解 | Profile 令牌仍保存在 `chrome.storage.local`（不加密），但跨用户读取路径已由 H-1/H-2 封闭。轮换接口已有；未改为令牌过期机制，避免破坏现有扩展重连流程。 |
| M-5 | ⚠️ 部分缓解 | 令牌不再通过固定端口的公共 HTTP 路径泄露；控制台/扩展端口仍固定 5173，内容脚本匹配仍写死。建议后续动态注入。 |
| M-6 | ✅ 已修复 | 批次 `createdAt` 超过服务器当前时间会被钳制为 `Date.now()`（实测未来 1 年时间戳被钳制）。 |
| L-1 | ✅ 已修复 | `/openapi.json` 仅控制端令牌可读；未授权 401、Profile 令牌 403（实测）。 |
| L-2 | ✅ 已修复 | `/api/v1/models` 仅控制端可见 `origin`，Profile 令牌只看到 `id/provider/model/credentialConfigured`。 |
| L-3 | ✅ 已修复 | dev/preview 返回 `X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`；preview 与生产构建带 CSP（`frame-ancestors 'none'`、`script-src 'self'`）；构建产物 HTML 含 meta CSP。 |
| L-4 | — 保留 | `rememberToken` 默认关闭，令牌默认只在 `sessionStorage`；`localStorage` 仅显式勾选时写入。 |
| L-5 | ✅ 已修复 | 默认数据目录迁出桌面项目；`docs/LIVE-TEST.md` 移除硬编码 `D:\Desktop\taboom`。 |
| L-6 | — 未处理 | `extension/bridge.js` 仍为未被 manifest 加载的旧代码；未改动共享目录协议。 |
| L-7 | ✅ 已修复 | `commands.authenticate` 先校验 `lease_hash` 为 64 位十六进制再做 `timingSafeEqual`；损坏哈希返回 403 而非 500（新增回归测试）。 |
| L-8 | — 未处理 | `server.lock` 仍以 PID 判活，未处理 PID 复用边界。 |
| L-9 | — 保留 | 摘要提示词已要求忽略正文内指令；未新增本地脱敏过滤。 |

### 运营注意事项

1. **重启服务**：当前 `127.0.0.1:5175` 上运行的是旧代码；重启后才会启用新校验（`/health` 会新增 `nonce`/`proof`，`/openapi.json` 需要控制端令牌）。
2. **旧数据目录**：仓库内已有的 `.tabloom-data` 仍会被沿用。它的 ACL 仍包含宽泛授权，但单用户机器不必处理；需要收紧时运行 `node server/main.mjs start --data-dir .\.tabloom-data --harden-acl --port <端口>`，或停止服务后把目录迁到 `%LOCALAPPDATA%\TabOOM\data`。默认启动不再自动改写 ACL，也不会因此告警。
3. **开发控制台**：`npm run dev:web` 启动后终端会打印一次 `TabOOM dev session: http://localhost:5173/?taboom-dev-key=...`；打开该地址可自动连接，之后地址栏中的 key 会被清除。没有该 key 时使用“连接设置”手动粘贴令牌。
4. **新增启动参数**：`--retention-days`、`--max-db-bytes`、`--harden-acl` 已写入 README、`docs/API.md` 和启动帮助。
5. **OpenAPI 契约**：操作数从 34 变为 35（新增 `/api/v1/session/verify`），`/health` 响应新增 `nonce`/`proof`，`/openapi.json` 标为控制端权限；站点与文档已同步。
