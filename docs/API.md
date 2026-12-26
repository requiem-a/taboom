# TabOOM 后端接口交接

当前交付包含本机 HTTP API、SQLite 归档、按 Profile 路由的浏览器命令，以及持久 AI 摘要队列。两个独立临时 Chromium 配置的真实后端归档和原 Profile 恢复流程已经验证，可以作为前端和扩展的接入基础。Microsoft Edge、本机唤起和真实模型等仍有待验证，暂不应视为生产完成。

机器可读契约见 [OpenAPI 3.1 文档](../server/openapi.json)，前端可复用 [TypeScript 数据类型](../server/api-types.d.ts)。服务启动后，携带控制端令牌读取 `GET /openapi.json` 可取得同一份契约（该端点不再公开）。以下路径均以 `http://127.0.0.1:43127` 为默认服务地址。

## 启动与本地文件

在交付包根目录使用 Node.js 22.22 或更新版本。后端仅使用 Node 内置模块，不需要安装 npm 依赖。

```powershell
node --version
node server/main.mjs start --data-dir .\.tabloom-data --port 43127
```

也可以使用 `npm start`。服务只监听 `127.0.0.1`，不会监听局域网地址。默认数据目录是当前用户的应用数据目录（Windows 为 `%LOCALAPPDATA%\TabOOM\data`，其他系统为 `~/.local/share/tabloom`）；如果启动时工作目录下已存在旧的 `.tabloom-data`，则继续使用它。也可以通过 `TABLOOM_DATA_DIR` 或 `--data-dir` 指定。

| 文件 | 用途 |
| --- | --- |
| `archive.sqlite` | Profile、窗口快照、每次出现记录、正文、命令和摘要任务 |
| `archive.sqlite-wal`、`archive.sqlite-shm` | SQLite 运行时文件，数据库工作期间可能存在 |
| `controller.token` | 当前本机控制端令牌，明文保存，仅提供给可信控制端 |
| `server.lock` | 防止两个服务进程同时使用同一个数据目录 |

通过 Ctrl+C 正常停止服务。数据库处于运行状态时，不要只复制主 SQLite 文件作为完整备份，应先停止服务或采用 SQLite 一致性备份。

启动服务不会扫描浏览器 Profile、读取标签或调用未配置模型。此前明确排队的摘要任务会在服务启动后恢复调度，启动时处于 `running` 的任务会被标为中断失败。

常用参数如下。

| 参数或环境变量 | 说明 |
| --- | --- |
| `--data-dir PATH` / `TABLOOM_DATA_DIR` | 私有数据目录 |
| `--port 43127` / `TABLOOM_PORT` | HTTP 端口 |
| `--models FILE` / `TABLOOM_MODELS_FILE` | 模型配置 JSON |
| `--ui-origin http://localhost:5173` | 允许的前端 Origin，可重复指定 |
| `TABLOOM_UI_ORIGINS` | 逗号分隔的前端 Origin |
| `--concurrency 1` | 摘要并发，允许 1 或 2，默认 1 |
| `--retention-days 0` | 启动时清理早于 N 天的批次，0 表示永久保留 |
| `--max-db-bytes 2147483648` | 归档库容量上限，超出后批次写入返回 507 |
| `--harden-acl` | 可选（默认关闭）：Windows 上移除 `Users`、`Authenticated Users` 等宽泛 ACE，并校验当前进程仍可读写 |

后端测试可以运行 `npm run test:backend`，使用临时数据库和模拟模型。另有 `python tests/browser-backend.py`，通过 Playwright 和独立临时 Chromium 配置验证真实扩展、HTTP 和 SQLite 链路。该脚本需要 Python Playwright 和可用的 Chromium，可用 `TABLOOM_CHROMIUM` 指定测试可执行文件。两类测试都不操作你的真实浏览器 Profile。

## 认证与前端请求

控制端令牌拥有所有 Profile 的管理和命令派发权限。每个 Profile 另有一个独立令牌，只能访问自己的归档、摘要任务和浏览器命令。Profile 令牌不能向其他 Profile 派发命令，也不能代替控制端注册 Profile 或轮换令牌。

请求使用 `Authorization: Bearer <token>`。令牌不要放进 URL、查询参数或日志。服务不使用 Cookie 认证。

