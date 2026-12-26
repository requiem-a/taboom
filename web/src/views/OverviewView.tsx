import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  FileText,
  Globe,
  Info,
  Pin,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { BrowserIcon, EmptyState, SiteGlyph } from '../components/ui';
import type { Batch, Command, Page, Site, Stats } from '../types/api';
import type { LiveWindows } from '../api/useOpenWindows';
import { windowCounts } from '../api/windowCounts';
import { openDuplicateReview } from '../api/extensionBridge';
import type { ViewProps } from '../types/views';
import {
  formatNumber,
  formatRelativeTime,
  formatUrlParts,
  formatUtcDateTime,
  humanizeApiError,
} from '../utils/format';

export function OverviewView({ ctx, live }: ViewProps & { live: LiveWindows }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [pages, setPages] = useState<Page[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [commands, setCommands] = useState<Command[]>([]);
  const [pendingScan, setPendingScan] = useState<{ profileId: string; since: number } | null>(null);
  const [scanError, setScanError] = useState('');

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const profileId = ctx.selectedProfileId || undefined;

  useEffect(() => {
    if (pendingScan && (live.duplicateScans[pendingScan.profileId]?.scannedAt ?? 0) >= pendingScan.since) {
      setPendingScan(null);
      setScanError('');
    }
  }, [live.duplicateScans, pendingScan]);

  const selectedProfile = useMemo(
    () => ctx.profiles.find((p) => p.id === ctx.selectedProfileId) ?? null,
    [ctx.profiles, ctx.selectedProfileId]
  );

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const [statsRes, sitesRes, pagesRes, batchesRes, commandsRes] = await Promise.all([
          ctx.client.getStats({ profileId }),
          ctx.client.listSites({ profileId, limit: 6 }),
          ctx.client.listPages({ profileId, limit: 6 }),
          ctx.client.listBatches({ profileId, limit: 3 }),
          ctx.client.listCommands({ profileId, limit: 10 }),
        ]);
        setStats(statsRes);
        setSites(sitesRes.items);
        setPages(pagesRes.items);
        setBatches(batchesRes.items);
        setCommands(commandsRes);
      } catch (err) {
        const { title, detail } = humanizeApiError(err);
        setError(`${title}（${detail}）`);
        if (isRefresh) ctx.toast.error(title, detail);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [ctx.client, ctx.toast, profileId]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData, ctx.refreshDataEpoch]);

  const counts = stats?.counts ?? {
    tabs: 0,
    pages: 0,
    sites: 0,
    batches: 0,
    windows: 0,
  };

  const browserBreakdown = useMemo(() => {
    let chrome = 0;
    let edge = 0;
    for (const p of ctx.profiles) {
      if (p.browser === 'Chrome') chrome += 1;
      else if (p.browser === 'Edge') edge += 1;
    }
    const parts: string[] = [];
    if (chrome > 0) parts.push(`Chrome ×${chrome}`);
    if (edge > 0) parts.push(`Edge ×${edge}`);
    return parts.join(', ') || '尚未登记配置';
  }, [ctx.profiles]);

  const latestBatchHint = useMemo(() => {
    const latest = batches[0];
    if (!latest) return '暂无归档快照';
    return `最近：${formatRelativeTime(latest.createdAt)}`;
  }, [batches]);

  const totalBatchesBase = useMemo(
    () => Math.max(1, counts.batches || sites.reduce((max, s) => Math.max(max, s.batches), 1)),
    [counts.batches, sites]
  );

  const unknownCommands = useMemo(
    () => commands.filter((c) => c.status === 'unknown'),
    [commands]
  );

  const crossProfilePageCount = useMemo(
    () =>
      pages.filter((p) => new Set(p.occurrences.map((o) => o.profileId)).size > 1).length,
    [pages]
  );

  const openPageInspector = (page: Page) => {
    const latestOcc = page.occurrences[0];
    if (!latestOcc) return;
    ctx.inspectTab({
      batchId: latestOcc.batchId,
      windowId: latestOcc.windowId,
      tabId: latestOcc.tabId,
      profileId: latestOcc.profileId,
      profileName: latestOcc.profileName,
      browser: latestOcc.browser,
      url: page.url,
      title: page.title || page.url,
      createdAt: latestOcc.createdAt,
      index: latestOcc.index,
      pinned: latestOcc.pinned,
      active: latestOcc.active,
      hasText: latestOcc.hasText,
      summary: latestOcc.summary,
    });
  };

  return (
    <div className="stack-lg">
      {/* Header Row */}
      <div className="view-header">
        <div className="row-wrap" style={{ gap: 10 }}>
          <h1 className="view-title">总览</h1>
          {selectedProfile ? (
            <span className="scope-pill">
              <BrowserIcon browser={selectedProfile.browser} size={13} />
              <span>
                {selectedProfile.browser} · {selectedProfile.name}
              </span>
              <button
                type="button"
                onClick={() => ctx.setSelectedProfileId('')}
                aria-label="清除配置筛选"
              >
                <X size={12} />
              </button>
            </span>
          ) : null}
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              live.refresh();
              void loadData(true);
              void ctx.refreshProfiles();
            }}
            disabled={refreshing || loading}
          >
            <RefreshCw size={13} className={refreshing ? 'spin' : undefined} />
            <span>刷新</span>
          </button>
        </div>
      </div>

      {/* Error & Safety Callouts */}
      {error ? (
        <div className="callout callout-danger" role="alert">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
            <span>加载总览数据失败：{error}</span>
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

      {unknownCommands.length > 0 ? (
        <div className="callout callout-orange" role="alert">
          <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1, flexWrap: 'wrap', gap: 10 }}>
            <div>
              <strong>发现 {unknownCommands.length} 条结果未知（unknown）的命令</strong>
              <span style={{ marginLeft: 6 }}>
                系统不会自动重试，请先核对原浏览器窗口与归档记录。
              </span>
            </div>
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
      ) : null}

      <section className="card" aria-label="当前打开的窗口和标签页">
        <div className="card-header">
          <h2 className="card-title">当前打开</h2>
          <span className="text-secondary text-xs">自动更新 · 不含无痕窗口</span>
        </div>
        {live.error ? <p className="card-padded" role="alert">窗口数据读取失败，正在重试。</p>
          : !live.reports ? <p className="card-padded">正在读取窗口…</p>
          : !ctx.profiles.length ? <p className="card-padded">等待浏览器连接…</p>
          : ctx.profiles.filter(p => !profileId || p.id === profileId).map(profile => {
            const report = live.reports?.find(r => r.profileId === profile.id);
            const counts = report && windowCounts(report.windows);
            return <div className="live-profile-row" key={profile.id}>
              <div className="row"><BrowserIcon browser={profile.browser} size={21} />
                <strong>{profile.browser} · {profile.name}</strong></div>
              {report && counts ? <>
                <div className="row-wrap">
                  <strong>{formatNumber(counts.windows)} 个窗口</strong>
                  <strong>{formatNumber(counts.total)} 个标签页</strong>
                  <span className="text-secondary">{formatNumber(counts.eligible)} 个可归档</span>
                </div>
                <button className="btn btn-secondary btn-sm" onClick={() => ctx.navigate('windows', {profileId: profile.id})}>
                  查看窗口 <ArrowRight size={13} />
                </button>
                <button className="btn btn-secondary btn-sm" disabled={pendingScan?.profileId === profile.id}
                  onClick={() => {
                    const since = Date.now();
                    setPendingScan({ profileId: profile.id, since });
                    setScanError('');
                    void openDuplicateReview(profile.id, true).then(opened => {
                      if (!opened) {
                        setPendingScan(current => current?.profileId === profile.id ? null : current);
                        setScanError('未能打开此 Profile 的扩展扫描页，请确认扩展已连接。');
                      }
                    });
                  }}>
                  {pendingScan?.profileId === profile.id ? '正在扫描…' : '实时扫描去重'}
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => void openDuplicateReview(profile.id)}>
                  查看扩展本地详情
                </button>
                {live.duplicateScans[profile.id] ? <div className="text-xs text-secondary" aria-live="polite">
                  <div>扩展本地扫描 · {new Date(live.duplicateScans[profile.id].scannedAt).toLocaleString()} · 规则 {live.duplicateScans[profile.id].ruleVersion}</div>
                  <div>完整网址 {formatNumber(live.duplicateScans[profile.id].uniqueUrls)} · 内容估计 {formatNumber(live.duplicateScans[profile.id].distinctContent)} · 疑似组 {formatNumber(live.duplicateScans[profile.id].suspectedGroups)} · 受保护 {formatNumber(live.duplicateScans[profile.id].protectedTabs)} · {live.duplicateScans[profile.id].durationMs} ms</div>
                </div> : null}
              </> : <span className="text-secondary">等待窗口心跳…</span>}
            </div>;
          })}
        {scanError ? <p className="card-padded" role="alert">{scanError}</p> : null}
      </section>

      <div>
        <h2 className="card-title">历史归档</h2>
        <p className="card-subtitle">仅统计已保存的快照。连接浏览器后不会自动归档。</p>
      </div>
      <section className="kpi-grid" aria-label="核心归档指标">
        {loading && !stats ? (
          Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="kpi-card">
              <div className="skeleton" style={{ height: 14, width: '56%' }} />
              <div className="skeleton" style={{ height: 28, width: '44%', marginTop: 6 }} />
              <div className="skeleton" style={{ height: 12, width: '68%', marginTop: 4 }} />
            </div>
          ))
        ) : (
          <>
            <button
              type="button"
              className="kpi-card clickable"
              onClick={() => ctx.navigate('pages')}
            >
              <span className="kpi-label">已归档标签</span>
              <span className="kpi-value">{formatNumber(counts.tabs)}</span>
              <span className="kpi-hint positive">跨批次归档快照总数</span>
            </button>

            <button
              type="button"
              className="kpi-card clickable"
              onClick={() => ctx.navigate('pages')}
            >
              <span className="kpi-label">去重网页数</span>
              <span className="kpi-value">{formatNumber(counts.pages)}</span>
              <span className="kpi-hint">规范化 URL 聚合</span>
            </button>

            <button
              type="button"
              className="kpi-card clickable"
              onClick={() => ctx.navigate('pages')}
            >
              <span className="kpi-label">已归档网站</span>
              <span className="kpi-value">{formatNumber(counts.sites)}</span>
              <span className="kpi-hint">按主机名聚合统计</span>
            </button>

            <button
              type="button"
              className="kpi-card clickable"
              onClick={() => ctx.navigate('batches')}
            >
              <span className="kpi-label">归档批次</span>
              <span className="kpi-value">{formatNumber(counts.batches)}</span>
              <span className="kpi-hint">{latestBatchHint}</span>
            </button>

            <button
              type="button"
              className="kpi-card clickable"
              onClick={() => ctx.navigate('batches')}
            >
              <span className="kpi-label">已归档窗口</span>
              <span className="kpi-value">{formatNumber(counts.windows)}</span>
              <span className="kpi-hint">保留原窗口与顺序</span>
            </button>

            <button
              type="button"
              className="kpi-card clickable"
              onClick={() => ctx.navigate('profiles')}
            >
              <span className="kpi-label">已登记配置</span>
              <span className="kpi-value">{formatNumber(ctx.profiles.length)}</span>
              <span className="kpi-hint">{browserBreakdown}</span>
            </button>
          </>
        )}
      </section>

      {/* High-Frequency Archived Sites Ranking Card */}
      <section className="card" aria-label="高频归档网站排行">
        <div className="card-header">
          <div>
            <h2 className="card-title">高频归档网站排行</h2>
            <p className="card-subtitle">
              基于本机归档快照中的复现频次排序（非真实访问次数或停留时长）· 点击域名筛选网页库
            </p>
          </div>
          <button
            type="button"
            className="action-link row"
            style={{ gap: 4 }}
            onClick={() => ctx.navigate('pages', { site: '' })}
          >
            <span>进入网页库</span>
            <ArrowRight size={13} />
          </button>
        </div>

        {loading && sites.length === 0 ? (
          <div className="card-padded stack-sm">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="skeleton" style={{ height: 38, width: '100%' }} />
            ))}
          </div>
        ) : sites.length === 0 ? (
          <EmptyState
            icon={<Globe size={22} />}
            title="暂无归档网站记录"
            description="点击右上角「立刻归档」抓取浏览器标签后，这里将按归档复现频次展示高频站点。"
            action={
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => ctx.openCaptureModal()}
              >
                立刻归档
              </button>
            }
          />
        ) : (
          <div className="data-table-wrap">
            <table className="rank-table">
              <thead>
                <tr>
                  <th style={{ width: '24%' }}>域名</th>
                  <th style={{ width: '42%' }}>比例</th>
                  <th style={{ textAlign: 'right' }}>批次</th>
                  <th style={{ textAlign: 'right' }}>窗口</th>
                  <th style={{ textAlign: 'right' }}>天数 (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {sites.map((item) => {
                  const sharePct = Math.min(
                    100,
                    Math.round((item.batches / totalBatchesBase) * 100)
                  );
                  const barWidth = Math.max(6, sharePct);
                  return (
                    <tr
                      key={item.site}
                      className="clickable"
                      tabIndex={0}
                      role="button"
                      onClick={() => ctx.navigate('pages', { site: item.site })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          ctx.navigate('pages', { site: item.site });
                        }
                      }}
                      aria-label={`按站点 ${item.site} 筛选网页库`}
                    >
                      <td>
                        <div className="row" style={{ gap: 9 }}>
                          <SiteGlyph site={item.site} size="sm" />
                          <span style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>
                            {item.site}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="progress-cell">
                          <div className="progress-track" aria-hidden="true">
                            <div className="progress-fill" style={{ width: `${barWidth}%` }} />
                          </div>
                          <span className="progress-pct">{sharePct}%</span>
                        </div>
                      </td>
                      <td
                        className="tabular text-secondary"
                        style={{ textAlign: 'right', whiteSpace: 'nowrap' }}
                      >
                        {formatNumber(item.batches)} 批次
                      </td>
                      <td
                        className="tabular text-secondary"
                        style={{ textAlign: 'right', whiteSpace: 'nowrap' }}
                      >
                        {formatNumber(item.windows)} 窗口
                      </td>
                      <td
                        className="tabular text-secondary"
                        style={{ textAlign: 'right', whiteSpace: 'nowrap' }}
                        title={`最近归档：${formatUtcDateTime(item.latest)}`}
                      >
                        {formatNumber(item.days)} 天
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Deduplicated Pages Card List (Matches bottom card of d8296a16) */}
      <section className="card" aria-label="去重网页卡片列表">
        <div className="card-header">
          <div className="row" style={{ gap: 8 }}>
            <h2 className="card-title">去重网页卡片列表</h2>
            <span className="badge badge-neutral tabular">{formatNumber(counts.pages)} 篇</span>
          </div>
          <div className="row" style={{ gap: 12 }}>
            {crossProfilePageCount > 0 ? (
              <span className="text-xs text-muted">
                {crossProfilePageCount} 篇跨多 Profile 出现
              </span>
            ) : null}
            <button
              type="button"
              className="action-link row"
              style={{ gap: 4 }}
              onClick={() => ctx.navigate('pages')}
            >
              <span>查看全部</span>
              <ArrowRight size={13} />
            </button>
          </div>
        </div>

        {loading && pages.length === 0 ? (
          <div className="card-padded stack-sm">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="skeleton" style={{ height: 68, width: '100%' }} />
            ))}
          </div>
        ) : pages.length === 0 ? (
          <EmptyState
            icon={<BookOpen size={22} />}
            title="暂无去重归档网页"
            description="完成首次归档后，同一 URL 的多次出现将自动合并展示并保留完整来源。"
          />
        ) : (
          <div className="card-padded page-card-list">
            {pages.map((page) => {
              const urlParts = formatUrlParts(page.url);
              const uniqueProfiles = Array.from(
                new Map(
                  page.occurrences.map((o) => [
                    o.profileId,
                    { id: o.profileId, name: o.profileName, browser: o.browser },
                  ])
                ).values()
              );
              const hasSummary = page.occurrences.some((o) => Boolean(o.summary));
              const hasText = page.occurrences.some((o) => o.hasText);
              const hasPinned = page.occurrences.some((o) => o.pinned);
              const isSelected =
                ctx.inspectedTarget &&
                page.occurrences.some(
                  (o) =>
                    o.batchId === ctx.inspectedTarget?.batchId &&
                    o.windowId === ctx.inspectedTarget?.windowId &&
                    o.tabId === ctx.inspectedTarget?.tabId
                );

              return (
                <article
                  key={page.key}
                  className={`page-row-card ${isSelected ? 'selected' : ''}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => openPageInspector(page)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openPageInspector(page);
                    }
                  }}
                  tabIndex={0}
                  role="button"
                  aria-label={`在右侧网页详情中检查 ${page.title}`}
                >
                  <div className="page-row-main">
                    <div className="page-row-left">
                      <SiteGlyph site={page.site} size="md" />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="page-row-title truncate" title={page.title}>
                          {page.title || urlParts.display}
                        </div>
                        <div className="page-row-meta">
                          <span className="mono truncate" style={{ maxWidth: 320 }} title={page.url}>
                            {urlParts.display}
                          </span>
                          {hasText ? (
                            <span className="tag-chip">
                              <FileText size={10} />
                              <span>含正文</span>
                            </span>
                          ) : null}
                          {hasSummary ? (
                            <span className="tag-chip" style={{ color: 'var(--blue-700)', background: 'var(--blue-50)', borderColor: 'var(--blue-200)' }}>
                              <Sparkles size={10} />
                              <span>AI 摘要</span>
                            </span>
                          ) : null}
                          {hasPinned ? (
                            <span className="tag-chip">
                              <Pin size={10} />
                              <span>固定</span>
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="page-row-right">
                      {uniqueProfiles.map((prof) => (
                        <span key={prof.id} className="profile-pill">
                          <span
                            className="status-dot"
                            style={{
                              background:
                                prof.browser === 'Chrome'
                                  ? 'var(--blue-500)'
                                  : 'var(--emerald-500)',
                            }}
                          />
                          <span>
                            {prof.browser}: {prof.name}
                          </span>
                        </span>
                      ))}
                      {uniqueProfiles.length > 1 ? (
                        <span className="badge badge-neutral">
                          出现 {uniqueProfiles.length} 个 Profile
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

      {/* Subtle Honest Statistical Footnote */}
      <div className="row text-xs text-muted" style={{ padding: '0 4px' }}>
        <Info size={13} style={{ flexShrink: 0 }} />
        <span>
          统计口径：数值与站点排行来自本机 SQLite 归档快照的复现记录（每窗口快照内同站最多计 1
          次，日期按 UTC 计算），并非实时浏览访问次数。点击任意卡片可在右侧「网页详情」检查正文与摘要。
        </span>
      </div>
    </div>
  );
}
