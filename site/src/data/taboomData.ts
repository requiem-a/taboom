export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE'

export type ApiDomainId =
  | 'all'
  | 'system'
  | 'profiles'
  | 'batches'
  | 'search'
  | 'commands'
  | 'summary'

export interface ApiEndpoint {
  method: HttpMethod
  path: string
  auth: '无 Bearer' | '任一令牌' | '控制端' | '控制端或自身' | '自身 Profile' | '目标 Profile'
  domain: Exclude<ApiDomainId, 'all'>
  summary: string
}

export const API_DOMAINS: { id: ApiDomainId; label: string; count: number }[] = [
  { id: 'all', label: '全部契约', count: 35 },
  { id: 'system', label: '系统与契约', count: 4 },
  { id: 'profiles', label: 'Profile 身份', count: 9 },
  { id: 'batches', label: '归档批次', count: 6 },
  { id: 'search', label: '检索与统计', count: 3 },
  { id: 'commands', label: '浏览器命令', count: 7 },
  { id: 'summary', label: 'AI 摘要与模型', count: 6 }
]

export const API_ENDPOINTS: ApiEndpoint[] = [
  // 系统与契约 (4)
  { method: 'GET', path: '/health', auth: '无 Bearer', domain: 'system', summary: '本机服务运行状态、版本号与一次性 HMAC 挑战应答（控制台据此验证端点身份）' },
  { method: 'POST', path: '/api/v1/session/verify', auth: '控制端', domain: 'system', summary: '用控制端令牌对随机 challenge 计算 HMAC，供控制台在发送凭据前确认目标是真实 TabOOM 服务' },
  { method: 'GET', path: '/openapi.json', auth: '控制端', domain: 'system', summary: '返回原始 OpenAPI 3.1 JSON 契约（不套 data 信封，需控制端令牌）' },
  { method: 'GET', path: '/api/v1/capabilities', auth: '任一令牌', domain: 'system', summary: '读取本机服务输入限制与当前支持范围' },

  // Profile 身份 (9)
  { method: 'POST', path: '/api/v1/profiles', auth: '控制端', domain: 'profiles', summary: '登记稳定 UUID Profile 或更新信息；首次登记返回一次独立令牌' },
  { method: 'GET', path: '/api/v1/profiles', auth: '控制端或自身', domain: 'profiles', summary: '列出可见的已登记 Profile（Profile 令牌仅见自身）' },
  { method: 'GET', path: '/api/v1/profiles/{id}', auth: '控制端或自身', domain: 'profiles', summary: '获取单个 Profile 的浏览器类型、目录名与心跳元数据' },
  { method: 'PATCH', path: '/api/v1/profiles/{id}', auth: '控制端或自身', domain: 'profiles', summary: '修改 Profile 显示名称 name 或 Windows 启动目录名 directory' },
  { method: 'POST', path: '/api/v1/profiles/{id}/token', auth: '控制端', domain: 'profiles', summary: '轮换 Profile 令牌：旧令牌立即失效，未启动命令取消，已启动置为 unknown' },
  { method: 'POST', path: '/api/v1/profiles/{id}/heartbeat', auth: '自身 Profile', domain: 'profiles', summary: '扩展代理上报自身在线时间 lastSeenAt' },
  { method: 'POST', path: '/api/v1/profiles/{id}/wake', auth: '控制端', domain: 'profiles', summary: '显式请求 Windows 唤起已登记的原 Profile 扩展面板（仅返回 requested）' },
  { method: 'POST', path: '/api/v1/profiles/{id}/commands/claim', auth: '自身 Profile', domain: 'profiles', summary: '领取一条排队命令并获得一次性 30 秒 leaseToken，无命令返回 null' },
  { method: 'GET', path: '/api/v1/windows', auth: '控制端或自身', domain: 'profiles', summary: '查看各 Profile 最近上报的普通窗口与可归档标签预览（仅内存保留 90 秒）' },

  // 归档批次 (6)
  { method: 'POST', path: '/api/v1/batches', auth: '控制端或自身', domain: 'batches', summary: 'SQLite 单事务原子写入不可变批次、窗口、标签与正文，返回 persisted: true' },
  { method: 'GET', path: '/api/v1/batches', auth: '控制端或自身', domain: 'batches', summary: '按不透明游标分页列出归档批次元数据（默认不加载正文）' },
  { method: 'GET', path: '/api/v1/batches/{id}', auth: '控制端或自身', domain: 'batches', summary: '查看批次详情及窗口快照，支持 includeText=true 按需加载正文' },
  { method: 'DELETE', path: '/api/v1/batches/{id}', auth: '控制端或自身', domain: 'batches', summary: '删除指定不可变批次及其关联正文' },
  { method: 'GET', path: '/api/v1/batches/{id}/windows/{w}/tabs/{t}', auth: '控制端或自身', domain: 'batches', summary: '查询单条出现记录详情，支持 includeText=true' },
  { method: 'GET', path: '/api/v1/batches/{id}/windows/{w}/tabs/{t}/excerpt', auth: '控制端或自身', domain: 'batches', summary: '零网络本机原句摘录（基于已保存正文，不调用任何外部模型）' },

  // 检索与统计 (3)
  { method: 'GET', path: '/api/v1/pages', auth: '控制端或自身', domain: 'search', summary: '去重网页库检索：中英文多词 AND 匹配标题/URL/摘要/正文，附完整来源出现记录' },
  { method: 'GET', path: '/api/v1/stats', auth: '控制端或自身', domain: 'search', summary: '汇总标签出现数、去重网页数、网站数、批次数、窗口快照数与 Profile 数' },
  { method: 'GET', path: '/api/v1/sites', auth: '控制端或自身', domain: 'search', summary: '按跨批次、窗口快照、不同 UTC 日期与最近时间排序的网站出现排名' },

  // 浏览器命令 (7)
  { method: 'POST', path: '/api/v1/commands', auth: '控制端', domain: 'commands', summary: '派发 capture 或 restore 命令，必须携带 Idempotency-Key 防重复执行' },
  { method: 'GET', path: '/api/v1/commands', auth: '控制端或自身', domain: 'commands', summary: '按 Profile 筛选查看有限命令列表' },
  { method: 'GET', path: '/api/v1/commands/{id}', auth: '控制端或自身', domain: 'commands', summary: '查询单条命令状态与结果（响应永不回传 leaseToken 密钥）' },
  { method: 'POST', path: '/api/v1/commands/{id}/start', auth: '目标 Profile', domain: 'commands', summary: '提交 leaseToken 确认开始执行，等待 started 确认后方可执行浏览器动作' },
  { method: 'POST', path: '/api/v1/commands/{id}/heartbeat', auth: '目标 Profile', domain: 'commands', summary: '约每 20 秒续期已开始命令的执行期限（最长延至 start 后 1 小时）' },
  { method: 'POST', path: '/api/v1/commands/{id}/complete', auth: '目标 Profile', domain: 'commands', summary: '写回 result、error 或 { error, uncertain: true } 不确定结果' },
  { method: 'POST', path: '/api/v1/commands/{id}/cancel', auth: '控制端', domain: 'commands', summary: '仅允许取消 queued 或 leased 命令，禁止把已开始操作伪装为已取消' },

  // AI 摘要与模型 (6)
  { method: 'GET', path: '/api/v1/models', auth: '任一令牌', domain: 'summary', summary: '返回安全的模型配置投影（无密钥；仅控制端可见 endpoint origin）' },
  { method: 'POST', path: '/api/v1/summary-jobs', auth: '控制端或自身', domain: 'summary', summary: '针对已存正文显式创建持久摘要任务（需 Idempotency-Key，截断前 16,000 字符）' },
  { method: 'GET', path: '/api/v1/summary-jobs', auth: '控制端或自身', domain: 'summary', summary: '查询摘要队列任务列表与运行状态' },
  { method: 'GET', path: '/api/v1/summary-jobs/{id}', auth: '控制端或自身', domain: 'summary', summary: '查看单条摘要任务详情、inputChars/sentChars 截断信息及摘要结果' },
  { method: 'POST', path: '/api/v1/summary-jobs/{id}/cancel', auth: '控制端或自身', domain: 'summary', summary: '先持久写回 cancelled 再尝试中断请求；晚到模型响应不会覆盖存档' },
  { method: 'POST', path: '/api/v1/summary-jobs/{id}/retry', auth: '控制端或自身', domain: 'summary', summary: '仅对终态任务显式新建尝试，要求新 Idempotency-Key 防止重复付费' }
]