`GET /health` 不要求令牌，但会返回一次性 `nonce` 和对该 nonce 的 HMAC 证明（密钥为控制端令牌，消息为 `taboom-session-v1:<nonce>`，结果 base64url 编码）。控制台在把控制器令牌发往某个本机地址之前，必须先验证该证明；伪造的本机监听端口无法回答挑战，因此拿不到令牌。`POST /api/v1/session/verify` 用同样的方式让服务端回答调用者给定的 `challenge`，供控制台主动确认端点。

已有服务的数据目录中可以读取控制端令牌。下面只将它放入 PowerShell 变量，没有打印令牌。

```powershell
$dataDir = if (Test-Path .\.tabloom-data) { '.\.tabloom-data' } else { Join-Path $env:LOCALAPPDATA 'TabOOM\data' }
$controller = (Get-Content -LiteralPath (Join-Path $dataDir 'controller.token') -Raw).Trim()
$headers = @{ Authorization = "Bearer $controller" }
Invoke-RestMethod -Uri http://127.0.0.1:43127/api/v1/capabilities -Headers $headers
```

CLI 也提供 `node server/main.mjs token`（或加 `--data-dir`），该命令会直接输出控制端令牌，只适合本机可信环境中主动使用。数据目录在 Windows 上必须只对当前用户、SYSTEM 和 Administrators 授权；启动时会检查 `Users`/`Authenticated Users` 这类宽泛授权并给出告警。

开发前端需要显式允许其 Origin。

```powershell
node server/main.mjs start --data-dir .\.tabloom-data --ui-origin http://localhost:5173
```

Origin 必须包含协议、主机和端口且不带路径。`http://localhost:5173` 与 `http://127.0.0.1:5173` 是不同 Origin。固定扩展 Origin `chrome-extension://idmhanbmflcepmihpaclmdiaekddehhm` 已允许。普通网页不会因此自动获得本机 API 权限。

浏览器请求仍须提供令牌，跨域预检允许 `Authorization`、`Content-Type`、`Idempotency-Key`。接口要求正确的本机 Host，默认客户端应直接连接 `127.0.0.1`。服务不接受任意外部 Host 转发。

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

前端可以决定控制端令牌的会话保存方式，但应明确管理其权限。不要把控制端令牌分发给所有 Profile 扩展，扩展使用各自的 Profile 令牌即可。

## 登记稳定的 Profile 身份

每个浏览器 Profile 使用稳定 UUID。复用扩展本地 `initProfile(browserName())` 返回的 ID，不能每次连接重新生成。Chrome 和 Edge 中不同 Profile 的归档必须保留各自 ID，即使显示名称相同。

控制端通过 `POST /api/v1/profiles` 登记。

```json
{
  "id": "b74a46a6-3788-4ae4-b190-256fa49388d6",
  "browser": "Chrome",
  "name": "工作",
  "directory": "Profile 2"
}
```

`directory` 可省略，或者使用 `Default`、`Profile 2` 这样的最后一级目录名。它不是路径，也不是显示名称。该字段仅用于可选的 Windows 启动助手，HTTP 命令路由依赖 UUID。

首次登记返回 HTTP 201。

```json
{
  "data": {
    "profile": {
      "id": "b74a46a6-3788-4ae4-b190-256fa49388d6",
      "name": "工作",
      "browser": "Chrome",
      "directory": "Profile 2",
      "createdAt": 1797379200000,
      "lastSeenAt": 1797379200000
    },
    "token": "tp_<profile-uuid>.<secret>"
  },
  "requestId": "4fad797a-bc29-49f2-9efb-8f91356075fe"
}
```

令牌只在首次登记或明确轮换时返回。再次登记相同 ID 返回 HTTP 200 和 Profile，不返回原令牌。Profile 的浏览器类型不能改变，名称和启动目录可以修改。

控制端调用 `POST /api/v1/profiles/{profileId}/token` 并发送 `{}` 可以轮换令牌。旧令牌立即失效，未启动命令会取消，已启动命令会进入 `unknown`，避免旧代理继续确认命令。

### 扩展接入模块

[backend-client.js](../extension/backend-client.js) 提供每个 Profile 的 HTTP 客户端，包括 `heartbeat`、`uploadBatch`、`claim`、`start`、`heartbeatCommand`、`complete` 和 `fetchBatch`。客户端校验 Profile 归属，上传只有收到 `persisted: true` 且来源匹配才视为保存成功。

