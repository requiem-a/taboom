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
  TerminalSquare,
  Users,
} from 'lucide-react';
import {
  BrowserBadge,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  PageHeader,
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

function isCapturePayload(cmd: Command): cmd is Command & { type: 'capture'; payload: CapturePayload } {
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
    for (const p of ctx.profiles) {
      map.set(p.id, p);
    }
    return map;
  }, [ctx.profiles]);

  const fetchCommands = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) {
        setRefreshing(true);
      }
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
    void fetchCommands({ silent: true });
  }, [fetchCommands]);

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

  const selectedProfile = ctx.selectedProfileId
    ? profileMap.get(ctx.selectedProfileId) ?? null
    : null;

  const filterTabs: Array<{ id: CommandFilter; label: string; count: number; alert?: boolean }> = [
    { id: 'all', label: '全部', count: counts.all },
    { id: 'active', label: '排队/执行中', count: counts.active },
    { id: 'unknown', label: '未知结果 (unknown)', count: counts.unknown, alert: counts.unknown > 0 },
    { id: 'succeeded', label: '已成功', count: counts.succeeded },
    { id: 'failed_cancelled', label: '失败/已取消', count: counts.failed_cancelled },
  ];

  return (
    <div className="stack-lg">
      <PageHeader
        eyebrow="Profile-Routed Actions"
        title="命令中心"
        subtitle={
          selectedProfile
            ? `仅显示「${selectedProfile.name}」(${selectedProfile.browser}) 的捕获与恢复命令，严守原 Profile 路由与不自动重试 unknown 协议。`
            : '追踪全部已登记 Profile 的归档 (capture) 与恢复 (restore) 命令生命周期，严守原 Profile 路由与不自动重试 unknown 协议。'
        }
        actions={
          <>
            <button
              type="button"
              role="switch"
              aria-checked={autoRefresh}
              className={`chip ${autoRefresh ? 'active' : ''}`}
              onClick={() => setAutoRefresh((v) => !v)}
              title="开启后每 5 秒自动轮询一次命令列表"
            >
              <span
                className={`status-dot ${autoRefresh ? 'status-dot-online' : 'status-dot-offline'}`}
              />
              <span>自动刷新 5s：{autoRefresh ? '开' : '关'}</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void fetchCommands()}
              disabled={refreshing}
            >
              <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
              <span>手动刷新</span>
            </button>
          </>
        }
      />

      {/* Mandatory Unknown Safety Callout */}
      {visibleUnknownCount > 0 ? (
        <div
          className="callout callout-signal"
          role="alert"
          style={{
            borderWidth: 1.5,
            padding: '14px 16px',
          }}
        >
          <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="stack-xs">
            <div style={{ fontWeight: 700, fontSize: 13.5 }}>
              安全警示：当前列表包含 {visibleUnknownCount} 条 unknown 状态命令
            </div>
            <div>
              存在处于 unknown
              状态的命令（可能已部分执行或超过执行期限）。系统不会自动重放该操作；请先核对原
              Profile 浏览器窗口与归档记录，确认后再决定是否手工新建命令。
            </div>
          </div>
        </div>
      ) : null}

      {/* Filter Tabs */}
      <div className="card">
        <div className="tabs-bar" style={{ padding: '0 14px' }} role="tablist" aria-label="命令状态筛选">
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
                      tab.alert ? 'badge-unknown' : active ? 'badge-mint' : 'badge-neutral'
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

        {/* Load Error Banner */}
        {loadError ? (
          <div style={{ padding: '16px 20px' }}>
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
                onClick={() => void fetchCommands()}
              >
                重试加载
              </button>
            </div>
          </div>
        ) : null}

        {/* Loading Skeletons */}
        {loading ? (
          <div className="stack-sm" style={{ padding: 20 }}>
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
                <div className="skeleton" style={{ height: 18, width: '42%' }} />
                <div className="skeleton" style={{ height: 14, width: '68%' }} />
                <div className="skeleton" style={{ height: 12, width: '30%' }} />
              </div>
            ))}
          </div>
        ) : visibleCommands.length === 0 ? (
          <EmptyState
            icon={<TerminalSquare size={24} />}
            title={
              commands.length === 0
                ? '当前范围内尚无命令记录'
                : '当前状态筛选下没有匹配的命令'
            }
            description={
              commands.length === 0
                ? '可前往「浏览器配置」发起归档 (capture) 命令，或在「页面检索 / 归档批次」中对原 Profile 发起恢复 (restore) 命令。'
                : '可以切换上方状态标签页查看其他状态的命令记录。'
            }
            action={
              commands.length === 0 ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => ctx.navigate('profiles')}
                >
                  <Users size={14} />
                  <span>前往浏览器配置</span>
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
          <div className="stack-sm" style={{ padding: 16 }}>
            {visibleCommands.map((cmd) => {
              const profile = profileMap.get(cmd.profileId);
              const isExpanded = expandedIds.has(cmd.id);
              const isCancellable = cmd.status === 'queued' || cmd.status === 'leased';
              const isLockedNonCancellable = cmd.status === 'started' || cmd.status === 'unknown';

              const borderColor =
                cmd.status === 'unknown'
                  ? 'rgba(217, 93, 57, 0.45)'
                  : cmd.status === 'failed'
                  ? 'rgba(179, 58, 46, 0.3)'
                  : undefined;

              return (
                <article
                  key={cmd.id}
                  className="card stack-sm"
                  style={{
                    padding: '15px 18px',
                    borderColor,
                    background:
                      cmd.status === 'unknown'
                        ? 'linear-gradient(180deg, #FFF9F6 0%, var(--bg-surface) 100%)'
                        : 'var(--bg-surface)',
                  }}
                >
                  {/* Top Row: Status + Type + Target Profile + Meta */}
                  <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <div className="row-wrap" style={{ gap: 8 }}>
                      <StatusBadge status={cmd.status} showCode />

                      {cmd.type === 'capture' ? (
                        <span className="badge badge-mint">
                          <Archive size={11} />
                          <span>归档 capture</span>
                        </span>
                      ) : (
                        <span className="badge badge-brass">
                          <RotateCcw size={11} />
                          <span>恢复 restore</span>
                        </span>
                      )}

                      {profile ? (
                        <span className="row" style={{ gap: 6 }}>
                          <BrowserBadge browser={profile.browser} />
                          <strong style={{ fontSize: 13.5 }}>{profile.name}</strong>
                        </span>
                      ) : (
                        <span className="mono-pill" title={cmd.profileId}>
                          Profile {shortId(cmd.profileId)}
                        </span>
                      )}

                      {cmd.uncertain ? (
                        <span className="badge badge-signal">
                          <AlertTriangle size={11} />
                          <span>uncertain · 部分执行不确定</span>
                        </span>
                      ) : null}
                    </div>

                    <div className="row-wrap" style={{ gap: 8 }}>
                      <span className="mono-pill" title="已尝试执行次数">
                        尝试 {cmd.attempts} 次
                      </span>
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
                        <span>{isExpanded ? '收起详情' : '检查详情'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Payload Summary */}
                  <div
                    className="row-wrap"
                    style={{
                      gap: 8,
                      padding: '9px 12px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-paper)',
                      border: '1px solid var(--line-subtle)',
                      fontSize: 12.5,
                    }}
                  >
                    {isCapturePayload(cmd) ? (
                      <>
                        <span className="text-muted">载荷摘要：</span>
                        <span className={`badge ${cmd.payload.close ? 'badge-brass' : 'badge-neutral'}`}>
                          close: {cmd.payload.close ? '落盘后关闭普通标签' : '仅归档不关闭'}
                        </span>
                        <span className={`badge ${cmd.payload.readText ? 'badge-mint' : 'badge-neutral'}`}>
                          readText: {cmd.payload.readText ? '提取正文' : '仅存元数据'}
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
                            <span className="badge badge-mint">仅原 Profile 恢复</span>
                          </>
                        );
                      })()
                    )}
                  </div>

                  {/* Inline Error Callout when present */}
                  {cmd.error ? (
                    <div
                      className={`callout ${
                        cmd.status === 'unknown' ? 'callout-signal' : 'callout-danger'
                      }`}
                    >
                      {cmd.status === 'unknown' ? (
                        <ShieldAlert size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                      ) : (
                        <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                      )}
                      <div className="stack-xs">
                        <div style={{ fontWeight: 600 }}>
                          {cmd.status === 'unknown' ? '未知状态说明（禁止自动重放）' : '错误详情'}
                        </div>
                        <div style={{ wordBreak: 'break-word' }}>{cmd.error}</div>
                      </div>
                    </div>
                  ) : null}

                  {/* Expanded Inspector */}
                  {isExpanded ? (
                    <div
                      className="stack-sm"
                      style={{
                        paddingTop: 10,
                        borderTop: '1px dashed var(--line-subtle)',
                      }}
                    >
                      <div className="row-wrap" style={{ gap: 12, fontSize: 12 }}>
                        <span className="row" style={{ gap: 6 }}>
                          <span className="text-muted">Command ID:</span>
                          <code className="mono">{cmd.id}</code>
                          <CopyButton value={cmd.id} label="复制" copiedLabel="已复制" />
                        </span>
                        <span className="row" style={{ gap: 6 }}>
                          <span className="text-muted">Target Profile ID:</span>
                          <code className="mono">{cmd.profileId}</code>
                          <CopyButton value={cmd.profileId} label="复制" copiedLabel="已复制" />
                        </span>
                      </div>

                      {/* Timestamps Grid */}
                      <div
                        className="grid-3"
                        style={{
                          gap: 10,
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--bg-elevated)',
                          border: '1px solid var(--line-subtle)',
                        }}
                      >
                        <TimestampCell label="创建时间 (createdAt)" ts={cmd.createdAt} />
                        <TimestampCell label="开始执行 (startedAt)" ts={cmd.startedAt} />
                        <TimestampCell label="租约到期 (leaseExpiresAt)" ts={cmd.leaseExpiresAt} />
                        <TimestampCell label="执行截止 (deadline)" ts={cmd.deadline} />
                        <TimestampCell label="完成时间 (completedAt)" ts={cmd.completedAt} />
                        <TimestampCell label="最后更新 (updatedAt)" ts={cmd.updatedAt} />
                      </div>

                      {/* Uncertain partial action notice */}
                      {cmd.uncertain ? (
                        <div className="callout callout-signal">
                          <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                          <div>
                            <strong>uncertain: true</strong> — 扩展上报或服务检测到命令在开始执行后发生中断或超时，浏览器中可能已发生部分副作用（例如已打开部分标签或已关闭部分标签）。请手工检查原
                            Profile 状态，系统不会自动重放。
                          </div>
                        </div>
                      ) : null}

                      {/* Formatted result JSON */}
                      {cmd.result !== undefined ? (
                        <div className="stack-xs">
                          <div className="row-between">
                            <span className="text-xs text-muted" style={{ fontWeight: 600 }}>
                              执行结果 (result JSON)
                            </span>
                            <CopyButton
                              value={formatJson(cmd.result)}
                              label="复制 JSON"
                              copiedLabel="已复制"
                            />
                          </div>
                          <pre className="code-block" style={{ margin: 0 }}>
                            {formatJson(cmd.result)}
                          </pre>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Action Footer */}
                  <div
                    className="row-between"
                    style={{
                      paddingTop: 8,
                      borderTop: '1px solid var(--line-subtle)',
                      flexWrap: 'wrap',
                      gap: 8,
                    }}
                  >
                    <div className="row-wrap" style={{ gap: 10, fontSize: 12 }}>
                      <span className="mono text-muted" title={cmd.id}>
                        ID: {shortId(cmd.id)}
                      </span>
                      {cmd.completedAt ? (
                        <span className="text-muted">
                          结束于 {formatLocalDateTime(cmd.completedAt)}
                        </span>
                      ) : cmd.startedAt ? (
                        <span className="text-muted">
                          开始于 {formatLocalDateTime(cmd.startedAt)}
                        </span>
                      ) : null}
                    </div>

                    <div className="row-wrap" style={{ gap: 8 }}>
                      {isCancellable ? (
                        <button
                          type="button"
                          className="btn btn-danger-soft btn-xs"
                          onClick={() => setCancelTarget(cmd)}
                        >
                          <Ban size={12} />
                          <span>取消命令</span>
                        </button>
                      ) : isLockedNonCancellable ? (
                        <span className="row text-xs text-muted" style={{ gap: 5 }}>
                          <Lock size={12} />
                          <span>已开始或未知状态的命令不可取消</span>
                        </span>
                      ) : null}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Cancel Command ConfirmDialog */}
      <ConfirmDialog
        open={cancelTarget !== null}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancelConfirm}
        tone="danger"
        busy={cancelBusy}
        title="确认取消该命令？"
        confirmLabel="确认取消命令"
        description={
          cancelTarget ? (
            <div className="stack-xs">
              <div>
                即将取消命令 <code className="mono">{shortId(cancelTarget.id)}</code>（当前状态：
                <code className="mono">{cancelTarget.status}</code>）。
              </div>
              <div className="text-xs">
                仅处于 <code className="mono">queued</code> 或 <code className="mono">leased</code>{' '}
                状态的命令可被取消；如果扩展在此瞬间已进入 <code className="mono">started</code>{' '}
                阶段，服务端将拒绝取消请求以防止副作用不一致。
              </div>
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
      {ts !== null ? (
        <span className="mono text-xs" style={{ color: 'var(--ink-primary)' }}>
          {formatLocalDateTime(ts)}{' '}
          <span className="text-muted" style={{ fontFamily: 'var(--font-sans)' }}>
            ({formatRelativeTime(ts)})
          </span>
        </span>
      ) : (
        <span className="mono text-xs text-muted">—</span>
      )}
    </div>
  );
}