export interface CommandStateSpec {
  id: 'queued' | 'leased' | 'started' | 'succeeded' | 'failed' | 'cancelled' | 'unknown'
  label: string
  category: '排队态' | '执行态' | '终态' | '不确定保护态'
  short: string
  description: string
  timing: string
  transitions: string[]
  guardrail: string
}

export const COMMAND_STATES: CommandStateSpec[] = [
  {
    id: 'queued',
    label: 'queued',
    category: '排队态',
    short: 'HTTP 202 持久落盘，尚未触达浏览器',
    description:
      '控制端携带 Idempotency-Key 提交 capture 或 restore 后，后端将命令写入 SQLite 并返回 HTTP 202。此时目标 Profile 可能离线，派发本身绝不会自动拉起浏览器。',
    timing: '等待目标 Profile 30 秒轮询或手动 pollOnce',
    transitions: ['→ leased（目标 Profile 领取）', '→ cancelled（控制端取消）'],
    guardrail: '同 Profile 同 Idempotency-Key 重复提交不同任务返回 409 冲突。'
  },
  {
    id: 'leased',
    label: 'leased',
    category: '排队态',
    short: '目标 Profile 排他领取，颁发一次性租约',
    description:
      '目标 Profile 携带自身独立令牌调用 claim，拿到一次性 leaseToken。若代理此时崩溃而未调用 start，租约到期后命令回到可领取状态，旧租约自动作废。',
    timing: '30 秒领取租约窗口',
    transitions: ['→ started（代理提交 leaseToken 确认）', '→ queued（30s 租约过期回收）', '→ cancelled（控制端取消）'],
    guardrail: 'B Profile 的凭据无法领取 A 的命令（HTTP 403），GET 接口永不暴露 leaseToken。'
  },
  {
    id: 'started',
    label: 'started',
    category: '执行态',
    short: '代理收到 start 确认后才执行浏览器动作',
    description:
      '浏览器代理必须先等待 POST /commands/{id}/start 返回明确确认，才开始读取网页正文、关闭标签或恢复窗口。执行中约每 20 秒发送 heartbeat 续期。',
    timing: 'capture 初始 10 分钟 / restore 初始 2 分钟，heartbeat 最长续至 1 小时',
    transitions: ['→ succeeded', '→ failed', '→ unknown（超时 / uncertain / 令牌轮换）'],
    guardrail: '一旦进入 started，控制端禁止 cancel，也不能自动重放浏览器动作。'
  },
  {
    id: 'succeeded',
    label: 'succeeded',
    category: '终态',
    short: '代理携带 leaseToken 写回确定性成功结果',
    description:
      '归档命令在收到 SQLite persisted: true 并核对 batchId / profileId 匹配后才关闭普通标签并回报成功；恢复命令仅在原 Profile 打开原归档引用中的网址。',
    timing: '序列化 outcome 上限 64 KiB',
    transitions: ['终态（同租约重复回报完全相同 outcome 幂等确认）'],
    guardrail: '不可将已记录结果篡改为另一种 outcome。'
  },
  {
    id: 'failed',
    label: 'failed',
    category: '终态',
    short: '未产生部分副作用的明确失败',
    description:
      '例如目标窗口已不存在、前置校验失败或网络尚未进入写盘/关闭阶段即中止。返回结构化 error（最长 4000 字符），便于用户重新核对后显式操作。',
    timing: 'error 最多 4000 字符，与 result 互斥',
    transitions: ['终态（需用户检查后显式创建新命令）'],
    guardrail: '不自动重试，避免在窗口状态变化后误关或误开页面。'
  },
  {
    id: 'cancelled',
    label: 'cancelled',
    category: '终态',
    short: '仅未启动命令可取消，绝不掩盖已执行操作',
    description:
      '当命令仍处于 queued 或 leased（尚未执行任何浏览器副作用）时，控制端可显式取消；轮换 Profile 令牌时也会自动取消所有未启动命令。',
    timing: '仅允许 queued / leased 转换',
    transitions: ['终态（旧租约立刻失效）'],
    guardrail: '禁止取消 started 或 unknown 命令，确保审计记录绝对诚实。'
  },
  {
    id: 'unknown',
    label: 'unknown',
    category: '不确定保护态',
    short: '超时或部分副作用后的安全熔断，永不自动重放',
    description:
      '若恢复已打开部分标签后报错（代理上报 uncertain: true + 非空 error），或已开始命令超出执行期限、或在执行期间轮换了令牌，命令进入 unknown。',
    timing: '超时后不接受迟到 complete 覆盖；uncertain 确认可幂等重发',
    transitions: ['终态（必须由人先核对原 Profile 窗口与归档记录）'],
    guardrail: '这是防“重复关闭/双倍打开”的最后防线：任何 unknown 均绝不自动重新派发。'
  }
]