[backend-agent.js](../extension/backend-agent.js) 提供 `enrollAgent`、`connectAgent`、`configureAgent`、`clearAgent`、`agentStatus` 和 `pollOnce`。模块本身不会因为导入自动联网。它用扩展本机保存的稳定 UUID 完成首次登记，或验证同一 UUID 的既有 Profile 令牌后保存连接配置。下面展示手动调用和主动轮询，已安装扩展的后台也会根据启用配置安排轮询。本机控制台派发命令后还会通过 [dashboard-bridge.js](../extension/dashboard-bridge.js) 立即唤醒后台领取，无需等待下一次 alarm。

```javascript
const { initProfile } = await import('./store.js')
const { browserName } = await import('./capture.js')
const { configureAgent, pollOnce, agentStatus } = await import('./backend-agent.js')

const profile = await initProfile(browserName())
await configureAgent({
  baseUrl: 'http://127.0.0.1:43127',
  profileId: profile.id,
  token: profileToken
})
await pollOnce()
const status = await agentStatus()
```

扩展 manifest 声明 `http://127.0.0.1/*` 作为本机 API host permission，以便安装后在本机服务运行时完成自动配对和心跳。此权限由浏览器在安装扩展时说明，不能由网页绕过。读取网页正文和检查编辑器继续使用可选网站权限，并由扩展选项中的用户操作申请。自动配对不自动执行归档或恢复命令。

`configureAgent` 将这个 Profile 的连接参数和 Profile 令牌保存到它自己的 `chrome.storage.local`。`agentStatus` 只返回安全状态，不返回令牌。`pollOnce` 领取并执行一次任务，模块内锁防止同一 Profile 并行重复领取。它会先等待 `start` 确认，再执行浏览器操作，并按约 20 秒间隔延长执行期限。

也可以用 `enrollAgent({ baseUrl, controllerToken, name, directory, replaceToken: false })` 完成首次登记和 Profile 令牌保存。它使用稳定的本地 UUID，控制端令牌只用于这次登记，不保存、不回传。若 Profile 已登记且本机已保存有效令牌，会验证它并继续连接。若服务端 Profile 已登记但本机没有可用令牌，默认抛出 `PROFILE_TOKEN_REPLACEMENT_REQUIRED`，必须由用户明确选择 `replaceToken: true` 才轮换旧令牌。单独接入已存在的 Profile 可用 `connectAgent({ baseUrl, profileId, token, name, directory })`，它先通过同 Profile 心跳核对浏览器身份，再同步显示名称和启动目录。

实际扩展后台通过 `chrome.runtime.sendMessage` 接收接入操作，只允许扩展自身页面调用。操作支持 `enroll`、`connect`、`status`、`poll` 和 `clear`。配对消息仅由固定本机控制台 origin 的桥接转发。扩展后台校验当前浏览器 Profile，再兑换控制台创建的两分钟单次配对票据。控制端令牌不进入扩展，服务端只签发当前 Profile 专属令牌。网页正文读取仍按需申请可选网站权限。

```javascript
// http://127.0.0.1/* 由扩展 manifest 声明为安装时的本机 API 权限。
// 手动恢复已存在 Profile 时，可以直接发送专属令牌登记。
const enrollment = await chrome.runtime.sendMessage({
  target: 'tabloom.backend',
  action: 'enroll',
  settings: {
    baseUrl: 'http://127.0.0.1:43127',
    controllerToken,
    name: '工作',
    directory: 'Profile 2',
    replaceToken: false
  }
})
```

同一消息通道支持 `status`、`poll` 和 `clear`，返回 `{ data }` 或 `{ error }`。这个扩展内部消息不使用 HTTP 的 requestId 信封。`clear` 删除本 Profile 的后端连接，`poll` 明确执行单次领取。

登记启用后，后台安排约 30 秒一次的 `chrome.alarms` 轮询作为兜底。控制台在使用 `createCommand` 成功派发后会向页面内桥接发送一次性提示，后台收到后立即执行一次领取；存储配置变化和浏览器启动时也会协调轮询。这个行为来自用户已启用的后台配置，而不是任意导入模块。停用后清除轮询 alarm。目标 Profile 未运行时不能依赖 alarm 唤醒整个浏览器。

## 保存归档与安全关闭

