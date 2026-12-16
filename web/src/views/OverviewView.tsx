import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  AppWindow,
  ArrowRight,
  BookOpen,
  Camera,
  FileStack,
  Globe,
  Info,
  Layers,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TerminalSquare,
  Users,
} from 'lucide-react';
import {
  BrowserBadge,
  EmptyState,
  Modal,
  PageHeader,
  PresenceBadge,
  StatCard,
  StatusBadge,
} from '../components/ui';
import type {
  Batch,
  Command,
  Profile,
  Site,
  Stats,
  SummaryJob,
} from '../types/api';
import type { ViewProps } from '../types/views';
import {
  formatLocalDateTime,
  formatNumber,
  formatRelativeTime,
  formatUtcDateTime,
  humanizeApiError,
  shortId,
} from '../utils/format';

function countBatchTabs(batch: Batch): number {
  return batch.windows.reduce((sum, w) => sum + w.tabs.length, 0);
}

export function OverviewView({ ctx }: ViewProps) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [sitesTotal, setSitesTotal] = useState(0);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [commands, setCommands] = useState<Command[]>([]);
  const [summaryJobs, setSummaryJobs] = useState<SummaryJob[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [captureTarget, setCaptureTarget] = useState<Profile | null>(null);
  const [captureReadText, setCaptureReadText] = useState(true);
  const [captureCloseTabs, setCaptureCloseTabs] = useState(false);
  const [captureBusy, setCaptureBusy] = useState(false);

  const profileId = ctx.selectedProfileId || undefined;

  const selectedProfile = useMemo(
    () => ctx.profiles.find((p) => p.id === ctx.selectedProfileId) ?? null,
    [ctx.profiles, ctx.selectedProfileId]
  );

  const profileMap = useMemo(() => {
    const map = new Map<string, Profile>();
    for (const p of ctx.profiles) {
      map.set(p.id, p);
    }
    return map;
  }, [ctx.profiles]);

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const [statsRes, sitesRes, batchesRes, commandsRes, jobsRes] = await Promise.all([
          ctx.client.getStats({ profileId }),
          ctx.client.listSites({ profileId, limit: 8 }),
          ctx.client.listBatches({ profileId, limit: 5 }),
          ctx.client.listCommands({ profileId, limit: 6 }),
          ctx.client.listSummaryJobs({ profileId, limit: 5 }),
        ]);
        setStats(statsRes);
        setSites(sitesRes.items);
        setSitesTotal(sitesRes.total);
        setBatches(batchesRes.items);
        setCommands(commandsRes);
        setSummaryJobs(jobsRes);
      } catch (err) {
        const { title, detail } = humanizeApiError(err);
        setError(`${title}（${detail}）`);
        if (isRefresh) {
          ctx.toast.error(title, detail);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [ctx.client, ctx.toast, profileId]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const handleRefresh = async () => {
    await Promise.all([loadData(true), ctx.refreshProfiles()]);
  };

  const openCaptureModal = (profile: Profile) => {
    setCaptureTarget(profile);
    setCaptureReadText(true);
    setCaptureCloseTabs(false);
  };

  const handleDispatchCapture = async () => {
    if (!captureTarget) return;
    setCaptureBusy(true);
    try {
      const cmd = await ctx.client.createCommand({
        profileId: captureTarget.id,
        type: 'capture',
        payload: {
          readText: captureReadText,
          close: captureCloseTabs,
        },
      });
      ctx.toast.success(
        '已派发归档抓取命令',
        `目标：${captureTarget.browser} · ${captureTarget.name}（命令 ${shortId(cmd.id)}）`
      );
      setCaptureTarget(null);
      void loadData(true);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setCaptureBusy(false);
    }
  };

  const counts = stats?.counts ?? {
    tabs: 0,
    pages: 0,
    sites: 0,
    batches: 0,
    windows: 0,
    profiles: ctx.profiles.length,
  };

  const maxSiteTabs = useMemo(
    () => sites.reduce((max, s) => Math.max(max, s.tabs), 1),
    [sites]
  );

  const unknownCommands = useMemo(
    () => commands.filter((cmd) => cmd.status === 'unknown'),
    [commands]
  );

  const visibleProfiles = useMemo(() => {
    if (!ctx.selectedProfileId) return ctx.profiles;
    return ctx.profiles.filter((p) => p.id === ctx.selectedProfileId);
  }, [ctx.profiles, ctx.selectedProfileId]);

  return (
    <div className="stack-lg">
      <PageHeader
        eyebrow="LOCAL ARCHIVAL CONTROLLER"
        title={selectedProfile ? `归档总览 · ${selectedProfile.name}` : '归档总览'}
        subtitle={
          selectedProfile
            ? `当前仅展示 ${selectedProfile.browser} · ${selectedProfile.name} 的本机 SQLite 归档快照、高频网站与控制脉搏。`
            : '统一检视所有已登记浏览器配置的本机归档快照、高频复现站点、命令队列与 AI 摘要状态。'
        }
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleRefresh()}
              disabled={refreshing || loading}
            >
              <RefreshCw size={14} className={refreshing ? 'spin' : undefined} />
              <span>刷新总览</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => ctx.navigate('pages')}
            >
              <BookOpen size={14} />
              <span>浏览网页库</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => ctx.navigate('profiles')}
            >
              <Users size={14} />
              <span>浏览器配置</span>
            </button>
          </>
        }
      />

      {error ? (
        <div className="callout callout-danger">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
            <div>
              <strong>无法加载总览数据</strong>：{error}
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={() => void loadData(true)}
            >
              重试
            </button>
          </div>
        </div>
      ) : null}

      {/* 6 Stat Metrics + Honest Archival Recurrence Caption */}
      <section className="stack-sm" aria-label="归档核心指标">
        {loading && !stats ? (
          <div className="stat-grid">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="stat-card">
                <div className="skeleton" style={{ height: 14, width: '55%' }} />
                <div className="skeleton" style={{ height: 30, width: '40%', marginTop: 4 }} />
                <div className="skeleton" style={{ height: 12, width: '72%' }} />
              </div>
            ))}
          </div>
        ) : (
          <div className="stat-grid">
            <StatCard
              label="出现标签数"
              value={formatNumber(counts.tabs)}
              hint="跨批次归档中的标签记录总数"
              icon={<FileStack size={16} />}
              onClick={() => ctx.navigate('pages')}
            />
            <StatCard
              label="去重网页数"
              value={formatNumber(counts.pages)}
              hint="按规范化 URL 聚合的独立网页"
              icon={<BookOpen size={16} />}
              onClick={() => ctx.navigate('pages')}
            />
            <StatCard
              label="网站数"
              value={formatNumber(counts.sites)}
              hint="归档网页覆盖的独立站点域名"
              icon={<Globe size={16} />}
              onClick={() => ctx.navigate('pages')}
            />
            <StatCard
              label="归档批次"
              value={formatNumber(counts.batches)}
              hint="已落盘到本机 SQLite 的快照批次"
              icon={<Layers size={16} />}
              onClick={() => ctx.navigate('batches')}
            />
            <StatCard
              label="窗口快照"
              value={formatNumber(counts.windows)}
              hint="归档时保留的浏览器窗口结构"
              icon={<AppWindow size={16} />}
              onClick={() => ctx.navigate('batches')}
            />
            <StatCard
              label="已登记配置"
              value={formatNumber(counts.profiles)}
              hint="已接入的 Chrome / Edge Profile"
              icon={<Users size={16} />}
              onClick={() => ctx.navigate('profiles')}
            />
          </div>
        )}

        <div
          className="row text-xs text-secondary"
          style={{
            padding: '9px 13px',
            borderRadius: 'var(--radius-sm)',
            background: 'rgba(252, 251, 248, 0.78)',
            border: '1px solid var(--line-subtle)',
          }}
        >
          <Info size={14} style={{ flexShrink: 0, color: 'var(--accent-leaf)' }} />
          <span>
            <strong>统计口径说明：</strong>以上数值及网站排行统计的是
            <strong>归档快照中的复现频次</strong>（按 UTC 日期计天、每个窗口快照内同一网页最多计 1 次），
            <strong>并非</strong>真实浏览器访问次数、点击量或页面停留时长。
          </span>
        </div>
      </section>

      {/* Top Archived Sites Ranking */}
      <section className="card" aria-label="高频归档网站排行">
        <div className="card-header">
          <div>
            <h2 className="card-title">高频归档网站排行</h2>
            <div className="card-subtitle">
              按归档复现标签数排序{sitesTotal > 0 ? `（共 ${formatNumber(sitesTotal)} 个站点，展示前 ${sites.length} 个）` : ''} · 点击站点跳转网页库筛选
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => ctx.navigate('pages', { site: '' })}
          >
            <span>查看全部网页</span>
            <ArrowRight size={13} />
          </button>
        </div>

        {loading && sites.length === 0 ? (
          <div className="card-padded stack-sm">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="skeleton" style={{ height: 42, width: '100%' }} />
            ))}
          </div>
        ) : sites.length === 0 ? (
          <EmptyState
            icon={<Globe size={22} />}
            title="暂无归档网站记录"
            description="在已接入扩展的浏览器配置中发起一次归档抓取后，这里会按归档复现统计高频站点。"
            action={
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => ctx.navigate('profiles')}
              >
                前往配置浏览器
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 44 }}>#</th>
                  <th>站点域名</th>
                  <th style={{ minWidth: 180 }}>归档复现占比</th>
                  <th>复现维度（UTC）</th>
                  <th style={{ textAlign: 'right' }}>去重页 / 出现次</th>
                  <th style={{ textAlign: 'right' }}>最近归档</th>
                </tr>
              </thead>
              <tbody>
                {sites.map((item, idx) => {
                  const pct = Math.max(6, Math.round((item.tabs / maxSiteTabs) * 100));
                  return (
                    <tr
                      key={item.site}
                      onClick={() => ctx.navigate('pages', { site: item.site })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          ctx.navigate('pages', { site: item.site });
                        }
                      }}
                      tabIndex={0}
                      role="button"
                      style={{ cursor: 'pointer' }}
                      aria-label={`按站点 ${item.site} 筛选网页库`}
                    >
                      <td className="mono text-muted" style={{ fontSize: 12 }}>
                        {String(idx + 1).padStart(2, '0')}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 7 }}>
                          <span
                            style={{
                              fontWeight: 600,
                              color: 'var(--ink-primary)',
                            }}
                          >
                            {item.site}
                          </span>
                          <ArrowRight size={12} className="text-muted" />
                        </div>
                      </td>
                      <td>
                        <div className="meter-track" aria-hidden="true">
                          <div className="meter-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </td>
                      <td className="text-xs text-secondary tabular">
                        {formatNumber(item.batches)} 批次 · {formatNumber(item.windows)} 窗口 ·{' '}
                        {formatNumber(item.days)} 天 · {formatNumber(item.profiles)} 配置
                      </td>
                      <td className="mono text-xs" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <strong>{formatNumber(item.pages)}</strong> 页 / {formatNumber(item.tabs)} 次
                      </td>
                      <td
                        className="text-xs text-muted"
                        style={{ textAlign: 'right', whiteSpace: 'nowrap' }}
                        title={formatUtcDateTime(item.latest)}
                      >
                        {formatRelativeTime(item.latest)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Browser Profiles Status Strip */}
      <section className="card" aria-label="浏览器 Profile 状态">
        <div className="card-header">
          <div>
            <h2 className="card-title">浏览器 Profile 状态条</h2>
            <div className="card-subtitle">
              实时心跳状态基于扩展约 30 秒轮询；可快速发起归档命令或按配置筛选网页库
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => ctx.navigate('profiles')}
          >
            <span>管理全部配置</span>
            <ArrowRight size={13} />
          </button>
        </div>

        {visibleProfiles.length === 0 ? (
          <EmptyState
            icon={<Users size={22} />}
            title="尚未登记浏览器 Profile"
            description="请先在「浏览器配置」页面登记 Chrome / Edge 配置并签发一次性 Profile 令牌以接入扩展。"
            action={
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => ctx.navigate('profiles')}
              >
                登记首个配置
              </button>
            }
          />
        ) : (
          <div className="card-padded grid-3">
            {visibleProfiles.map((profile) => {
              const isScoped = ctx.selectedProfileId === profile.id;
              return (
                <div
                  key={profile.id}
                  className="stack-sm"
                  style={{
                    padding: '14px 16px',
                    borderRadius: 'var(--radius-sm)',
                    background: isScoped ? 'rgba(226, 239, 232, 0.35)' : 'var(--bg-elevated)',
                    border: isScoped
                      ? '1px solid rgba(35, 83, 71, 0.36)'
                      : '1px solid var(--line-subtle)',
                  }}
                >
                  <div className="row-between">
                    <div className="row" style={{ minWidth: 0 }}>
                      <BrowserBadge browser={profile.browser} />
                      <strong className="truncate" style={{ fontSize: 14 }}>
                        {profile.name}
                      </strong>
                    </div>
                    <PresenceBadge lastSeenAt={profile.lastSeenAt} />
                  </div>

                  <div className="row-between text-xs text-muted">
                    <span className="mono-pill" title="浏览器启动目录名">
                      {profile.directory || '未配置目录'}
                    </span>
                    <span title={formatUtcDateTime(profile.lastSeenAt)}>
                      心跳：{formatRelativeTime(profile.lastSeenAt)}
                    </span>
                  </div>

                  <div className="row-wrap" style={{ marginTop: 2 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-xs"
                      onClick={() => openCaptureModal(profile)}
                    >
                      <Camera size={12} />
                      <span>发起归档</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={() =>
                        ctx.navigate('pages', { profileId: profile.id, site: '' })
                      }
                    >
                      <BookOpen size={12} />
                      <span>查看归档</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent Activity (2-column) */}
      <section className="grid-2" aria-label="近期动态">
        {/* Left: Recent Archive Batches */}
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">最近归档批次</h2>
              <div className="card-subtitle">按创建时间倒序展示最新快照</div>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => ctx.navigate('batches')}
            >
              <span>全部批次</span>
              <ArrowRight size={13} />
            </button>
          </div>

          {loading && batches.length === 0 ? (
            <div className="card-padded stack-sm">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="skeleton" style={{ height: 54, width: '100%' }} />
              ))}
            </div>
          ) : batches.length === 0 ? (
            <EmptyState
              icon={<Layers size={20} />}
              title="暂无归档批次"
              description="当前筛选范围内还没有保存的标签归档批次。"
            />
          ) : (
            <div className="card-padded stack-xs">
              {batches.map((batch) => {
                const totalTabs = countBatchTabs(batch);
                return (
                  <button
                    key={batch.id}
                    type="button"
                    onClick={() => ctx.navigate('batches')}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '11px 13px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--line-subtle)',
                      background: 'var(--bg-elevated)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                      transition: 'border-color var(--duration-fast) ease',
                    }}
                  >
                    <div className="row-between">
                      <div className="row" style={{ minWidth: 0 }}>
                        <BrowserBadge browser={batch.browser} />
                        <strong className="truncate" style={{ fontSize: 13.5 }}>
                          {batch.profileName}
                        </strong>
                      </div>
                      <span
                        className="text-xs text-muted"
                        title={formatUtcDateTime(batch.createdAt)}
                      >
                        {formatRelativeTime(batch.createdAt)}
                      </span>
                    </div>
                    <div className="row-between text-xs text-secondary">
                      <span className="tabular">
                        {batch.windows.length} 个窗口 · {formatNumber(totalTabs)} 个标签
                      </span>
                      <span className="mono text-muted">
                        {shortId(batch.id)} · {formatLocalDateTime(batch.createdAt)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Recent Commands & AI Summary Jobs Pulse */}
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">命令与 AI 摘要脉搏</h2>
              <div className="card-subtitle">近期跨进程命令回执与本机摘要任务</div>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => ctx.navigate('commands')}
              >
                <span>命令</span>
                <ArrowRight size={12} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => ctx.navigate('summaries')}
              >
                <span>摘要</span>
                <ArrowRight size={12} />
              </button>
            </div>
          </div>

          <div className="card-padded stack-md">
            {unknownCommands.length > 0 ? (
              <div className="callout callout-signal" role="alert">
                <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div className="stack-xs" style={{ flex: 1 }}>
                  <div>
                    <strong>
                      发现 {unknownCommands.length} 条结果未知（unknown）的命令，需人工核对
                    </strong>
                  </div>
                  <div className="text-xs">
                    命令已开始执行但在确认前失去回执，为避免重复关闭或重复打开窗口，系统
                    <strong>绝不自动重试</strong>。请先检查对应浏览器状态，再前往命令中心查看详情。
                  </div>
                  <div>
                    <button
                      type="button"
                      className="btn btn-signal btn-xs"
                      onClick={() => ctx.navigate('commands')}
                    >
                      <span>前往命令中心核对</span>
                      <ArrowRight size={12} />
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {/* Recent Commands */}
            <div className="stack-xs">
              <div className="row-between">
                <span className="row text-xs text-muted" style={{ fontWeight: 600 }}>
                  <TerminalSquare size={13} />
                  <span>近期命令（{commands.length}）</span>
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => ctx.navigate('commands')}
                >
                  命令中心
                </button>
              </div>

              {loading && commands.length === 0 ? (
                <div className="skeleton" style={{ height: 48, width: '100%' }} />
              ) : commands.length === 0 ? (
                <div className="text-xs text-muted" style={{ padding: '6px 2px' }}>
                  暂无近期命令记录。
                </div>
              ) : (
                <div className="stack-xs">
                  {commands.map((cmd) => {
                    const prof = profileMap.get(cmd.profileId);
                    const isUnknown = cmd.status === 'unknown';
                    return (
                      <div
                        key={cmd.id}
                        className="row-between"
                        style={{
                          padding: '8px 10px',
                          borderRadius: 'var(--radius-sm)',
                          background: isUnknown
                            ? 'var(--accent-signal-soft)'
                            : 'var(--bg-elevated)',
                          border: isUnknown
                            ? '1px solid rgba(217, 93, 57, 0.34)'
                            : '1px solid var(--line-subtle)',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div className="row-wrap" style={{ gap: 6 }}>
                          <span className="badge badge-neutral">
                            {cmd.type === 'capture' ? '归档抓取' : '恢复标签'}
                          </span>
                          <span style={{ fontSize: 12.5, fontWeight: 500 }}>
                            {prof ? `${prof.browser} · ${prof.name}` : shortId(cmd.profileId)}
                          </span>
                        </div>
                        <div className="row" style={{ gap: 8 }}>
                          <StatusBadge status={cmd.status} />
                          <span
                            className="text-xs text-muted"
                            title={formatUtcDateTime(cmd.updatedAt)}
                          >
                            {formatRelativeTime(cmd.updatedAt)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <hr className="divider" />

            {/* Recent AI Summary Jobs */}
            <div className="stack-xs">
              <div className="row-between">
                <span className="row text-xs text-muted" style={{ fontWeight: 600 }}>
                  <Sparkles size={13} />
                  <span>近期 AI 摘要任务（{summaryJobs.length}）</span>
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => ctx.navigate('summaries')}
                >
                  AI 摘要页
                </button>
              </div>

              {loading && summaryJobs.length === 0 ? (
                <div className="skeleton" style={{ height: 48, width: '100%' }} />
              ) : summaryJobs.length === 0 ? (
                <div className="text-xs text-muted" style={{ padding: '6px 2px' }}>
                  暂无 AI 摘要任务记录。可在任意归档标签详情抽屉中手动创建。
                </div>
              ) : (
                <div className="stack-xs">
                  {summaryJobs.map((job) => (
                    <div
                      key={job.id}
                      className="row-between"
                      style={{
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--line-subtle)',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <span className="mono-pill">{job.modelId}</span>
                        <span className="mono text-xs text-secondary">
                          {shortId(job.batchId)} · W{job.windowId}/T{job.tabId}
                        </span>
                      </div>
                      <div className="row" style={{ gap: 8 }}>
                        <StatusBadge status={job.status} />
                        <span
                          className="text-xs text-muted"
                          title={formatUtcDateTime(job.updatedAt)}
                        >
                          {formatRelativeTime(job.updatedAt)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Quick Capture Command Modal */}
      <Modal
        open={Boolean(captureTarget)}
        onClose={captureBusy ? () => undefined : () => setCaptureTarget(null)}
        title="发起归档抓取命令"
        subtitle={
          captureTarget
            ? `目标配置：${captureTarget.browser} · ${captureTarget.name}（${captureTarget.directory || '未设置目录'}）`
            : undefined
        }
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setCaptureTarget(null)}
              disabled={captureBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleDispatchCapture()}
              disabled={captureBusy}
            >
              {captureBusy ? <Loader2 size={14} className="spin" /> : <Camera size={14} />}
              <span>派发归档命令</span>
            </button>
          </>
        }
      >
        {captureTarget ? (
          <div className="stack-md">
            <div className="callout callout-info text-xs">
              <Info size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                归档命令会进入队列，由该 Profile 内已安装的 TabOOM 扩展在轮询时领取执行。若该浏览器未打开，请前往「浏览器配置」先尝试唤起。
              </span>
            </div>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={captureReadText}
                onChange={(e) => setCaptureReadText(e.target.checked)}
                disabled={captureBusy}
              />
              <div>
                <strong>读取并保存页面正文（readText）</strong>
                <div className="field-hint">
                  将页面可读正文保存在本机 SQLite 中，支持中英文全文检索、本机原句摘录及按需 AI 摘要。
                </div>
              </div>
            </label>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={captureCloseTabs}
                onChange={(e) => setCaptureCloseTabs(e.target.checked)}
                disabled={captureBusy}
              />
              <div>
                <strong>归档成功后关闭对应标签页（close）</strong>
                <div className="field-hint">
                  仅在归档成功落盘后关闭已归档标签以释放内存；未提交表单内容不会被浏览器恢复。
                </div>
              </div>
            </label>

            {captureCloseTabs ? (
              <div className="callout callout-signal text-xs">
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  注意：启用关闭标签后，扩展会在写入本机归档后关闭对应标签页。请确保浏览器中没有未保存的编辑草稿。
                </span>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
