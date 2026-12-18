import {
  TabOomApiError,
  type Batch,
  type BatchDeleteResponse,
  type BatchListResponse,
  type Capabilities,
  type Command,
  type CommandInput,
  type Counts,
  type Excerpt,
  type HealthResponse,
  type Model,
  type Occurrence,
  type Page,
  type PageListResponse,
  type Profile,
  type ProfileCreateResponse,
  type ProfileInput,
  type ProfilePatch,
  type Site,
  type SiteListResponse,
  type Stats,
  type SummaryJob,
  type SummaryJobInput,
  type Tab,
  type TabOomClient,
  type TokenRotateResponse,
  type WakeResponse,
} from '../types/api';
import { generateUuid, isValidIdempotencyKey, makeIdempotencyKey } from './idempotency';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function canonicalizeUrl(rawUrl: string): { key: string; site: string } {
  try {
    const parsed = new URL(rawUrl);
    for (const param of [...parsed.searchParams.keys()]) {
      if (param.toLowerCase().startsWith('utm_')) {
        parsed.searchParams.delete(param);
      }
    }
    const site = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return { key: parsed.toString(), site };
  } catch {
    return { key: rawUrl, site: 'unknown' };
  }
}

function utcDayKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function extractSentences(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const segments = cleaned.split(/(?<=[。！？.!?])\s*/).filter(Boolean);
  const picked: string[] = [];
  let chars = 0;
  for (const seg of segments) {
    if (picked.length >= 3 || chars + seg.length > 360) break;
    picked.push(seg);
    chars += seg.length;
  }
  return picked.join(' ') || cleaned.slice(0, 320);
}

function cloneBatch(batch: Batch, includeText: boolean): Batch {
  return {
    ...batch,
    windows: batch.windows.map((w) => ({
      ...w,
      tabs: w.tabs.map((t) => {
        const copy: Tab = {
          id: t.id,
          url: t.url,
          title: t.title,
          index: t.index,
          pinned: t.pinned,
          active: t.active,
          hasText: t.hasText,
          truncated: t.truncated,
          ...(t.contentStatus ? { contentStatus: t.contentStatus } : {}),
          ...(t.summary ? { summary: t.summary } : {}),
        };
        if (includeText && t.text !== undefined) {
          copy.text = t.text;
        }
        return copy;
      }),
    })),
  };
}

function encodeCursor(parts: [number, string]): string {
  return btoa(unescape(encodeURIComponent(JSON.stringify(parts))));
}

function decodeCursor(cursor: string): [number, string] {
  try {
    const parsed = JSON.parse(decodeURIComponent(escape(atob(cursor)))) as unknown;
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'number' &&
      typeof parsed[1] === 'string'
    ) {
      return [parsed[0], parsed[1]];
    }
  } catch {
    // fall through
  }
  throw new TabOomApiError(400, 'INVALID_REQUEST', 'Invalid pagination cursor', null);
}

