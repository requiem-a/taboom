import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  BookOpenText,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Filter,
  Globe,
  Info,
  Loader2,
  Pin,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  TerminalSquare,
  X,
} from 'lucide-react';
import {
  TabInspectorDrawer,
  type TabInspectorTarget,
} from '../components/TabInspectorDrawer';
import {
  BrowserBadge,
  ConfirmDialog,
  EmptyState,
  PageHeader,
} from '../components/ui';
import type { Counts, Occurrence, Page } from '../types/api';
import type { ViewProps } from '../types/views';
import {
  formatLocalDateTime,
  formatNumber,
  formatRelativeTime,
  formatUrlParts,
  formatUtcDateTime,
  humanizeApiError,
  shortId,
} from '../utils/format';

interface RestoreTarget {
  pageTitle: string;
  occurrence: Occurrence;
}

const PAGE_LIMIT = 20;

export function PagesView({ ctx }: ViewProps) {
  const [searchInput, setSearchInput] = useState(ctx.globalQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(ctx.globalQuery.trim());

  const [pages, setPages] = useState<Page[]>([]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Track explicit user toggles on page keys; default is expanded when occurrences.length <= 3
  const [expandedOverrides, setExpandedOverrides] = useState<Record<string, boolean>>({});
  const [inspectorTarget, setInspectorTarget] = useState<TabInspectorTarget | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<RestoreTarget | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [lastRestoredCmd, setLastRestoredCmd] = useState<{
    id: string;
    profileLabel: string;
  } | null>(null);

  const requestSeqRef = useRef(0);
  const profileId = ctx.selectedProfileId || undefined;
  const site = ctx.selectedSite || undefined;

  // Keep local search input synced when globalQuery changes externally (e.g., topbar search)
  useEffect(() => {
    setSearchInput(ctx.globalQuery);
    setDebouncedQuery(ctx.globalQuery.trim());
  }, [ctx.globalQuery]);

  // Debounce local search input and sync to globalQuery
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedQuery) return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
      if (trimmed !== ctx.globalQuery) {
        ctx.setGlobalQuery(trimmed);
      }
    }, 260);
    return () => window.clearTimeout(timer);
  }, [searchInput, debouncedQuery, ctx]);

  const selectedProfile = useMemo(
    () => ctx.profiles.find((p) => p.id === ctx.selectedProfileId) ?? null,
    [ctx.profiles, ctx.selectedProfileId]
  );

  const fetchFirstPage = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await ctx.client.listPages({
        profileId,
        query: debouncedQuery || undefined,
        site,
        limit: PAGE_LIMIT,
      });
      if (seq !== requestSeqRef.current) return;
      setPages(res.items);
      setCounts(res.counts);
      setNextCursor(res.nextCursor);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      const { title, detail } = humanizeApiError(err);
      setError(`${title}（${detail}）`);
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [ctx.client, profileId, debouncedQuery, site]);

  useEffect(() => {
    void fetchFirstPage();
  }, [fetchFirstPage]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    try {
      const res = await ctx.client.listPages({
        profileId,
        query: debouncedQuery || undefined,
        site,
        limit: PAGE_LIMIT,
        cursor: nextCursor,
      });
      if (seq !== requestSeqRef.current) return;
      setPages((prev) => {
        const seen = new Set(prev.map((item) => item.key));
        const merged = [...prev];
        for (const item of res.items) {
          if (!seen.has(item.key)) {
            seen.add(item.key);
            merged.push(item);
          }
        }
        return merged;
      });
      setCounts(res.counts);
      setNextCursor(res.nextCursor);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      if (seq === requestSeqRef.current) {
        setLoadingMore(false);
      }
    }
  };

  const isExpanded = (page: Page): boolean => {
    if (page.key in expandedOverrides) {
      return expandedOverrides[page.key];
    }
    return page.occurrences.length <= 3;
  };

  const toggleExpand = (page: Page) => {
    const current = isExpanded(page);
    setExpandedOverrides((prev) => ({
      ...prev,
      [page.key]: !current,
    }));
  };

  const openInspector = (page: Page, occ: Occurrence) => {
    setInspectorTarget({
      batchId: occ.batchId,
      windowId: occ.windowId,
      tabId: occ.tabId,
      profileId: occ.profileId,
      profileName: occ.profileName,
      browser: occ.browser,
      url: page.url,
      title: page.title || page.url,
      createdAt: occ.createdAt,
      index: occ.index,
      pinned: occ.pinned,
      active: occ.active,
      hasText: occ.hasText,
      summary: occ.summary,
    });
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget) return;
    const { occurrence } = restoreTarget;
    setRestoring(true);
    try {
      const cmd = await ctx.client.createCommand({
        profileId: occurrence.profileId,
        type: 'restore',
        payload: {
          batchId: occurrence.batchId,
          windowId: occurrence.windowId,
          tabId: occurrence.tabId,
        },
      });
      const profileLabel = `${occurrence.browser} · ${occurrence.profileName}`;
      setLastRestoredCmd({ id: cmd.id, profileLabel });
      setRestoreTarget(null);
      ctx.toast.success(
        '已派发标签恢复命令',
        `目标配置：${profileLabel}（命令 ${shortId(cmd.id)}）`
      );
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setRestoring(false);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchInput.trim();
    setDebouncedQuery(trimmed);
    if (trimmed !== ctx.globalQuery) {
      ctx.setGlobalQuery(trimmed);
    }
  };

  const clearAllFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    ctx.setGlobalQuery('');
    ctx.setSelectedSite('');
    ctx.setSelectedProfileId('');
  };

  const hasActiveFilters = Boolean(debouncedQuery || ctx.selectedSite || ctx.selectedProfileId);

  return (
    <div className="stack-lg">
      <PageHeader
        eyebrow="DEDUPLICATED PAGE LIBRARY"
        title="归档网页库"
        subtitle="按规范化 URL 聚合所有归档批次中的网页，支持标题、URL、AI 摘要与已存正文中英文全文检索，并可按需检视单次出现正文或恢复至原 Profile。"
        actions={
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void fetchFirstPage()}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? 'spin' : undefined} />
            <span>刷新列表</span>
          </button>
        }
      />

      {/* Filter Toolbar */}
      <section className="card card-padded stack-sm" aria-label="网页筛选与检索">
        <div className="toolbar">
          <form
            onSubmit={handleSearchSubmit}
            style={{ position: 'relative', flex: '1 1 320px', maxWidth: 560 }}
            role="search"
          >
            <Search
              size={15}
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--ink-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              type="search"
              className="input"
              style={{ paddingLeft: 36, paddingRight: searchInput ? 34 : 12 }}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="检索标题、URL、AI 摘要或已保存正文（支持中英文）…"
              aria-label="在网页库中检索"
            />
            {searchInput ? (
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{
                  position: 'absolute',
                  right: 4,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 28,
                  height: 28,
                }}
                onClick={() => {
                  setSearchInput('');
                  setDebouncedQuery('');
                  ctx.setGlobalQuery('');
                }}
                aria-label="清空检索关键词"
              >
                <X size={14} />
              </button>
            ) : null}
          </form>

          <div className="row-wrap">
            {counts ? (
              <span
                className="badge badge-mint tabular"
                title="基于当前筛选条件的本机 SQLite 归档统计（非浏览访问次数）"
              >
                <BookOpen size={12} />
                <span>
                  {formatNumber(counts.pages)} 去重网页 / {formatNumber(counts.tabs)} 出现记录
                </span>
              </span>
            ) : null}
          </div>
        </div>

        {hasActiveFilters ? (
          <div className="row-wrap" style={{ paddingTop: 2 }}>
            <span className="row text-xs text-muted">
              <Filter size={12} />
              <span>当前筛选：</span>
            </span>

            {ctx.selectedSite ? (
              <span className="scope-indicator">
                <Globe size={12} />
                <span>站点：{ctx.selectedSite}</span>
                <button
                  type="button"
                  onClick={() => ctx.setSelectedSite('')}
                  aria-label="移除站点筛选"
                >
                  <X size={13} />
                </button>
              </span>
            ) : null}

            {selectedProfile ? (
              <span className="scope-indicator">
                <span>
                  配置：{selectedProfile.browser} · {selectedProfile.name}
                </span>
                <button
                  type="button"
                  onClick={() => ctx.setSelectedProfileId('')}
                  aria-label="移除浏览器配置筛选"
                >
                  <X size={13} />
                </button>
              </span>
            ) : null}

            {debouncedQuery ? (
              <span className="scope-indicator">
                <Search size={11} />
                <span>关键词：{debouncedQuery}</span>
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedQuery('');
                    ctx.setGlobalQuery('');
                  }}
                  aria-label="移除关键词筛选"
                >
                  <X size={13} />
                </button>
              </span>
            ) : null}

            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={clearAllFilters}
            >
              全部清除
            </button>
          </div>
        ) : null}

        <div className="row text-xs text-muted">
          <Info size={13} style={{ flexShrink: 0, color: 'var(--accent-leaf)' }} />
          <span>
            卡片上的「批次 / 窗口 / 天（UTC）/ 出现次数」仅反映该网页在归档快照中的复现情况，不代表真实访问次数或停留时长。
          </span>
        </div>
      </section>

      {lastRestoredCmd ? (
        <div className="callout callout-mint">
          <TerminalSquare size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
            <div>
              <strong>已向 {lastRestoredCmd.profileLabel} 派发恢复命令</strong>（
              <span className="mono">{shortId(lastRestoredCmd.id)}</span>）。
            </div>
            <div className="row">
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => ctx.navigate('commands')}
              >
                <span>前往命令中心</span>
                <ArrowUpRight size={12} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{ width: 24, height: 24 }}
                onClick={() => setLastRestoredCmd(null)}
                aria-label="关闭提示"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="callout callout-danger">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
            <span>加载网页库失败：{error}</span>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={() => void fetchFirstPage()}
            >
              重试
            </button>
          </div>
        </div>
      ) : null}

      {/* Deduplicated Pages List */}
      {loading ? (
        <div className="stack-md">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="card card-padded stack-sm">
              <div className="skeleton" style={{ height: 18, width: '62%' }} />
              <div className="skeleton" style={{ height: 13, width: '42%' }} />
              <div className="skeleton" style={{ height: 48, width: '100%', marginTop: 4 }} />
            </div>
          ))}
        </div>
      ) : pages.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<BookOpen size={22} />}
            title={hasActiveFilters ? '没有匹配的归档网页' : '网页库暂无归档记录'}
            description={
              hasActiveFilters
                ? '可以尝试缩短关键词、清除站点或浏览器配置筛选后再检索。'
                : '当任一浏览器配置完成归档上传后，去重后的网页将出现在这里。'
            }
            action={
              hasActiveFilters ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={clearAllFilters}
                >
                  清除筛选条件
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => ctx.navigate('profiles')}
                >
                  前往发起归档
                </button>
              )
            }
          />
        </div>
      ) : (
        <div className="stack-md">
          {pages.map((page) => {
            const urlParts = formatUrlParts(page.url);
            const expanded = isExpanded(page);
            return (
              <article key={page.key} className="card" style={{ overflow: 'hidden' }}>
                <div className="card-padded stack-sm">
                  {/* Page Header */}
                  <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                    <div className="stack-xs" style={{ minWidth: 0, flex: '1 1 340px' }}>
                      <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
                        <h2
                          style={{
                            fontSize: 15.5,
                            fontWeight: 600,
                            lineHeight: 1.38,
                            color: 'var(--ink-primary)',
                            wordBreak: 'break-word',
                          }}
                        >
                          {page.title || urlParts.display}
                        </h2>
                        <a
                          href={page.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-ghost btn-icon"
                          style={{ width: 24, height: 24, flexShrink: 0 }}
                          title="在新标签打开规范化链接"
                          aria-label={`打开 ${page.title || page.url}`}
                        >
                          <ExternalLink size={13} />
                        </a>
                      </div>

                      <div
                        className="mono text-xs truncate"
                        style={{ color: 'var(--ink-secondary)' }}
                        title={page.url}
                      >
                        <strong style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>
                          {urlParts.host}
                        </strong>
                        <span className="text-muted">{urlParts.path}</span>
                      </div>
                    </div>

                    <div
                      className="text-xs text-muted"
                      style={{ whiteSpace: 'nowrap' }}
                      title={`最近归档：${formatUtcDateTime(page.latest)}`}
                    >
                      最近归档：{formatRelativeTime(page.latest)}
                    </div>
                  </div>

                  {/* Site Filter Chip & Recurrence Metrics */}
                  <div className="row-between" style={{ flexWrap: 'wrap' }}>
                    <div className="row-wrap" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className={`chip ${ctx.selectedSite === page.site ? 'active' : ''}`}
                        style={{ padding: '2px 9px', fontSize: 11.5 }}
                        onClick={() =>
                          ctx.setSelectedSite(ctx.selectedSite === page.site ? '' : page.site)
                        }
                        title={
                          ctx.selectedSite === page.site
                            ? '点击取消该站点筛选'
                            : `仅看 ${page.site} 的归档网页`
                        }
                      >
                        <Globe size={11} />
                        <span>{page.site}</span>
                      </button>

                      <span className="badge badge-neutral tabular">
                        {formatNumber(page.batches)} 批次
                      </span>
                      <span className="badge badge-neutral tabular">
                        {formatNumber(page.windows)} 窗口
                      </span>
                      <span
                        className="badge badge-neutral tabular"
                        title="按 UTC 日期统计的不同归档天数"
                      >
                        {formatNumber(page.days)} 天 (UTC)
                      </span>
                      <span className="badge badge-brass tabular">
                        {formatNumber(page.occurrences.length)} 次出现
                      </span>
                    </div>

                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => toggleExpand(page)}
                      aria-expanded={expanded}
                    >
                      {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      <span>
                        {expanded
                          ? '收起出现记录'
                          : `展开全部 ${page.occurrences.length} 条出现记录`}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Expandable Occurrences List */}
                {expanded ? (
                  <div
                    style={{
                      borderTop: '1px solid var(--line-subtle)',
                      background: 'rgba(244, 241, 234, 0.45)',
                      padding: '10px 18px 14px',
                    }}
                    className="stack-xs"
                  >
                    {page.occurrences.map((occ) => {
                      const occKey = `${occ.batchId}:${occ.windowId}:${occ.tabId}`;
                      return (
                        <div
                          key={occKey}
                          style={{
                            background: 'var(--bg-elevated)',
                            border: '1px solid var(--line-subtle)',
                            borderRadius: 'var(--radius-sm)',
                            padding: '10px 12px',
                          }}
                          className="stack-xs"
                        >
                          <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
                            <div className="row-wrap" style={{ gap: 7 }}>
                              <BrowserBadge browser={occ.browser} />
                              <strong style={{ fontSize: 13 }}>{occ.profileName}</strong>
                              <span
                                className="text-xs text-muted"
                                title={formatUtcDateTime(occ.createdAt)}
                              >
                                {formatLocalDateTime(occ.createdAt)}（{formatRelativeTime(occ.createdAt)}）
                              </span>
                              <span
                                className="mono-pill"
                                title={`批次 ${occ.batchId}`}
                              >
                                W{occ.windowId} · T{occ.tabId} · #{occ.index + 1}
                              </span>

                              {occ.pinned ? (
                                <span className="badge badge-brass">
                                  <Pin size={10} />
                                  <span>固定</span>
                                </span>
                              ) : null}
                              {occ.active ? (
                                <span className="badge badge-mint">活动</span>
                              ) : null}
                              <span
                                className={`badge ${occ.hasText ? 'badge-mint' : 'badge-neutral'}`}
                              >
                                {occ.hasText ? '含正文' : '无正文'}
                              </span>
                            </div>

                            <div className="row-wrap" style={{ gap: 6 }}>
                              <button
                                type="button"
                                className="btn btn-secondary btn-xs"
                                onClick={() => openInspector(page, occ)}
                              >
                                <BookOpenText size={12} />
                                <span>检查正文 / 摘要</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-primary btn-xs"
                                onClick={() =>
                                  setRestoreTarget({
                                    pageTitle: page.title || urlParts.display,
                                    occurrence: occ,
                                  })
                                }
                              >
                                <RotateCcw size={12} />
                                <span>恢复至原 Profile</span>
                              </button>
                            </div>
                          </div>

                          {occ.summary ? (
                            <div
                              className="row text-xs"
                              style={{
                                background: 'rgba(226, 239, 232, 0.42)',
                                border: '1px solid rgba(35, 83, 71, 0.14)',
                                borderRadius: 'var(--radius-xs)',
                                padding: '6px 9px',
                                color: 'var(--ink-primary)',
                                alignItems: 'flex-start',
                              }}
                            >
                              <Sparkles
                                size={12}
                                style={{
                                  flexShrink: 0,
                                  marginTop: 2,
                                  color: 'var(--accent-leaf)',
                                }}
                              />
                              <span style={{ lineHeight: 1.55 }}>{occ.summary}</span>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </article>
            );
          })}

          {/* Cursor Pagination */}
          {nextCursor ? (
            <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 6 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleLoadMore()}
                disabled={loadingMore}
              >
                {loadingMore ? <Loader2 size={14} className="spin" /> : null}
                <span>{loadingMore ? '正在加载更多…' : '加载更多归档网页'}</span>
              </button>
            </div>
          ) : (
            <div className="text-xs text-muted" style={{ textAlign: 'center', paddingTop: 4 }}>
              已显示当前条件下全部 {formatNumber(pages.length)} 个去重网页
            </div>
          )}
        </div>
      )}

      {/* Slide-over Tab Inspector Drawer */}
      <TabInspectorDrawer
        target={inspectorTarget}
        onClose={() => setInspectorTarget(null)}
        ctx={ctx}
      />

      {/* Restore Occurrence Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(restoreTarget)}
        onClose={() => setRestoreTarget(null)}
        onConfirm={handleConfirmRestore}
        busy={restoring}
        tone="primary"
        title="恢复此标签至原 Profile"
        confirmLabel="确认派发恢复命令"
        description={
          restoreTarget ? (
            <div className="stack-xs">
              <div>
                目标配置：
                <strong>
                  {restoreTarget.occurrence.browser} · {restoreTarget.occurrence.profileName}
                </strong>
              </div>
              <div className="text-xs">
                恢复记录：<strong>{restoreTarget.pageTitle}</strong>（批次{' '}
                <span className="mono">{shortId(restoreTarget.occurrence.batchId)}</span> ·{' '}
                <span className="mono">
                  W{restoreTarget.occurrence.windowId}/T{restoreTarget.occurrence.tabId}
                </span>
                ）
              </div>
              <div className="text-xs" style={{ opacity: 0.9 }}>
                安全与边界说明：仅向原 Profile 按已存 ID 派发恢复命令；仅恢复 URL、窗口结构、标签顺序、固定与激活状态，
                <strong>不会</strong>恢复表单草稿、Cookie 或页面滚动状态。
              </div>
            </div>
          ) : null
        }
      />
    </div>
  );
}
