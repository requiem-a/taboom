import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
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
  BrowserBadge,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  PageHeader,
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
    for (const p of ctx.profiles) {
      map.set(p.id, p);
    }
    return map;
  }, [ctx.profiles]);

  const fetchAll = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) {
        setRefreshing(true);
      }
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
        if (!opts?.silent) {
          ctx.toast.error(parsed.title, parsed.detail);
        }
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
  }, [fetchAll]);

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
    return {
      all: jobs.length,
      active,
      succeeded,
      failed,
      cancelled,
    };
  }, [jobs]);

  const visibleJobs = useMemo(
    () => jobs.filter((job) => matchesJobFilter(job, filter)),
    [jobs, filter]
  );

  const handleJumpToJob = (targetId: string) => {
    const exists = jobs.some((j) => j.id === targetId);
    if (!exists) {
      ctx.toast.info('未在当前列表中找到原任务', `原任务 ID: ${targetId}`);
      return;
    }
    if (filter !== 'all' && !visibleJobs.some((j) => j.id === targetId)) {
      setFilter('all');
    }
    setHighlightedJobId(targetId);
    window.setTimeout(() => {
      const el = jobRefs.current.get(targetId);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
    window.setTimeout(() => {
      setHighlightedJobId((curr) => (curr === targetId ? null : curr));
    }, 2800);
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
      const key = makeIdempotencyKey('retry');
      const created = await ctx.client.retrySummaryJob(retryTarget.id, key);
      setJobs((prev) => [created, ...prev.filter((j) => j.id !== created.id)]);
      ctx.toast.success(
        '已显式创建重试任务',
        `新任务 ${shortId(created.id)}（重试自 ${shortId(retryTarget.id)}）已进入队列。`
      );
      setRetryTarget(null);
      if (filter !== 'all' && filter !== 'active') {
        setFilter('all');
      }
      setHighlightedJobId(created.id);
      window.setTimeout(() => {
        setHighlightedJobId((curr) => (curr === created.id ? null : curr));
      }, 2600);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setRetryBusy(false);
    }
  };

  const maxInputChars = ctx.capabilities?.summaries.maxInputChars ?? 16000;
  const concurrency = ctx.capabilities?.summaries.concurrency ?? 1;

  const selectedProfile = ctx.selectedProfileId
    ? profileMap.get(ctx.selectedProfileId) ?? null
    : null;

  const filterTabs: Array<{ id: JobFilter; label: string; count: number }> = [
    { id: 'all', label: '全部', count: counts.all },
    { id: 'active', label: '排队/运行中', count: counts.active },
    { id: 'succeeded', label: '已成功', count: counts.succeeded },
    { id: 'failed', label: '失败', count: counts.failed },
    { id: 'cancelled', label: '已取消', count: counts.cancelled },
  ];

  return (
    <div className="stack-lg">
      <PageHeader
        eyebrow="Persistent AI Queue"
        title="AI 摘要队列"
        subtitle={
          selectedProfile
            ? `管理服务端模型投影与「${selectedProfile.name}」的按需 AI 摘要任务（并发上限：${concurrency}）。`
            : `管理服务端模型安全投影与持久化 AI 摘要队列（并发上限：${concurrency}）。本地抽取式摘录不消耗模型配额。`
        }
        actions={
          <>
            <button
              type="button"
              role="switch"
              aria-checked={autoRefresh}
              className={`chip ${autoRefresh ? 'active' : ''}`}
              onClick={() => setAutoRefresh((v) => !v)}
              title="开启后每 5 秒自动轮询一次模型与摘要队列"
            >
              <span
                className={`status-dot ${autoRefresh ? 'status-dot-online' : 'status-dot-offline'}`}
              />
              <span>自动刷新 5s：{autoRefresh ? '开' : '关'}</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void fetchAll()}
              disabled={refreshing}
            >
              <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
              <span>手动刷新</span>
            </button>
          </>
        }
      />

      {/* Load Error Banner */}
      {loadError ? (
        <div className="callout callout-danger" role="alert" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 10 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0 }} />
            <div>
              <strong>{loadError.title}</strong>
              <div className="text-xs">{loadError.detail}</div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-xs"
            onClick={() => void fetchAll()}
          >
            重试加载
          </button>
        </div>
      ) : null}

      {/* Section 1: Configured Models */}
      <section className="card">
        <div className="card-header" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 className="card-title row" style={{ gap: 8 }}>
              <Cpu size={16} style={{ color: 'var(--accent-leaf)' }} />
              <span>已配置模型</span>
              <span className="badge badge-neutral">{models.length}</span>
            </h2>
            <p className="card-subtitle">
              后端仅返回安全元数据投影，绝不向前端暴露 API Key 或自定义认证请求头。
            </p>
          </div>
        </div>

        <div style={{ padding: 18 }}>
          {loading ? (
            <div className="grid-2">
              {[0, 1].map((idx) => (
                <div
                  key={idx}
                  className="stack-xs"
                  style={{
                    padding: 16,
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--line-subtle)',
                  }}
                >
                  <div className="skeleton" style={{ height: 18, width: '48%' }} />
                  <div className="skeleton" style={{ height: 14, width: '75%' }} />
                  <div className="skeleton" style={{ height: 14, width: '58%' }} />
                </div>
              ))}
            </div>
          ) : models.length === 0 ? (
            <EmptyState
              icon={<Server size={24} />}
              title="尚未配置 AI 摘要模型"
              description="参考 server/models.example.json 准备模型配置文件，并在启动本机服务时传入 --models 参数即可启用按需 AI 摘要。未配置模型时，本地抽取式摘录（Extractive Excerpt）依然完全离线可用，不调用任何 AI 模型。"
              action={
                <div className="stack-xs" style={{ alignItems: 'center', maxWidth: 460 }}>
                  <div className="code-block row" style={{ gap: 10, padding: '8px 12px' }}>
                    <code>node server/index.mjs --models server/models.example.json</code>
                    <CopyButton
                      value="node server/index.mjs --models server/models.example.json"
                      label="复制"
                      copiedLabel="已复制"
                      className="btn btn-primary btn-xs"
                    />
                  </div>
                </div>
              }
            />
          ) : (
            <div className="grid-3">
              {models.map((m) => (
                <article
                  key={m.id}
                  className="card stack-sm"
                  style={{
                    padding: '15px 16px',
                    background: 'var(--bg-elevated)',
                  }}
                >
                  <div className="row-between" style={{ gap: 8, alignItems: 'flex-start' }}>
                    <div className="stack-xs" style={{ minWidth: 0, flex: 1 }}>
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <strong className="mono truncate" style={{ fontSize: 13.5 }} title={m.id}>
                          {m.id}
                        </strong>
                        <span
                          className={`badge ${
                            m.provider === 'ollama' ? 'badge-mint' : 'badge-brass'
                          }`}
                        >
                          {m.provider}
                        </span>
                      </div>
                    </div>
                    <CopyButton value={m.id} label="复制 ID" copiedLabel="已复制" />
                  </div>

                  <div
                    className="stack-xs"
                    style={{
                      padding: '9px 10px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-paper)',
                      border: '1px solid var(--line-subtle)',
                      fontSize: 12,
                    }}
                  >
                    <div className="row-between" style={{ gap: 8 }}>
                      <span className="text-muted">模型名</span>
                      <code className="mono truncate" style={{ maxWidth: 180 }} title={m.model}>
                        {m.model}
                      </code>
                    </div>
                    <div className="row-between" style={{ gap: 8 }}>
                      <span className="text-muted">服务源</span>
                      <code className="mono truncate" style={{ maxWidth: 180 }} title={m.origin}>
                        {m.origin}
                      </code>
                    </div>
                  </div>

                  <div className="row-between">
                    {m.credentialConfigured ? (
                      <span className="badge badge-mint">
                        <ShieldCheck size={12} />
                        <span>凭据已配置</span>
                      </span>
                    ) : (
                      <span className="badge badge-neutral">
                        <Server size={12} />
                        <span>无密钥本地模式</span>
                      </span>
                    )}
                    <span className="text-xs text-muted">仅安全投影</span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Section 2: Persistent AI Summary Job Queue */}
      <section className="card">
        <div className="card-header" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 className="card-title row" style={{ gap: 8 }}>
              <Sparkles size={16} style={{ color: 'var(--accent-brass)' }} />
              <span>AI 摘要任务队列</span>
              <span className="badge badge-neutral">{jobs.length}</span>
            </h2>
            <p className="card-subtitle">
              任务记录持久化在本地 SQLite 中；失败或取消后仅支持用户确认后的显式重试。
            </p>
          </div>
        </div>

        {/* Policy Note Banner */}
        <div style={{ padding: '14px 18px 0' }}>
          <div className="callout callout-brass">
            <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              每次任务最多发送正文前 {formatNumber(maxInputChars)}{' '}
              字符；服务重启或失败不会自动付费重试；模型配置指纹变动会阻止正文发往新服务。
            </div>
          </div>
        </div>

        {/* Status Filter Tabs */}
        <div
          className="tabs-bar"
          style={{ padding: '8px 14px 0' }}
          role="tablist"
          aria-label="摘要任务状态筛选"
        >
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
                    className={`badge ${active ? 'badge-mint' : 'badge-neutral'}`}
                    style={{ padding: '0 6px', fontSize: 11 }}
                  >
                    {tab.count}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Job List */}
        {loading ? (
          <div className="stack-sm" style={{ padding: 18 }}>
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="stack-xs"
                style={{
                  padding: 16,
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--line-subtle)',
                }}
              >
                <div className="skeleton" style={{ height: 18, width: '44%' }} />
                <div className="skeleton" style={{ height: 14, width: '72%' }} />
                <div className="skeleton" style={{ height: 10, width: '100%' }} />
              </div>
            ))}
          </div>
        ) : visibleJobs.length === 0 ? (
          <EmptyState
            icon={<Sparkles size={24} />}
            title={
              jobs.length === 0 ? '尚无 AI 摘要任务' : '当前状态筛选下没有匹配的摘要任务'
            }
            description={
              jobs.length === 0
                ? '可以在「页面检索」或「归档批次」的标签详情抽屉中，对已保存正文的归档页按需提交 AI 摘要任务。'
                : '可以切换上方状态标签页查看其他状态的任务记录。'
            }
            action={
              jobs.length === 0 ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => ctx.navigate('pages')}
                >
                  <FileText size={14} />
                  <span>前往页面检索</span>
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
          <div className="stack-sm" style={{ padding: 16 }}>
            {visibleJobs.map((job) => {
              const profile = profileMap.get(job.profileId);
              const canCancel = job.status === 'queued' || job.status === 'running';
              const canRetry = isTerminalJob(job);
              const isHighlighted = highlightedJobId === job.id;

              const sentPercent =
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
                  className="card stack-sm"
                  style={{
                    padding: '16px 18px',
                    borderColor: isHighlighted
                      ? 'var(--accent-leaf)'
                      : job.status === 'failed'
                      ? 'rgba(179, 58, 46, 0.28)'
                      : undefined,
                    boxShadow: isHighlighted
                      ? '0 0 0 2px rgba(35, 83, 71, 0.22), var(--shadow-sm)'
                      : undefined,
                    transition: 'border-color 220ms ease, box-shadow 220ms ease',
                  }}
                >
                  {/* Top Row: Status + Target Ref + Profile + Model + RetryOf */}
                  <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <div className="row-wrap" style={{ gap: 8 }}>
                      <StatusBadge status={job.status} showCode />

                      <span className="badge badge-brass">
                        <Sparkles size={11} />
                        <span className="mono">{job.modelId}</span>
                      </span>

                      {profile ? (
                        <span className="row" style={{ gap: 6 }}>
                          <BrowserBadge browser={profile.browser} />
                          <strong style={{ fontSize: 13 }}>{profile.name}</strong>
                        </span>
                      ) : (
                        <span className="mono-pill" title={job.profileId}>
                          Profile {shortId(job.profileId)}
                        </span>
                      )}

                      {job.retryOf ? (
                        <button
                          type="button"
                          className="badge badge-neutral"
                          onClick={() => handleJumpToJob(job.retryOf!)}
                          title={`点击定位原任务 ${job.retryOf}`}
                          style={{ cursor: 'pointer' }}
                        >
                          <Link2 size={11} />
                          <span className="mono">重试自 {shortId(job.retryOf)}</span>
                        </button>
                      ) : null}
                    </div>

                    <div className="row-wrap" style={{ gap: 8 }}>
                      <span
                        className="text-xs text-muted row"
                        style={{ gap: 4 }}
                        title={formatLocalDateTime(job.createdAt)}
                      >
                        <Clock size={12} />
                        <span>{formatRelativeTime(job.createdAt)}</span>
                      </span>
                      <span className="mono text-xs text-muted" title={job.id}>
                        {shortId(job.id)}
                      </span>
                    </div>
                  </div>

                  {/* Archive Target Reference & Character Meter */}
                  <div
                    className="grid-2"
                    style={{
                      gap: 12,
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-paper)',
                      border: '1px solid var(--line-subtle)',
                    }}
                  >
                    <div className="stack-xs">
                      <span className="text-xs text-muted">目标归档引用</span>
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <span className="mono-pill" title={job.batchId}>
                          batch: {shortId(job.batchId)}
                        </span>
                        <span className="mono-pill">W{job.windowId}</span>
                        <span className="mono-pill">T{job.tabId}</span>
                        <CopyButton
                          value={`${job.batchId}/W${job.windowId}/T${job.tabId}`}
                          label="复制引用"
                          copiedLabel="已复制"
                        />
                      </div>
                    </div>

                    <div className="stack-xs">
                      <div className="row-between" style={{ gap: 8 }}>
                        <span className="text-xs text-muted">
                          发送字符计量（sent / input）
                        </span>
                        <div className="row" style={{ gap: 6 }}>
                          <span className="mono text-xs" style={{ color: 'var(--ink-primary)' }}>
                            {formatNumber(job.sentChars)} / {formatNumber(job.inputChars)} 字符
                          </span>
                          {job.truncated ? (
                            <span
                              className="badge badge-brass"
                              title={`原正文共 ${formatNumber(job.inputChars)} 字符，已按上限截断至前 ${formatNumber(job.sentChars)} 字符发送`}
                            >
                              <Scissors size={11} />
                              <span>已截断</span>
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div
                        className="meter-track"
                        role="progressbar"
                        aria-valuenow={sentPercent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label="已发送正文字符占比"
                      >
                        <div
                          className="meter-fill"
                          style={{
                            width: `${sentPercent}%`,
                            background: job.truncated
                              ? 'linear-gradient(90deg, var(--accent-brass), #D98E2B)'
                              : undefined,
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Summary Prose Card */}
                  {job.summary ? (
                    <div
                      className="stack-xs"
                      style={{
                        padding: '13px 15px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--line-subtle)',
                        borderLeft: '3.5px solid var(--accent-leaf)',
                      }}
                    >
                      <div className="row-between" style={{ gap: 8 }}>
                        <span
                          className="text-xs"
                          style={{ fontWeight: 700, color: 'var(--accent-leaf)' }}
                        >
                          生成摘要内容
                        </span>
                        <CopyButton
                          value={job.summary}
                          label="复制摘要"
                          copiedLabel="已复制摘要"
                        />
                      </div>
                      <p
                        style={{
                          fontSize: 13.5,
                          lineHeight: 1.7,
                          color: 'var(--ink-primary)',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                        }}
                      >
                        {job.summary}
                      </p>
                    </div>
                  ) : null}

                  {/* Error Alert Box */}
                  {job.error ? (
                    <div className="callout callout-danger" role="alert">
                      <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                      <div className="stack-xs">
                        <div style={{ fontWeight: 600 }}>任务执行失败</div>
                        <div style={{ wordBreak: 'break-word' }}>{job.error}</div>
                      </div>
                    </div>
                  ) : null}

                  {/* Timestamps & Action Footer */}
                  <div
                    className="row-between"
                    style={{
                      paddingTop: 8,
                      borderTop: '1px solid var(--line-subtle)',
                      flexWrap: 'wrap',
                      gap: 10,
                    }}
                  >
                    <div className="row-wrap text-xs text-muted" style={{ gap: 12 }}>
                      <span>创建：{formatLocalDateTime(job.createdAt)}</span>
                      {job.startedAt ? (
                        <span>开始：{formatLocalDateTime(job.startedAt)}</span>
                      ) : null}
                      {job.finishedAt ? (
                        <span>结束：{formatLocalDateTime(job.finishedAt)}</span>
                      ) : null}
                    </div>

                    <div className="row-wrap" style={{ gap: 8 }}>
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
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Cancel Job ConfirmDialog */}
      <ConfirmDialog
        open={cancelTarget !== null}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancelConfirm}
        tone="danger"
        busy={cancelBusy}
        title="确认取消该 AI 摘要任务？"
        confirmLabel="确认取消任务"
        description={
          cancelTarget ? (
            <div className="stack-xs">
              <div>
                即将取消模型 <code className="mono">{cancelTarget.modelId}</code> 的摘要任务{' '}
                <code className="mono">{shortId(cancelTarget.id)}</code>（当前状态：
                <code className="mono">{cancelTarget.status}</code>）。
              </div>
              <div className="text-xs">
                注意：若模型提供方已经开始处理该请求，已消耗的输入/输出 Token 仍可能产生费用。
              </div>
            </div>
          ) : null
        }
      />

      {/* Explicit Retry ConfirmDialog */}
      <ConfirmDialog
        open={retryTarget !== null}
        onClose={() => setRetryTarget(null)}
        onConfirm={handleRetryConfirm}
        tone="signal"
        busy={retryBusy}
        title="确认显式重试该 AI 摘要任务？"
        confirmLabel="确认创建新重试任务"
        description={
          retryTarget ? (
            <div className="stack-xs">
              <div>
                将使用新 <code className="mono">Idempotency-Key</code>{' '}
                与当前服务器模型配置创建新任务，可能产生模型调用费用。
              </div>
              <div className="text-xs">
                原任务：<code className="mono">{shortId(retryTarget.id)}</code> · 模型：
                <code className="mono">{retryTarget.modelId}</code> · 目标：
                <code className="mono">
                  {shortId(retryTarget.batchId)} / W{retryTarget.windowId} / T{retryTarget.tabId}
                </code>
              </div>
            </div>
          ) : null
        }
      />
    </div>
  );
}