export const SYSTEM_LIMITS = [
  { label: 'HTTP JSON 上限', value: '32 MiB' },
  { label: '单批次窗口上限', value: '100 窗口' },
  { label: '单批次总标签', value: '2,000 标签' },
  { label: '单标签正文上限', value: '120,000 字符' },
  { label: 'AI 摘要输入上限', value: '前 16,000 字符' },
  { label: 'AI 模型超时/并发', value: '45s · 1~2 并发' }
]

export const VERIFIED_ITEMS = [
  {
    title: '134 项自动化测试全部通过（0 失败 / 0 跳过）',
    detail: 'Windows + Node.js v22.22.3 下运行 node --test；其中 npm run test:backend 覆盖 80 项 HTTP、SQLite、命令队列、摘要队列、扩展客户端与 CLI 核心测试。'
  },
  {
    title: '双独立临时 Chromium 真实全链路集成验证',
    detail: 'python tests/browser-backend.py 启动真实 HTTP API、SQLite 与两套独立 Chromium User Data，完成 2 次归档、3 个窗口、5 条出现记录与 3 个去重网页验证。'
  },
  {
    title: '原子落盘与受保护标签实测有效',
    detail: 'Profile A 的 2 个普通标签在收到 persisted: true 后安全关闭；固定标签与未保存草稿标签保持打开，且草稿输入值未被写入归档正文。'
  },
  {
    title: '严格原 Profile 隔离与越权拦截',
    detail: '将 A 的归档恢复到 B 返回 HTTP 409；使用 B 凭据领取 A 的命令返回 HTTP 403；恢复 A 的 4 个原标签时，B 的窗口与标签保持原状。'
  },
  {
    title: 'OpenAPI 3.1 官方 Schema 与 TypeScript 契约校验',
    detail: '34 个操作通过 OpenAPI 3.1 schema 验证，含内部引用完整性与 server/api-types.d.ts 类型检查，服务启动日志绝不打印控制令牌。'
  }
]

