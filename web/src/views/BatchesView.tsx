import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AppWindow,
  Archive,
  ArrowUpRight,
  BookOpenText,
  CheckSquare,
  Download,
  ExternalLink,
  Folder,
  Layers,
  Loader2,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  TerminalSquare,
  Trash2,
  X,
} from 'lucide-react';
import { BrowserIcon, ConfirmDialog, CopyButton, EmptyState } from '../components/ui';
import type { Batch, ContentStatus, RestorePayload, Tab, Window as BatchWindow } from '../types/api';
import type { ViewProps } from '../types/views';
import {
  formatLocalDateTime,
  formatNumber,
  formatUrlParts,
  formatUtcDateTime,
  humanizeApiError,
  shortId,
} from '../utils/format';

type TimeRangeFilter = 'all' | '24h' | '7d' | '30d';

type PendingRestore =
  | { kind: 'batch'; batch: Batch }
  | { kind: 'window'; batch: Batch; win: BatchWindow }
  | { kind: 'tab'; batch: Batch; win: BatchWindow; tab: Tab };

const CONTENT_STATUS_META: Record<ContentStatus, { label: string; className: string }> = {
  saved: { label: '含正文', className: 'badge-emerald' },
  skipped: { label: '已跳过', className: 'badge-neutral' },
  discarded: { label: '休眠未读', className: 'badge-amber' },
  unavailable: { label: '不可读', className: 'badge-orange' },
};

const PAGE_SIZE = 10;

function countBatchTabs(batch: Batch): number {
  return batch.windows.reduce((sum, w) => sum + w.tabs.length, 0);
}

