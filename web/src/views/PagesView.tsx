import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AppWindow,
  ArrowUpRight,
  BookOpen,
  BookOpenText,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Folder,
  FolderOpen,
  Globe,
  Layers,
  Loader2,
  Pin,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  TerminalSquare,
  X,
} from 'lucide-react';
import { BrowserIcon, ConfirmDialog, EmptyState, SiteGlyph } from '../components/ui';
import type { Batch, Counts, Occurrence, Page, Profile } from '../types/api';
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

type LibraryViewMode = 'tree-site' | 'tree-batch' | 'flat';

type SelectedTreeNode =
  | { kind: 'all' }
  | { kind: 'profile'; profileId: string }
  | { kind: 'site'; profileId: string; site: string }
  | { kind: 'batch'; profileId: string; batchId: string }
  | { kind: 'window'; profileId: string; batchId: string; windowId: number };

interface RestoreTarget {
  pageTitle: string;
  occurrence: Occurrence;
}

const PAGE_LIMIT = 50;

export function PagesView({ ctx }: ViewProps) {
  const [viewMode, setViewMode] = useState<LibraryViewMode>('tree-site');
  const [searchInput, setSearchInput] = useState(ctx.globalQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(ctx.globalQuery.trim());

  const [pages, setPages] = useState<Page[]>([]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedNode, setSelectedNode] = useState<SelectedTreeNode>({ kind: 'all' });
  const [collapsedTreeKeys, setCollapsedTreeKeys] = useState<Set<string>>(() => new Set());
  const [expandedPageKeys, setExpandedPageKeys] = useState<Record<string, boolean>>({});

  const [restoreTarget, setRestoreTarget] = useState<RestoreTarget | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [lastRestoredCmd, setLastRestoredCmd] = useState<{
    id: string;
    profileLabel: string;
  } | null>(null);

  const requestSeqRef = useRef(0);
  const profileId = ctx.selectedProfileId || undefined;
  const site = ctx.selectedSite || undefined;

  // Keep search synced with topbar globalQuery
  useEffect(() => {
    setSearchInput(ctx.globalQuery);
    setDebouncedQuery(ctx.globalQuery.trim());
  }, [ctx.globalQuery]);

  // Debounce local search input
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedQuery) return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
      if (trimmed !== ctx.globalQuery) {
        ctx.setGlobalQuery(trimmed);
      }
    }, 240);
    return () => window.clearTimeout(timer);
  }, [searchInput, debouncedQuery, ctx]);

  // Sync tree selection when external profileId or site changes
  useEffect(() => {
    if (ctx.selectedProfileId && ctx.selectedSite) {
      setSelectedNode({
        kind: 'site',
        profileId: ctx.selectedProfileId,
        site: ctx.selectedSite,
      });
    } else if (ctx.selectedProfileId) {
      setSelectedNode({ kind: 'profile', profileId: ctx.selectedProfileId });
    } else {
      setSelectedNode({ kind: 'all' });
    }
  }, [ctx.selectedProfileId, ctx.selectedSite]);

  const fetchPages = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [pagesRes, batchesRes] = await Promise.all([
        ctx.client.listPages({
          profileId,
          query: debouncedQuery || undefined,
          site,
          limit: PAGE_LIMIT,
        }),
        ctx.client.listBatches({
          profileId,
          limit: 50,
        }),
      ]);
      if (seq !== requestSeqRef.current) return;
      setPages(pagesRes.items);
      setCounts(pagesRes.counts);
      setNextCursor(pagesRes.nextCursor);
      setBatches(batchesRes.items);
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
    void fetchPages();
  }, [fetchPages, ctx.refreshDataEpoch]);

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
        const seen = new Set(prev.map((p) => p.key));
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
      if (seq === requestSeqRef.current) setLoadingMore(false);
    }
  };

  const profileMap = useMemo(() => {
    const map = new Map<string, Profile>();
    for (const p of ctx.profiles) map.set(p.id, p);
    return map;
  }, [ctx.profiles]);

  // Build Profile -> Site multi-level tree directly from real loaded pages
  const siteTree = useMemo(() => {
    const map = new Map<
      string,
      {
        profileId: string;
        profileName: string;
        browser: 'Chrome' | 'Edge';
        pageKeys: Set<string>;
        sites: Map<
          string,
          {
            site: string;
            pageKeys: Set<string>;
            batchIds: Set<string>;
          }
        >;
      }
    >();

    for (const page of pages) {
      for (const occ of page.occurrences) {
        let pEntry = map.get(occ.profileId);
        if (!pEntry) {
          pEntry = {
            profileId: occ.profileId,
            profileName: occ.profileName,
            browser: occ.browser,
            pageKeys: new Set(),
            sites: new Map(),
          };
          map.set(occ.profileId, pEntry);
        }
        pEntry.pageKeys.add(page.key);

        let sEntry = pEntry.sites.get(page.site);
        if (!sEntry) {
          sEntry = {
            site: page.site,
            pageKeys: new Set(),
            batchIds: new Set(),
          };
          pEntry.sites.set(page.site, sEntry);
        }
        sEntry.pageKeys.add(page.key);
        sEntry.batchIds.add(occ.batchId);
      }
    }

    return [...map.values()]
      .sort((a, b) => b.pageKeys.size - a.pageKeys.size || a.profileName.localeCompare(b.profileName))
      .map((p) => ({
        ...p,
        siteList: [...p.sites.values()].sort(
          (a, b) => b.pageKeys.size - a.pageKeys.size || a.site.localeCompare(b.site)
        ),
      }));
  }, [pages]);

  // Build Profile -> Batch -> Window tree from real batches
  const batchTree = useMemo(() => {
    const map = new Map<
      string,
      {
        profileId: string;
        profileName: string;
        browser: 'Chrome' | 'Edge';
        batches: Batch[];
        totalTabs: number;
      }
    >();

    for (const b of batches) {
      let entry = map.get(b.profileId);
      if (!entry) {
        entry = {
          profileId: b.profileId,
          profileName: b.profileName,
          browser: b.browser,
          batches: [],
          totalTabs: 0,
        };
        map.set(b.profileId, entry);
      }
      entry.batches.push(b);
      entry.totalTabs += b.windows.reduce((sum, w) => sum + w.tabs.length, 0);
    }

    return [...map.values()];
  }, [batches]);

  // Filter visible pages for the right panel based on selectedNode
  const visiblePages = useMemo(() => {
    if (viewMode === 'flat' || selectedNode.kind === 'all') return pages;
    if (selectedNode.kind === 'profile') {
      return pages.filter((p) =>
        p.occurrences.some((o) => o.profileId === selectedNode.profileId)
      );
    }
    if (selectedNode.kind === 'site') {
      return pages.filter(
        (p) =>
          p.site === selectedNode.site &&
          p.occurrences.some((o) => o.profileId === selectedNode.profileId)
      );
    }
    if (selectedNode.kind === 'batch') {
      return pages.filter((p) =>
        p.occurrences.some((o) => o.batchId === selectedNode.batchId)
      );
    }
    if (selectedNode.kind === 'window') {
      return pages.filter((p) =>
        p.occurrences.some(
          (o) =>
            o.batchId === selectedNode.batchId && o.windowId === selectedNode.windowId
        )
      );
    }
    return pages;
  }, [pages, viewMode, selectedNode]);

  // Compute Breadcrumb & Hierarchy Summary metrics
  const hierarchySummary = useMemo(() => {
    const batchIds = new Set<string>();
    const profileIds = new Set<string>();
    let occurrencesCount = 0;
    for (const p of visiblePages) {
      for (const o of p.occurrences) {
        batchIds.add(o.batchId);
        profileIds.add(o.profileId);
        occurrencesCount += 1;
      }
    }

    let levelLabel = '根目录';
    let currentTitle = '全部归档';
    let childCount = viewMode === 'tree-batch' ? batchTree.length : siteTree.length;

    if (selectedNode.kind === 'profile') {
      const prof = profileMap.get(selectedNode.profileId);
      levelLabel = '一级: Profile';
      currentTitle = prof ? `${prof.browser} - ${prof.name}` : shortId(selectedNode.profileId);
      if (viewMode === 'tree-batch') {
        childCount =
          batchTree.find((p) => p.profileId === selectedNode.profileId)?.batches.length ?? 0;
      } else {
        childCount =
          siteTree.find((p) => p.profileId === selectedNode.profileId)?.siteList.length ?? 0;
      }
    } else if (selectedNode.kind === 'site') {
      levelLabel = '二级: 站点域名';
      currentTitle = selectedNode.site;
      childCount = visiblePages.length;
    } else if (selectedNode.kind === 'batch') {
      levelLabel = '二级: 归档批次';
      currentTitle = `批次 ${shortId(selectedNode.batchId)}`;
      const b = batches.find((x) => x.id === selectedNode.batchId);
      childCount = b?.windows.length ?? 0;
    } else if (selectedNode.kind === 'window') {
      levelLabel = '三级: 窗口快照';
      currentTitle = `窗口 #${selectedNode.windowId}`;
      childCount = visiblePages.length;
    }

    return {
      levelLabel,
      currentTitle,
      childCount,
      pageCount: visiblePages.length,
      batchCount: batchIds.size,
      profileCount: profileIds.size,
      occurrencesCount,
    };
  }, [visiblePages, selectedNode, viewMode, siteTree, batchTree, profileMap, batches]);

  const toggleTreeKey = (key: string) => {
    setCollapsedTreeKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const isPageExpanded = (page: Page) => {
    if (page.key in expandedPageKeys) return expandedPageKeys[page.key];
    return viewMode === 'flat' ? page.occurrences.length <= 3 : false;
  };

  const togglePageExpand = (page: Page) => {
    const current = isPageExpanded(page);
    setExpandedPageKeys((prev) => ({ ...prev, [page.key]: !current }));
  };

  const openInspector = (page: Page, occ: Occurrence) => {
    ctx.inspectTab({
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
      ctx.bumpDataEpoch();
      ctx.toast.success(
        '已派发原 Profile 恢复命令',
        `${profileLabel}（命令 ${shortId(cmd.id)}）`
      );
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setRestoring(false);
    }
  };

  const clearAllFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    ctx.setGlobalQuery('');
    ctx.setSelectedSite('');
    ctx.setSelectedProfileId('');
    setSelectedNode({ kind: 'all' });
  };

  const hasActiveFilters = Boolean(
    debouncedQuery || ctx.selectedSite || ctx.selectedProfileId || selectedNode.kind !== 'all'
  );

  const selectedNodeProfile =
    selectedNode.kind !== 'all' ? profileMap.get(selectedNode.profileId) ?? null : null;

  return (
    <div className="stack-lg">
      {/* Page Title & Inline Search */}
      <div className="view-header">
        <div>
          <h1 className="view-title">网页库</h1>
          <p className="view-subtitle">
            按层级浏览所有去重归档网页，支持标题、URL、AI 摘要与已存正文中英文全文检索
          </p>
        </div>

        <div className="row-wrap">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const t = searchInput.trim();
              setDebouncedQuery(t);
              ctx.setGlobalQuery(t);
            }}
            style={{ position: 'relative', width: 270 }}
          >
            <Search
              size={14}
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--ink-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              type="search"
              className="input input-sm"
              style={{ width: '100%', paddingLeft: 30, paddingRight: searchInput ? 28 : 10 }}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜索网页标题、URL 或正文..."
              aria-label="在网页库中检索"
            />
            {searchInput ? (
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{
                  position: 'absolute',
                  right: 2,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 24,
                  height: 24,
                }}
                onClick={() => {
                  setSearchInput('');
                  setDebouncedQuery('');
                  ctx.setGlobalQuery('');
                }}
                aria-label="清空搜索"
              >
                <X size={12} />
              </button>
            ) : null}
          </form>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void fetchPages()}
            disabled={loading}
          >
            <RefreshCw size={13} className={loading ? 'spin' : undefined} />
            <span>刷新</span>
          </button>
        </div>
      </div>

      {/* Top Breadcrumb & Hierarchy Summary Card (Matches 16651fad top card!) */}
      <section className="breadcrumb-card" aria-label="层级导航与统计">
        <div className="breadcrumb-top">
          <nav className="breadcrumb-trail" aria-label="归档层级面包屑">
            <button
              type="button"
              className={`breadcrumb-btn ${selectedNode.kind === 'all' ? 'current' : ''}`}
              onClick={() => {
                setSelectedNode({ kind: 'all' });
                if (ctx.selectedSite) ctx.setSelectedSite('');
              }}
            >
              <Folder size={15} style={{ color: 'var(--accent-primary)' }} />
              <span>全部归档</span>
            </button>

            {selectedNode.kind !== 'all' ? (
              <>
                <ChevronRight size={14} className="text-muted" />
                <button
                  type="button"
                  className={`breadcrumb-btn ${selectedNode.kind === 'profile' ? 'current' : ''}`}
                  onClick={() =>
                    setSelectedNode({ kind: 'profile', profileId: selectedNode.profileId })
                  }
                >
                  {selectedNodeProfile ? (
                    <BrowserIcon browser={selectedNodeProfile.browser} size={14} />
                  ) : null}
                  <span>
                    {selectedNodeProfile
                      ? `${selectedNodeProfile.browser} - ${selectedNodeProfile.name} (一级)`
                      : `${shortId(selectedNode.profileId)} (一级)`}
                  </span>
                </button>
              </>
            ) : null}

            {selectedNode.kind === 'site' ? (
              <>
                <ChevronRight size={14} className="text-muted" />
                <span className="breadcrumb-btn current">
                  <Globe size={14} style={{ color: 'var(--accent-primary)' }} />
                  <span>{selectedNode.site} (二级站点)</span>
                </span>
              </>
            ) : null}

            {selectedNode.kind === 'batch' || selectedNode.kind === 'window' ? (
              <>
                <ChevronRight size={14} className="text-muted" />
                <button
                  type="button"
                  className={`breadcrumb-btn ${selectedNode.kind === 'batch' ? 'current' : ''}`}
                  onClick={() =>
                    setSelectedNode({
                      kind: 'batch',
                      profileId: selectedNode.profileId,
                      batchId: selectedNode.batchId,
                    })
                  }
                >
                  <Layers size={14} style={{ color: 'var(--accent-primary)' }} />
                  <span>批次 {shortId(selectedNode.batchId)} (二级)</span>
                </button>
              </>
            ) : null}

            {selectedNode.kind === 'window' ? (
              <>
                <ChevronRight size={14} className="text-muted" />
                <span className="breadcrumb-btn current">
                  <AppWindow size={14} style={{ color: 'var(--accent-primary)' }} />
                  <span>窗口 #{selectedNode.windowId} (三级)</span>
                </span>
              </>
            ) : null}
          </nav>

          {/* View Mode Selector Dropdown (Matches top-right dropdown in 16651fad!) */}
          <div className="row" style={{ gap: 8 }}>
            <select
              className="select select-sm"
              aria-label="选择网页库视图模式"
              value={viewMode}
              onChange={(e) => {
                const next = e.target.value as LibraryViewMode;
                setViewMode(next);
                setSelectedNode(
                  ctx.selectedProfileId
                    ? { kind: 'profile', profileId: ctx.selectedProfileId }
                    : { kind: 'all' }
                );
              }}
            >
              <option value="tree-site">层级视图: 多级树状结构（Profile → 站点）</option>
              <option value="tree-batch">层级视图: 快照树状结构（Profile → 批次 → 窗口）</option>
              <option value="flat">平铺视图: 去重网页列表</option>
            </select>
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="breadcrumb-stats">
          <div className="breadcrumb-stats-group tabular">
            <span>
              当前层级：<strong style={{ color: 'var(--ink-primary)' }}>{hierarchySummary.levelLabel}</strong>
            </span>
            <span className="breadcrumb-stat-sep">|</span>
            <span>
              包含子节点：<strong style={{ color: 'var(--ink-primary)' }}>{formatNumber(hierarchySummary.childCount)} 个</strong>
            </span>
            <span className="breadcrumb-stat-sep">|</span>
            <span>
              包含网页：<strong style={{ color: 'var(--ink-primary)' }}>{formatNumber(hierarchySummary.pageCount)} 篇</strong>
            </span>
            <span className="breadcrumb-stat-sep">|</span>
            <span>
              归档批次：<strong style={{ color: 'var(--ink-primary)' }}>{formatNumber(counts?.batches ?? hierarchySummary.batchCount)} 批次</strong>
            </span>
          </div>

          {hasActiveFilters ? (
            <div className="row-wrap" style={{ gap: 6 }}>
              {ctx.selectedSite ? (
                <span className="scope-pill">
                  <span>站点：{ctx.selectedSite}</span>
                  <button
                    type="button"
                    onClick={() => ctx.setSelectedSite('')}
                    aria-label="清除站点筛选"
                  >
                    <X size={12} />
                  </button>
                </span>
              ) : null}
              {debouncedQuery ? (
                <span className="scope-pill">
                  <span>关键词：{debouncedQuery}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      setDebouncedQuery('');
                      ctx.setGlobalQuery('');
                    }}
                    aria-label="清除关键词"
                  >
                    <X size={12} />
                  </button>
                </span>
              ) : null}
              <button type="button" className="action-link" onClick={clearAllFilters}>
                清除全部筛选
              </button>
            </div>
          ) : null}
        </div>
      </section>

      {lastRestoredCmd ? (
        <div className="callout callout-emerald">
          <TerminalSquare size={15} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
            <span>
              已向 <strong>{lastRestoredCmd.profileLabel}</strong> 派发恢复命令（
              <code className="mono">{shortId(lastRestoredCmd.id)}</code>）。
            </span>
            <div className="row">
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => ctx.navigate('commands')}
              >
                <span>命令中心</span>
                <ArrowUpRight size={12} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{ width: 24, height: 24 }}
                onClick={() => setLastRestoredCmd(null)}
                aria-label="关闭"
              >
                <X size={12} />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="callout callout-danger" role="alert">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
            <span>加载网页库失败：{error}</span>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={() => void fetchPages()}
            >
              重试
            </button>
          </div>
        </div>
      ) : null}

      {/* Main Content: Split Tree+Cards OR Flat List */}
      {loading ? (
        <div className="card card-padded stack-md">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="skeleton" style={{ height: 74, width: '100%' }} />
          ))}
        </div>
      ) : pages.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<BookOpen size={22} />}
            title={hasActiveFilters ? '没有匹配的归档网页' : '网页库暂无归档记录'}
            description={
              hasActiveFilters
                ? '可尝试缩短关键词或清除当前 Profile / 站点筛选条件后再搜索。'
                : '点击顶部「立刻归档」抓取浏览器标签后，去重网页将按层级汇总于此。'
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
                  onClick={() => ctx.openCaptureModal()}
                >
                  立刻归档
                </button>
              )
            }
          />
        </div>
      ) : viewMode === 'flat' ? (
        <div className="page-card-list">
          {visiblePages.map((page) => (
            <PageDetailCard
              key={page.key}
              page={page}
              expanded={isPageExpanded(page)}
              onToggleExpand={() => togglePageExpand(page)}
              onInspect={(occ) => openInspector(page, occ)}
              onRestore={(occ) =>
                setRestoreTarget({ pageTitle: page.title || page.url, occurrence: occ })
              }
              onFilterSite={(s) => ctx.setSelectedSite(ctx.selectedSite === s ? '' : s)}
              activeSite={ctx.selectedSite}
              inspectedTarget={ctx.inspectedTarget}
            />
          ))}

          {nextCursor ? (
            <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 6 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handleLoadMore()}
                disabled={loadingMore}
              >
                {loadingMore ? <Loader2 size={13} className="spin" /> : null}
                <span>{loadingMore ? '加载中…' : '加载更多归档网页'}</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        /* Split-Pane Multi-Level Hierarchy Workspace (Matches 16651fad!) */
        <div className="hierarchy-split">
          {/* Left Multi-Level Tree Table */}
          <section className="tree-panel" aria-label="多级归档目录树">
            <div className="tree-header">
              <span>层级名称</span>
              <span>层级类型</span>
              <span style={{ textAlign: 'right' }}>网页数</span>
            </div>

            <div className="tree-list">
              {/* Root Node */}
              <button
                type="button"
                className={`tree-row ${selectedNode.kind === 'all' ? 'selected' : ''}`}
                onClick={() => setSelectedNode({ kind: 'all' })}
              >
                <span className="tree-name-cell">
                  <FolderOpen size={15} style={{ color: 'var(--accent-primary)', flexShrink: 0 }} />
                  <strong className="truncate">全部归档</strong>
                </span>
                <span className="tree-type-col">根目录</span>
                <span className="tree-count-col">{formatNumber(pages.length)} 篇网页</span>
              </button>

              {viewMode === 'tree-site'
                ? siteTree.map((profNode) => {
                    const profKey = `p:${profNode.profileId}`;
                    const profOpen = !collapsedTreeKeys.has(profKey);
                    const profSelected =
                      selectedNode.kind === 'profile' &&
                      selectedNode.profileId === profNode.profileId;

                    return (
                      <div key={profKey}>
                        <div
                          className={`tree-row ${profSelected ? 'selected' : ''}`}
                          style={{ cursor: 'pointer' }}
                          onClick={() =>
                            setSelectedNode({ kind: 'profile', profileId: profNode.profileId })
                          }
                        >
                          <span className="tree-name-cell">
                            <button
                              type="button"
                              className="tree-chevron-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleTreeKey(profKey);
                              }}
                              aria-label={profOpen ? '折叠节点' : '展开节点'}
                            >
                              {profOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                            </button>
                            <BrowserIcon browser={profNode.browser} size={16} />
                            <span className="truncate" style={{ fontWeight: 600 }}>
                              {profNode.browser} - {profNode.profileName}
                            </span>
                          </span>
                          <span className="tree-type-col">一级: 工作空间</span>
                          <span className="tree-count-col">
                            {formatNumber(profNode.pageKeys.size)} 篇网页
                          </span>
                        </div>

                        {profOpen
                          ? profNode.siteList.map((sNode, idx) => {
                              const isLast = idx === profNode.siteList.length - 1;
                              const siteSelected =
                                selectedNode.kind === 'site' &&
                                selectedNode.profileId === profNode.profileId &&
                                selectedNode.site === sNode.site;

                              return (
                                <button
                                  key={`${profKey}:${sNode.site}`}
                                  type="button"
                                  className={`tree-row ${siteSelected ? 'selected' : ''}`}
                                  onClick={() =>
                                    setSelectedNode({
                                      kind: 'site',
                                      profileId: profNode.profileId,
                                      site: sNode.site,
                                    })
                                  }
                                >
                                  <span className="tree-name-cell">
                                    <span className="tree-indent-guides" aria-hidden="true">
                                      <span className="tree-guide-slot" />
                                      <span
                                        className={`tree-guide-slot ${isLast ? 'elbow' : 'line'}`}
                                      />
                                    </span>
                                    <SiteGlyph site={sNode.site} size="sm" />
                                    <span className="truncate">{sNode.site}</span>
                                  </span>
                                  <span className="tree-type-col">二级: 站点</span>
                                  <span className="tree-count-col">
                                    {formatNumber(sNode.pageKeys.size)} 篇网页
                                  </span>
                                </button>
                              );
                            })
                          : null}
                      </div>
                    );
                  })
                : batchTree.map((profNode) => {
                    const profKey = `bp:${profNode.profileId}`;
                    const profOpen = !collapsedTreeKeys.has(profKey);
                    const profSelected =
                      selectedNode.kind === 'profile' &&
                      selectedNode.profileId === profNode.profileId;

                    return (
                      <div key={profKey}>
                        <div
                          className={`tree-row ${profSelected ? 'selected' : ''}`}
                          style={{ cursor: 'pointer' }}
                          onClick={() =>
                            setSelectedNode({ kind: 'profile', profileId: profNode.profileId })
                          }
                        >
                          <span className="tree-name-cell">
                            <button
                              type="button"
                              className="tree-chevron-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleTreeKey(profKey);
                              }}
                              aria-label={profOpen ? '折叠节点' : '展开节点'}
                            >
                              {profOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                            </button>
                            <BrowserIcon browser={profNode.browser} size={16} />
                            <span className="truncate" style={{ fontWeight: 600 }}>
                              {profNode.browser} - {profNode.profileName}
                            </span>
                          </span>
                          <span className="tree-type-col">一级: 工作空间</span>
                          <span className="tree-count-col">
                            {formatNumber(profNode.batches.length)} 批次
                          </span>
                        </div>

                        {profOpen
                          ? profNode.batches.map((b) => {
                              const bKey = `b:${b.id}`;
                              const bOpen = !collapsedTreeKeys.has(bKey);
                              const bSelected =
                                selectedNode.kind === 'batch' && selectedNode.batchId === b.id;
                              const bTabs = b.windows.reduce((s, w) => s + w.tabs.length, 0);

                              return (
                                <div key={bKey}>
                                  <div
                                    className={`tree-row ${bSelected ? 'selected' : ''}`}
                                    style={{ cursor: 'pointer' }}
                                    onClick={() =>
                                      setSelectedNode({
                                        kind: 'batch',
                                        profileId: profNode.profileId,
                                        batchId: b.id,
                                      })
                                    }
                                  >
                                    <span className="tree-name-cell">
                                      <span className="tree-indent-guides" aria-hidden="true">
                                        <span className="tree-guide-slot" />
                                        <span className="tree-guide-slot elbow" />
                                      </span>
                                      <button
                                        type="button"
                                        className="tree-chevron-btn"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          toggleTreeKey(bKey);
                                        }}
                                        aria-label={bOpen ? '折叠批次' : '展开批次'}
                                      >
                                        {bOpen ? (
                                          <ChevronDown size={12} />
                                        ) : (
                                          <ChevronRight size={12} />
                                        )}
                                      </button>
                                      <Folder
                                        size={14}
                                        style={{ color: 'var(--blue-500)', flexShrink: 0 }}
                                      />
                                      <span className="truncate">
                                        快照 {shortId(b.id)} · {formatRelativeTime(b.createdAt)}
                                      </span>
                                    </span>
                                    <span className="tree-type-col">二级: 批次</span>
                                    <span className="tree-count-col">
                                      {formatNumber(bTabs)} 标签
                                    </span>
                                  </div>

                                  {bOpen
                                    ? b.windows.map((win) => {
                                        const wSelected =
                                          selectedNode.kind === 'window' &&
                                          selectedNode.batchId === b.id &&
                                          selectedNode.windowId === win.id;
                                        return (
                                          <button
                                            key={`${bKey}:w:${win.id}`}
                                            type="button"
                                            className={`tree-row ${wSelected ? 'selected' : ''}`}
                                            onClick={() =>
                                              setSelectedNode({
                                                kind: 'window',
                                                profileId: profNode.profileId,
                                                batchId: b.id,
                                                windowId: win.id,
                                              })
                                            }
                                          >
                                            <span className="tree-name-cell">
                                              <span className="tree-indent-guides" aria-hidden="true">
                                                <span className="tree-guide-slot" />
                                                <span className="tree-guide-slot line" />
                                                <span className="tree-guide-slot elbow" />
                                              </span>
                                              <AppWindow
                                                size={13}
                                                style={{ color: 'var(--ink-muted)', flexShrink: 0 }}
                                              />
                                              <span className="truncate">
                                                窗口 #{win.id}
                                                {win.focused ? ' (焦点)' : ''}
                                              </span>
                                            </span>
                                            <span className="tree-type-col">三级: 窗口</span>
                                            <span className="tree-count-col">
                                              {formatNumber(win.tabs.length)} 篇网页
                                            </span>
                                          </button>
                                        );
                                      })
                                    : null}
                                </div>
                              );
                            })
                          : null}
                      </div>
                    );
                  })}
            </div>
          </section>

          {/* Right Panel: Deduplicated Cards under Selected Hierarchy Node */}
          <section className="card" aria-label="当前层级网页列表">
            <div className="card-header">
              <div className="row" style={{ gap: 8 }}>
                <h2 className="card-title">当前层级：{hierarchySummary.currentTitle}</h2>
                <span className="badge badge-blue tabular">
                  {formatNumber(visiblePages.length)} 篇
                </span>
              </div>
              <span className="text-xs text-muted">
                出现 {formatNumber(hierarchySummary.profileCount)} 个 Profile
              </span>
            </div>

            <div className="card-padded page-card-list">
              {visiblePages.length === 0 ? (
                <EmptyState
                  icon={<BookOpen size={20} />}
                  title="当前节点下无匹配网页"
                  description="可点击左侧其他目录节点，或清除顶部搜索关键词。"
                />
              ) : (
                visiblePages.map((page) => (
                  <PageDetailCard
                    key={page.key}
                    page={page}
                    expanded={isPageExpanded(page)}
                    onToggleExpand={() => togglePageExpand(page)}
                    onInspect={(occ) => openInspector(page, occ)}
                    onRestore={(occ) =>
                      setRestoreTarget({ pageTitle: page.title || page.url, occurrence: occ })
                    }
                    onFilterSite={(s) => ctx.setSelectedSite(ctx.selectedSite === s ? '' : s)}
                    activeSite={ctx.selectedSite}
                    inspectedTarget={ctx.inspectedTarget}
                  />
                ))
              )}

              {nextCursor ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ width: '100%', marginTop: 4 }}
                  onClick={() => void handleLoadMore()}
                  disabled={loadingMore}
                >
                  {loadingMore ? <Loader2 size={13} className="spin" /> : null}
                  <span>{loadingMore ? '加载中…' : '加载更多归档网页'}</span>
                </button>
              ) : null}
            </div>
          </section>
        </div>
      )}

      {/* Confirm Restore Dialog */}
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
                记录：<strong>{restoreTarget.pageTitle}</strong>（批次{' '}
                <code className="mono">{shortId(restoreTarget.occurrence.batchId)}</code> ·{' '}
                <code className="mono">
                  W{restoreTarget.occurrence.windowId}/T{restoreTarget.occurrence.tabId}
                </code>
                ）
              </div>
              <div className="text-xs">
                仅按已存 ID 路由至原 Profile 恢复网址与标签顺序，不恢复未提交表单、Cookie 或滚动位置。
              </div>
            </div>
          ) : null
        }
      />
    </div>
  );
}