export const BOUNDARY_ITEMS = [
  {
    title: 'Microsoft Edge 真实可执行文件尚未实测',
    detail: '双 Profile 真实集成测试目前基于独立临时 Chromium User Data 完成；Edge 实际可执行文件及其多 Profile 行为仍待真机验证。'
  },
  {
    title: 'Windows 离线唤起与可选权限弹窗待实测',
    detail: 'Windows wake 逻辑目前采用模拟启动函数测试；真实关闭状态唤起、浏览器企业策略限制以及可选网站权限交互式弹窗尚未在真实环境验收。'
  },
  {
    title: '无云端同步，且不恢复页面完整运行时状态',
    detail: '恢复仅重建网址、窗口、标签顺序、固定状态与活动标签；Cookie、表单草稿、滚动位置、标签组不在恢复范围。文档核对与关闭之间存在极小导航竞争窗口。'
  },
  {
    title: '本机 SQLite、控制令牌与模型配置未自动加密',
    detail: '.tabloom-data/archive.sqlite、controller.token 与私有模型 JSON 明文存放在本机目录，Unix 权限位不等价于 Windows ACL 完整防护，需用户妥善保管。'
  },
  {
    title: '真实 AI 质量与超大文库性能基准待补齐',
    detail: '摘要队列测试使用本机模拟模型；真实 Ollama/OpenAI 摘要质量、实际费用，以及数万级标签下的去重/统计聚合性能仍需实测基准与后续 SQL 优化。'
  }
]