使用 `POST /api/v1/batches` 上传完整批次。Profile 令牌只能上传自己名下的批次。控制端可以为已登记的 Profile 上传。

```json
{
  "id": "69aeaf67-32cd-47a2-9aa2-0251ed3c324d",
  "profileId": "b74a46a6-3788-4ae4-b190-256fa49388d6",
  "browser": "Chrome",
  "createdAt": 1797379200000,
  "windows": [
    {
      "id": 21,
      "focused": true,
      "tabs": [
        {
          "id": 107,
          "url": "https://example.com/article",
          "title": "需要稍后继续看的文章",
          "index": 0,
          "pinned": false,
          "active": true,
          "contentStatus": "saved",
          "truncated": false,
          "text": "这里是关闭前从网页提取并保存的正文。"
        }
      ]
    }
  ]
}
```

窗口 ID 和标签 ID 使用捕获时的原始浏览器 ID。窗口顺序保存在数组中，标签保留顺序和 `index`。正文可省略，未保存正文的记录依然能按网址恢复，但不能基于缺失内容生成摘要。

HTTP 201 的 `data` 包含 `{ batch, persisted: true }`。这个确认在同一个 SQLite 事务保存元数据和正文之后返回。**代理必须等到这个成功结果，并确认批次 ID 与 Profile ID 匹配，才进入关闭流程。** 网络超时、错误响应、状态不匹配都不能当作成功关闭依据。

批次不可覆盖，重复使用同一批次 UUID 返回 409。网络中断后，可以先查询该批次是否存在并核对原记录。不得为了重试网络请求而直接再次执行浏览器关闭或恢复。

后端不会替代理判断网页是否有草稿。现有捕获模块会保护固定、播放声音、有编辑内容或无法检查的页面，关闭前还会核对页面。受保护标签可以保存但保持打开。浏览器没有“文档仍完全相同才关闭”的原子 API，最后检查与关闭之间仍有很小的导航竞争窗口。恢复网址不能重建表单、Cookie、滚动位置等页面状态。

### 去重和统计的含义

每次保存都产生一个批次和窗口快照，所有出现记录都会保留。同一网址在三个窗口出现，页面列表可以只显示一个资源，同时保留三条来源记录。以后再次归档，相同窗口也会产生新的快照。

目前 URL 身份去掉 `utm_*`，保留协议、www、有效查询参数、端口、路径末尾斜杠和 hash 路由，避免合并本来不同的页面。网站级统计按主机名聚合，去掉 www。网站首页也是有效资源。

`GET /api/v1/pages` 返回去重网页和 `occurrences`。每条出现记录包含原 Profile、批次、窗口和标签 ID，可以据此发起原 Profile 恢复。

`GET /api/v1/stats` 的 `counts` 为出现标签数、去重网页数、网站数、批次数、窗口快照数和 Profile 数。`sites` 优先按批次数、窗口快照数、不同日期和最近时间排序。同一网站在同一个窗口快照里开多个页面，只计一个窗口。日期按 UTC 计算。

这些指标表示归档中反复出现的程度，不能解释为真实访问次数、停留时长或网页使用时间。

## REST 路由

除 `/health` 外，均需要 Bearer。`/openapi.json` 只允许控制端令牌。表中“自身”表示 Profile 令牌只能访问自己的来源，控制端可以跨 Profile 访问。所有有 JSON 请求体的端点要求 `Content-Type: application/json`，空操作体也发送 `{}`。