function buildInitialDemoData() {
  const now = Date.now();
  const hour = 3_600_000;
  const day = 24 * hour;

  const profileWorkId = 'b74a46a6-3788-4ae4-b190-256fa49388d6';
  const profileResearchId = '4f1c9a2e-8b3d-4c71-9e05-7a2b1c4d8e91';
  const profileEdgeId = '9d3e2b1a-6c5f-4a89-b123-5e6f7a8b9c02';
  const profileDevId = '7c2e8a41-19b6-4d52-a408-3f9b2c1d6e77';

  const profiles: Profile[] = [
    {
      id: profileWorkId,
      name: '工作主配置',
      browser: 'Chrome',
      directory: 'Default',
      createdAt: now - 14 * day,
      lastSeenAt: now - 18_000,
    },
    {
      id: profileResearchId,
      name: '个人研究',
      browser: 'Chrome',
      directory: 'Profile 2',
      createdAt: now - 9 * day,
      lastSeenAt: now - 185_000,
    },
    {
      id: profileEdgeId,
      name: '资料收集',
      browser: 'Edge',
      directory: 'Profile 1',
      createdAt: now - 6 * day,
      lastSeenAt: now - 42_000,
    },
    {
      id: profileDevId,
      name: '开发调试',
      browser: 'Chrome',
      directory: 'Profile 3',
      createdAt: now - 4 * day,
      lastSeenAt: now - 4 * hour,
    },
  ];

  const batch1Id = '69aeaf67-32cd-47a2-9aa2-0251ed3c324d';
  const batch2Id = '3e8c4d10-9a7f-4b23-8d12-901a4f7c2e11';
  const batch3Id = 'a12f6e89-5b44-4c01-a287-33c19e0f5b44';
  const batch4Id = 'f05d9b21-1c82-4e76-9f30-778e2d4a1109';
  const batch5Id = 'c81d4e92-7a03-4f15-b641-552e9a1c3d80';
  const batch6Id = 'd49b2f78-3e11-4a86-9c20-884f1e6b2a55';

  const batches: Batch[] = [
    {
      id: batch1Id,
      profileId: profileWorkId,
      profileName: '工作主配置',
      browser: 'Chrome',
      createdAt: now - 35 * 60_000,
      windows: [
        {
          id: 21,
          focused: true,
          tabs: [
            {
              id: 101,
              url: 'https://www.sqlite.org/wal.html',
              title: 'Write-Ahead Logging — SQLite Documentation',
              index: 0,
              pinned: true,
              active: true,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              summary:
                '核心要点：SQLite 的 WAL 模式将修改先顺序写入独立的 -wal 文件，读者与写者不再互相阻塞，适合本机高并发读+单写者归档场景。检查点（checkpoint）在 WAL 达到阈值时将数据回写主库；备份运行中的数据库必须使用在线备份 API 或先停服，避免仅复制主文件导致事务不一致。',
              text: 'The default method by which SQLite implements atomic commit and rollback is a rollback journal. Beginning with version 3.7.0, a new "Write-Ahead Log" option (hereafter referred to as "WAL") is available. WAL provides significantly higher concurrency as readers do not block writers and a writer does not block readers. Reading and writing can proceed concurrently. In WAL mode, changes are appended to a separate WAL file rather than modifying the original database pages directly. Eventually, a checkpoint operation transfers transactions from the WAL file back into the original database file. Note that copying only the primary SQLite file while a server holds an open WAL handle can produce an incomplete or corrupted backup.',
            },
            {
              id: 102,
              url: 'https://react.dev/blog/2024/12/05/react-19',
              title: 'React v19 发布说明与并发动作指南',
              index: 1,
              pinned: false,
              active: false,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              summary:
                'React 19 引入 Actions 与 useActionState/useOptimistic 统一异步表单提交、待处理状态和错误回滚，支持在 render 中直接声明文档元数据标签，并移除大量遗留弃用 API，显著简化客户端交互状态管理。',
              text: 'React 19 现已正式发布，重点改进了异步状态变更（Actions）、乐观更新（useOptimistic）与表单提交流程。通过将异步函数直接传入 transition，框架会自动追踪 pending 状态、错误边界以及提交后的状态复位。此外，React 19 原生支持在组件树内渲染 title、meta 与 link 标签，自动提升至文档 head，同时改进了 ref 作为普通 prop 的传递体验，不再需要繁琐的 forwardRef 包装。',
            },
            {
              id: 103,
              url: 'https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static',
              title: 'AbortSignal.timeout() - Web APIs | MDN',
              index: 2,
              pinned: false,
              active: false,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: 'The AbortSignal.timeout() static method returns an AbortSignal that will automatically abort after a specified time. This makes it straightforward to enforce strict provider timeouts such as 45 seconds on outbound LLM HTTP requests without leaking manual setTimeout handles. When combined with AbortSignal.any(), applications can cancel requests either on user cancellation or when a deadline expires.',
            },
            {
              id: 104,
              url: 'https://github.com/nodejs/node/releases',
              title: 'Node.js 22 LTS 原生 node:sqlite 与内置测试运行器更新日志',
              index: 3,
              pinned: false,
              active: false,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: 'Node.js 22.22 LTS 持续完善内置模块生态，包含无需外部原生编译即可直接使用的 node:sqlite 数据库接口、WebCrypto randomUUID 与原生 HTTP 服务超时控制（requestTimeout、headersTimeout、keepAliveTimeout）。对于零依赖本机工具而言，可以直接通过 Node 内置能力构建高可靠本地 HTTP 归档守护进程。',
            },
          ],
        },
        {
          id: 24,
          focused: false,
          tabs: [
            {
              id: 201,
              url: 'https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle',
              title: 'The extension service worker lifecycle — Chrome for Developers',
              index: 0,
              pinned: false,
              active: true,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              summary:
                'Manifest V3 扩展 Service Worker 会在空闲约 30 秒后休眠，不应依赖内存全局变量维持长连接；应使用 chrome.alarms 周期唤醒、将连接配置持久化到 chrome.storage.local，并在每次执行命令前通过模块锁避免并行重复领取。',
              text: 'Extension service workers are installed and updated differently from web service workers. Chrome terminates a service worker after 30 seconds of inactivity or 5 minutes for a single event. Therefore, extension background agents must persist configuration in chrome.storage.local, rely on chrome.alarms for scheduled polling instead of setInterval, and carefully guard in-flight command leases with an execution lock so duplicate claims cannot occur.',
            },
            {
              id: 202,
              url: 'https://web.dev/articles/bfcache',
              title: 'Back/forward cache 与浏览器标签休眠机制解析',
              index: 1,
              pinned: false,
              active: false,
              hasText: false,
              truncated: false,
              contentStatus: 'discarded',
            },
            {
              id: 203,
              url: 'https://owasp.org/www-community/attacks/csrf',
              title: 'Cross Site Request Forgery (CSRF) & Localhost Origin Isolation',
              index: 2,
              pinned: false,
              active: false,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: 'Localhost HTTP services accessed by browser frontends must never rely on ambient cookies for authentication. Instead, enforce explicit Bearer tokens, strict Host header validation (127.0.0.1 or localhost only), credentials: omit on fetch requests, and an explicit CORS allowlist via --ui-origin so arbitrary websites cannot silently invoke local APIs.',
            },
          ],
        },
      ],
    },
    {
      id: batch2Id,
      profileId: profileResearchId,
      profileName: '个人研究',
      browser: 'Chrome',
      createdAt: now - 19 * hour,
      windows: [
        {
          id: 40,
          focused: true,
          tabs: [
            {
              id: 301,
              url: 'https://www.sqlite.org/wal.html',
              title: 'Write-Ahead Logging — SQLite Documentation',
              index: 0,
              pinned: false,
              active: true,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: 'In WAL mode, SQLite preserves atomic commits while allowing concurrent readers to inspect archived snapshots without waiting on background writers. Checkpoints fold committed frames back into the primary database file.',
            },
            {
              id: 302,
              url: 'https://arxiv.org/abs/2402.17764',
              title: '长上下文文档抽取式与生成式摘要的忠实度对比研究',
              index: 1,
              pinned: false,
              active: false,
              hasText: true,
              truncated: true,
              contentStatus: 'saved',
              summary:
                '论文对比了 16k 字符截断窗口下抽取式原句摘录与 LLM 摘要在事实忠实度上的差异：抽取式摘录完全零幻觉且离线即时可用，适合作为默认浏览预览；LLM 摘要信息密度更高，但必须显式披露截断范围并保留回看原文入口。',
              text: '随着浏览器知识工作者的研究标签页动辄突破数百个，如何低成本地回顾已归档网页成为核心挑战。本文系统评测了本地规则抽取式摘录（Extractive Excerpt）与生成式大模型摘要在中文与英文技术文档上的表现。实验表明，对超长网页截取前 16,000 字符并在界面中标注 inputChars、sentChars 与 truncated 状态，能够显著降低用户误以为模型已通读全文的错觉，同时零自动重试策略可有效避免按量计费接口产生意外支出。',
            },
            {
              id: 303,
              url: 'https://ollama.com/blog/structured-outputs',
              title: 'Ollama 本机模型 API 与私有知识库部署实践',
              index: 2,
              pinned: true,
              active: false,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: 'Ollama 在本地回环地址 http://localhost:11434/api/chat 提供标准聊天接口，无需将敏感网页正文上传至第三方云端服务。配合本地 Qwen2.5 或 Llama 模型，可以在单并发或双并发队列下稳定为归档网页生成结构化中文摘要，同时保持凭据与模型指纹隔离。',
            },
            {
              id: 304,
              url: 'https://martinfowler.com/articles/patterns-of-distributed-systems/idempotent-receiver.html',
              title: 'Idempotent Receiver — Patterns of Distributed Systems',
              index: 3,
              pinned: false,
              active: false,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: 'When a client retries a state-changing request after a network timeout, the server must distinguish an intentional new action from a transport retry. Supplying a stable Idempotency-Key per user intent ensures that command dispatch and paid summary job creation never execute twice accidentally. If the same key is reused with a different payload, the server returns 409 Conflict.',
            },
          ],
        },
      ],
    },
    {
      id: batch3Id,
      profileId: profileEdgeId,
      profileName: '资料收集',
      browser: 'Edge',
      createdAt: now - 2 * day - 3 * hour,
      windows: [
        {
          id: 88,
          focused: true,
          tabs: [
            {
              id: 401,
              url: 'https://react.dev/blog/2024/12/05/react-19',
              title: 'React v19 发布说明与并发动作指南',
              index: 0,
              pinned: false,
              active: true,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: 'React 19 带来了 Actions、useActionState 与更简洁的 ref 写法。对于需要频繁展示服务端队列状态、错误边界与乐观取消反馈的本地控制台应用，这些特性可以显著减少样板代码。',
            },
            {
              id: 402,
              url: 'https://www.smashingmagazine.com/2024/09/editorial-typography-web-interfaces/',
              title: 'Editorial Typography & Tactile Paper Surfaces in Utility Web Apps',
              index: 1,
              pinned: false,
              active: false,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: 'Pairing an expressive optical-size serif such as Fraunces for headings with a crisp geometric sans-serif for dense metadata and a tabular monospace for UUIDs and timestamps gives archival tools a calm, museum-grade clarity. Warm paper neutrals reduce eye strain during long reading and triage sessions.',
            },
            {
              id: 403,
              url: 'https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/',
              title: 'Microsoft Edge 扩展与多 Profile 启动目录说明',
              index: 2,
              pinned: false,
              active: false,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: '在 Windows 标准安装下，Microsoft Edge 与 Google Chrome 均将各 Profile 保存在默认 User Data 下的 Default、Profile 1、Profile 2 等目录中。通过记录每个 Profile 的最后一级目录名而非完整路径，本地启动助手可以在用户明确点击“唤起”时尝试打开对应原 Profile 窗口。',
            },
          ],
        },
      ],
    },
    {
      id: batch4Id,
      profileId: profileWorkId,
      profileName: '工作主配置',
      browser: 'Chrome',
      createdAt: now - 4 * day - 2 * hour,
      windows: [
        {
          id: 19,
          focused: true,
          tabs: [
            {
              id: 501,
              url: 'https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static',
              title: 'AbortSignal.timeout() - Web APIs | MDN',
              index: 0,
              pinned: false,
              active: true,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: 'AbortSignal.timeout() simplifies implementing bounded HTTP fetch calls and pairs naturally with cancellation controllers in background task queues.',
            },
            {
              id: 502,
              url: 'https://chromeenterprise.google/policies/',
              title: 'Chrome Native Messaging & Extension Origin Security Checklist',
              index: 1,
              pinned: false,
              active: false,
              hasText: false,
              truncated: false,
              contentStatus: 'skipped',
            },
          ],
        },
      ],
    },
    {
      id: batch5Id,
      profileId: profileDevId,
      profileName: '开发调试',
      browser: 'Chrome',
      createdAt: now - 6 * hour,
      windows: [
        {
          id: 52,
          focused: true,
          tabs: [
            {
              id: 601,
              url: 'https://github.com/agent-frameworks/comparison',
              title: 'LLM Agent 框架对比：LangChain vs AutoGen 与工作流编排',
              index: 0,
              pinned: false,
              active: true,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              summary:
                '对比主流多智能体框架的状态机图编排、工具调用协议与持久化检查点机制，适合作为本地控制面与可观测性接入的选型参考。',
              text: '对比 LangChain、LangGraph 与 AutoGen 在多智能体编排、工具契约验证、人工审批中断点及错误重试边界方面的工程差异。重点讨论了幂等工具执行与状态持久化的实践方式。',
            },
            {
              id: 602,
              url: 'https://tokio.rs/blog/async-concurrency-scheduling',
              title: 'Rust 异步并发深度解析：Tokio 调度模型与工作窃取',
              index: 1,
              pinned: true,
              active: false,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: 'Tokio 运行时通过多线程工作窃取调度器将轻量级 Future 分配到操作系统线程池中，减少跨核锁争用并保持低尾延迟。文中详细拆解了本地任务队列、全局注入队列与协作式让步预算。',
            },
            {
              id: 603,
              url: 'https://huggingface.co/docs/transformers/main_classes/pipelines',
              title: 'Hugging Face Transformers Pipelines 与本地推理优化',
              index: 2,
              pinned: false,
              active: false,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: '介绍如何在本地环境配置轻量级推理管线、量化权重与流式生成接口，兼顾隐私合规与响应延迟。',
            },
          ],
        },
      ],
    },
    {
      id: batch6Id,
      profileId: profileWorkId,
      profileName: '工作主配置',
      browser: 'Chrome',
      createdAt: now - 1 * day - 5 * hour,
      windows: [
        {
          id: 31,
          focused: true,
          tabs: [
            {
              id: 701,
              url: 'https://github.com/agent-frameworks/comparison',
              title: 'LLM Agent 框架对比：LangChain vs AutoGen 与工作流编排',
              index: 0,
              pinned: false,
              active: true,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              text: '工作主配置中再次打开并归档的 Agent 架构对比资料，便于与开发调试配置中的笔记对照。',
            },
            {
              id: 702,
              url: 'https://developer.mozilla.org/zh-CN/docs/Web/CSS/CSS_containment/Container_queries',
              title: '现代 CSS 布局实践：Container Queries 与 Subgrid 指南',
              index: 1,
              pinned: false,
              active: false,
              hasText: true,
              truncated: false,
              contentStatus: 'saved',
              summary:
                '容器查询（Container Queries）允许组件根据父容器尺寸而非视口宽度自适应排版，配合 CSS Subgrid 可在多栏卡片网格中保持严格的基线对齐。',
              text: 'CSS Container Queries 使组件能够依据所在容器的宽度与行内尺寸独立响应样式变化，结合 CSS Subgrid 能够让复杂多栏卡片内部的标题、摘要和底部元信息自动对齐。',
            },
          ],
        },
      ],
    },
  ];

  const models: Model[] = [
    {
      id: 'local-qwen',
      provider: 'ollama',
      model: 'qwen2.5:14b-instruct',
      origin: 'http://localhost:11434',
      credentialConfigured: false,
    },
    {
      id: 'openai-gpt4o-mini',
      provider: 'openai',
      model: 'gpt-4o-mini',
      origin: 'https://api.openai.com',
      credentialConfigured: true,
    },
  ];

  const commands: Command[] = [
    {
      id: 'cmd-8a1c3f40-29b1-4e72-9c12-112233445566',
      profileId: profileWorkId,
      type: 'capture',
      payload: { close: true, readText: true, windowIds: [21, 24] },
      status: 'succeeded',
      createdAt: now - 36 * 60_000,
      updatedAt: now - 35 * 60_000,
      leaseExpiresAt: now - 35 * 60_000,
      startedAt: now - 36 * 60_000 + 4_000,
      deadline: now - 26 * 60_000,
      completedAt: now - 35 * 60_000,
      attempts: 1,
      result: {
        batchId: batch1Id,
        persisted: true,
        closedTabs: 5,
        protectedTabs: 2,
      },
    },
    {
      id: 'cmd-4d7e9a12-66c0-4a18-810e-77889900aabb',
      profileId: profileResearchId,
      type: 'restore',
      payload: { batchId: batch2Id, windowId: 40 },
      status: 'unknown',
      createdAt: now - 48 * 60_000,
      updatedAt: now - 45 * 60_000,
      leaseExpiresAt: now - 45 * 60_000,
      startedAt: now - 47 * 60_000,
      deadline: now - 45 * 60_000,
      completedAt: now - 45 * 60_000,
      attempts: 1,
      uncertain: true,
      error:
        '在打开第 3 个标签页后目标窗口被用户关闭，已有部分标签页可能在原 Profile 中打开；系统不会自动重试，请先核对原 Profile 窗口。',
    },
    {
      id: 'cmd-9f2b1c88-30a4-4f19-b51d-ccddeeff0011',
      profileId: profileWorkId,
      type: 'capture',
      payload: { close: false, readText: true },
      status: 'started',
      createdAt: now - 95_000,
      updatedAt: now - 20_000,
      leaseExpiresAt: now + 10_000,
      startedAt: now - 80_000,
      deadline: now + 8 * 60_000,
      completedAt: null,
      attempts: 1,
    },
    {
      id: 'cmd-2c5a7e31-81d2-4b09-9e44-223344556677',
      profileId: profileEdgeId,
      type: 'restore',
      payload: { batchId: batch3Id, windowId: 88, tabId: 402 },
      status: 'queued',
      createdAt: now - 14 * 60_000,
      updatedAt: now - 14 * 60_000,
      leaseExpiresAt: null,
      startedAt: null,
      deadline: null,
      completedAt: null,
      attempts: 0,
    },
    {
      id: 'cmd-6e0f1d55-12b8-4c30-a910-998877665544',
      profileId: profileWorkId,
      type: 'capture',
      payload: { close: true, readText: true, windowIds: [999] },
      status: 'failed',
      createdAt: now - 5 * hour,
      updatedAt: now - 5 * hour + 12_000,
      leaseExpiresAt: now - 5 * hour + 12_000,
      startedAt: now - 5 * hour + 4_000,
      deadline: now - 5 * hour + 10 * 60_000,
      completedAt: now - 5 * hour + 12_000,
      attempts: 1,
      error: '指定的窗口 ID 999 在目标 Profile 中已关闭，请重新选择窗口后再发起归档。',
    },
  ];

  const summaryJobs: SummaryJob[] = [
    {
      id: 'job-11a2b3c4-5d6e-4f7a-8b9c-0d1e2f3a4b5c',
      profileId: profileWorkId,
      batchId: batch1Id,
      windowId: 21,
      tabId: 101,
      modelId: 'local-qwen',
      status: 'succeeded',
      createdAt: now - 32 * 60_000,
      updatedAt: now - 31 * 60_000,
      startedAt: now - 32 * 60_000 + 1_200,
      finishedAt: now - 31 * 60_000,
      inputChars: 742,
      sentChars: 742,
      truncated: false,
      summary:
        '核心要点：SQLite 的 WAL 模式将修改先顺序写入独立的 -wal 文件，读者与写者不再互相阻塞，适合本机高并发读+单写者归档场景。检查点（checkpoint）在 WAL 达到阈值时将数据回写主库；备份运行中的数据库必须使用在线备份 API 或先停服，避免仅复制主文件导致事务不一致。',
      error: null,
      retryOf: null,
      idempotencyKey: 'taboom-summary-demo-001',
    },
    {
      id: 'job-22b3c4d5-6e7f-4a8b-9c0d-1e2f3a4b5c6d',
      profileId: profileWorkId,
      batchId: batch1Id,
      windowId: 21,
      tabId: 104,
      modelId: 'local-qwen',
      status: 'running',
      createdAt: now - 42_000,
      updatedAt: now - 15_000,
      startedAt: now - 40_000,
      finishedAt: null,
      inputChars: 19_480,
      sentChars: 16_000,
      truncated: true,
      summary: null,
      error: null,
      retryOf: null,
      idempotencyKey: 'taboom-summary-demo-002',
    },
    {
      id: 'job-33c4d5e6-7f8a-4b9c-0d1e-2f3a4b5c6d7e',
      profileId: profileResearchId,
      batchId: batch2Id,
      windowId: 40,
      tabId: 304,
      modelId: 'openai-gpt4o-mini',
      status: 'failed',
      createdAt: now - 3 * hour,
      updatedAt: now - 3 * hour + 45_000,
      startedAt: now - 3 * hour + 1_000,
      finishedAt: now - 3 * hour + 45_000,
      inputChars: 4_820,
      sentChars: 4_820,
      truncated: false,
      summary: null,
      error: '模型服务响应超时（45 秒限制）。系统不会自动重试付费模型，请确认后手动发起重试。',
      retryOf: null,
      idempotencyKey: 'taboom-summary-demo-003',
    },
    {
      id: 'job-44d5e6f7-8a9b-4c0d-1e2f-3a4b5c6d7e8f',
      profileId: profileEdgeId,
      batchId: batch3Id,
      windowId: 88,
      tabId: 403,
      modelId: 'local-qwen',
      status: 'queued',
      createdAt: now - 25_000,
      updatedAt: now - 25_000,
      startedAt: null,
      finishedAt: null,
      inputChars: 1_240,
      sentChars: 1_240,
      truncated: false,
      summary: null,
      error: null,
      retryOf: null,
      idempotencyKey: 'taboom-summary-demo-004',
    },
  ];

  return { profiles, batches, models, commands, summaryJobs };
}

