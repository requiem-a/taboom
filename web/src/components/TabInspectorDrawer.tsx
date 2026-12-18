import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpenText,
  ChevronsLeft,
  ChevronsRight,
  ExternalLink,
  FileText,
  Loader2,
  Pin,
  RotateCcw,
  Scissors,
  Sparkles,
  TerminalSquare,
  X,
} from 'lucide-react';
import type { ContentStatus, Excerpt, Model, SummaryJob, Tab } from '../types/api';
import type { TabInspectorTarget, ViewContext } from '../types/views';
import {
  formatLocalDateTime,
  formatNumber,
  formatRelativeTime,
  formatUrlParts,
  formatUtcDateTime,
  humanizeApiError,
  shortId,
} from '../utils/format';
import { BrowserBadge, ConfirmDialog, CopyButton, SiteGlyph, StatusBadge } from './ui';

const CONTENT_STATUS_META: Record<ContentStatus, { label: string; className: string }> = {
  saved: { label: '正文已存', className: 'badge-emerald' },
  skipped: { label: '已跳过读取', className: 'badge-neutral' },
  discarded: { label: '休眠未读取', className: 'badge-amber' },
  unavailable: { label: '页面不可读', className: 'badge-orange' },
};

export function RightInspectorDock({
  open,
  onToggleOpen,
  target,
  onClearTarget,
  ctx,
}: {
  open: boolean;
  onToggleOpen: () => void;
  target: TabInspectorTarget | null;
  onClearTarget: () => void;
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
          setSelectedModelId((prev) =>
            prev && list.some((m) => m.id === prev) ? prev : list[0].id
          );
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

  const effectiveTitle = tabMeta?.title || target?.title || target?.url || '未命名网页';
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
      ctx.bumpDataEpoch();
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
      ctx.bumpDataEpoch();
      ctx.toast.success(
        '已派发原 Profile 恢复命令',
        `${target.browser} · ${target.profileName}（命令 ${shortId(cmd.id)}）`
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
      <aside className="inspector-dock" aria-label="网页详情检查面板">
        {open ? (
          <div className="inspector-panel">
            <div className="inspector-header">
              <div className="row" style={{ gap: 10, minWidth: 0, flex: 1 }}>
                {target ? (
                  <SiteGlyph site={urlParts.host} size="md" />
                ) : (
                  <span
                    className="site-glyph"
                    style={{ background: 'var(--blue-50)', color: 'var(--accent-primary)' }}
                  >
                    <FileText size={16} />
                  </span>
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    className="truncate"
                    style={{
                      fontFamily: 'var(--font-display)',
                      fontSize: 14.5,
                      fontWeight: 700,
                      color: 'var(--ink-primary)',
                    }}
                    title={target ? effectiveTitle : '网页详情'}
                  >
                    {target ? effectiveTitle : '网页详情'}
                  </div>
                  <div
                    className="mono text-xs text-muted truncate"
                    title={target ? effectiveUrl : '按需检视正文、本机摘录与 AI 摘要'}
                  >
                    {target ? urlParts.display : '点击任意网页卡片即可在此展开详情'}
                  </div>
                </div>
              </div>
              <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                {target ? (
                  <>
                    <CopyButton value={effectiveUrl} label="" copiedLabel="" className="btn btn-ghost btn-icon" />
                    <a
                      href={effectiveUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-ghost btn-icon"
                      title="在新标签打开链接"
                      aria-label="在新标签打开链接"
                    >
                      <ExternalLink size={14} />
                    </a>
                  </>
                ) : null}
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={() => {
                    onToggleOpen();
                    if (!target) onClearTarget();
                  }}
                  title="收起网页详情面板"
                  aria-label="收起网页详情面板"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div className="inspector-body">
              {!target ? (
                <div className="empty-state" style={{ padding: '48px 16px' }}>
                  <div className="empty-state-icon">
                    <BookOpenText size={22} />
                  </div>
                  <div className="empty-state-title">选择一条归档网页</div>
                  <p className="empty-state-desc">
                    在「总览」「网页库」或「归档批次」中点击任意网页或出现记录，即可在此按需读取
                    SQLite 已存正文、生成零费用的本机原句摘录、派发 AI 摘要任务或恢复至原 Profile。
                  </p>
                </div>
              ) : (
                <>
                  {/* Source Metadata & Restore Card */}
                  <section className="card card-padded stack-sm">
                    <div className="row-between" style={{ flexWrap: 'wrap' }}>
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <BrowserBadge browser={target.browser} />
                        <strong style={{ fontSize: 13 }}>{target.profileName}</strong>
                        <span className="mono-pill" title={`批次 ID: ${target.batchId}`}>
                          {shortId(target.batchId)}
                        </span>
                        <span className="mono-pill">
                          W{target.windowId} · T{target.tabId}
                          {effectiveIndex !== undefined ? ` · #${effectiveIndex + 1}` : ''}
                        </span>
                      </div>
                      {metaLoading ? <Loader2 size={13} className="spin text-muted" /> : null}
                    </div>

                    <div className="row-wrap text-xs text-muted">
                      <span title={formatUtcDateTime(target.createdAt)}>
                        归档于 {formatLocalDateTime(target.createdAt)}（
                        {formatRelativeTime(target.createdAt)}）
                      </span>
                    </div>

                    <div className="row-wrap" style={{ gap: 6 }}>
                      {effectivePinned ? (
                        <span className="badge badge-amber">
                          <Pin size={10} />
                          <span>已固定</span>
                        </span>
                      ) : null}
                      {effectiveActive ? <span className="badge badge-blue">活动标签</span> : null}
                      {effectiveContentStatus ? (
                        <span className={`badge ${CONTENT_STATUS_META[effectiveContentStatus].className}`}>
                          {CONTENT_STATUS_META[effectiveContentStatus].label}
                        </span>
                      ) : (
                        <span className={`badge ${effectiveHasText ? 'badge-emerald' : 'badge-neutral'}`}>
                          {effectiveHasText ? '已保存正文' : '无保存正文'}
                        </span>
                      )}
                      {effectiveTruncated ? <span className="badge badge-orange">正文已截断</span> : null}
                    </div>

                    {metaError ? (
                      <div className="callout callout-danger text-xs">
                        <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                        <span>{metaError}</span>
                      </div>
                    ) : null}

                    <hr className="divider" />

                    <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <span className="text-xs text-muted">仅路由至原 Profile 恢复</span>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => setRestoreConfirmOpen(true)}
                      >
                        <RotateCcw size={13} />
                        <span>恢复至原 Profile</span>
                      </button>
                    </div>

                    {restoredCommandId ? (
                      <div className="callout callout-emerald">
                        <TerminalSquare size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                        <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
                          <span>
                            恢复命令已入队 <code className="mono">{shortId(restoredCommandId)}</code>
                          </span>
                          <button
                            type="button"
                            className="btn btn-secondary btn-xs"
                            onClick={() => ctx.navigate('commands')}
                          >
                            <span>命令中心</span>
                            <ArrowUpRight size={11} />
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </section>

                  {/* Local Extractive Excerpt */}
                  <section className="card card-padded stack-sm">
                    <div className="row-between" style={{ flexWrap: 'wrap' }}>
                      <div>
                        <div className="row" style={{ gap: 6 }}>
                          <h3 className="card-title" style={{ fontSize: 13.5 }}>
                            本机原句摘录
                          </h3>
                          <span className="badge badge-emerald">离线 · 零费用</span>
                        </div>
                        <p className="text-xs text-muted" style={{ marginTop: 2 }}>
                          直接从 SQLite 已存正文抽取关键原句，不联网不调模型。
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        onClick={() => void handleLoadExcerpt()}
                        disabled={excerptLoading || !effectiveHasText}
                      >
                        {excerptLoading ? <Loader2 size={12} className="spin" /> : <Scissors size={12} />}
                        <span>{excerpt ? '重新摘录' : '生成摘录'}</span>
                      </button>
                    </div>

                    {excerptError ? (
                      <div className="callout callout-danger text-xs">
                        <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                        <span>{excerptError}</span>
                      </div>
                    ) : null}

                    {excerpt ? (
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--bg-surface-subtle)',
                          border: '1px solid var(--border-subtle)',
                          borderLeft: '3px solid var(--emerald-500)',
                        }}
                        className="stack-xs"
                      >
                        {excerpt.hasText && excerpt.text ? (
                          <>
                            <p style={{ fontSize: 13, lineHeight: 1.65 }}>{excerpt.text}</p>
                            <div className="row-between text-xs text-muted">
                              <span className="mono">{excerpt.kind}</span>
                              <CopyButton value={excerpt.text} label="复制摘录" />
                            </div>
                          </>
                        ) : (
                          <span className="text-xs text-muted">正文为空，未能提取句段。</span>
                        )}
                      </div>
                    ) : null}
                  </section>

                  {/* AI Summary */}
                  <section className="card card-padded stack-sm">
                    <div className="row-between" style={{ flexWrap: 'wrap' }}>
                      <div>
                        <h3 className="card-title" style={{ fontSize: 13.5 }}>
                          AI 摘要
                        </h3>
                        <p className="text-xs text-muted" style={{ marginTop: 2 }}>
                          上限 {formatNumber(maxSummaryChars)} 字符 · 不自动付费重试
                        </p>
                      </div>
                      <button
                        type="button"
                        className={`btn btn-xs ${summaryOpen ? 'btn-secondary' : 'btn-primary'}`}
                        onClick={() => setSummaryOpen((prev) => !prev)}
                      >
                        <Sparkles size={12} />
                        <span>{summaryOpen ? '收起' : '创建摘要任务'}</span>
                      </button>
                    </div>

                    {effectiveSummary ? (
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--blue-50)',
                          border: '1px solid var(--blue-200)',
                        }}
                        className="stack-xs"
                      >
                        <div className="row-between">
                          <span className="badge badge-blue">已保存 AI 摘要</span>
                          <CopyButton value={effectiveSummary} label="复制" />
                        </div>
                        <p style={{ fontSize: 13, lineHeight: 1.65 }}>{effectiveSummary}</p>
                      </div>
                    ) : (
                      <div className="text-xs text-muted">尚未生成 AI 摘要。</div>
                    )}

                    {summaryOpen ? (
                      <div
                        className="stack-sm"
                        style={{
                          padding: 12,
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--bg-surface-subtle)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        {!effectiveHasText ? (
                          <div className="callout callout-amber text-xs">
                            <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                            <span>该标签未保存正文（SUMMARY_NO_TEXT），无法创建 AI 摘要。</span>
                          </div>
                        ) : modelsLoading ? (
                          <div className="row text-xs text-muted">
                            <Loader2 size={13} className="spin" />
                            <span>读取服务端模型列表…</span>
                          </div>
                        ) : modelsError ? (
                          <div className="callout callout-danger text-xs">
                            <span>{modelsError}</span>
                          </div>
                        ) : models.length === 0 ? (
                          <div className="callout callout-amber text-xs">
                            <span>本机服务未配置模型，请启动时传入 --models 参数。</span>
                          </div>
                        ) : (
                          <>
                            <div className="field">
                              <label className="field-label" htmlFor="inspector-model">
                                <span>选择模型</span>
                                {selectedModel ? (
                                  <span className="badge badge-neutral">
                                    {selectedModel.provider}
                                  </span>
                                ) : null}
                              </label>
                              <select
                                id="inspector-model"
                                className="select select-sm"
                                value={selectedModelId}
                                onChange={(e) => setSelectedModelId(e.target.value)}
                                disabled={creatingJob}
                              >
                                {models.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.id} · {m.model}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="row-between">
                              <span className="mono text-xs text-muted truncate">
                                {selectedModel?.origin}
                              </span>
                              <button
                                type="button"
                                className="btn btn-primary btn-xs"
                                disabled={creatingJob || !selectedModelId}
                                onClick={() => void handleCreateSummaryJob()}
                              >
                                {creatingJob ? <Loader2 size={12} className="spin" /> : <Sparkles size={12} />}
                                <span>提交任务</span>
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    ) : null}

                    {createdJob ? (
                      <div className="callout callout-emerald">
                        <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
                          <div className="row" style={{ gap: 6 }}>
                            <strong>任务已入队</strong>
                            <StatusBadge status={createdJob.status} />
                          </div>
                          <button
                            type="button"
                            className="btn btn-secondary btn-xs"
                            onClick={() => ctx.navigate('summaries')}
                          >
                            <span>AI 摘要页</span>
                            <ArrowUpRight size={11} />
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </section>

                  {/* On-demand Body Text */}
                  <section className="card card-padded stack-sm">
                    <div className="row-between" style={{ flexWrap: 'wrap' }}>
                      <div className="row" style={{ gap: 6 }}>
                        <h3 className="card-title" style={{ fontSize: 13.5 }}>
                          已保存正文
                        </h3>
                        {bodyText !== null ? (
                          <span className="mono-pill">{formatNumber(bodyText.length)} 字</span>
                        ) : null}
                      </div>
                      <div className="row" style={{ gap: 4 }}>
                        {bodyText ? <CopyButton value={bodyText} label="复制" /> : null}
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs"
                          onClick={() => void handleLoadBody()}
                          disabled={bodyLoading || !effectiveHasText}
                        >
                          {bodyLoading ? <Loader2 size={12} className="spin" /> : <BookOpenText size={12} />}
                          <span>{bodyText !== null ? '重新加载' : '按需加载正文'}</span>
                        </button>
                      </div>
                    </div>

                    {bodyError ? (
                      <div className="callout callout-danger text-xs">
                        <span>{bodyError}</span>
                      </div>
                    ) : null}

                    {bodyTruncated && bodyText !== null ? (
                      <div className="callout callout-amber text-xs">
                        <span>
                          采集时超过单标签 {formatNumber(maxTabChars)} 字上限，已保留前段正文。
                        </span>
                      </div>
                    ) : null}

                    {!effectiveHasText ? (
                      <div className="text-xs text-muted">此快照未保存网页正文。</div>
                    ) : bodyText === null ? (
                      <div
                        className="row-between text-xs text-secondary"
                        style={{
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--bg-surface-subtle)',
                          border: '1px dashed var(--border-strong)',
                        }}
                      >
                        <span>按需加载以节省控制台内存</span>
                        <button
                          type="button"
                          className="btn btn-primary btn-xs"
                          onClick={() => void handleLoadBody()}
                          disabled={bodyLoading}
                        >
                          读取正文
                        </button>
                      </div>
                    ) : (
                      <article
                        style={{
                          padding: '12px 14px',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--bg-surface-subtle)',
                          border: '1px solid var(--border-subtle)',
                          maxHeight: 340,
                          overflowY: 'auto',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          fontSize: 13,
                          lineHeight: 1.72,
                        }}
                      >
                        {bodyText || '正文为空。'}
                      </article>
                    )}
                  </section>
                </>
              )}
            </div>
          </div>
        ) : null}

        {/* Permanent Slim Right Edge Rail (Matches all 3 reference webps!) */}
        <button
          type="button"
          className={`inspector-rail ${open ? 'active' : ''}`}
          onClick={onToggleOpen}
          title={open ? '收起网页详情面板' : '展开网页详情面板'}
          aria-expanded={open}
          aria-label="切换网页详情侧栏"
        >
          {open ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
          <FileText size={16} style={{ marginTop: 4 }} />
          <span className="inspector-rail-text">网页详情</span>
          {target ? (
            <span
              className="status-dot status-dot-blue"
              style={{ marginTop: 4 }}
              title="已选中网页记录"
            />
          ) : null}
        </button>
      </aside>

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
                即将向原配置{' '}
                <strong>
                  {target.browser} · {target.profileName}
                </strong>{' '}
                派发恢复命令（批次 <code className="mono">{shortId(target.batchId)}</code> /{' '}
                <code className="mono">
                  W{target.windowId} · T{target.tabId}
                </code>
                ）。
              </div>
              <div className="text-xs">
                仅恢复网址、窗口归属、标签顺序、固定与活动状态；不恢复未提交表单、Cookie 或滚动位置。
              </div>
            </div>
          ) : null
        }
      />
    </>
  );
}