| 方法与路径 | 权限 | 行为 |
| --- | --- | --- |
| `GET /health` | 无 Bearer | 服务状态、版本，以及 30 秒轮换的 `nonce` 与 `HMAC-SHA256(控制令牌, 'taboom-session-v1:'+nonce)` 证明 |
| `POST /api/v1/session/verify` | 控制端 | 用请求中的 `challenge` 计算 HMAC，供控制台在发送令牌前验证端点身份 |
| `GET /openapi.json` | 控制端 | 原始 OpenAPI JSON，不套 data 信封 |
| `GET /api/v1/capabilities` | 任一令牌 | 读取限制与支持范围 |
| `POST /api/v1/profiles` | 控制端 | 登记或更新 Profile，新登记返回一次令牌 |
| `GET /api/v1/profiles` | 控制端或自身 | 列出可见 Profile |
| `GET /api/v1/profiles/{id}` | 控制端或自身 | Profile 元数据 |
| `PATCH /api/v1/profiles/{id}` | 控制端或自身 | 修改 name、directory |
| `POST /api/v1/profiles/{id}/token` | 控制端 | 轮换 Profile 令牌 |
| `POST /api/v1/profiles/{id}/heartbeat` | 自身 Profile | 上报在线时间，可附带最新窗口列表 |
| `GET /api/v1/windows` | 控制端或自身 | 按可选的 `profileId` 查看最近上报的普通窗口 |
| `POST /api/v1/profiles/{id}/wake` | 控制端 | 明确请求启动原 Profile 的扩展面板 |
| `POST /api/v1/profiles/{id}/commands/claim` | 自身 Profile | 领取一个命令，没有时返回 null |
| `POST /api/v1/batches` | 控制端或自身 | 原子写入不可变批次 |
| `GET /api/v1/batches` | 控制端或自身 | 元数据分页列表 |
| `GET /api/v1/batches/{id}` | 控制端或自身 | 批次，可选 includeText |
| `DELETE /api/v1/batches/{id}` | 控制端或自身 | 删除批次及其正文 |
| `GET /api/v1/batches/{id}/windows/{w}/tabs/{t}` | 控制端或自身 | 单条标签，可选 includeText |
| `GET /api/v1/batches/{id}/windows/{w}/tabs/{t}/excerpt` | 控制端或自身 | 本机正文摘录，不调用模型 |
| `GET /api/v1/pages` | 控制端或自身 | 去重、正文搜索和来源记录 |
| `GET /api/v1/stats` | 控制端或自身 | 汇总及网站出现统计 |
| `GET /api/v1/sites` | 控制端或自身 | 网站排名 |
| `GET /api/v1/models` | 任一令牌 | 安全的模型配置投影 |
| `POST /api/v1/summary-jobs` | 控制端或自身 | 明确创建摘要任务，需要 Idempotency-Key |
| `GET /api/v1/summary-jobs` | 控制端或自身 | 任务列表 |
| `GET /api/v1/summary-jobs/{id}` | 控制端或自身 | 任务状态和结果 |
| `POST /api/v1/summary-jobs/{id}/cancel` | 控制端或自身 | 取消等待或执行中的任务 |
| `POST /api/v1/summary-jobs/{id}/retry` | 控制端或自身 | 明确新建尝试，需要 Idempotency-Key |
| `POST /api/v1/commands` | 控制端 | 派发 capture 或 restore，需要 Idempotency-Key |
| `GET /api/v1/commands` | 控制端或自身 | 命令列表 |
| `GET /api/v1/commands/{id}` | 控制端或自身 | 命令状态，不返回租约密钥 |
| `POST /api/v1/commands/{id}/start` | 目标 Profile | 租约确认后开始 |
| `POST /api/v1/commands/{id}/heartbeat` | 目标 Profile | 延长已开始命令的期限 |
| `POST /api/v1/commands/{id}/complete` | 目标 Profile | 写回执行结果 |
| `POST /api/v1/commands/{id}/cancel` | 控制端 | 取消尚未开始的命令 |

### 查询和响应

`GET /api/v1/windows` 的 `data` 是按 Profile 分开的 `{ profileId, updatedAt, windows }` 数组。`updatedAt` 为本机服务接收时间（毫秒）。没有对应条目表示未收到有效预览，`windows: []` 表示扩展确认没有普通窗口。列表只放在内存中，90 秒未更新、轮换令牌或重启服务都会清除。

扩展将窗口变化合并为增量上报，启动、切换焦点和每 30 秒兜底时发送完整快照。心跳体 `{}` 只刷新在线与预览过期时间，`{ windows: [...] }` 替换完整预览，`{ windowChanges: [...], removedWindowIds: [...] }` 更新指定窗口。完整快照最多 1,000 个普通窗口和共 10,000 个可归档标签。窗口含 `id, focused, minimized, total, tabs`，`total` 含内部页等不可归档标签。`tabs` 按原顺序只列出可归档网页的 `site, title, active, pinned, audible`，标题最多 160 个字符。预览不包含正文和完整网址，不创建归档。执行归档命令前扩展会重新检查目标窗口。

`GET /api/v1/windows` 返回按预览版本生成的 `ETag`。发送 `If-None-Match` 后，如果窗口列表未变化，服务返回无响应正文的 `304`。浏览器控制台缓存已验证的响应体，复用它更新界面。