function getBatchTopSites(batch: Batch): string[] {
  const counts = new Map<string, number>();
  for (const w of batch.windows) {
    for (const t of w.tabs) {
      const host = formatUrlParts(t.url).host;
      if (host) counts.set(host, (counts.get(host) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([host]) => host);
}

function getBatchDisplayTitle(batch: Batch): string {
  const firstTab = batch.windows[0]?.tabs[0];
  const topSites = getBatchTopSites(batch);
  if (firstTab?.title) {
    const clean = firstTab.title.length > 26 ? `${firstTab.title.slice(0, 26)}…` : firstTab.title;
    return `${clean}`;
  }
  if (topSites.length > 0) {
    return `${batch.profileName} · ${topSites[0]}`;
  }
  return `${batch.profileName} 归档快照`;
}

export function BatchesView({ ctx }: ViewProps) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [timeRange, setTimeRange] = useState<TimeRangeFilter>('all');
  const [browserFilter, setBrowserFilter] = useState<'all' | 'Chrome' | 'Edge'>('all');
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [pageIdx, setPageIdx] = useState(1);

  const [expandedBatchId, setExpandedBatchId] = useState<string>('');
  const [expandedDetail, setExpandedDetail] = useState<Batch | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [lastRestoredCmd, setLastRestoredCmd] = useState<{
    id: string;
    summary: string;
  } | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<Batch | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const listSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const profileId = ctx.selectedProfileId || undefined;

  const loadBatches = useCallback(async () => {
    const seq = ++listSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await ctx.client.listBatches({
        profileId,
        limit: 50,
      });
      if (seq !== listSeqRef.current) return;
      setBatches(res.items);
      setNextCursor(res.nextCursor);
      setPageIdx(1);
    } catch (err) {
      if (seq !== listSeqRef.current) return;
      const { title, detail } = humanizeApiError(err);
      setError(`${title}（${detail}）`);
    } finally {
      if (seq === listSeqRef.current) setLoading(false);
    }
  }, [ctx.client, profileId]);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches, ctx.refreshDataEpoch]);

  useEffect(() => {
    if (ctx.focusedBatchId && batches.some((b) => b.id === ctx.focusedBatchId)) {
      setBrowserFilter('all');
      setSearchQuery('');
      setTimeRange('all');
      setPageIdx(1);
      setExpandedBatchId(ctx.focusedBatchId);
      ctx.setFocusedBatchId('');
    }
  }, [ctx, batches]);

  useEffect(() => {
    if (!expandedBatchId) {
      setExpandedDetail(null);
      return;
    }
    const seq = ++detailSeqRef.current;
    setDetailLoading(true);
    void (async () => {
      try {
        // Respect on-demand text loading
        const fetched = await ctx.client.getBatch(expandedBatchId);
        if (seq !== detailSeqRef.current) return;
        setExpandedDetail(fetched);
      } catch (err) {
        if (seq !== detailSeqRef.current) return;
        const { title, detail } = humanizeApiError(err);
        ctx.toast.error(title, detail);
      } finally {
        if (seq === detailSeqRef.current) setDetailLoading(false);
      }
    })();
  }, [expandedBatchId, ctx.client, ctx.toast]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await ctx.client.listBatches({
        profileId,
        limit: 50,
        cursor: nextCursor,
      });
      setBatches((prev) => {
        const seen = new Set(prev.map((b) => b.id));
        const merged = [...prev];
        for (const item of res.items) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return merged;
      });
      setNextCursor(res.nextCursor);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setLoadingMore(false);
    }
  };

  const filteredBatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    const cutoff =
      timeRange === '24h'
        ? now - 24 * 3_600_000
        : timeRange === '7d'
          ? now - 7 * 24 * 3_600_000
          : timeRange === '30d'
            ? now - 30 * 24 * 3_600_000
            : 0;

    return batches.filter((b) => {
      if (browserFilter !== 'all' && b.browser !== browserFilter) return false;
      if (cutoff > 0 && b.createdAt < cutoff) return false;
      if (q) {
        const hay = [
          b.id,
          b.profileName,
          b.browser,
          ...b.windows.flatMap((w) => w.tabs.flatMap((t) => [t.title, t.url])),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [batches, searchQuery, timeRange, browserFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredBatches.length / PAGE_SIZE));
  const safePageIdx = Math.min(pageIdx, totalPages);
  const pagedBatches = useMemo(() => {
    const start = (safePageIdx - 1) * PAGE_SIZE;
    return filteredBatches.slice(start, start + PAGE_SIZE);
  }, [filteredBatches, safePageIdx]);

  const summaryStats = useMemo(() => {
    let totalTabs = 0;
    let totalWindows = 0;
    for (const b of filteredBatches) {
      totalWindows += b.windows.length;
      totalTabs += countBatchTabs(b);
    }
    return { totalBatches: filteredBatches.length, totalWindows, totalTabs };
  }, [filteredBatches]);

  const handleExportJson = (items: Batch[]) => {
    const payload = items.length === 1 ? items[0] : { exportedAt: new Date().toISOString(), batches: items };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      items.length === 1
        ? `taboom-batch-${items[0].id.slice(0, 8)}.json`
        : `taboom-batches-${items.length}.json`;
    a.click();
    URL.revokeObjectURL(url);
    ctx.toast.success('已导出归档 JSON', `共导出 ${items.length} 个批次元数据`);
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    setRestoring(true);
    try {
      let payload: RestorePayload;
      let scopeLabel: string;
      const batch = pendingRestore.batch;

      if (pendingRestore.kind === 'batch') {
        payload = { batchId: batch.id };
        scopeLabel = `整批（${batch.windows.length} 窗口 / ${countBatchTabs(batch)} 网页）`;
      } else if (pendingRestore.kind === 'window') {
        payload = { batchId: batch.id, windowId: pendingRestore.win.id };
        scopeLabel = `窗口 #${pendingRestore.win.id}（${pendingRestore.win.tabs.length} 网页）`;
      } else {
        payload = {
          batchId: batch.id,
          windowId: pendingRestore.win.id,
          tabId: pendingRestore.tab.id,
        };
        scopeLabel = `标签 W${pendingRestore.win.id}/T${pendingRestore.tab.id}`;
      }

      const cmd = await ctx.client.createCommand({
        profileId: batch.profileId,
        type: 'restore',
        payload,
      });

      const targetSummary = `${batch.browser} · ${batch.profileName} · ${scopeLabel}`;
      setLastRestoredCmd({ id: cmd.id, summary: targetSummary });
      setPendingRestore(null);
      ctx.bumpDataEpoch();
      ctx.toast.success('已派发恢复命令', `${targetSummary}（命令 ${shortId(cmd.id)}）`);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setRestoring(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    setDeleting(true);
    try {
      await ctx.client.deleteBatch(id);
      setBatches((prev) => prev.filter((b) => b.id !== id));
      if (expandedBatchId === id) {
        setExpandedBatchId('');
        setExpandedDetail(null);
      }
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setDeleteTarget(null);
      ctx.bumpDataEpoch();
      ctx.toast.success('已删除归档批次', `批次 ${shortId(id)} 已从本机移除`);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmBulkDelete = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    setDeleting(true);
    try {
      for (const id of ids) {
        await ctx.client.deleteBatch(id);
      }
      setBatches((prev) => prev.filter((b) => !selectedIds.has(b.id)));
      if (selectedIds.has(expandedBatchId)) {
        setExpandedBatchId('');
        setExpandedDetail(null);
      }
      setSelectedIds(new Set());
      setBulkDeleteOpen(false);
      ctx.bumpDataEpoch();
      ctx.toast.success(`已批量删除 ${ids.length} 个归档批次`);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setDeleting(false);
    }
  };

  const openInspector = (batch: Batch, win: BatchWindow, tab: Tab) => {
    ctx.inspectTab({
      batchId: batch.id,
      windowId: win.id,
      tabId: tab.id,
      profileId: batch.profileId,
      profileName: batch.profileName,
      browser: batch.browser,
      url: tab.url,
      title: tab.title || tab.url,
      createdAt: batch.createdAt,
      index: tab.index,
      pinned: tab.pinned,
      active: tab.active,
      hasText: tab.hasText,
      truncated: tab.truncated,
      contentStatus: tab.contentStatus,
      summary: tab.summary,
    });
  };

  return (
    <div className="stack-lg">
      {/* Page Title */}
      <div className="view-header">
        <h1 className="view-title">归档批次</h1>
      </div>

      {/* Top Summary + Filter Toolbar Card (Matches a02bb8f9 reference layout!) */}
      <section className="card" style={{ overflow: 'hidden' }} aria-label="归档批次概览与筛选">
        <div className="batches-summary-bar">
          <div className="row-wrap tabular" style={{ gap: 16, fontSize: 13.5 }}>
            <span className="row" style={{ gap: 7, fontWeight: 700, color: 'var(--ink-primary)' }}>
              <Folder size={16} style={{ color: 'var(--ink-secondary)' }} />
              <span>全部归档批次</span>
            </span>
            <span className="text-secondary">
              累计批次：<strong style={{ color: 'var(--ink-primary)' }}>{formatNumber(summaryStats.totalBatches)}</strong>
            </span>
            <span className="row text-secondary" style={{ gap: 5 }}>
              <span className="status-dot status-dot-online" />
              <span>
                已落盘：<strong style={{ color: 'var(--ink-primary)' }}>{formatNumber(summaryStats.totalBatches)}</strong>
              </span>
            </span>
            <span className="row text-secondary" style={{ gap: 5 }}>
              <span className="status-dot status-dot-blue" />
              <span>
                窗口快照：<strong style={{ color: 'var(--ink-primary)' }}>{formatNumber(summaryStats.totalWindows)}</strong>
              </span>
            </span>
            <span className="text-secondary">
              归档网页总数：<strong style={{ color: 'var(--ink-primary)' }}>{formatNumber(summaryStats.totalTabs)} 篇</strong>
            </span>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => ctx.openCaptureModal()}
          >
            <Plus size={14} />
            <span>新建归档批次</span>
          </button>
        </div>

        <div className="batches-filter-bar">
          <div className="row-wrap" style={{ gap: 8, flex: 1 }}>
            <div style={{ position: 'relative', minWidth: 220, flex: '0 1 280px' }}>
              <Search
                size={13}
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
                style={{ width: '100%', paddingLeft: 30 }}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPageIdx(1);
                }}
                placeholder="搜索批次名称/ID/网页..."
                aria-label="搜索归档批次"
              />
            </div>

            <select
              className="select select-sm"
              aria-label="时间范围筛选"
              value={timeRange}
              onChange={(e) => {
                setTimeRange(e.target.value as TimeRangeFilter);
                setPageIdx(1);
              }}
            >
              <option value="all">时间范围：全部</option>
              <option value="24h">时间范围：最近 24 小时</option>
              <option value="7d">时间范围：最近 7 天</option>
              <option value="30d">时间范围：最近 30 天</option>
            </select>

            <select
              className="select select-sm"
              aria-label="浏览器筛选"
              value={browserFilter}
              onChange={(e) => {
                setBrowserFilter(e.target.value as 'all' | 'Chrome' | 'Edge');
                setPageIdx(1);
              }}
            >
              <option value="all">浏览器：全部</option>
              <option value="Chrome">浏览器：Chrome</option>
              <option value="Edge">浏览器：Edge</option>
            </select>
          </div>

          <div className="row" style={{ gap: 8 }}>
            <button
              type="button"
              className={`btn btn-sm ${bulkMode ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => {
                setBulkMode((v) => !v);
                setSelectedIds(new Set());
              }}
            >
              <CheckSquare size={13} />
              <span>批量操作</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void loadBatches()}
              disabled={loading}
            >
              <RefreshCw size={13} className={loading ? 'spin' : undefined} />
              <span>刷新</span>
            </button>
          </div>
        </div>

        {/* Bulk Selection Bar */}
        {bulkMode && selectedIds.size > 0 ? (
          <div
            className="row-between"
            style={{
              padding: '9px 18px',
              background: 'var(--blue-50)',
              borderTop: '1px solid var(--blue-200)',
              flexWrap: 'wrap',
            }}
          >
            <span className="text-sm" style={{ fontWeight: 600, color: 'var(--blue-700)' }}>
              已选择 {selectedIds.size} 个归档批次
            </span>
            <div className="row" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() =>
                  handleExportJson(batches.filter((b) => selectedIds.has(b.id)))
                }
              >
                <Download size={12} />
                <span>批量导出 JSON</span>
              </button>
              <button
                type="button"
                className="btn btn-danger-soft btn-xs"
                onClick={() => setBulkDeleteOpen(true)}
              >
                <Trash2 size={12} />
                <span>批量删除</span>
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {lastRestoredCmd ? (
        <div className="callout callout-emerald">
          <TerminalSquare size={15} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
            <span>
              <strong>恢复命令已入队</strong>：{lastRestoredCmd.summary}（
              <code className="mono">{shortId(lastRestoredCmd.id)}</code>）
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
            <span>加载归档批次失败：{error}</span>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={() => void loadBatches()}
            >
              重试
            </button>
          </div>
        </div>
      ) : null}

      {/* Structured Batches Table Card (Matches a02bb8f9!) */}
      <section className="card" style={{ overflow: 'hidden' }} aria-label="归档批次数据表">
        {loading ? (
          <div className="card-padded stack-sm">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="skeleton" style={{ height: 52, width: '100%' }} />
            ))}
          </div>
        ) : pagedBatches.length === 0 ? (
          <EmptyState
            icon={<Layers size={22} />}
            title={batches.length === 0 ? '暂无归档批次' : '没有符合筛选条件的批次'}
            description={
              batches.length === 0
                ? '点击上方「新建归档批次」向任意已登记浏览器配置发起首次标签归档。'
                : '可以清空搜索词或调整时间范围与浏览器筛选。'
            }
            action={
              batches.length === 0 ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => ctx.openCaptureModal()}
                >
                  <Plus size={14} />
                  <span>新建归档批次</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setSearchQuery('');
                    setTimeRange('all');
                    setBrowserFilter('all');
                  }}
                >
                  重置筛选
                </button>
              )
            }
          />
        ) : (
          <>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    {bulkMode ? (
                      <th style={{ width: 42 }}>
                        <input
                          type="checkbox"
                          aria-label="全选当前页"
                          checked={
                            pagedBatches.length > 0 &&
                            pagedBatches.every((b) => selectedIds.has(b.id))
                          }
                          onChange={(e) => {
                            const next = new Set(selectedIds);
                            if (e.target.checked) {
                              pagedBatches.forEach((b) => next.add(b.id));
                            } else {
                              pagedBatches.forEach((b) => next.delete(b.id));
                            }
                            setSelectedIds(next);
                          }}
                        />
                      </th>
                    ) : null}
                    <th>批次名称</th>
                    <th>归档范围 / 层级</th>
                    <th>归档网页数</th>
                    <th>创建时间</th>
                    <th>状态</th>
                    <th style={{ textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedBatches.map((batch) => {
                    const tabCount = countBatchTabs(batch);
                    const topSites = getBatchTopSites(batch);
                    const isExpanded = expandedBatchId === batch.id;
                    const displayTitle = getBatchDisplayTitle(batch);

                    return (
                      <Fragment key={batch.id}>
                        <tr className="data-row">
                          {bulkMode ? (
                            <td>
                              <input
                                type="checkbox"
                                checked={selectedIds.has(batch.id)}
                                onChange={(e) => {
                                  const next = new Set(selectedIds);
                                  if (e.target.checked) next.add(batch.id);
                                  else next.delete(batch.id);
                                  setSelectedIds(next);
                                }}
                                aria-label={`选择批次 ${batch.id}`}
                              />
                            </td>
                          ) : null}

                          <td>
                            <div className="row" style={{ gap: 10 }}>
                              <span
                                style={{
                                  width: 30,
                                  height: 30,
                                  borderRadius: 8,
                                  background: isExpanded ? 'var(--blue-50)' : '#F3F6FA',
                                  border: isExpanded
                                    ? '1px solid var(--blue-200)'
                                    : '1px solid var(--border-subtle)',
                                  color: isExpanded
                                    ? 'var(--accent-primary)'
                                    : 'var(--ink-secondary)',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  flexShrink: 0,
                                }}
                              >
                                <Archive size={14} />
                              </span>
                              <div style={{ minWidth: 0 }}>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedBatchId(isExpanded ? '' : batch.id)
                                  }
                                  style={{
                                    border: 'none',
                                    background: 'transparent',
                                    padding: 0,
                                    textAlign: 'left',
                                    fontWeight: 600,
                                    fontSize: 13.5,
                                    color: 'var(--ink-primary)',
                                  }}
                                  className="truncate"
                                >
                                  {displayTitle}
                                </button>
                                <div className="mono text-xs text-muted">
                                  #{shortId(batch.id)}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td>
                            <div className="row-wrap" style={{ gap: 5, maxWidth: 320 }}>
                              <span className="tag-chip">
                                <BrowserIcon browser={batch.browser} size={12} />
                                <span>
                                  {batch.browser} - {batch.profileName}
                                </span>
                              </span>
                              <span
                                className="tag-chip"
                                style={{
                                  background: 'var(--blue-50)',
                                  borderColor: 'var(--blue-200)',
                                  color: 'var(--blue-700)',
                                }}
                              >
                                <AppWindow size={11} />
                                <span>{batch.windows.length} 个窗口</span>
                              </span>
                              {topSites.map((s) => (
                                <span key={s} className="tag-chip">
                                  {s}
                                </span>
                              ))}
                            </div>
                          </td>

                          <td className="tabular" style={{ whiteSpace: 'nowrap', fontWeight: 500 }}>
                            {formatNumber(tabCount)} 篇网页
                          </td>

                          <td
                            className="tabular text-secondary"
                            style={{ whiteSpace: 'nowrap', fontSize: 12.5 }}
                            title={formatUtcDateTime(batch.createdAt)}
                          >
                            {formatLocalDateTime(batch.createdAt)}
                          </td>

                          <td>
                            <span className="badge badge-emerald">
                              <span className="status-dot status-dot-online" />
                              <span>已完成</span>
                            </span>
                          </td>

                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <div className="row" style={{ justifyContent: 'flex-end', gap: 2 }}>
                              <button
                                type="button"
                                className="action-link"
                                onClick={() => setExpandedBatchId(isExpanded ? '' : batch.id)}
                              >
                                {isExpanded ? '收起详情' : '查看详情'}
                              </button>
                              <button
                                type="button"
                                className="action-link"
                                onClick={() => setPendingRestore({ kind: 'batch', batch })}
                              >
                                恢复整批
                              </button>
                              <button
                                type="button"
                                className="action-link"
                                onClick={() => handleExportJson([batch])}
                              >
                                导出
                              </button>
                              <button
                                type="button"
                                className="action-link danger"
                                onClick={() => setDeleteTarget(batch)}
                              >
                                删除
                              </button>
                            </div>
                          </td>
                        </tr>

                        {/* Expandable Batch Window & Tab Snapshot Detail */}
                        {isExpanded ? (
                          <tr className="expanded-row">
                            <td colSpan={bulkMode ? 7 : 6}>
                              <div className="stack-md">
                                <div className="row-between" style={{ flexWrap: 'wrap' }}>
                                  <div className="row-wrap" style={{ gap: 8 }}>
                                    <span className="mono-pill">批次 ID：{batch.id}</span>
                                    <CopyButton value={batch.id} label="复制 ID" />
                                    <span className="text-xs text-muted">
                                      UTC：{formatUtcDateTime(batch.createdAt)}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-xs"
                                    onClick={() =>
                                      setPendingRestore({
                                        kind: 'batch',
                                        batch: expandedDetail ?? batch,
                                      })
                                    }
                                  >
                                    <RotateCcw size={12} />
                                    <span>恢复整批至原 Profile</span>
                                  </button>
                                </div>

                                {detailLoading && !expandedDetail ? (
                                  <div className="row text-xs text-muted">
                                    <Loader2 size={14} className="spin" />
                                    <span>正在加载窗口与标签明细…</span>
                                  </div>
                                ) : (
                                  (expandedDetail ?? batch).windows.map((win) => {
                                    const sortedTabs = [...win.tabs].sort(
                                      (a, b) => a.index - b.index
                                    );
                                    return (
                                      <div
                                        key={win.id}
                                        className="card"
                                        style={{ overflow: 'hidden' }}
                                      >
                                        <div
                                          className="card-header"
                                          style={{ padding: '10px 14px' }}
                                        >
                                          <div className="row-wrap" style={{ gap: 7 }}>
                                            <AppWindow
                                              size={14}
                                              style={{ color: 'var(--accent-primary)' }}
                                            />
                                            <strong style={{ fontSize: 13 }}>
                                              窗口 #{win.id}
                                            </strong>
                                            {win.focused ? (
                                              <span className="badge badge-blue">焦点窗口</span>
                                            ) : null}
                                            <span className="badge badge-neutral tabular">
                                              {sortedTabs.length} 个标签
                                            </span>
                                          </div>
                                          <button
                                            type="button"
                                            className="btn btn-secondary btn-xs"
                                            onClick={() =>
                                              setPendingRestore({
                                                kind: 'window',
                                                batch: expandedDetail ?? batch,
                                                win,
                                              })
                                            }
                                          >
                                            <RotateCcw size={11} />
                                            <span>恢复此窗口</span>
                                          </button>
                                        </div>

                                        <div
                                          className="stack-xs"
                                          style={{ padding: '10px 14px 12px' }}
                                        >
                                          {sortedTabs.map((tab) => {
                                            const urlParts = formatUrlParts(tab.url);
                                            const statusMeta = tab.contentStatus
                                              ? CONTENT_STATUS_META[tab.contentStatus]
                                              : null;
                                            return (
                                              <div
                                                key={`${win.id}:${tab.id}`}
                                                style={{
                                                  padding: '9px 11px',
                                                  borderRadius: 'var(--radius-sm)',
                                                  background: 'var(--bg-surface-subtle)',
                                                  border: '1px solid var(--border-subtle)',
                                                }}
                                                className="stack-xs"
                                              >
                                                <div
                                                  className="row-between"
                                                  style={{ flexWrap: 'wrap', gap: 8 }}
                                                >
                                                  <div
                                                    className="row"
                                                    style={{ minWidth: 0, flex: '1 1 280px' }}
                                                  >
                                                    <span className="mono-pill">
                                                      #{tab.index + 1}
                                                    </span>
                                                    <div style={{ minWidth: 0, flex: 1 }}>
                                                      <div className="row" style={{ gap: 5 }}>
                                                        <strong
                                                          className="truncate"
                                                          style={{ fontSize: 13 }}
                                                          title={tab.title || tab.url}
                                                        >
                                                          {tab.title || urlParts.display}
                                                        </strong>
                                                        <a
                                                          href={tab.url}
                                                          target="_blank"
                                                          rel="noopener noreferrer"
                                                          className="btn btn-ghost btn-icon"
                                                          style={{ width: 20, height: 20 }}
                                                          title="在新标签打开"
                                                        >
                                                          <ExternalLink size={11} />
                                                        </a>
                                                      </div>
                                                      <div className="mono text-xs text-muted truncate">
                                                        {urlParts.display}
                                                      </div>
                                                    </div>
                                                  </div>

                                                  <div className="row-wrap" style={{ gap: 5 }}>
                                                    {tab.pinned ? (
                                                      <span className="badge badge-amber">
                                                        <Pin size={10} />
                                                        <span>固定</span>
                                                      </span>
                                                    ) : null}
                                                    {tab.active ? (
                                                      <span className="badge badge-blue">活动</span>
                                                    ) : null}
                                                    {statusMeta ? (
                                                      <span className={`badge ${statusMeta.className}`}>
                                                        {statusMeta.label}
                                                      </span>
                                                    ) : null}
                                                    <button
                                                      type="button"
                                                      className="btn btn-secondary btn-xs"
                                                      onClick={() =>
                                                        openInspector(
                                                          expandedDetail ?? batch,
                                                          win,
                                                          tab
                                                        )
                                                      }
                                                    >
                                                      <BookOpenText size={11} />
                                                      <span>网页详情</span>
                                                    </button>
                                                    <button
                                                      type="button"
                                                      className="btn btn-primary btn-xs"
                                                      onClick={() =>
                                                        setPendingRestore({
                                                          kind: 'tab',
                                                          batch: expandedDetail ?? batch,
                                                          win,
                                                          tab,
                                                        })
                                                      }
                                                    >
                                                      <RotateCcw size={11} />
                                                      <span>恢复</span>
                                                    </button>
                                                  </div>
                                                </div>

                                                {tab.summary ? (
                                                  <div
                                                    className="row text-xs"
                                                    style={{
                                                      background: 'var(--blue-50)',
                                                      border: '1px solid var(--blue-200)',
                                                      borderRadius: 'var(--radius-xs)',
                                                      padding: '5px 8px',
                                                      alignItems: 'flex-start',
                                                    }}
                                                  >
                                                    <Sparkles
                                                      size={11}
                                                      style={{
                                                        color: 'var(--accent-primary)',
                                                        marginTop: 2,
                                                        flexShrink: 0,
                                                      }}
                                                    />
                                                    <span>{tab.summary}</span>
                                                  </div>
                                                ) : null}
                                              </div>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    );
                                  })
                                )}
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Clean Bottom Pagination Bar (Matches a02bb8f9!) */}
            <div className="pagination-bar">
              <button
                type="button"
                className="page-num-btn"
                disabled={safePageIdx <= 1}
                onClick={() => setPageIdx((p) => Math.max(1, p - 1))}
              >
                上一页
              </button>
              {Array.from({ length: totalPages }).map((_, i) => {
                const n = i + 1;
                return (
                  <button
                    key={n}
                    type="button"
                    className={`page-num-btn ${safePageIdx === n ? 'active' : ''}`}
                    onClick={() => setPageIdx(n)}
                  >
                    {n}
                  </button>
                );
              })}
              <button
                type="button"
                className="page-num-btn"
                disabled={safePageIdx >= totalPages}
                onClick={() => setPageIdx((p) => Math.min(totalPages, p + 1))}
              >
                下一页
              </button>

              {nextCursor ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() => void handleLoadMore()}
                  disabled={loadingMore}
                >
                  {loadingMore ? <Loader2 size={12} className="spin" /> : null}
                  <span>加载更多</span>
                </button>
              ) : null}

              <span className="text-xs text-muted tabular">
                共 {formatNumber(filteredBatches.length)} 个批次 · 每页 {PAGE_SIZE} 条
              </span>
            </div>
          </>
        )}
      </section>

      {/* Restore Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(pendingRestore)}
        onClose={() => setPendingRestore(null)}
        onConfirm={handleConfirmRestore}
        busy={restoring}
        tone="primary"
        title={
          pendingRestore?.kind === 'batch'
            ? '恢复整批至原 Profile'
            : pendingRestore?.kind === 'window'
              ? '恢复此窗口至原 Profile'
              : '恢复此标签至原 Profile'
        }
        confirmLabel="确认派发恢复命令"
        description={
          pendingRestore ? (
            <div className="stack-xs">
              <div>
                目标原配置：
                <strong>
                  {pendingRestore.batch.browser} · {pendingRestore.batch.profileName}
                </strong>
              </div>
              <div className="text-xs">
                {pendingRestore.kind === 'batch'
                  ? `将恢复整批共 ${pendingRestore.batch.windows.length} 个窗口、${countBatchTabs(
                      pendingRestore.batch
                    )} 个网页。`
                  : pendingRestore.kind === 'window'
                    ? `将恢复窗口 #${pendingRestore.win.id} 中的 ${pendingRestore.win.tabs.length} 个网页。`
                    : `将恢复标签「${pendingRestore.tab.title || pendingRestore.tab.url}」（W${pendingRestore.win.id}/T${pendingRestore.tab.id}）。`}
              </div>
              <div className="text-xs">
                说明：仅按已存 ID 路由至原 Profile 恢复，不恢复表单草稿、Cookie 或滚动位置。
              </div>
            </div>
          ) : null
        }
      />

      {/* Single Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        busy={deleting}
        tone="danger"
        title="确认删除此归档批次？"
        confirmLabel="确认永久删除"
        description={
          deleteTarget ? (
            <div>
              即将永久删除 <strong>{deleteTarget.profileName}</strong> 的批次{' '}
              <code className="mono">{shortId(deleteTarget.id)}</code>（含{' '}
              {deleteTarget.windows.length} 个窗口、{countBatchTabs(deleteTarget)}{' '}
              个标签及关联正文），操作不可撤销。
            </div>
          ) : null
        }
      />

      {/* Bulk Delete Confirmation */}
      <ConfirmDialog
        open={bulkDeleteOpen}
        onClose={() => setBulkDeleteOpen(false)}
        onConfirm={handleConfirmBulkDelete}
        busy={deleting}
        tone="danger"
        title={`确认批量删除 ${selectedIds.size} 个批次？`}
        confirmLabel="确认批量删除"
        description={
          <div>
            将从本机 SQLite 永久删除选中的 <strong>{selectedIds.size}</strong>{' '}
            个归档批次及其全部标签和正文快照，操作不可撤销。
          </div>
        }
      />
    </div>
  );
}
