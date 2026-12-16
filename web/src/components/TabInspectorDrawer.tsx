import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpenText,
  ExternalLink,
  FileText,
  Loader2,
  Pin,
  RotateCcw,
  Scissors,
  Sparkles,
  TerminalSquare,
} from 'lucide-react';
import type {
  BrowserType,
  ContentStatus,
  Excerpt,
  Model,
  SummaryJob,
  Tab,
} from '../types/api';
import type { ViewContext } from '../types/views';
import {
  formatLocalDateTime,
  formatNumber,
  formatRelativeTime,
  formatUrlParts,
  formatUtcDateTime,
  humanizeApiError,
  shortId,
} from '../utils/format';
import { BrowserBadge, ConfirmDialog, CopyButton, Drawer, StatusBadge } from './ui';

export interface TabInspectorTarget {
  batchId: string;
  windowId: number;
  tabId: number;
  profileId: string;
  profileName: string;
  browser: BrowserType;
  url: string;
  title: string;
  createdAt: number;
  index?: number;
  pinned: boolean;
  active: boolean;
  hasText: boolean;
  truncated?: boolean;
  contentStatus?: ContentStatus;
  summary?: string;
}

const CONTENT_STATUS_META: Record<ContentStatus, { label: string; className: string }> = {
  saved: { label: '正文已存', className: 'badge-mint' },
  skipped: { label: '已跳过读取', className: 'badge-neutral' },
  discarded: { label: '休眠未读取', className: 'badge-brass' },
  unavailable: { label: '页面不可读', className: 'badge-signal' },
};