`batches` 支持 `profileId`、`limit`、`cursor`。`pages` 另支持 `query` 和 `site`。`stats` 支持 `profileId`。`sites`、`commands`、`summary-jobs` 支持 `profileId`、`limit`，其中后两项是有限列表，没有游标。`limit` 默认 50，允许 1 到 200。

Profile 令牌省略 `profileId` 时仍自动限定为自身，提供别人的 ID 返回 403。控制端省略它表示全部来源。

`pages.query` 最多 1000 字符、最多 32 个空白分隔词，进行中文、英文规范化子串搜索，多个词按 AND 组合。搜索覆盖标题、URL、摘要和已存正文。SQL 查询先筛匹配页面，再读取当前页的出现记录。页面按最近归档时间倒序，同一时间按 URL 身份的二进制顺序排列。`site` 最多 255 字符，使用规范化主机名，例如 `example.com`。

批次和页面分页的 `data` 具有 `items` 和 `nextCursor`。页面列表另有 `counts`。没有下一页时 `nextCursor` 为 null。游标不透明，应原样传回同一个接口并保留筛选条件，不要跨接口复用。`includeText=true` 只用于批次和单标签详情，列表默认不加载正文。

成功响应使用下面的结构。

```json
{
  "data": {
    "items": [],
    "nextCursor": null
  },
  "requestId": "4fad797a-bc29-49f2-9efb-8f91356075fe"
}
```

错误响应使用下面的结构。响应头 `X-Request-Id` 与正文对应，便于定位问题。

```json
{
  "error": {
    "code": "PROFILE_MISMATCH",
    "message": "Cannot access another Profile"
  },
  "requestId": "4fad797a-bc29-49f2-9efb-8f91356075fe"
}
```

常见状态为 400 参数错误、401 令牌无效、403 权限或来源不符、404 原记录不存在、409 状态或幂等冲突、413 数据过大、415 Content-Type 不符、503 服务正在停止。客户端应按 code 和 HTTP 状态分支处理，不要依赖英文或中文错误文案的固定内容。

## 浏览器命令协议

控制端派发命令需要 `Idempotency-Key`。允许字符为英文字母、数字、下划线、点、冒号和连字符，长度 1 到 128。每个用户明确操作生成一次，网络重传复用同一个键。相同 Profile 下用相同键提交不同任务返回 409。

捕获命令如下。

```json
{
  "profileId": "b74a46a6-3788-4ae4-b190-256fa49388d6",
  "type": "capture",
  "payload": {
    "close": true,
    "readText": true,
    "windowIds": [21, 24]
  }
}
```

省略 `windowIds` 表示目标 Profile 当前所有可归档窗口。它必须在目标 Profile 内执行，窗口列表也必须由该 Profile 查询。控制端不应把其他来源的窗口 ID 混用。目标窗口已变化时应报告失败，让用户重新选择。

恢复命令只接受存档引用。

```json
{
  "profileId": "b74a46a6-3788-4ae4-b190-256fa49388d6",
  "type": "restore",
  "payload": {
    "batchId": "69aeaf67-32cd-47a2-9aa2-0251ed3c324d",
    "windowId": 21,
    "tabId": 107
  }
}
```

恢复整批时省略窗口和标签，恢复一个窗口时省略标签。目标 Profile 必须就是原批次的 Profile。服务不接受借此在另一 Profile 打开网页，也不接受由命令任意指定 URL。

命令生命周期如下。

1. HTTP 202 确认命令持久保存为 `queued`，尚未发生浏览器动作。
2. 目标 Profile 用自己的令牌调用 claim，得到 `leased` 命令及一次性 `leaseToken`，租约为 30 秒。
3. 代理发送 `{ leaseToken }` 到 start，等待 `started` 确认后才执行。start 回应不明确时不要猜测执行或重复浏览器动作。
4. capture 的初始执行期限为 10 分钟，restore 为 2 分钟。执行期间 heartbeat 延期，最多延长到 start 后一小时。
5. 完成时发送 `{ leaseToken, result }` 或 `{ leaseToken, error }`。result 和 error 不能同时出现，序列化 outcome 最多 64 KiB，error 最多 4000 字符。若浏览器动作可能只完成了一部分，例如恢复过程中已经打开部分标签后发生错误，发送 `{ leaseToken, error, uncertain: true }`，将结果记录为 `unknown`。uncertain 只能为 true，必须有非空 error，不能有 result。
6. 已开始命令超出期限变为 `unknown`。不能自动重新派发。应先核对原 Profile 的窗口和归档，再决定是否创建新操作。