/* =========================================================
   SIMULATOR TYPES & SEED DATA
   ========================================================= */
export type ProtectionKind = 'pinned' | 'audible' | 'draft'

export interface SimProfile {
  id: string
  browser: 'Chrome' | 'Edge'
  name: string
  directory: string
  windowId: number
}

export interface SimTab {
  uid: string
  tabId: number
  profileId: string
  windowId: number
  title: string
  url: string
  ramMb: number
  protection?: ProtectionKind
  restoredHighlight?: boolean
}

export interface ArchivedOccurrence {
  occurrenceId: string
  batchId: string
  profileId: string
  profileLabel: string
  browser: 'Chrome' | 'Edge'
  windowId: number
  tabId: number
  originalUrl: string
  title: string
  ramMb: number
  savedAt: string
}

export interface DeduplicatedPage {
  canonicalUrl: string
  hostname: string
  title: string
  excerpt: string
  occurrences: ArchivedOccurrence[]
}

export const SIM_PROFILES: SimProfile[] = [
  {
    id: 'b74a46a6-3788-4ae4-b190-256fa49388d6',
    browser: 'Chrome',
    name: '工作',
    directory: 'Profile 2',
    windowId: 21
  },
  {
    id: '9e2c11f4-8d19-4c72-91a3-04d82e77bc10',
    browser: 'Chrome',
    name: '个人',
    directory: 'Default',
    windowId: 34
  },
  {
    id: '4f18d902-6c54-4a31-80f9-7731ae662c51',
    browser: 'Edge',
    name: '研究',
    directory: 'Profile 1',
    windowId: 48
  }
]

export const INITIAL_SIM_TABS: SimTab[] = [
  {
    uid: 't-101',
    tabId: 101,
    profileId: SIM_PROFILES[0].id,
    windowId: 21,
    title: 'Node.js v22 Built-in node:sqlite API 文档',
    url: 'https://nodejs.org/api/sqlite.html?utm_source=digest',
    ramMb: 285
  },
  {
    uid: 't-102',
    tabId: 102,
    profileId: SIM_PROFILES[0].id,
    windowId: 21,
    title: '生产事故复盘草稿 — Q4 架构评审文档',
    url: 'https://docs.internal.dev/rfc/2026-oom-postmortem',
    ramMb: 410,
    protection: 'draft'
  },
  {
    uid: 't-103',
    tabId: 103,
    profileId: SIM_PROFILES[0].id,
    windowId: 21,
    title: 'Linear · Sprint 42 看板（固定标签）',
    url: 'https://linear.app/taboom/board/sprint-42',
    ramMb: 340,
    protection: 'pinned'
  },
  {
    uid: 't-104',
    tabId: 104,
    profileId: SIM_PROFILES[0].id,
    windowId: 21,
    title: 'OpenAPI 3.1.0 Specification — JSON Schema Dialect',
    url: 'https://spec.openapis.org/oas/v3.1.0',
    ramMb: 230
  },
  {
    uid: 't-201',
    tabId: 201,
    profileId: SIM_PROFILES[1].id,
    windowId: 34,
    title: 'Lo-Fi Archival Lab — Focus Radio（播放中）',
    url: 'https://radio.local.fm/archival-beats',
    ramMb: 315,
    protection: 'audible'
  },
  {
    uid: 't-202',
    tabId: 202,
    profileId: SIM_PROFILES[1].id,
    windowId: 34,
    title: 'Node.js v22 Built-in node:sqlite API 文档',
    url: 'https://nodejs.org/api/sqlite.html?utm_medium=social',
    ramMb: 265
  },
  {
    uid: 't-203',
    tabId: 203,
    profileId: SIM_PROFILES[1].id,
    windowId: 34,
    title: 'Chrome Extensions MV3 · Service Worker 生命周期',
    url: 'https://developer.chrome.com/docs/extensions/develop/concepts/service-workers',
    ramMb: 245
  },
  {
    uid: 't-301',
    tabId: 301,
    profileId: SIM_PROFILES[2].id,
    windowId: 48,
    title: 'SQLite Write-Ahead Logging (WAL) 并发机制详解',
    url: 'https://www.sqlite.org/wal.html',
    ramMb: 210
  },
  {
    uid: 't-302',
    tabId: 302,
    profileId: SIM_PROFILES[2].id,
    windowId: 48,
    title: 'Chrome Extensions MV3 · Service Worker 生命周期',
    url: 'https://developer.chrome.com/docs/extensions/develop/concepts/service-workers?utm_campaign=edge',
    ramMb: 260
  }
]