/* ==========================================================================
   Deduplicated Page Card with Expandable Occurrences (Shared by Tree & Flat)
   ========================================================================== */

function PageDetailCard({
  page,
  expanded,
  onToggleExpand,
  onInspect,
  onRestore,
  onFilterSite,
  activeSite,
  inspectedTarget,
}: {
  page: Page;
  expanded: boolean;
  onToggleExpand: () => void;
  onInspect: (occ: Occurrence) => void;
  onRestore: (occ: Occurrence) => void;
  onFilterSite: (site: string) => void;
  activeSite: string;
  inspectedTarget: ViewProps['ctx']['inspectedTarget'];
}) {
  const urlParts = formatUrlParts(page.url);
  const latestOcc = page.occurrences[0];
  const latestSummary = page.occurrences.find((o) => o.summary)?.summary;
  const uniqueProfiles = Array.from(
    new Map(
      page.occurrences.map((o) => [
        o.profileId,
        { id: o.profileId, name: o.profileName, browser: o.browser },
      ])
    ).values()
  );

  const isSelected = Boolean(
    inspectedTarget &&
      page.occurrences.some(
        (o) =>
          o.batchId === inspectedTarget.batchId &&
          o.windowId === inspectedTarget.windowId &&
          o.tabId === inspectedTarget.tabId
      )
  );

  return (
    <article className={`page-row-card ${isSelected ? 'selected' : ''}`}>
      <div style={{ padding: '14px 16px' }} className="stack-xs">
        {/* Top Row: Icon + Title + Occurrences Count */}
        <div className="row-between" style={{ alignItems: 'flex-start', gap: 12 }}>
          <div className="row" style={{ alignItems: 'flex-start', gap: 11, minWidth: 0, flex: 1 }}>
            <SiteGlyph site={page.site} size="md" />
            <div style={{ minWidth: 0, flex: 1 }} className="stack-xs">
              <div className="row" style={{ gap: 6, minWidth: 0 }}>
                <button
                  type="button"
                  onClick={() => latestOcc && onInspect(latestOcc)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    padding: 0,
                    textAlign: 'left',
                    fontWeight: 700,
                    fontSize: 14.5,
                    color: 'var(--ink-primary)',
                    lineHeight: 1.35,
                  }}
                  className="truncate"
                  title={page.title}
                >
                  {page.title || urlParts.display}
                </button>
                <a
                  href={page.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-ghost btn-icon"
                  style={{ width: 22, height: 22, flexShrink: 0 }}
                  title="在新标签打开链接"
                  aria-label={`打开 ${page.title}`}
                >
                  <ExternalLink size={12} />
                </a>
              </div>

              {/* Source Trail Pills (Matches 16651fad inline hierarchy pills!) */}
              <div className="row-wrap" style={{ gap: 5 }}>
                {uniqueProfiles.map((prof) => (
                  <span key={prof.id} className="tag-chip" style={{ background: 'var(--blue-50)', borderColor: 'var(--blue-200)', color: 'var(--blue-700)' }}>
                    <span
                      className="status-dot"
                      style={{
                        width: 5,
                        height: 5,
                        background:
                          prof.browser === 'Chrome' ? 'var(--blue-600)' : 'var(--emerald-600)',
                      }}
                    />
                    <span>
                      {prof.browser} · {prof.name}
                    </span>
                  </span>
                ))}
                <span className="tag-chip">{formatNumber(page.batches)} 批次</span>
                <span className="tag-chip">{formatNumber(page.windows)} 窗口</span>
                <span className="tag-chip">{formatNumber(page.days)} 天 (UTC)</span>
              </div>

              {latestSummary ? (
                <p
                  className="text-xs text-secondary"
                  style={{
                    lineHeight: 1.55,
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {latestSummary}
                </p>
              ) : (
                <div className="mono text-xs text-muted truncate" title={page.url}>
                  {urlParts.display}
                </div>
              )}
            </div>
          </div>

          <div
            style={{
              fontWeight: 700,
              fontSize: 13,
              color: 'var(--ink-primary)',
              whiteSpace: 'nowrap',
            }}
            className="tabular"
          >
            {formatNumber(page.occurrences.length)} 次归档
          </div>
        </div>

        {/* Footer Row */}
        <div className="row-between" style={{ paddingTop: 4, flexWrap: 'wrap', gap: 8 }}>
          <div className="row-wrap" style={{ gap: 6 }}>
            <button
              type="button"
              className="tag-chip"
              style={
                activeSite === page.site
                  ? {
                      background: 'var(--blue-50)',
                      borderColor: 'var(--blue-500)',
                      color: 'var(--blue-700)',
                    }
                  : undefined
              }
              onClick={() => onFilterSite(page.site)}
              title={`按站点 ${page.site} 筛选`}
            >
              <Globe size={10} />
              <span>{page.site}</span>
            </button>
            <span className="text-xs text-muted" title={formatUtcDateTime(page.latest)}>
              最近归档：{formatRelativeTime(page.latest)}
            </span>
          </div>

          <div className="row-wrap" style={{ gap: 6 }}>
            {latestOcc ? (
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => onInspect(latestOcc)}
              >
                <BookOpenText size={12} />
                <span>检查正文 / 摘要</span>
              </button>
            ) : null}

            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={onToggleExpand}
              aria-expanded={expanded}
            >
              {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              <span>
                {expanded ? '收起记录' : `展开 ${page.occurrences.length} 条记录`}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Expandable Occurrence Source List */}
      {expanded ? (
        <div
          style={{
            borderTop: '1px solid var(--border-subtle)',
            background: 'var(--bg-surface-subtle)',
            padding: '10px 14px 12px',
          }}
          className="stack-xs"
        >
          {page.occurrences.map((occ) => {
            const occKey = `${occ.batchId}:${occ.windowId}:${occ.tabId}`;
            return (
              <div
                key={occKey}
                style={{
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '9px 12px',
                }}
                className="stack-xs"
              >
                <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div className="row-wrap" style={{ gap: 7 }}>
                    <BrowserIcon browser={occ.browser} size={15} />
                    <strong style={{ fontSize: 12.5 }}>{occ.profileName}</strong>
                    <span className="mono-pill" title={`批次 ${occ.batchId}`}>
                      W{occ.windowId} · T{occ.tabId} · #{occ.index + 1}
                    </span>
                    <span className="text-xs text-muted" title={formatUtcDateTime(occ.createdAt)}>
                      {formatLocalDateTime(occ.createdAt)}
                    </span>
                    {occ.pinned ? (
                      <span className="badge badge-amber">
                        <Pin size={10} />
                        <span>固定</span>
                      </span>
                    ) : null}
                    {occ.active ? <span className="badge badge-blue">活动</span> : null}
                    <span className={`badge ${occ.hasText ? 'badge-emerald' : 'badge-neutral'}`}>
                      {occ.hasText ? '含正文' : '无正文'}
                    </span>
                  </div>

                  <div className="row-wrap" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={() => onInspect(occ)}
                    >
                      <BookOpenText size={11} />
                      <span>网页详情</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-xs"
                      onClick={() => onRestore(occ)}
                    >
                      <RotateCcw size={11} />
                      <span>恢复至原 Profile</span>
                    </button>
                  </div>
                </div>

                {occ.summary ? (
                  <div
                    className="row text-xs"
                    style={{
                      background: 'var(--blue-50)',
                      border: '1px solid var(--blue-200)',
                      borderRadius: 'var(--radius-xs)',
                      padding: '6px 9px',
                      alignItems: 'flex-start',
                    }}
                  >
                    <Sparkles
                      size={12}
                      style={{ color: 'var(--accent-primary)', flexShrink: 0, marginTop: 2 }}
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
}