未开始的过期租约可以重新领取，旧租约不能继续 start。重复 complete 可以用同一租约确认完全相同的已记录结果，包括通过 uncertain 明确报告且已确认的 `unknown`，不能把已记录结果改成另一个 outcome。仅因执行超时产生的 `unknown` 没有已确认 outcome，不接受后来补交的完成结果。两种未知结果都不能自动重试浏览器动作。只允许取消 `queued` 或 `leased`，已开始及未知结果不能伪装成未执行而取消。

目标 Profile 离线时命令会保持排队，派发命令本身不会自动启动它。控制端可以明确调用 `POST /api/v1/profiles/{profileId}/wake`，发送 `{}`，请求打开该 Profile 的 TabOOM 面板。

后端 wake 使用已登记的 browser 和 directory，只支持 Windows 标准安装和默认 User Data，不能在请求中传入其他路径或任意网页 URL。这条后端启动路径直接调用启动模块，不需要安装 Native Messaging 注册项。目标目录尚未配置返回 409 `PROFILE_DIRECTORY_REQUIRED`，非 Windows 返回 501 `PLATFORM_NOT_SUPPORTED`，启动请求失败返回 503 `PROFILE_LAUNCH_FAILED`。

HTTP 202 返回 `{ requested: true, profileId, browser, directory }` 只表示已请求启动。控制端还需观察 Profile heartbeat 和后续命令状态，不能据此宣称已连接或已恢复网页。扩展面板受到浏览器限制、扩展未加载时仍可能需要手动打开。

扩展内也可以独立使用可选 Windows Native Messaging 助手，详见 [助手说明](../helper/README.md)。两种方式都必须由明确操作触发，启动不是命令执行成功的依据。

## AI 摘要和模型凭据

复制 [模型配置示例](../server/models.example.json) 到私有位置，并只保留自己实际使用的条目。

```json
[
  {
    "id": "local",
    "provider": "ollama",
    "endpoint": "http://localhost:11434/api/chat",
    "model": "你的已安装模型"
  },
  {
    "id": "remote",
    "provider": "openai",
    "endpoint": "https://模型服务地址/v1/chat/completions",
    "model": "服务支持的模型名称",
    "apiKeyEnv": "TABLOOM_MODEL_API_KEY"
  }
]
```

通过 `--models 私有配置.json` 启动。配置最多 20 个模型，ID 唯一。OpenAI 兼容接口填写完整聊天接口，Ollama 使用完整 `/api/chat`。远程必须为 HTTPS，本机回环地址可以 HTTP。不允许 URL 中包含用户名、密码或 hash。配置重载需要重启服务。

密钥可以通过 `apiKeyEnv` 读取环境变量，也支持配置文件内 `apiKey`。后者意味着私有配置文件包含明文凭据，不能随公开代码发布。环境变量中的密钥也应按本机敏感信息处理。

`GET /api/v1/models` 只返回 id、provider、model、origin、credentialConfigured，不返回密钥、完整 endpoint query 或自定义请求头。任务不接受 endpoint 和密钥。

明确创建任务的请求体如下，同样需要 `Idempotency-Key`。

```json
{
  "batchId": "69aeaf67-32cd-47a2-9aa2-0251ed3c324d",
  "windowId": 21,
  "tabId": 107,
  "modelId": "local"
}
```

任务引用已存正文，不能只根据网页标题假造摘要。每次最多发送正文前 16000 字符，`inputChars`、`sentChars` 和 `truncated` 明确记录截取范围。默认并发 1，可设置为 2，单次模型请求超时 45 秒。

状态为 `queued`、`running`、`succeeded`、`failed`、`cancelled`。成功结果与原记录摘要在同一 SQLite 事务内写回。原记录删除、模型失败或结果不完整都不会写成成功。

任务只保存模型配置的摘要指纹，不保存模型密钥或接口地址。排队后如果 provider、endpoint 或 model 变化，执行前会失败并明确提示，防止正文悄悄发往新的模型服务。用户显式 retry 创建新任务时才使用当前配置。

