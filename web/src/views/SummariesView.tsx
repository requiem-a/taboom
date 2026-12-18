import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BookOpenText,
  Clock,
  Cpu,
  FileText,
  Info,
  Link2,
  RefreshCw,
  RotateCw,
  Scissors,
  Server,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { makeIdempotencyKey } from '../api/idempotency';
import {
  BrowserIcon,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  StatusBadge,
} from '../components/ui';
import type { Model, Profile, SummaryJob } from '../types/api';
import type { ViewProps } from '../types/views';
import {
  formatLocalDateTime,
  formatNumber,
  formatRelativeTime,
  humanizeApiError,
  shortId,
} from '../utils/format';

type JobFilter = 'all' | 'active' | 'succeeded' | 'failed' | 'cancelled';

function matchesJobFilter(job: SummaryJob, filter: JobFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'active':
      return job.status === 'queued' || job.status === 'running';
    case 'succeeded':
      return job.status === 'succeeded';
    case 'failed':
      return job.status === 'failed';
    case 'cancelled':
      return job.status === 'cancelled';
  }
}

function isTerminalJob(job: SummaryJob): boolean {
  return job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled';
}

export function SummariesView({ ctx }: ViewProps) {
  const [models, setModels] = useState<Model[]>([]);
  const [jobs, setJobs] = useState<SummaryJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{ title: string; detail: string } | null>(null);

  const [filter, setFilter] = useState<JobFilter>('all');
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [highlightedJobId, setHighlightedJobId] = useState<string | null>(null);

  const [cancelTarget, setCancelTarget] = useState<SummaryJob | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);

  const [retryTarget, setRetryTarget] = useState<SummaryJob | null>(null);
  const [retryBusy, setRetryBusy] = useState(false);

  const mountedRef = useRef(true);
  const jobRefs = useRef<Map<string, HTMLElement>>(new Map());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const profileMap = useMemo(() => {
    const map = new Map<string, Profile>();
    for (const p of ctx.profiles) map.set(p.id, p);
    return map;
  }, [ctx.profiles]);

  const fetchAll = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setRefreshing(true);
      try {
        const [modelList, jobList] = await Promise.all([
          ctx.client.listModels(),
          ctx.client.listSummaryJobs({
            profileId: ctx.selectedProfileId || undefined,
            limit: 100,
          }),
        ]);
        if (!mountedRef.current) return;
        setModels(modelList);
        setJobs(jobList);
        setLoadError(null);
      } catch (err) {
        if (!mountedRef.current) return;
        const parsed = humanizeApiError(err);
        setLoadError(parsed);
        if (!opts?.silent) ctx.toast.error(parsed.title, parsed.detail);
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [ctx.client, ctx.selectedProfileId, ctx.toast]
  );

  useEffect(() => {
    setLoading(true);
    void fetchAll({ silent: true });
  }, [fetchAll, ctx.refreshDataEpoch]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void fetchAll({ silent: true });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, fetchAll]);

  const counts = useMemo(() => {
    let active = 0;
    let succeeded = 0;
    let failed = 0;
    let cancelled = 0;
    for (const j of jobs) {
      if (j.status === 'queued' || j.status === 'running') active += 1;
      else if (j.status === 'succeeded') succeeded += 1;
      else if (j.status === 'failed') failed += 1;
      else if (j.status === 'cancelled') cancelled += 1;
    }
    return { all: jobs.length, active, succeeded, failed, cancelled };
  }, [jobs]);

  const visibleJobs = useMemo(
    () => jobs.filter((job) => matchesJobFilter(job, filter)),
    [jobs, filter]
  );

  const handleJumpToJob = (targetId: string) => {
    if (!jobs.some((j) => j.id === targetId)) {
      ctx.toast.info('未在当前列表中找到原任务', targetId);
      return;
    }
    if (filter !== 'all') setFilter('all');
    setHighlightedJobId(targetId);
    window.setTimeout(() => {
      jobRefs.current.get(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
    window.setTimeout(() => {
      setHighlightedJobId((curr) => (curr === targetId ? null : curr));
    }, 2600);
  };

  const handleInspectJobTab = async (job: SummaryJob) => {
    const prof = profileMap.get(job.profileId);
    try {
      const tab = await ctx.client.getTab(job.batchId, job.windowId, job.tabId);
      ctx.inspectTab({
        batchId: job.batchId,
        windowId: job.windowId,
        tabId: job.tabId,
        profileId: job.profileId,
        profileName: prof?.name ?? shortId(job.profileId),
        browser: prof?.browser ?? 'Chrome',
        url: tab.url,
        title: tab.title || tab.url,
        createdAt: job.createdAt,
        index: tab.index,
        pinned: tab.pinned,
        active: tab.active,
        hasText: tab.hasText,
        truncated: tab.truncated,
        contentStatus: tab.contentStatus,
        summary: tab.summary ?? job.summary ?? undefined,
      });
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    }
  };

  const handleCancelConfirm = async () => {
    if (!cancelTarget) return;
    setCancelBusy(true);
    try {
      const updated = await ctx.client.cancelSummaryJob(cancelTarget.id);
      setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
      ctx.toast.success('摘要任务已取消', `任务 ${shortId(updated.id)} 已更新为 cancelled。`);
      setCancelTarget(null);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
      void fetchAll({ silent: true });
    } finally {
      setCancelBusy(false);
    }
  };

  const handleRetryConfirm = async () => {
    if (!retryTarget) return;
    setRetryBusy(true);
    try {
      const created = await ctx.client.retrySummaryJob(
        retryTarget.id,
        makeIdempotencyKey('retry')
      );
      setJobs((prev) => [created, ...prev.filter((j) => j.id !== created.id)]);
      ctx.toast.success(
        '已创建显式重试任务',
        `新任务 ${shortId(created.id)} 已入队（重试自 ${shortId(retryTarget.id)}）。`
      );
      setRetryTarget(null);
      if (filter !== 'all' && filter !== 'active') setFilter('all');
      setHighlightedJobId(created.id);
      window.setTimeout(() => {
        setHighlightedJobId((curr) => (curr === created.id ? null : curr));
      }, 2400);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setRetryBusy(false);
    }
  };

  const maxInputChars = ctx.capabilities?.summaries.maxInputChars ?? 16000;
  const concurrency = ctx.capabilities?.summaries.concurrency ?? 1;

  const filterTabs: Array<{ id: JobFilter; label: string; count: number }> = [
    { id: 'all', label: '全部', count: counts.all },
    { id: 'active', label: '排队 / 运行中', count: counts.active },
    { id: 'succeeded', label: '已完成', count: counts.succeeded },
    { id: 'failed', label: '失败', count: counts.failed },
    { id: 'cancelled', label: '已取消', count: counts.cancelled },
  ];

  return (
    <div className="stack-lg">
      {/* Header */}
      <div className="view-header">
        <div>
          <h1 className="view-title">AI 摘要</h1>
          <p className="view-subtitle">
            管理服务端安全模型投影与持久化 SQLite 摘要任务队列（并发上限：{concurrency}）
          </p>
        </div>

        <div className="row-wrap">
          <button
            type="button"
            role="switch"
            aria-checked={autoRefresh}
            className={`btn btn-sm ${autoRefresh ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setAutoRefresh((v) => !v)}
          >
            <span
              className={`status-dot ${autoRefresh ? 'status-dot-online' : 'status-dot-offline'}`}
            />
            <span>自动刷新 5s：{autoRefresh ? '开' : '关'}</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void fetchAll()}
            disabled={refreshing}
          >
            <RefreshCw size={13} className={refreshing ? 'spin' : undefined} />
            <span>手动刷新</span>
          </button>
        </div>
      </div>

      {loadError ? (
        <div className="callout callout-danger" role="alert">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
            <div>
              <strong>{loadError.title}</strong>
              <div className="text-xs">{loadError.detail}</div>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={() => void fetchAll()}
            >
              重试
            </button>
          </div>
        </div>
      ) : null}

      {/* Configured Models Safe Projection */}
      <section className="card">
        <div className="card-header">
          <div className="row" style={{ gap: 8 }}>
            <Cpu size={16} style={{ color: 'var(--accent-primary)' }} />
            <h2 className="card-title">已配置模型</h2>
            <span className="badge badge-neutral">{models.length}</span>
          </div>
          <span className="text-xs text-muted">仅安全元数据投影 · 绝不暴露 API 密钥</span>
        </div>

        <div className="card-padded">
          {loading ? (
            <div className="grid-2">
              <div className="skeleton" style={{ height: 96 }} />
              <div className="skeleton" style={{ height: 96 }} />
            </div>
          ) : models.length === 0 ? (
            <EmptyState
              icon={<Server size={22} />}
              title="尚未配置 AI 摘要模型"
              description="参考 server/models.example.json 并在启动后端时传入 --models 参数即可启用按需 AI 摘要。未配置模型时，右侧「网页详情」中的本机原句摘录依然完全离线可用。"
            />
          ) : (
            <div className="grid-3">
              {models.map((m) => (
                <article
                  key={m.id}
                  className="page-row-card"
                  style={{ padding: '13px 15px' }}
                >
                  <div className="stack-sm">
                    <div className="row-between">
                      <div className="row" style={{ gap: 6, minWidth: 0 }}>
                        <strong className="mono truncate" style={{ fontSize: 13 }}>
                          {m.id}
                        </strong>
                        <span
                          className={`badge ${
                            m.provider === 'ollama' ? 'badge-emerald' : 'badge-blue'
                          }`}
                        >
                          {m.provider}
                        </span>
                      </div>
                      <CopyButton value={m.id} label="复制" />
                    </div>
                    <div
                      className="stack-xs text-xs"
                      style={{
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-surface-subtle)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      <div className="row-between">
                        <span className="text-muted">模型名</span>
                        <code className="mono truncate" style={{ maxWidth: 165 }}>
                          {m.model}
                        </code>
                      </div>
                      <div className="row-between">
                        <span className="text-muted">服务源</span>
                        <code className="mono truncate" style={{ maxWidth: 165 }}>
                          {m.origin}
                        </code>
                      </div>
                    </div>
                    <div className="row-between">
                      {m.credentialConfigured ? (
                        <span className="badge badge-emerald">
                          <ShieldCheck size={11} />
                          <span>凭据已配置</span>
                        </span>
                      ) : (
                        <span className="badge badge-neutral">
                          <Server size={11} />
                          <span>无密钥本地模式</span>
                        </span>
                      )}
                      <span className="text-xs text-muted">指纹受保护</span>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Summary Jobs Queue */}
      <section className="card" style={{ overflow: 'hidden' }}>
        <div className="card-header">
          <div className="row" style={{ gap: 8 }}>
            <Sparkles size={16} style={{ color: 'var(--accent-primary)' }} />
            <h2 className="card-title">摘要任务队列</h2>
            <span className="badge badge-neutral tabular">{jobs.length}</span>
          </div>
          <span className="text-xs text-muted">
            每次最多发送前 {formatNumber(maxInputChars)} 字符 · 绝不自动付费重试
          </span>
        </div>

        <div style={{ padding: '12px 18px 0' }}>
          <div className="callout callout-info text-xs">
            <Info size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              模型配置指纹变更将阻止排队中的正文发往新服务；失败或取消后仅支持用户确认后的显式重试。
            </span>
          </div>
        </div>

        <div className="tabs-bar" style={{ marginTop: 6 }} role="tablist" aria-label="任务状态筛选">
          {filterTabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`tab-btn ${active ? 'active' : ''}`}
                onClick={() => setFilter(tab.id)}
              >
                <span className="row" style={{ gap: 6 }}>
                  <span>{tab.label}</span>
                  <span
                    className={`badge ${active ? 'badge-blue' : 'badge-neutral'}`}
                    style={{ padding: '0 6px', fontSize: 11 }}
                  >
                    {tab.count}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {loading ? (
          <div className="card-padded stack-sm">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton" style={{ height: 96, width: '100%' }} />
            ))}
          </div>
        ) : visibleJobs.length === 0 ? (
          <EmptyState
            icon={<Sparkles size={22} />}
            title={jobs.length === 0 ? '尚无 AI 摘要任务' : '当前筛选下无匹配任务'}
            description={
              jobs.length === 0
                ? '在「网页库」或「归档批次」中打开任意网页详情，即可按需提交 AI 摘要任务。'
                : '可切换上方状态标签页查看其他任务。'
            }
            action={
              jobs.length === 0 ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => ctx.navigate('pages')}
                >
                  <FileText size={13} />
                  <span>前往网页库</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setFilter('all')}
                >
                  查看全部任务
                </button>
              )
            }
          />
        ) : (
          <div className="card-padded stack-sm">
            {visibleJobs.map((job) => {
              const profile = profileMap.get(job.profileId);
              const canCancel = job.status === 'queued' || job.status === 'running';
              const canRetry = isTerminalJob(job);
              const isHighlighted = highlightedJobId === job.id;
              const sentPct =
                job.inputChars > 0
                  ? Math.min(100, Math.round((job.sentChars / job.inputChars) * 100))
                  : 0;

              return (
                <article
                  key={job.id}
                  ref={(el) => {
                    if (el) jobRefs.current.set(job.id, el);
                    else jobRefs.current.delete(job.id);
                  }}
                  className={`page-row-card ${isHighlighted ? 'selected' : ''}`}
                  style={{ padding: '14px 16px' }}
                >
                  <div className="stack-sm">
                    <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <div className="row-wrap" style={{ gap: 7 }}>
                        <StatusBadge status={job.status} showCode />
                        <span className="badge badge-blue">
                          <Sparkles size={11} />
                          <span className="mono">{job.modelId}</span>
                        </span>
                        {profile ? (
                          <span className="row" style={{ gap: 5 }}>
                            <BrowserIcon browser={profile.browser} size={14} />
                            <strong style={{ fontSize: 12.5 }}>
                              {profile.browser} - {profile.name}
                            </strong>
                          </span>
                        ) : (
                          <span className="mono-pill">{shortId(job.profileId)}</span>
                        )}
                        {job.retryOf ? (
                          <button
                            type="button"
                            className="badge badge-neutral"
                            onClick={() => handleJumpToJob(job.retryOf!)}
                          >
                            <Link2 size={10} />
                            <span className="mono">重试自 {shortId(job.retryOf)}</span>
                          </button>
                        ) : null}
                      </div>

                      <div className="row" style={{ gap: 8 }}>
                        <span
                          className="text-xs text-muted row"
                          style={{ gap: 4 }}
                          title={formatLocalDateTime(job.createdAt)}
                        >
                          <Clock size={12} />
                          <span>{formatRelativeTime(job.createdAt)}</span>
                        </span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs"
                          onClick={() => void handleInspectJobTab(job)}
                        >
                          <BookOpenText size={11} />
                          <span>网页详情</span>
                        </button>
                      </div>
                    </div>

                    {/* Reference & Char Meter */}
                    <div
                      className="grid-2"
                      style={{
                        padding: '9px 12px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-surface-subtle)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      <div className="stack-xs" style={{ gap: 4 }}>
                        <span className="text-xs text-muted">目标归档引用</span>
                        <div className="row-wrap" style={{ gap: 5 }}>
                          <span className="mono-pill">{shortId(job.batchId)}</span>
                          <span className="mono-pill">W{job.windowId}</span>
                          <span className="mono-pill">T{job.tabId}</span>
                        </div>
                      </div>

                      <div className="stack-xs" style={{ gap: 5 }}>
                        <div className="row-between text-xs">
                          <span className="text-muted">发送正文字符（sent / input）</span>
                          <div className="row" style={{ gap: 5 }}>
                            <span className="mono">
                              {formatNumber(job.sentChars)} / {formatNumber(job.inputChars)}
                            </span>
                            {job.truncated ? (
                              <span className="badge badge-amber">
                                <Scissors size={10} />
                                <span>已截断</span>
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <div className="progress-track">
                          <div
                            className="progress-fill"
                            style={{
                              width: `${sentPct}%`,
                              background: job.truncated
                                ? 'linear-gradient(90deg, #F59E0B, #D97706)'
                                : undefined,
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    {job.summary ? (
                      <div
                        className="stack-xs"
                        style={{
                          padding: '11px 14px',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--blue-50)',
                          border: '1px solid var(--blue-200)',
                        }}
                      >
                        <div className="row-between">
                          <span
                            className="text-xs"
                            style={{ fontWeight: 700, color: 'var(--blue-700)' }}
                          >
                            已生成 AI 摘要
                          </span>
                          <CopyButton value={job.summary} label="复制摘要" />
                        </div>
                        <p style={{ fontSize: 13, lineHeight: 1.65 }}>{job.summary}</p>
                      </div>
                    ) : null}

                    {job.error ? (
                      <div className="callout callout-danger" role="alert">
                        <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                        <div>{job.error}</div>
                      </div>
                    ) : null}

                    <div
                      className="row-between"
                      style={{
                        paddingTop: 8,
                        borderTop: '1px solid var(--border-subtle)',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div className="row-wrap text-xs text-muted" style={{ gap: 10 }}>
                        <span>创建：{formatLocalDateTime(job.createdAt)}</span>
                        {job.finishedAt ? (
                          <span>结束：{formatLocalDateTime(job.finishedAt)}</span>
                        ) : null}
                      </div>
                      <div className="row" style={{ gap: 6 }}>
                        {canCancel ? (
                          <button
                            type="button"
                            className="btn btn-danger-soft btn-xs"
                            onClick={() => setCancelTarget(job)}
                          >
                            <Ban size={12} />
                            <span>取消任务</span>
                          </button>
                        ) : null}
                        {canRetry ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-xs"
                            onClick={() => setRetryTarget(job)}
                          >
                            <RotateCw size={12} />
                            <span>显式重试</span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancelConfirm}
        busy={cancelBusy}
        tone="danger"
        title="确认取消该 AI 摘要任务？"
        confirmLabel="确认取消任务"
        description={
          cancelTarget ? (
            <div>
              即将取消任务 <code className="mono">{shortId(cancelTarget.id)}</code>（模型{' '}
              <code className="mono">{cancelTarget.modelId}</code>）。取消后晚到的返回结果不会覆盖已存归档。
            </div>
          ) : null
        }
      />

      <ConfirmDialog
        open={Boolean(retryTarget)}
        onClose={() => setRetryTarget(null)}
        onConfirm={handleRetryConfirm}
        busy={retryBusy}
        tone="primary"
        title="确认显式重试 AI 摘要？"
        confirmLabel="确认创建新重试任务"
        description={
          retryTarget ? (
            <div>
              将以全新的 <code className="mono">Idempotency-Key</code> 基于当前模型配置{' '}
              <code className="mono">{retryTarget.modelId}</code> 重新排队生成摘要。如使用外部按量计费模型，可能会产生新的调用费用。
            </div>
          ) : null
        }
      />
    </div>
  );
}
