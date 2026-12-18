import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Ban,
  ChevronDown,
  ChevronUp,
  Clock,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import {
  BrowserIcon,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  StatusBadge,
} from '../components/ui';
import type { CapturePayload, Command, Profile, RestorePayload } from '../types/api';
import type { ViewProps } from '../types/views';
import {
  formatLocalDateTime,
  formatRelativeTime,
  humanizeApiError,
  shortId,
} from '../utils/format';

type CommandFilter = 'all' | 'active' | 'unknown' | 'succeeded' | 'failed_cancelled';

function matchesFilter(cmd: Command, filter: CommandFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'active':
      return cmd.status === 'queued' || cmd.status === 'leased' || cmd.status === 'started';
    case 'unknown':
      return cmd.status === 'unknown';
    case 'succeeded':
      return cmd.status === 'succeeded';
    case 'failed_cancelled':
      return cmd.status === 'failed' || cmd.status === 'cancelled';
  }
}

function isCapturePayload(
  cmd: Command
): cmd is Command & { type: 'capture'; payload: CapturePayload } {
  return cmd.type === 'capture';
}

function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function CommandsView({ ctx }: ViewProps) {
  const [commands, setCommands] = useState<Command[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{ title: string; detail: string } | null>(null);

  const [filter, setFilter] = useState<CommandFilter>('all');
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const [cancelTarget, setCancelTarget] = useState<Command | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);

  const mountedRef = useRef(true);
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

  const fetchCommands = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setRefreshing(true);
      try {
        const list = await ctx.client.listCommands({
          profileId: ctx.selectedProfileId || undefined,
          limit: 100,
        });
        if (!mountedRef.current) return;
        setCommands(list);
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
    void fetchCommands({ silent: true });
  }, [fetchCommands, ctx.refreshDataEpoch]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void fetchCommands({ silent: true });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, fetchCommands]);

  const counts = useMemo(() => {
    let active = 0;
    let unknown = 0;
    let succeeded = 0;
    let failedCancelled = 0;
    for (const c of commands) {
      if (c.status === 'queued' || c.status === 'leased' || c.status === 'started') active += 1;
      else if (c.status === 'unknown') unknown += 1;
      else if (c.status === 'succeeded') succeeded += 1;
      else if (c.status === 'failed' || c.status === 'cancelled') failedCancelled += 1;
    }
    return {
      all: commands.length,
      active,
      unknown,
      succeeded,
      failed_cancelled: failedCancelled,
    };
  }, [commands]);

  const visibleCommands = useMemo(
    () => commands.filter((cmd) => matchesFilter(cmd, filter)),
    [commands, filter]
  );

  const visibleUnknownCount = useMemo(
    () => visibleCommands.filter((cmd) => cmd.status === 'unknown').length,
    [visibleCommands]
  );

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCancelConfirm = async () => {
    if (!cancelTarget) return;
    setCancelBusy(true);
    try {
      const updated = await ctx.client.cancelCommand(cancelTarget.id);
      setCommands((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      ctx.bumpDataEpoch();
      ctx.toast.success('命令已取消', `命令 ${shortId(updated.id)} 状态已更新为 cancelled。`);
      setCancelTarget(null);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
      void fetchCommands({ silent: true });
    } finally {
      setCancelBusy(false);
    }
  };

  const filterTabs: Array<{ id: CommandFilter; label: string; count: number; alert?: boolean }> = [
    { id: 'all', label: '全部', count: counts.all },
    { id: 'active', label: '排队 / 执行中', count: counts.active },
    { id: 'unknown', label: '未知结果 (unknown)', count: counts.unknown, alert: counts.unknown > 0 },
    { id: 'succeeded', label: '已完成', count: counts.succeeded },
    { id: 'failed_cancelled', label: '失败 / 已取消', count: counts.failed_cancelled },
  ];

  return (
    <div className="stack-lg">
      {/* Header */}
      <div className="view-header">
        <div>
          <h1 className="view-title">命令中心</h1>
          <p className="view-subtitle">
            追踪所有归档（capture）与恢复（restore）命令的租约与执行回执，严守原 Profile 路由与 unknown 不自动重放原则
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
            onClick={() => void fetchCommands()}
            disabled={refreshing}
          >
            <RefreshCw size={13} className={refreshing ? 'spin' : undefined} />
            <span>手动刷新</span>
          </button>
        </div>
      </div>

      {/* Mandatory Unknown Safety Alert */}
      {visibleUnknownCount > 0 ? (
        <div className="callout callout-orange" role="alert">
          <ShieldAlert size={17} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="stack-xs">
            <strong>安全警示：当前存在 {visibleUnknownCount} 条 unknown 状态命令</strong>
            <span>
              命令已开始执行但在确认前失去回执或报告部分执行不确定。系统不会自动重放该操作；请先核对原
              Profile 浏览器窗口与归档记录，确认后再决定是否手工新建命令。
            </span>
          </div>
        </div>
      ) : null}

      {/* Filter Tabs + Command Cards */}
      <section className="card" style={{ overflow: 'hidden' }}>
        <div className="tabs-bar" role="tablist" aria-label="命令状态筛选">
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
                    className={`badge ${
                      tab.alert ? 'badge-orange' : active ? 'badge-blue' : 'badge-neutral'
                    }`}
                    style={{ padding: '0 6px', fontSize: 11 }}
                  >
                    {tab.count}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {loadError ? (
          <div className="card-padded">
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
                  onClick={() => void fetchCommands()}
                >
                  重试
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {loading ? (
          <div className="card-padded stack-sm">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton" style={{ height: 84, width: '100%' }} />
            ))}
          </div>
        ) : visibleCommands.length === 0 ? (
          <EmptyState
            icon={<Terminal size={22} />}
            title={commands.length === 0 ? '尚无命令记录' : '当前筛选下无匹配命令'}
            description={
              commands.length === 0
                ? '点击右上角「立刻归档」或在「网页库 / 归档批次」中发起恢复命令后，可在此实时追踪回执。'
                : '可切换上方状态标签页查看其他状态的命令。'
            }
            action={
              commands.length === 0 ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => ctx.openCaptureModal()}
                >
                  立刻归档
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setFilter('all')}
                >
                  查看全部命令
                </button>
              )
            }
          />
        ) : (
          <div className="card-padded stack-sm">
            {visibleCommands.map((cmd) => {
              const profile = profileMap.get(cmd.profileId);
              const isExpanded = expandedIds.has(cmd.id);
              const isCancellable = cmd.status === 'queued' || cmd.status === 'leased';
              const isLocked = cmd.status === 'started' || cmd.status === 'unknown';

              return (
                <article
                  key={cmd.id}
                  className="page-row-card"
                  style={{
                    padding: '14px 16px',
                    borderColor:
                      cmd.status === 'unknown'
                        ? 'var(--orange-200)'
                        : cmd.status === 'failed'
                          ? 'var(--rose-200)'
                          : undefined,
                    background:
                      cmd.status === 'unknown' ? '#FFFBF7' : 'var(--bg-surface)',
                  }}
                >
                  <div className="stack-sm">
                    <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
                      <div className="row-wrap" style={{ gap: 8 }}>
                        <StatusBadge status={cmd.status} showCode />
                        {cmd.type === 'capture' ? (
                          <span className="badge badge-blue">
                            <Archive size={11} />
                            <span>归档 capture</span>
                          </span>
                        ) : (
                          <span className="badge badge-violet">
                            <RotateCcw size={11} />
                            <span>恢复 restore</span>
                          </span>
                        )}
                        {profile ? (
                          <span className="row" style={{ gap: 6 }}>
                            <BrowserIcon browser={profile.browser} size={15} />
                            <strong style={{ fontSize: 13 }}>
                              {profile.browser} - {profile.name}
                            </strong>
                          </span>
                        ) : (
                          <span className="mono-pill">{shortId(cmd.profileId)}</span>
                        )}
                        {cmd.uncertain ? (
                          <span className="badge badge-orange">
                            <AlertTriangle size={11} />
                            <span>uncertain · 部分执行不确定</span>
                          </span>
                        ) : null}
                      </div>

                      <div className="row-wrap" style={{ gap: 8 }}>
                        <span className="mono-pill">尝试 {cmd.attempts} 次</span>
                        <span
                          className="text-xs text-muted row"
                          style={{ gap: 4 }}
                          title={formatLocalDateTime(cmd.createdAt)}
                        >
                          <Clock size={12} />
                          <span>{formatRelativeTime(cmd.createdAt)}</span>
                        </span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() => toggleExpand(cmd.id)}
                          aria-expanded={isExpanded}
                        >
                          {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                          <span>{isExpanded ? '收起' : '详情'}</span>
                        </button>
                      </div>
                    </div>

                    {/* Payload Summary */}
                    <div
                      className="row-wrap"
                      style={{
                        gap: 7,
                        padding: '8px 11px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-surface-subtle)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: 12,
                      }}
                    >
                      {isCapturePayload(cmd) ? (
                        <>
                          <span className="text-muted">载荷：</span>
                          <span
                            className={`badge ${cmd.payload.close ? 'badge-amber' : 'badge-neutral'}`}
                          >
                            close: {cmd.payload.close ? '落盘后关闭普通标签' : '仅归档不关闭'}
                          </span>
                          <span
                            className={`badge ${cmd.payload.readText ? 'badge-emerald' : 'badge-neutral'}`}
                          >
                            readText: {cmd.payload.readText ? '提取正文' : '仅元数据'}
                          </span>
                          <span className="mono-pill">
                            {cmd.payload.windowIds && cmd.payload.windowIds.length > 0
                              ? `windowIds: [${cmd.payload.windowIds.join(', ')}]`
                              : 'windowIds: 全部窗口'}
                          </span>
                        </>
                      ) : (
                        (() => {
                          const rp = cmd.payload as RestorePayload;
                          return (
                            <>
                              <span className="text-muted">恢复目标：</span>
                              <span className="mono-pill" title={rp.batchId}>
                                batch: {shortId(rp.batchId)}
                              </span>
                              {rp.windowId !== undefined ? (
                                <span className="mono-pill">W{rp.windowId}</span>
                              ) : (
                                <span className="badge badge-neutral">整批窗口</span>
                              )}
                              {rp.tabId !== undefined ? (
                                <span className="mono-pill">T{rp.tabId}</span>
                              ) : null}
                              <span className="badge badge-emerald">仅原 Profile 恢复</span>
                            </>
                          );
                        })()
                      )}
                    </div>

                    {cmd.error ? (
                      <div
                        className={`callout ${
                          cmd.status === 'unknown' ? 'callout-orange' : 'callout-danger'
                        }`}
                      >
                        <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                        <div style={{ wordBreak: 'break-word' }}>{cmd.error}</div>
                      </div>
                    ) : null}

                    {/* Expanded Inspector */}
                    {isExpanded ? (
                      <div
                        className="stack-sm"
                        style={{
                          paddingTop: 10,
                          borderTop: '1px dashed var(--border-default)',
                        }}
                      >
                        <div className="row-wrap text-xs" style={{ gap: 12 }}>
                          <span className="row" style={{ gap: 6 }}>
                            <span className="text-muted">Command ID:</span>
                            <code className="mono">{cmd.id}</code>
                            <CopyButton value={cmd.id} label="复制" />
                          </span>
                          <span className="row" style={{ gap: 6 }}>
                            <span className="text-muted">Profile ID:</span>
                            <code className="mono">{cmd.profileId}</code>
                          </span>
                        </div>

                        <div
                          className="grid-3"
                          style={{
                            padding: '10px 12px',
                            borderRadius: 'var(--radius-sm)',
                            background: 'var(--bg-surface-subtle)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          <TimestampCell label="创建时间" ts={cmd.createdAt} />
                          <TimestampCell label="开始执行" ts={cmd.startedAt} />
                          <TimestampCell label="租约到期" ts={cmd.leaseExpiresAt} />
                          <TimestampCell label="执行截止" ts={cmd.deadline} />
                          <TimestampCell label="完成时间" ts={cmd.completedAt} />
                          <TimestampCell label="最后更新" ts={cmd.updatedAt} />
                        </div>

                        {cmd.result !== undefined ? (
                          <div className="stack-xs">
                            <div className="row-between">
                              <span className="text-xs text-muted" style={{ fontWeight: 600 }}>
                                执行结果 (result JSON)
                              </span>
                              <CopyButton value={formatJson(cmd.result)} label="复制 JSON" />
                            </div>
                            <pre className="code-block" style={{ margin: 0 }}>
                              {formatJson(cmd.result)}
                            </pre>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {/* Footer */}
                    <div
                      className="row-between"
                      style={{
                        paddingTop: 8,
                        borderTop: '1px solid var(--border-subtle)',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span className="mono text-xs text-muted">ID: {shortId(cmd.id)}</span>
                      {isCancellable ? (
                        <button
                          type="button"
                          className="btn btn-danger-soft btn-xs"
                          onClick={() => setCancelTarget(cmd)}
                        >
                          <Ban size={12} />
                          <span>取消命令</span>
                        </button>
                      ) : isLocked ? (
                        <span className="row text-xs text-muted" style={{ gap: 5 }}>
                          <Lock size={12} />
                          <span>已开始或 unknown 命令不可取消</span>
                        </span>
                      ) : null}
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
        title="确认取消该命令？"
        confirmLabel="确认取消命令"
        description={
          cancelTarget ? (
            <div>
              即将取消命令 <code className="mono">{shortId(cancelTarget.id)}</code>（状态：
              <code className="mono">{cancelTarget.status}</code>）。若扩展此时已进入{' '}
              <code className="mono">started</code>，服务端将拒绝取消以防状态不一致。
            </div>
          ) : null
        }
      />
    </div>
  );
}

function TimestampCell({ label, ts }: { label: string; ts: number | null }) {
  return (
    <div className="stack-xs" style={{ gap: 2 }}>
      <span className="text-xs text-muted">{label}</span>
      <span className="mono text-xs">
        {ts !== null ? formatLocalDateTime(ts) : '—'}
      </span>
    </div>
  );
}