export const SPAWN_TAB_POOL: Array<{
  title: string
  url: string
  ramMb: number
  protection?: ProtectionKind
}> = [
  {
    title: 'SQLite Write-Ahead Logging (WAL) 并发机制详解',
    url: 'https://www.sqlite.org/wal.html?utm_source=hn',
    ramMb: 270
  },
  {
    title: 'Playwright Python · Persistent Context 多配置测试指南',
    url: 'https://playwright.dev/python/docs/api/class-browsertype#launch-persistent-context',
    ramMb: 345
  },
  {
    title: 'Node.js v22 Built-in node:sqlite API 文档',
    url: 'https://nodejs.org/api/sqlite.html',
    ramMb: 310
  },
  {
    title: 'Local-First Software: You Own Your Data, in spite of the Cloud',
    url: 'https://www.inkandswitch.com/local-first/',
    ramMb: 295
  },
  {
    title: 'RFC 9110 — HTTP Semantics & Idempotency 幂等键实践',
    url: 'https://www.rfc-editor.org/rfc/rfc9110.html',
    ramMb: 240
  },
  {
    title: 'Ollama REST API · /api/chat 本地推理配置说明',
    url: 'https://github.com/ollama/ollama/blob/main/docs/api.md',
    ramMb: 360
  },
  {
    title: 'OpenAPI 3.1.0 Specification — JSON Schema Dialect',
    url: 'https://spec.openapis.org/oas/v3.1.0?utm_content=ref',
    ramMb: 280
  },
  {
    title: 'TypeScript 5.8 Release Notes · 类型推断与模块解析',
    url: 'https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-8.html',
    ramMb: 325
  },
  {
    title: 'Chromium Multi-Process Architecture & Tab Memory Footprint',
    url: 'https://www.chromium.org/developers/design-documents/multi-process-architecture/',
    ramMb: 410
  },
  {
    title: 'GitHub · requiem-a/taboom 源码与 API 交接文档',
    url: 'https://github.com/requiem-a/taboom',
    ramMb: 255
  },
  {
    title: 'Kaivou 正文提取算法 MIT 上游许可说明',
    url: 'https://github.com/requiem-a/taboom/blob/main/extension/upstream-license.txt',
    ramMb: 195
  },
  {
    title: '未提交的周报编辑器（未保存草稿）',
    url: 'https://notes.local/weekly-draft-2026',
    ramMb: 330,
    protection: 'draft'
  }
]

/** Strip utm_* parameters while preserving protocol, www, valid query params, trailing slash & hash (matching docs/API.md). */
export function canonicalizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    const keysToDelete: string[] = []
    parsed.searchParams.forEach((_v, k) => {
      if (k.toLowerCase().startsWith('utm_')) {
        keysToDelete.push(k)
      }
    })
    keysToDelete.forEach((k) => parsed.searchParams.delete(k))
    return parsed.toString()
  } catch {
    return rawUrl
  }
}

export function extractSiteHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '')
  } catch {
    return rawUrl
  }
}