export function TabInspectorDrawer({
  target,
  onClose,
  ctx,
}: {
  target: TabInspectorTarget | null;
  onClose: () => void;
  ctx: ViewContext;
}) {
  const [metaLoading, setMetaLoading] = useState(false);
  const [tabMeta, setTabMeta] = useState<Tab | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [bodyLoading, setBodyLoading] = useState(false);
  const [bodyText, setBodyText] = useState<string | null>(null);
  const [bodyTruncated, setBodyTruncated] = useState(false);
  const [bodyError, setBodyError] = useState<string | null>(null);

  const [excerptLoading, setExcerptLoading] = useState(false);
  const [excerpt, setExcerpt] = useState<Excerpt | null>(null);
  const [excerptError, setExcerptError] = useState<string | null>(null);

  const [summaryOpen, setSummaryOpen] = useState(false);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [models, setModels] = useState<Model[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [selectedModelId, setSelectedModelId] = useState('');
  const [creatingJob, setCreatingJob] = useState(false);
  const [createdJob, setCreatedJob] = useState<SummaryJob | null>(null);

  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoredCommandId, setRestoredCommandId] = useState<string | null>(null);

  const targetKey = target ? `${target.batchId}:${target.windowId}:${target.tabId}` : '';

  useEffect(() => {
    setTabMeta(null);
    setMetaError(null);
    setBodyText(null);
    setBodyTruncated(false);
    setBodyError(null);
    setExcerpt(null);
    setExcerptError(null);
    setSummaryOpen(false);
    setCreatedJob(null);
    setRestoreConfirmOpen(false);
    setRestoredCommandId(null);

    if (!target) return;

    let active = true;
    setMetaLoading(true);
    void (async () => {
      try {
        const fetched = await ctx.client.getTab(target.batchId, target.windowId, target.tabId);
        if (!active) return;
        setTabMeta(fetched);
        setBodyTruncated(fetched.truncated);
      } catch (err) {
        if (!active) return;
        const { title, detail } = humanizeApiError(err);
        setMetaError(`${title}（${detail}）`);
      } finally {
        if (active) setMetaLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [targetKey, ctx.client]);

  useEffect(() => {
    if (!summaryOpen || modelsLoaded || !target) return;

    let active = true;
    setModelsLoading(true);
    setModelsError(null);
    void (async () => {
      try {
        const list = await ctx.client.listModels();
        if (!active) return;
        setModels(list);
        setModelsLoaded(true);
        if (list.length > 0) {
          setSelectedModelId((prev) => (prev && list.some((m) => m.id === prev) ? prev : list[0].id));
        }
      } catch (err) {
        if (!active) return;
        const { title, detail } = humanizeApiError(err);
        setModelsError(`${title}（${detail}）`);
      } finally {
        if (active) setModelsLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [summaryOpen, modelsLoaded, target, ctx.client]);

  useEffect(() => {
    setModelsLoaded(false);
    setModels([]);
    setSelectedModelId('');
  }, [ctx.client]);

  const effectiveTitle = tabMeta?.title || target?.title || target?.url || '未命名标签页';
  const effectiveUrl = tabMeta?.url || target?.url || '';
  const effectiveHasText = tabMeta ? tabMeta.hasText : Boolean(target?.hasText);
  const effectiveTruncated = tabMeta ? tabMeta.truncated : Boolean(target?.truncated);
  const effectiveContentStatus = tabMeta?.contentStatus ?? target?.contentStatus;
  const effectiveSummary = tabMeta?.summary ?? target?.summary;
  const effectivePinned = tabMeta ? tabMeta.pinned : Boolean(target?.pinned);
  const effectiveActive = tabMeta ? tabMeta.active : Boolean(target?.active);
  const effectiveIndex = tabMeta?.index ?? target?.index;

  const urlParts = useMemo(() => formatUrlParts(effectiveUrl), [effectiveUrl]);
  const selectedModel = useMemo(
    () => models.find((m) => m.id === selectedModelId) ?? null,
    [models, selectedModelId]
  );

  const handleLoadBody = async () => {
    if (!target) return;
    setBodyLoading(true);
    setBodyError(null);
    try {
      const full = await ctx.client.getTab(target.batchId, target.windowId, target.tabId, {
        includeText: true,
      });
      setTabMeta(full);
      setBodyText(full.text ?? '');
      setBodyTruncated(full.truncated);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      setBodyError(`${title}（${detail}）`);
      ctx.toast.error(title, detail);
    } finally {
      setBodyLoading(false);
    }
  };

  const handleLoadExcerpt = async () => {
    if (!target) return;
    setExcerptLoading(true);
    setExcerptError(null);
    try {
      const res = await ctx.client.getTabExcerpt(target.batchId, target.windowId, target.tabId);
      setExcerpt(res);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      setExcerptError(`${title}（${detail}）`);
      ctx.toast.error(title, detail);
    } finally {
      setExcerptLoading(false);
    }
  };

  const handleCreateSummaryJob = async () => {
    if (!target || !selectedModelId) return;
    setCreatingJob(true);
    try {
      const job = await ctx.client.createSummaryJob({
        batchId: target.batchId,
        windowId: target.windowId,
        tabId: target.tabId,
        modelId: selectedModelId,
      });
      setCreatedJob(job);
      ctx.toast.success(
        '已创建 AI 摘要任务',
        `模型 ${job.modelId} · 任务 ${shortId(job.id)} 已入队`
      );
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setCreatingJob(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!target) return;
    setRestoring(true);
    try {
      const cmd = await ctx.client.createCommand({
        profileId: target.profileId,
        type: 'restore',
        payload: {
          batchId: target.batchId,
          windowId: target.windowId,
          tabId: target.tabId,
        },
      });
      setRestoredCommandId(cmd.id);
      setRestoreConfirmOpen(false);
      ctx.toast.success(
        '已派发标签恢复命令',
        `目标配置：${target.browser} · ${target.profileName}（命令 ${shortId(cmd.id)}）`
      );
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setRestoring(false);
    }
  };

  const maxSummaryChars = ctx.capabilities?.summaries.maxInputChars ?? 16000;
  const maxTabChars = ctx.capabilities?.archive.maxTextCharsPerTab ?? 120000;

  return (
    <>
      <Drawer
        open={Boolean(target)}
        onClose={onClose}
        title={effectiveTitle}
        subtitle={urlParts.display}
        headerActions={
          target ? (
            <>
              <CopyButton value={effectiveUrl} label="复制链接" />
              <a
                href={effectiveUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-ghost btn-icon"
                title="在当前浏览器新标签打开链接"
                aria-label="在新标签打开链接"
              >
                <ExternalLink size={15} />
              </a>
            </>
          ) : null
        }
      >
        {target ? (
          <>
            {/* Metadata & Origin Profile Card */}
            <section className="card card-padded stack-sm">
              <div className="row-between" style={{ flexWrap: 'wrap' }}>
                <div className="row-wrap">
                  <BrowserBadge browser={target.browser} />
                  <strong style={{ fontSize: 13.5 }}>{target.profileName}</strong>
                  <span className="mono-pill" title={`批次 ID: ${target.batchId}`}>
                    批次 {shortId(target.batchId)}
                  </span>
                  <span className="mono-pill">
                    W{target.windowId} · T{target.tabId}
                    {effectiveIndex !== undefined ? ` · #${effectiveIndex + 1}` : ''}
                  </span>
                </div>
                {metaLoading ? (
                  <span className="row text-xs text-muted">
                    <Loader2 size={12} className="spin" />
                    同步元数据…
                  </span>
                ) : null}
              </div>

              <div className="row-wrap text-xs text-secondary">
                <span title={formatUtcDateTime(target.createdAt)}>
                  归档于 {formatLocalDateTime(target.createdAt)}（{formatRelativeTime(target.createdAt)}）
                </span>
                <span>·</span>
                <span className="mono">{formatUtcDateTime(target.createdAt)}</span>
              </div>

              <div className="row-wrap">
                {effectivePinned ? (
                  <span className="badge badge-brass">
                    <Pin size={11} />
                    <span>已固定</span>
                  </span>
                ) : null}
                {effectiveActive ? <span className="badge badge-mint">窗口活动标签</span> : null}
                {effectiveContentStatus ? (
                  <span className={`badge ${CONTENT_STATUS_META[effectiveContentStatus].className}`}>
                    {CONTENT_STATUS_META[effectiveContentStatus].label}
                  </span>
                ) : (
                  <span className={`badge ${effectiveHasText ? 'badge-mint' : 'badge-neutral'}`}>
                    {effectiveHasText ? '已保存正文' : '无保存正文'}
                  </span>
                )}
                {effectiveTruncated ? (
                  <span className="badge badge-signal">正文已截断</span>
                ) : null}
              </div>

              {metaError ? (
                <div className="callout callout-danger text-xs">
                  <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>获取标签最新元数据时出错：{metaError}</span>
                </div>
              ) : null}

              <hr className="divider" />

              <div className="row-between" style={{ flexWrap: 'wrap' }}>
                <div className="text-xs text-muted">
                  恢复命令仅作用于原配置（{target.browser} · {target.profileName}），按已存 ID 派发。
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setRestoreConfirmOpen(true)}
                >
                  <RotateCcw size={14} />
                  <span>恢复此标签至原 Profile</span>
                </button>
              </div>

              {restoredCommandId ? (
                <div className="callout callout-mint">
                  <TerminalSquare size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
                    <div>
                      <strong>恢复命令已入队</strong>（<span className="mono">{shortId(restoredCommandId)}</span>）。
                      请在命令中心观察执行状态。
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={() => {
                        onClose();
                        ctx.navigate('commands');
                      }}
                    >
                      <span>前往命令中心</span>
                      <ArrowUpRight size={12} />
                    </button>
                  </div>
                </div>
              ) : null}
            </section>

            {/* Local Extractive Excerpt */}
            <section className="card card-padded stack-sm">
              <div className="row-between" style={{ flexWrap: 'wrap' }}>
                <div className="stack-xs" style={{ gap: 3 }}>
                  <div className="row-wrap">
                    <h3 className="card-title" style={{ fontSize: 14 }}>
                      本机原句摘录
                    </h3>
                    <span className="badge badge-mint">
                      <Scissors size={11} />
                      <span>本机原句摘录 · 不联网 / 不调用 AI 模型</span>
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    直接从本机 SQLite 已存正文抽取关键原句，零外部请求、零模型费用。
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleLoadExcerpt()}
                  disabled={excerptLoading || !effectiveHasText}
                >
                  {excerptLoading ? (
                    <Loader2 size={13} className="spin" />
                  ) : (
                    <Scissors size={13} />
                  )}
                  <span>{excerpt ? '重新生成本机摘录' : '生成本机摘录'}</span>
                </button>
              </div>

              {!effectiveHasText ? (
                <div className="text-xs text-muted">
                  该标签未保存正文内容，无法抽取本机原句摘录。
                </div>
              ) : null}

              {excerptError ? (
                <div className="callout callout-danger text-xs">
                  <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{excerptError}</span>
                </div>
              ) : null}

              {excerpt ? (
                <div
                  style={{
                    background: 'var(--bg-paper)',
                    border: '1px solid var(--line-subtle)',
                    borderLeft: '3px solid var(--accent-leaf)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '12px 14px',
                  }}
                >
                  {excerpt.hasText && excerpt.text ? (
                    <div className="stack-xs">
                      <p style={{ fontSize: 13.5, lineHeight: 1.7, color: 'var(--ink-primary)' }}>
                        {excerpt.text}
                      </p>
                      <div className="row-between text-xs text-muted">
                        <span>
                          类型：<span className="mono">{excerpt.kind}</span>
                          {excerpt.truncated ? ' · 源正文存在截断' : ''}
                        </span>
                        <CopyButton value={excerpt.text} label="复制摘录" />
                      </div>
                    </div>
                  ) : (
                    <span className="text-xs text-muted">该标签正文为空，未提取到可用句段。</span>
                  )}
                </div>
              ) : null}
            </section>

            {/* AI Summary + Inline Enqueue */}
            <section className="card card-padded stack-sm">
              <div className="row-between" style={{ flexWrap: 'wrap' }}>
                <div className="stack-xs" style={{ gap: 2 }}>
                  <h3 className="card-title" style={{ fontSize: 14 }}>
                    AI 摘要
                  </h3>
                  <p className="text-xs text-muted">
                    仅在手动派发时调用已配置模型（上限 {formatNumber(maxSummaryChars)} 字符，不自动付费重试）。
                  </p>
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${summaryOpen ? 'btn-secondary' : 'btn-signal'}`}
                  onClick={() => setSummaryOpen((prev) => !prev)}
                >
                  <Sparkles size={13} />
                  <span>{summaryOpen ? '收起任务面板' : '创建 AI 摘要任务'}</span>
                </button>
              </div>

              {effectiveSummary ? (
                <div
                  style={{
                    background: 'var(--bg-elevated)',
                    border: '1px solid rgba(35, 83, 71, 0.22)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '12px 14px',
                  }}
                  className="stack-xs"
                >
                  <div className="row-between">
                    <span className="badge badge-mint">已生成 AI 摘要</span>
                    <CopyButton value={effectiveSummary} label="复制摘要" />
                  </div>
                  <p style={{ fontSize: 13.5, lineHeight: 1.7, color: 'var(--ink-primary)' }}>
                    {effectiveSummary}
                  </p>
                </div>
              ) : (
                <div className="text-xs text-muted">该标签尚未写入 AI 摘要结果。</div>
              )}

              {summaryOpen ? (
                <div
                  className="stack-sm"
                  style={{
                    background: 'var(--bg-paper)',
                    border: '1px solid var(--line-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '14px',
                  }}
                >
                  {!effectiveHasText ? (
                    <div className="callout callout-brass text-xs">
                      <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                      <span>
                        该标签没有已保存的正文（<span className="mono">SUMMARY_NO_TEXT</span>），无法提交 AI 摘要任务。
                      </span>
                    </div>
                  ) : modelsLoading ? (
                    <div className="row text-sm text-muted">
                      <Loader2 size={14} className="spin" />
                      <span>正在读取本机服务可用模型列表…</span>
                    </div>
                  ) : modelsError ? (
                    <div className="callout callout-danger text-xs">
                      <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                      <div className="stack-xs">
                        <span>加载模型列表失败：{modelsError}</span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs"
                          style={{ alignSelf: 'flex-start' }}
                          onClick={() => setModelsLoaded(false)}
                        >
                          重试加载模型
                        </button>
                      </div>
                    </div>
                  ) : models.length === 0 ? (
                    <div className="callout callout-brass text-xs">
                      <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                      <span>
                        本机 TabOOM 服务尚未配置任何 AI 模型。请在启动服务时通过{' '}
                        <span className="mono">--models</span> 指定本机 Ollama 或 OpenAI 兼容模型配置。
                      </span>
                    </div>
                  ) : (
                    <>
                      <div className="field">
                        <label className="field-label" htmlFor="inspector-model-select">
                          <span>选择摘要模型</span>
                          {selectedModel ? (
                            <span
                              className={`badge ${
                                selectedModel.provider === 'ollama' || selectedModel.credentialConfigured
                                  ? 'badge-mint'
                                  : 'badge-signal'
                              }`}
                            >
                              {selectedModel.provider === 'ollama'
                                ? '本机 Ollama'
                                : selectedModel.credentialConfigured
                                  ? '凭据已配置'
                                  : '缺少 API 凭据'}
                            </span>
                          ) : null}
                        </label>
                        <select
                          id="inspector-model-select"
                          className="select"
                          value={selectedModelId}
                          onChange={(e) => setSelectedModelId(e.target.value)}
                          disabled={creatingJob}
                        >
                          {models.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.id} — {m.provider} / {m.model}
                            </option>
                          ))}
                        </select>
                        {selectedModel ? (
                          <div className="field-hint mono">{selectedModel.origin}</div>
                        ) : null}
                      </div>

                      <div className="row-between" style={{ flexWrap: 'wrap' }}>
                        <span className="text-xs text-muted">
                          失败后不会自动重试，可在 AI 摘要页手动重试。
                        </span>
                        <button
                          type="button"
                          className="btn btn-signal btn-sm"
                          disabled={creatingJob || !selectedModelId}
                          onClick={() => void handleCreateSummaryJob()}
                        >
                          {creatingJob ? (
                            <Loader2 size={13} className="spin" />
                          ) : (
                            <Sparkles size={13} />
                          )}
                          <span>提交摘要任务</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : null}

              {createdJob ? (
                <div className="callout callout-mint">
                  <Sparkles size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
                    <div className="row-wrap">
                      <strong>摘要任务已创建</strong>
                      <StatusBadge status={createdJob.status} />
                      <span className="mono text-xs">{createdJob.modelId}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={() => {
                        onClose();
                        ctx.navigate('summaries');
                      }}
                    >
                      <span>前往 AI 摘要页</span>
                      <ArrowUpRight size={12} />
                    </button>
                  </div>
                </div>
              ) : null}
            </section>

            {/* On-Demand Saved Body Text */}
            <section className="card card-padded stack-sm">
              <div className="row-between" style={{ flexWrap: 'wrap' }}>
                <div className="stack-xs" style={{ gap: 2 }}>
                  <div className="row-wrap">
                    <h3 className="card-title" style={{ fontSize: 14 }}>
                      已保存正文（按需加载）
                    </h3>
                    {bodyText !== null ? (
                      <span className="mono-pill">{formatNumber(bodyText.length)} 字符</span>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted">
                    默认不随列表下发正文以节省内存与带宽；点击下方按钮从本机 SQLite 按需读取。
                  </p>
                </div>

                <div className="row">
                  {bodyText !== null && bodyText.length > 0 ? (
                    <CopyButton value={bodyText} label="复制正文" />
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handleLoadBody()}
                    disabled={bodyLoading || !effectiveHasText}
                  >
                    {bodyLoading ? (
                      <Loader2 size={13} className="spin" />
                    ) : (
                      <BookOpenText size={13} />
                    )}
                    <span>{bodyText !== null ? '重新加载正文' : '按需加载正文'}</span>
                  </button>
                </div>
              </div>

              {bodyError ? (
                <div className="callout callout-danger text-xs">
                  <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{bodyError}</span>
                </div>
              ) : null}

              {bodyTruncated && bodyText !== null ? (
                <div className="callout callout-brass text-xs">
                  <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    正文已截断：归档采集时超过单标签 {formatNumber(maxTabChars)} 字符上限，仅保留前段内容。
                  </span>
                </div>
              ) : null}

              {!effectiveHasText ? (
                <div
                  className="row text-sm text-muted"
                  style={{
                    padding: '14px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-paper)',
                    border: '1px dashed var(--line-strong)',
                  }}
                >
                  <FileText size={15} />
                  <span>
                    此归档记录未包含正文快照
                    {effectiveContentStatus
                      ? `（状态：${CONTENT_STATUS_META[effectiveContentStatus].label}）`
                      : ''}
                    。
                  </span>
                </div>
              ) : bodyText === null ? (
                <div
                  className="row-between"
                  style={{
                    padding: '14px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-paper)',
                    border: '1px dashed var(--line-strong)',
                    flexWrap: 'wrap',
                  }}
                >
                  <span className="text-sm text-secondary">
                    正文已保存在本机 SQLite 中，尚未载入浏览器内存。
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    onClick={() => void handleLoadBody()}
                    disabled={bodyLoading}
                  >
                    {bodyLoading ? <Loader2 size={12} className="spin" /> : null}
                    <span>按需加载正文</span>
                  </button>
                </div>
              ) : bodyText.trim().length === 0 ? (
                <div className="text-sm text-muted">正文内容为空。</div>
              ) : (
                <article
                  aria-label="标签已保存正文"
                  style={{
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--line-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '16px 18px',
                    maxHeight: 420,
                    overflowY: 'auto',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    fontSize: 13.5,
                    lineHeight: 1.78,
                    color: 'var(--ink-primary)',
                  }}
                >
                  {bodyText}
                </article>
              )}
            </section>
          </>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={restoreConfirmOpen}
        onClose={() => setRestoreConfirmOpen(false)}
        onConfirm={handleConfirmRestore}
        busy={restoring}
        tone="primary"
        title="恢复此标签至原 Profile"
        confirmLabel="确认派发恢复命令"
        description={
          target ? (
            <div className="stack-xs">
              <div>
                即将向原浏览器配置{' '}
                <strong>
                  {target.browser} · {target.profileName}
                </strong>{' '}
                派发恢复命令（仅通过已存 ID：<span className="mono">{shortId(target.batchId)}</span> /{' '}
                <span className="mono">
                  W{target.windowId} · T{target.tabId}
                </span>
                ）。
              </div>
              <div className="text-xs" style={{ opacity: 0.9 }}>
                说明：仅恢复网页 URL、窗口归属、标签顺序、固定（pinned）与激活（active）状态，
                <strong>不会</strong>恢复表单草稿、Cookie、登录会话或页面滚动位置。
              </div>
            </div>
          ) : null
        }
      />
    </>
  );
}