取消会先持久记录 `cancelled`，再尝试中断模型请求。已经被服务商处理的部分可能仍产生费用。取消后晚到的结果不会覆盖存档。服务重启或停止时执行中的任务变为失败，不自动付费重试。retry 只允许对终态任务创建新的尝试，并用新请求的幂等键避免重复付费调用。

`excerpt` 返回的是本机原句摘录，不是 AI 摘要，不需要密钥或网络。AI 输出可能遗漏，应保留查看原文的入口。

## 限制、隐私与待验证工作

| 限制 | 当前值 |
| --- | --- |
| HTTP JSON 请求体 | 32 MiB |
| 单批次窗口 | 100 |
| 单批次总标签 | 2000 |
| 每标签正文 | 120000 字符 |
| 页面搜索词 | 1000 字符 |
| 批次、页面、任务列表 limit | 默认 50，最大 200 |
| 命令 windowIds | 最大 1000 |
| 命令 outcome | 64 KiB |
| AI 输入 | 正文前 16000 字符 |
| AI 返回保存 | 最多 8000 字符 |
| 模型请求超时 | 45 秒 |
| AI 并发 | 默认 1，最大 2 |
| 每凭据请求预算 | 通用 900 次/分钟、批次写入 240 次/分钟、摘要任务 30 次/分钟；超出返回 429 与 `Retry-After` |
| 归档库容量 | 默认 2 GiB（`--max-db-bytes`），超出后写入返回 507 |

SQLite 保存在本机，记录中可能包含完整 URL、标题、正文及摘要。数据库没有自动加密，但启用了 `secure_delete`，删除批次时会覆盖其数据页；`--retention-days` 可以限制保留时间。`controller.token` 和选择使用的模型配置文件也需要妥善保管。新安装的默认数据目录位于当前用户的应用数据目录；如需在 Windows 上收紧 ACL，可显式使用 `--harden-acl`，它会移除 `Users`、`Authenticated Users` 等宽泛 ACE 并在改写后验证当前进程仍可读写（单用户机器通常不需要）。Unix 文件 mode 不等于 Windows 用户目录 ACL 的完整保护，不应向用户承诺额外加密或隔离。

统计和原句摘录不调用外部服务。只有明确排队的 AI 任务会把对应正文发送给已配置模型。浏览器访问权限、AI 服务的数据处理方式和归档本机保存是不同层面的选择。

现有单元和 HTTP 测试覆盖持久性、归属、幂等、命令租约、未知结果、取消竞争、模型指纹及 API 认证等逻辑。另已通过 [真实浏览器后端集成测试](../tests/browser-backend.py)，实际运行扩展和网页提取，并通过真实 fetch、HTTP 服务及 SQLite 保存和恢复，没有模拟这条数据链路。

该集成测试使用两个独立、可销毁的 Chromium User Data 目录。两个 Profile 完成登记及两次归档，共得到 3 个窗口快照、5 条出现记录和 3 个去重网页。Profile A 的两个普通网页保存后关闭，固定页和有草稿页共两个保持打开，草稿内容没有写入归档正文。随后原批次的 4 个标签只恢复到 A，B 的窗口和标签保持不变。测试还拒绝了跨 Profile 恢复以及 B 凭据领取 A 命令的请求。

测试没有使用用户现有 Profile。测试用扩展副本预先加入本机服务访问权限，因此没有覆盖可选权限弹窗的授权过程。实际 Microsoft Edge 可执行文件、Windows wake 的真实浏览器启动、真实 AI 提供商、目标浏览器完全离线后的唤起，以及大文库内存和查询规模仍未验证。通过临时 Chromium 测试不能据此宣称这些范围已经完成。

正文按需加载降低日常面板内存占用。页面去重、计数和站点统计在 SQLite 聚合，页面接口只读取当前页的出现记录，临时匹配表写入文件，SQLite 页面缓存限制为 8 MiB。仍需根据目标数据规模测量实际磁盘数据库上的查询和响应时间。

当前没有云端同步服务、账号系统、自动访问时长追踪或网页完整状态恢复。可选助手暂仅支持 Windows 的 Chrome/Edge 标准安装和默认 User Data。接口开发应继续围绕原 Profile 路由、保存确认和明确用户动作，不要通过额外自动化绕过这些保证。