class DemoTabOomClient implements TabOomClient {
  private profiles: Profile[];
  private batches: Batch[];
  private models: Model[];
  private commands: Command[];
  private summaryJobs: SummaryJob[];
  private commandIdempotency = new Map<string, { fingerprint: string; id: string }>();
  private summaryIdempotency = new Map<string, { fingerprint: string; id: string }>();

  constructor() {
    const seed = buildInitialDemoData();
    this.profiles = seed.profiles;
    this.batches = seed.batches;
    this.models = seed.models;
    this.commands = seed.commands;
    this.summaryJobs = seed.summaryJobs;
  }

  private async delay(ms = 90): Promise<void> {
    await new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  private scopedBatches(profileId?: string): Batch[] {
    const target = profileId?.trim().toLowerCase() || '';
    const filtered = target
      ? this.batches.filter((b) => b.profileId.toLowerCase() === target)
      : this.batches;
    return [...filtered].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  }

  private buildLibrary(params?: { profileId?: string; query?: string; site?: string }): {
    pages: Page[];
    counts: Counts;
    sites: Site[];
  } {
    const batches = this.scopedBatches(params?.profileId);
    const siteFilter = params?.site?.trim().toLowerCase().replace(/^www\./, '') || '';
    const terms = (params?.query ?? '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const pageMap = new Map<
      string,
      {
        key: string;
        url: string;
        title: string;
        site: string;
        latest: number;
        occurrences: Occurrence[];
        windowKeys: Set<string>;
        batchIds: Set<string>;
        dayKeys: Set<string>;
      }
    >();

    const siteMap = new Map<
      string,
      {
        site: string;
        latest: number;
        tabs: number;
        pageKeys: Set<string>;
        windowKeys: Set<string>;
        batchIds: Set<string>;
        dayKeys: Set<string>;
        profileIds: Set<string>;
      }
    >();

    let totalTabs = 0;
    let totalWindows = 0;
    const matchedBatchIds = new Set<string>();
    const matchedWindowKeys = new Set<string>();
    const matchedProfileIds = new Set<string>();

    for (const batch of batches) {
      for (const win of batch.windows) {
        const winKey = `${batch.id}:${win.id}`;
        let windowHadMatch = false;

        for (const tab of win.tabs) {
          const { key, site } = canonicalizeUrl(tab.url);
          if (siteFilter && site !== siteFilter) continue;

          if (terms.length > 0) {
            const haystack = `${tab.title}\n${tab.url}\n${tab.summary ?? ''}\n${tab.text ?? ''}`.toLowerCase();
            if (!terms.every((t) => haystack.includes(t))) continue;
          }

          windowHadMatch = true;
          totalTabs += 1;
          matchedBatchIds.add(batch.id);
          matchedWindowKeys.add(winKey);
          matchedProfileIds.add(batch.profileId);

          const occ: Occurrence = {
            batchId: batch.id,
            profileId: batch.profileId,
            profileName: batch.profileName,
            browser: batch.browser,
            createdAt: batch.createdAt,
            windowId: win.id,
            tabId: tab.id,
            index: tab.index,
            pinned: tab.pinned,
            active: tab.active,
            hasText: tab.hasText,
            ...(tab.summary ? { summary: tab.summary } : {}),
          };

          const existingPage = pageMap.get(key);
          const dayKey = utcDayKey(batch.createdAt);

          if (existingPage) {
            existingPage.occurrences.push(occ);
            if (batch.createdAt > existingPage.latest) {
              existingPage.latest = batch.createdAt;
              existingPage.title = tab.title || existingPage.title;
              existingPage.url = tab.url;
            }
            existingPage.windowKeys.add(winKey);
            existingPage.batchIds.add(batch.id);
            existingPage.dayKeys.add(dayKey);
          } else {
            pageMap.set(key, {
              key,
              url: tab.url,
              title: tab.title || tab.url,
              site,
              latest: batch.createdAt,
              occurrences: [occ],
              windowKeys: new Set([winKey]),
              batchIds: new Set([batch.id]),
              dayKeys: new Set([dayKey]),
            });
          }

          const existingSite = siteMap.get(site);
          if (existingSite) {
            existingSite.tabs += 1;
            existingSite.latest = Math.max(existingSite.latest, batch.createdAt);
            existingSite.pageKeys.add(key);
            existingSite.windowKeys.add(winKey);
            existingSite.batchIds.add(batch.id);
            existingSite.dayKeys.add(dayKey);
            existingSite.profileIds.add(batch.profileId);
          } else {
            siteMap.set(site, {
              site,
              latest: batch.createdAt,
              tabs: 1,
              pageKeys: new Set([key]),
              windowKeys: new Set([winKey]),
              batchIds: new Set([batch.id]),
              dayKeys: new Set([dayKey]),
              profileIds: new Set([batch.profileId]),
            });
          }
        }

        if (windowHadMatch) {
          totalWindows += 1;
        }
      }
    }

    const pages: Page[] = [...pageMap.values()]
      .map((entry) => ({
        key: entry.key,
        url: entry.url,
        title: entry.title,
        site: entry.site,
        latest: entry.latest,
        occurrences: entry.occurrences.sort((a, b) => b.createdAt - a.createdAt),
        windows: entry.windowKeys.size,
        batches: entry.batchIds.size,
        days: entry.dayKeys.size,
      }))
      .sort((a, b) => b.latest - a.latest || a.key.localeCompare(b.key));

    const sites: Site[] = [...siteMap.values()]
      .map((entry) => ({
        site: entry.site,
        latest: entry.latest,
        tabs: entry.tabs,
        pages: entry.pageKeys.size,
        windows: entry.windowKeys.size,
        batches: entry.batchIds.size,
        days: entry.dayKeys.size,
        profiles: entry.profileIds.size,
      }))
      .sort(
        (a, b) =>
          b.batches - a.batches ||
          b.windows - a.windows ||
          b.days - a.days ||
          b.latest - a.latest ||
          a.site.localeCompare(b.site)
      );

    const counts: Counts = {
      tabs: totalTabs,
      pages: pages.length,
      sites: sites.length,
      batches: matchedBatchIds.size,
      windows: totalWindows,
      profiles: matchedProfileIds.size,
    };

    return { pages, counts, sites };
  }

  async health(): Promise<HealthResponse> {
    await this.delay(40);
    return { status: 'ok', version: '0.1.0-demo' };
  }

  async getCapabilities(): Promise<Capabilities> {
    await this.delay(40);
    return {
      apiVersion: 'v1',
      archive: {
        maxBodyBytes: 33554432,
        maxWindows: 100,
        maxTabs: 2000,
        maxTextCharsPerTab: 120000,
      },
      restore: {
        originalProfileOnly: true,
        states: ['queued', 'leased', 'started', 'succeeded', 'failed', 'cancelled', 'unknown'],
        automaticRetryAfterStart: false,
      },
      summaries: {
        maxInputChars: 16000,
        concurrency: 1,
        automaticPaidRetry: false,
      },
      storage: {
        local: true,
        engine: 'SQLite',
        textLoadedOnDemand: true,
      },
    };
  }

  async listProfiles(): Promise<Profile[]> {
    await this.delay(60);
    return this.profiles.map((p) => ({ ...p }));
  }

  async getProfile(id: string): Promise<Profile> {
    await this.delay(50);
    const found = this.profiles.find((p) => p.id.toLowerCase() === id.toLowerCase());
    if (!found) {
      throw new TabOomApiError(404, 'PROFILE_NOT_FOUND', 'Profile not found', generateUuid());
    }
    return { ...found };
  }

  async registerProfile(input: ProfileInput): Promise<ProfileCreateResponse> {
    await this.delay(120);
    const cleanId = input.id.trim().toLowerCase();
    if (!UUID_RE.test(cleanId)) {
      throw new TabOomApiError(
        400,
        'INVALID_PROFILE_ID',
        'Profile ID 必须为有效的标准 UUID。',
        generateUuid()
      );
    }
    const cleanName = input.name.trim();
    if (!cleanName) {
      throw new TabOomApiError(400, 'INVALID_REQUEST', 'Profile 名称不能为空。', generateUuid());
    }

    const existing = this.profiles.find((p) => p.id === cleanId);
    const now = Date.now();
    if (existing) {
      if (existing.browser !== input.browser) {
        throw new TabOomApiError(
          409,
          'PROFILE_BROWSER_IMMUTABLE',
          '已登记 Profile 的浏览器类型不可更改。',
          generateUuid()
        );
      }
      existing.name = cleanName;
      if (input.directory !== undefined) {
        existing.directory = input.directory.trim();
      }
      existing.lastSeenAt = now;
      return { profile: { ...existing } };
    }

    const created: Profile = {
      id: cleanId,
      name: cleanName,
      browser: input.browser,
      directory: (input.directory ?? '').trim(),
      createdAt: now,
      lastSeenAt: now,
    };
    this.profiles.unshift(created);
    const token = `tp_${cleanId}.demo_${generateUuid().replace(/-/g, '')}`;
    return { profile: { ...created }, token };
  }

  async updateProfile(id: string, patch: ProfilePatch): Promise<Profile> {
    await this.delay(90);
    const found = this.profiles.find((p) => p.id.toLowerCase() === id.toLowerCase());
    if (!found) {
      throw new TabOomApiError(404, 'PROFILE_NOT_FOUND', 'Profile not found', generateUuid());
    }
    if (patch.name !== undefined) {
      const cleanName = patch.name.trim();
      if (!cleanName) {
        throw new TabOomApiError(400, 'INVALID_REQUEST', 'Profile 名称不能为空。', generateUuid());
      }
      found.name = cleanName;
      for (const batch of this.batches) {
        if (batch.profileId === found.id) {
          batch.profileName = cleanName;
        }
      }
    }
    if (patch.directory !== undefined) {
      found.directory = patch.directory.trim();
    }
    return { ...found };
  }

  async rotateProfileToken(id: string): Promise<TokenRotateResponse> {
    await this.delay(130);
    const found = this.profiles.find((p) => p.id.toLowerCase() === id.toLowerCase());
    if (!found) {
      throw new TabOomApiError(404, 'PROFILE_NOT_FOUND', 'Profile not found', generateUuid());
    }
    const now = Date.now();
    // Mirror backend revokeProfile behavior: queued/leased -> cancelled, started -> unknown
    for (const cmd of this.commands) {
      if (cmd.profileId !== found.id) continue;
      if (cmd.status === 'queued' || cmd.status === 'leased') {
        cmd.status = 'cancelled';
        cmd.updatedAt = now;
        cmd.completedAt = now;
      } else if (cmd.status === 'started') {
        cmd.status = 'unknown';
        cmd.updatedAt = now;
        cmd.error = 'Profile 令牌已轮换，进行中的旧代理命令转入 unknown。';
      }
    }
    const token = `tp_${found.id}.rot_${generateUuid().replace(/-/g, '')}`;
    return { profileId: found.id, token };
  }

  async wakeProfile(id: string): Promise<WakeResponse> {
    await this.delay(140);
    const found = this.profiles.find((p) => p.id.toLowerCase() === id.toLowerCase());
    if (!found) {
      throw new TabOomApiError(404, 'PROFILE_NOT_FOUND', 'Profile not found', generateUuid());
    }
    if (!found.directory) {
      throw new TabOomApiError(
        409,
        'PROFILE_DIRECTORY_REQUIRED',
        '请先配置原 Profile 的启动目录名（例如 Default 或 Profile 2）。',
        generateUuid()
      );
    }
    return {
      requested: true,
      profileId: found.id,
      browser: found.browser,
      directory: found.directory,
    };
  }

  async listBatches(params?: {
    profileId?: string;
    limit?: number;
    cursor?: string;
  }): Promise<BatchListResponse> {
    await this.delay(70);
    const limit = Math.min(200, Math.max(1, params?.limit ?? 50));
    let items = this.scopedBatches(params?.profileId);

    if (params?.cursor) {
      const [ts, lastId] = decodeCursor(params.cursor);
      items = items.filter((b) => b.createdAt < ts || (b.createdAt === ts && b.id.localeCompare(lastId) > 0));
    }

    const slice = items.slice(0, limit);
    const last = slice.at(-1);
    return {
      items: slice.map((b) => cloneBatch(b, false)),
      nextCursor: items.length > limit && last ? encodeCursor([last.createdAt, last.id]) : null,
    };
  }

  async getBatch(id: string, opts?: { includeText?: boolean }): Promise<Batch> {
    await this.delay(60);
    const found = this.batches.find((b) => b.id === id);
    if (!found) {
      throw new TabOomApiError(404, 'BATCH_NOT_FOUND', 'Batch not found', generateUuid());
    }
    return cloneBatch(found, opts?.includeText === true);
  }

  async deleteBatch(id: string): Promise<BatchDeleteResponse> {
    await this.delay(110);
    const idx = this.batches.findIndex((b) => b.id === id);
    if (idx === -1) {
      throw new TabOomApiError(404, 'BATCH_NOT_FOUND', 'Batch not found', generateUuid());
    }
    this.batches.splice(idx, 1);
    return { deleted: true, id };
  }

  async getTab(
    batchId: string,
    windowId: number,
    tabId: number,
    opts?: { includeText?: boolean }
  ): Promise<Tab> {
    await this.delay(60);
    const batch = this.batches.find((b) => b.id === batchId);
    if (!batch) {
      throw new TabOomApiError(404, 'BATCH_NOT_FOUND', 'Batch not found', generateUuid());
    }
    const win = batch.windows.find((w) => w.id === windowId);
    const tab = win?.tabs.find((t) => t.id === tabId);
    if (!tab) {
      throw new TabOomApiError(404, 'TAB_NOT_FOUND', 'Tab record not found', generateUuid());
    }
    const includeText = opts?.includeText === true;
    const copy: Tab = {
      id: tab.id,
      url: tab.url,
      title: tab.title,
      index: tab.index,
      pinned: tab.pinned,
      active: tab.active,
      hasText: tab.hasText,
      truncated: tab.truncated,
      ...(tab.contentStatus ? { contentStatus: tab.contentStatus } : {}),
      ...(tab.summary ? { summary: tab.summary } : {}),
    };
    if (includeText && tab.text !== undefined) {
      copy.text = tab.text;
    }
    return copy;
  }

  async getTabExcerpt(batchId: string, windowId: number, tabId: number): Promise<Excerpt> {
    await this.delay(50);
    const tab = await this.getTab(batchId, windowId, tabId, { includeText: true });
    return {
      kind: 'extractive',
      text: extractSentences(tab.text ?? ''),
      hasText: tab.hasText,
      truncated: tab.truncated,
    };
  }

  async listPages(params?: {
    profileId?: string;
    query?: string;
    site?: string;
    limit?: number;
    cursor?: string;
  }): Promise<PageListResponse> {
    await this.delay(75);
    const limit = Math.min(200, Math.max(1, params?.limit ?? 50));
    const library = this.buildLibrary({
      profileId: params?.profileId,
      query: params?.query,
      site: params?.site,
    });

    let items = library.pages;
    if (params?.cursor) {
      const [latest, lastKey] = decodeCursor(params.cursor);
      items = items.filter(
        (p) => p.latest < latest || (p.latest === latest && p.key.localeCompare(lastKey) > 0)
      );
    }

    const slice = items.slice(0, limit);
    const last = slice.at(-1);
    return {
      items: slice,
      nextCursor: items.length > limit && last ? encodeCursor([last.latest, last.key]) : null,
      counts: library.counts,
    };
  }

  async getStats(params?: { profileId?: string }): Promise<Stats> {
    await this.delay(65);
    const library = this.buildLibrary({ profileId: params?.profileId });
    return {
      counts: library.counts,
      sites: library.sites,
    };
  }

  async listSites(params?: { profileId?: string; limit?: number }): Promise<SiteListResponse> {
    await this.delay(65);
    const limit = Math.min(200, Math.max(1, params?.limit ?? 50));
    const library = this.buildLibrary({ profileId: params?.profileId });
    return {
      items: library.sites.slice(0, limit),
      total: library.sites.length,
    };
  }

  async listModels(): Promise<Model[]> {
    await this.delay(50);
    return this.models.map((m) => ({ ...m }));
  }

  async createSummaryJob(input: SummaryJobInput, idempotencyKey?: string): Promise<SummaryJob> {
    await this.delay(130);
    const key = idempotencyKey ?? makeIdempotencyKey('summary');
    if (!isValidIdempotencyKey(key)) {
      throw new TabOomApiError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Invalid Idempotency-Key', generateUuid());
    }

    const batch = this.batches.find((b) => b.id === input.batchId);
    if (!batch) {
      throw new TabOomApiError(404, 'BATCH_NOT_FOUND', 'Batch not found', generateUuid());
    }
    const win = batch.windows.find((w) => w.id === input.windowId);
    const tab = win?.tabs.find((t) => t.id === input.tabId);
    if (!tab) {
      throw new TabOomApiError(404, 'TAB_NOT_FOUND', 'Tab record not found', generateUuid());
    }
    if (!tab.hasText || !tab.text?.trim()) {
      throw new TabOomApiError(
        409,
        'SUMMARY_NO_TEXT',
        '该标签页未保存正文内容，无法基于缺失正文生成 AI 摘要。',
        generateUuid()
      );
    }
    const model = this.models.find((m) => m.id === input.modelId);
    if (!model) {
      throw new TabOomApiError(404, 'MODEL_NOT_FOUND', 'Model not found', generateUuid());
    }

    const fingerprint = JSON.stringify(input);
    const seen = this.summaryIdempotency.get(`${batch.profileId}:${key}`);
    if (seen) {
      if (seen.fingerprint !== fingerprint) {
        throw new TabOomApiError(
          409,
          'IDEMPOTENCY_CONFLICT',
          '相同的 Idempotency-Key 已被用于不同摘要请求。',
          generateUuid()
        );
      }
      const existingJob = this.summaryJobs.find((j) => j.id === seen.id);
      if (existingJob) return { ...existingJob };
    }

    const now = Date.now();
    const inputChars = tab.text.trim().length;
    const sentChars = Math.min(inputChars, 16_000);
    const generatedSummary = `【演示模式 · ${model.model} 摘要】本文围绕《${tab.title}》展开：${extractSentences(tab.text)}`;

    const job: SummaryJob = {
      id: `job-${generateUuid()}`,
      profileId: batch.profileId,
      batchId: batch.id,
      windowId: input.windowId,
      tabId: input.tabId,
      modelId: model.id,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
      inputChars,
      sentChars,
      truncated: inputChars > 16_000,
      summary: null,
      error: null,
      retryOf: null,
      idempotencyKey: key,
    };

    this.summaryJobs.unshift(job);
    this.summaryIdempotency.set(`${batch.profileId}:${key}`, { fingerprint, id: job.id });

    // Gently progress the demo job to succeeded unless cancelled
    window.setTimeout(() => {
      if (job.status !== 'queued') return;
      job.status = 'running';
      job.startedAt = Date.now();
      job.updatedAt = job.startedAt;
    }, 900);

    window.setTimeout(() => {
      if (job.status !== 'running') return;
      const doneAt = Date.now();
      job.status = 'succeeded';
      job.finishedAt = doneAt;
      job.updatedAt = doneAt;
      job.summary = generatedSummary;
      tab.summary = generatedSummary;
    }, 2600);

    return { ...job };
  }

  async listSummaryJobs(params?: { profileId?: string; limit?: number }): Promise<SummaryJob[]> {
    await this.delay(65);
    const limit = Math.min(200, Math.max(1, params?.limit ?? 50));
    const target = params?.profileId?.trim().toLowerCase() || '';
    const filtered = target
      ? this.summaryJobs.filter((j) => j.profileId.toLowerCase() === target)
      : this.summaryJobs;
    return filtered.slice(0, limit).map((j) => ({ ...j }));
  }

  async getSummaryJob(id: string): Promise<SummaryJob> {
    await this.delay(50);
    const found = this.summaryJobs.find((j) => j.id === id);
    if (!found) {
      throw new TabOomApiError(404, 'JOB_NOT_FOUND', 'Summary job not found', generateUuid());
    }
    return { ...found };
  }

  async cancelSummaryJob(id: string): Promise<SummaryJob> {
    await this.delay(95);
    const found = this.summaryJobs.find((j) => j.id === id);
    if (!found) {
      throw new TabOomApiError(404, 'JOB_NOT_FOUND', 'Summary job not found', generateUuid());
    }
    if (found.status !== 'queued' && found.status !== 'running') {
      throw new TabOomApiError(
        409,
        'JOB_NOT_CANCELLABLE',
        '仅排队中或运行中的摘要任务可以取消。',
        generateUuid()
      );
    }
    const now = Date.now();
    found.status = 'cancelled';
    found.finishedAt = now;
    found.updatedAt = now;
    return { ...found };
  }

  async retrySummaryJob(id: string, idempotencyKey?: string): Promise<SummaryJob> {
    await this.delay(120);
    const original = this.summaryJobs.find((j) => j.id === id);
    if (!original) {
      throw new TabOomApiError(404, 'JOB_NOT_FOUND', 'Summary job not found', generateUuid());
    }
    if (original.status === 'queued' || original.status === 'running') {
      throw new TabOomApiError(
        409,
        'JOB_NOT_TERMINAL',
        '仅已结束（failed / cancelled / succeeded）的摘要任务可显式发起重试。',
        generateUuid()
      );
    }
    const created = await this.createSummaryJob(
      {
        batchId: original.batchId,
        windowId: original.windowId,
        tabId: original.tabId,
        modelId: original.modelId,
      },
      idempotencyKey ?? makeIdempotencyKey('summary-retry')
    );
    const stored = this.summaryJobs.find((j) => j.id === created.id);
    if (stored) {
      stored.retryOf = original.id;
      return { ...stored };
    }
    return { ...created, retryOf: original.id };
  }

  async createCommand(input: CommandInput, idempotencyKey?: string): Promise<Command> {
    await this.delay(130);
    const key = idempotencyKey ?? makeIdempotencyKey(`cmd-${input.type}`);
    if (!isValidIdempotencyKey(key)) {
      throw new TabOomApiError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Invalid Idempotency-Key', generateUuid());
    }

    const profile = this.profiles.find((p) => p.id.toLowerCase() === input.profileId.toLowerCase());
    if (!profile) {
      throw new TabOomApiError(404, 'PROFILE_NOT_FOUND', 'Target Profile not found', generateUuid());
    }

    if (input.type === 'restore') {
      const batch = this.batches.find((b) => b.id === input.payload.batchId);
      if (!batch) {
        throw new TabOomApiError(404, 'BATCH_NOT_FOUND', 'Batch not found', generateUuid());
      }
      if (batch.profileId !== profile.id) {
        throw new TabOomApiError(
          409,
          'RESTORE_PROFILE_MISMATCH',
          '恢复命令必须路由至该批次所属的原 Profile，禁止跨 Profile 恢复。',
          generateUuid()
        );
      }
      const windows = batch.windows.filter(
        (w) => input.payload.windowId === undefined || w.id === input.payload.windowId
      );
      if (
        windows.length === 0 ||
        (input.payload.tabId !== undefined &&
          !windows.some((w) => w.tabs.some((t) => t.id === input.payload.tabId)))
      ) {
        throw new TabOomApiError(
          404,
          'RESTORE_SELECTION_NOT_FOUND',
          '指定的恢复窗口或标签记录不存在。',
          generateUuid()
        );
      }
    }

    const fingerprint = JSON.stringify(input);
    const seen = this.commandIdempotency.get(`${profile.id}:${key}`);
    if (seen) {
      if (seen.fingerprint !== fingerprint) {
        throw new TabOomApiError(
          409,
          'IDEMPOTENCY_CONFLICT',
          '相同的 Idempotency-Key 已被用于不同的命令参数。',
          generateUuid()
        );
      }
      const existing = this.commands.find((c) => c.id === seen.id);
      if (existing) return { ...existing };
    }

    const now = Date.now();
    const cmd: Command = {
      id: `cmd-${generateUuid()}`,
      profileId: profile.id,
      type: input.type,
      payload: input.payload,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      leaseExpiresAt: null,
      startedAt: null,
      deadline: null,
      completedAt: null,
      attempts: 0,
    };
    this.commands.unshift(cmd);
    this.commandIdempotency.set(`${profile.id}:${key}`, { fingerprint, id: cmd.id });
    return { ...cmd };
  }

  async listCommands(params?: { profileId?: string; limit?: number }): Promise<Command[]> {
    await this.delay(65);
    const limit = Math.min(200, Math.max(1, params?.limit ?? 50));
    const target = params?.profileId?.trim().toLowerCase() || '';
    const filtered = target
      ? this.commands.filter((c) => c.profileId.toLowerCase() === target)
      : this.commands;
    return filtered.slice(0, limit).map((c) => ({ ...c }));
  }

  async getCommand(id: string): Promise<Command> {
    await this.delay(50);
    const found = this.commands.find((c) => c.id === id);
    if (!found) {
      throw new TabOomApiError(404, 'COMMAND_NOT_FOUND', 'Command not found', generateUuid());
    }
    return { ...found };
  }

  async cancelCommand(id: string): Promise<Command> {
    await this.delay(100);
    const found = this.commands.find((c) => c.id === id);
    if (!found) {
      throw new TabOomApiError(404, 'COMMAND_NOT_FOUND', 'Command not found', generateUuid());
    }
    if (found.status !== 'queued' && found.status !== 'leased') {
      throw new TabOomApiError(
        409,
        'COMMAND_NOT_CANCELLABLE',
        '仅处于 queued 或 leased 状态的命令允许取消；已开始或 unknown 命令不可取消。',
        generateUuid()
      );
    }
    const now = Date.now();
    found.status = 'cancelled';
    found.updatedAt = now;
    found.completedAt = now;
    return { ...found };
  }
}

export function createDemoClient(): TabOomClient {
  return new DemoTabOomClient();
}
