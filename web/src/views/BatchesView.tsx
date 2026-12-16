import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AppWindow,
  ArrowUpRight,
  BookOpenText,
  ExternalLink,
  Layers,
  Loader2,
  Pin,
  RefreshCw,
  RotateCcw,
  Sparkles,
  TerminalSquare,
  Trash2,
  X,
} from 'lucide-react';
import {
  TabInspectorDrawer,
  type TabInspectorTarget,
} from '../components/TabInspectorDrawer';
import {
  BrowserBadge,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  PageHeader,
} from '../components/ui';
import type { Batch, ContentStatus, RestorePayload, Tab, Window as BatchWindow } from '../types/api';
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

const BATCH_LIMIT = 20;

const CONTENT_STATUS_META: Record<ContentStatus, { label: string; className: string }> = {
  saved: { label: '正文已存', className: 'badge-mint' },
  skipped: { label: '已跳过', className: 'badge-neutral' },
  discarded: { label: '休眠未读', className: 'badge-brass' },
  unavailable: { label: '不可读', className: 'badge-signal' },
};

type PendingRestore =
  | {
      kind: 'batch';
      batch: Batch;
    }
  | {
      kind: 'window';
      batch: Batch;
      win: BatchWindow;
    }
  | {
      kind: 'tab';
      batch: Batch;
      win: BatchWindow;
      tab: Tab;
    };

function countBatchTabs(batch: Batch): number {
  return batch.windows.reduce((sum, w) => sum + w.tabs.length, 0);
}

export function BatchesView({ ctx }: ViewProps) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedBatchId, setSelectedBatchId] = useState<string>('');
  const [detail, setDetail] = useState<Batch | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [inspectorTarget, setInspectorTarget] = useState<TabInspectorTarget | null>(null);
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [lastRestoredCmd, setLastRestoredCmd] = useState<{
    id: string;
    summary: string;
  } | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<Batch | null>(null);
  const [deleting, setDeleting] = useState(false);

  const listSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const profileId = ctx.selectedProfileId || undefined;

  const selectedProfile = useMemo(
    () => ctx.profiles.find((p) => p.id === ctx.selectedProfileId) ?? null,
    [ctx.profiles, ctx.selectedProfileId]
  );

  const loadBatches = useCallback(async () => {
    const seq = ++listSeqRef.current;
    setListLoading(true);
    setListError(null);
    try {
      const res = await ctx.client.listBatches({
        profileId,
        limit: BATCH_LIMIT,
      });
      if (seq !== listSeqRef.current) return;
      setBatches(res.items);
      setNextCursor(res.nextCursor);
      setSelectedBatchId((prev) => {
        if (prev && res.items.some((b) => b.id === prev)) {
          return prev;
        }
        return res.items[0]?.id ?? '';
      });
    } catch (err) {
      if (seq !== listSeqRef.current) return;
      const { title, detail: errDetail } = humanizeApiError(err);
      setListError(`${title}（${errDetail}）`);
    } finally {
      if (seq === listSeqRef.current) {
        setListLoading(false);
      }
    }
  }, [ctx.client, profileId]);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  const loadDetail = useCallback(
    async (batchId: string) => {
      if (!batchId) {
        setDetail(null);
        setDetailError(null);
        return;
      }
      const seq = ++detailSeqRef.current;
      setDetailLoading(true);
      setDetailError(null);
      try {
        // Respect on-demand body loading: do not pass includeText: true
        const fetched = await ctx.client.getBatch(batchId);
        if (seq !== detailSeqRef.current) return;
        setDetail(fetched);
      } catch (err) {
        if (seq !== detailSeqRef.current) return;
        const { title, detail: errDetail } = humanizeApiError(err);
        setDetailError(`${title}（${errDetail}）`);
      } finally {
        if (seq === detailSeqRef.current) {
          setDetailLoading(false);
        }
      }
    },
    [ctx.client]
  );

  useEffect(() => {
    void loadDetail(selectedBatchId);
  }, [selectedBatchId, loadDetail]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const seq = listSeqRef.current;
    setLoadingMore(true);
    try {
      const res = await ctx.client.listBatches({
        profileId,
        limit: BATCH_LIMIT,
        cursor: nextCursor,
      });
      if (seq !== listSeqRef.current) return;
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
      const { title, detail: errDetail } = humanizeApiError(err);
      ctx.toast.error(title, errDetail);
    } finally {
      if (seq === listSeqRef.current) {
        setLoadingMore(false);
      }
    }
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
        scopeLabel = `整批（${batch.windows.length} 窗口 / ${countBatchTabs(batch)} 标签）`;
      } else if (pendingRestore.kind === 'window') {
        payload = { batchId: batch.id, windowId: pendingRestore.win.id };
        scopeLabel = `窗口 #${pendingRestore.win.id}（${pendingRestore.win.tabs.length} 标签）`;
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
      ctx.toast.success(
        '已派发恢复命令',
        `${targetSummary}（命令 ${shortId(cmd.id)}）`
      );
    } catch (err) {
      const { title, detail: errDetail } = humanizeApiError(err);
      ctx.toast.error(title, errDetail);
    } finally {
      setRestoring(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const targetId = deleteTarget.id;
    setDeleting(true);
    try {
      await ctx.client.deleteBatch(targetId);
      ctx.toast.success('已删除归档批次', `批次 ${shortId(targetId)} 及其标签记录已从本机移除`);
      setDeleteTarget(null);
      setBatches((prev) => {
        const remaining = prev.filter((b) => b.id !== targetId);
        if (selectedBatchId === targetId) {
          setSelectedBatchId(remaining[0]?.id ?? '');
        }
        return remaining;
      });
      if (detail?.id === targetId) {
        setDetail(null);
      }
    } catch (err) {
      const { title, detail: errDetail } = humanizeApiError(err);
      ctx.toast.error(title, errDetail);
    } finally {
      setDeleting(false);
    }
  };

  const openInspector = (batch: Batch, win: BatchWindow, tab: Tab) => {
    setInspectorTarget({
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
      <PageHeader
        eyebrow="ARCHIVAL SNAPSHOT BATCHES"
        title={selectedProfile ? `归档批次 · ${selectedProfile.name}` : '归档批次'}
        subtitle="按时间轴检视每次完整窗口与标签快照；支持整批、单窗口或单标签恢复至原 Profile，并按需检视正文与摘要。"
        actions={
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              void loadBatches();
              if (selectedBatchId) void loadDetail(selectedBatchId);
            }}
            disabled={listLoading}
          >
            <RefreshCw size={14} className={listLoading ? 'spin' : undefined} />
            <span>刷新批次</span>
          </button>
        }
      />

      {lastRestoredCmd ? (
        <div className="callout callout-mint">
          <TerminalSquare size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
            <div>
              <strong>恢复命令已入队</strong>：{lastRestoredCmd.summary}（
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

      {listError ? (
        <div className="callout callout-danger">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
            <span>加载归档批次失败：{listError}</span>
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

      {/* Master-Detail Responsive Layout (stacked on narrow screens) */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 18,
          alignItems: 'flex-start',
        }}
      >
        {/* Left Master List */}
        <section
          className="card"
          aria-label="归档批次列表"
          style={{
            flex: '1 1 300px',
            minWidth: 0,
            overflow: 'hidden',
          }}
        >
          <div className="card-header">
            <div>
              <h2 className="card-title">批次目录</h2>
              <div className="card-subtitle">已加载 {formatNumber(batches.length)} 个归档快照</div>
            </div>
          </div>

          {listLoading ? (
            <div className="card-padded stack-sm">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div key={idx} className="skeleton" style={{ height: 68, width: '100%' }} />
              ))}
            </div>
          ) : batches.length === 0 ? (
            <EmptyState
              icon={<Layers size={22} />}
              title="暂无归档批次"
              description="当前配置筛选范围内还没有归档记录。可前往浏览器配置页发起一次归档抓取。"
              action={
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => ctx.navigate('profiles')}
                >
                  前往发起归档
                </button>
              }
            />
          ) : (
            <div className="card-padded stack-xs">
              {batches.map((batch) => {
                const active = batch.id === selectedBatchId;
                const totalTabs = countBatchTabs(batch);
                return (
                  <button
                    key={batch.id}
                    type="button"
                    onClick={() => setSelectedBatchId(batch.id)}
                    aria-current={active ? 'true' : undefined}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '12px 13px',
                      borderRadius: 'var(--radius-sm)',
                      border: active
                        ? '1px solid var(--accent-leaf)'
                        : '1px solid var(--line-subtle)',
                      background: active ? 'rgba(226, 239, 232, 0.45)' : 'var(--bg-elevated)',
                      boxShadow: active ? 'var(--shadow-xs)' : 'none',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      transition:
                        'border-color var(--duration-fast) ease, background-color var(--duration-fast) ease',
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
                        style={{ whiteSpace: 'nowrap' }}
                        title={formatUtcDateTime(batch.createdAt)}
                      >
                        {formatRelativeTime(batch.createdAt)}
                      </span>
                    </div>

                    <div className="row-between text-xs text-secondary">
                      <span className="tabular">
                        {batch.windows.length} 窗口 · {formatNumber(totalTabs)} 标签
                      </span>
                      <span className="mono text-muted">{shortId(batch.id)}</span>
                    </div>

                    <div className="text-xs text-muted">
                      {formatLocalDateTime(batch.createdAt)}
                    </div>
                  </button>
                );
              })}

              {nextCursor ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ width: '100%', marginTop: 6 }}
                  onClick={() => void handleLoadMore()}
                  disabled={loadingMore}
                >
                  {loadingMore ? <Loader2 size={13} className="spin" /> : null}
                  <span>{loadingMore ? '加载中…' : '加载更多批次'}</span>
                </button>
              ) : null}
            </div>
          )}
        </section>

        {/* Right Detail Pane */}
        <section
          aria-label="批次窗口与标签详情"
          style={{
            flex: '2.35 1 min(100%, 540px)',
            minWidth: 0,
          }}
          className="stack-md"
        >
          {detailLoading && !detail ? (
            <div className="card card-padded stack-md">
              <div className="skeleton" style={{ height: 24, width: '50%' }} />
              <div className="skeleton" style={{ height: 14, width: '38%' }} />
              <div className="skeleton" style={{ height: 140, width: '100%' }} />
            </div>
          ) : detailError ? (
            <div className="card card-padded">
              <div className="callout callout-danger">
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
                  <span>加载批次详情失败：{detailError}</span>
                  {selectedBatchId ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={() => void loadDetail(selectedBatchId)}
                    >
                      重试
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : !detail ? (
            <div className="card">
              <EmptyState
                icon={<Layers size={22} />}
                title="请选择一个归档批次"
                description="在左侧批次列表中点击任意快照，即可查看窗口结构、按顺序排列的标签页及恢复选项。"
              />
            </div>
          ) : (
            <>
              {/* Batch Detail Header Card */}
              <div className="card card-padded stack-sm">
                <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                  <div className="stack-xs" style={{ minWidth: 0 }}>
                    <div className="row-wrap">
                      <BrowserBadge browser={detail.browser} />
                      <h2 style={{ fontSize: 18 }}>{detail.profileName}</h2>
                      {detailLoading ? (
                        <Loader2 size={14} className="spin text-muted" />
                      ) : null}
                    </div>
                    <div className="row-wrap text-xs text-secondary">
                      <span>归档于 {formatLocalDateTime(detail.createdAt)}</span>
                      <span>·</span>
                      <span className="mono">{formatUtcDateTime(detail.createdAt)}</span>
                      <span>·</span>
                      <span className="tabular">
                        {detail.windows.length} 个窗口 / {formatNumber(countBatchTabs(detail))} 个标签
                      </span>
                    </div>
                    <div className="row-wrap">
                      <span className="mono-pill" title={detail.id}>
                        批次 ID：{detail.id}
                      </span>
                      <CopyButton value={detail.id} label="复制批次 ID" />
                    </div>
                  </div>

                  <div className="row-wrap">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setPendingRestore({ kind: 'batch', batch: detail })}
                    >
                      <RotateCcw size={14} />
                      <span>恢复整批至原 Profile</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger-soft btn-sm"
                      onClick={() => setDeleteTarget(detail)}
                    >
                      <Trash2 size={14} />
                      <span>删除此批次</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Windows & Ordered Tabs */}
              {detail.windows.length === 0 ? (
                <div className="card">
                  <EmptyState
                    icon={<AppWindow size={20} />}
                    title="此批次不包含窗口快照"
                    description="该批次记录中没有可展示的窗口与标签。"
                  />
                </div>
              ) : (
                detail.windows.map((win) => {
                  const sortedTabs = [...win.tabs].sort((a, b) => a.index - b.index);
                  return (
                    <div key={win.id} className="card" style={{ overflow: 'hidden' }}>
                      <div className="card-header" style={{ flexWrap: 'wrap' }}>
                        <div className="row-wrap">
                          <AppWindow size={15} style={{ color: 'var(--accent-leaf)' }} />
                          <h3 className="card-title" style={{ fontSize: 14.5 }}>
                            窗口 #{win.id}
                          </h3>
                          {win.focused ? (
                            <span className="badge badge-mint">焦点窗口</span>
                          ) : null}
                          <span className="badge badge-neutral tabular">
                            {formatNumber(sortedTabs.length)} 个标签
                          </span>
                        </div>

                        <button
                          type="button"
                          className="btn btn-secondary btn-xs"
                          onClick={() =>
                            setPendingRestore({ kind: 'window', batch: detail, win })
                          }
                        >
                          <RotateCcw size={12} />
                          <span>恢复此窗口</span>
                        </button>
                      </div>

                      {sortedTabs.length === 0 ? (
                        <div className="card-padded text-sm text-muted">此窗口没有标签记录。</div>
                      ) : (
                        <div className="stack-xs" style={{ padding: '10px 14px 14px' }}>
                          {sortedTabs.map((tab) => {
                            const urlParts = formatUrlParts(tab.url);
                            const statusMeta = tab.contentStatus
                              ? CONTENT_STATUS_META[tab.contentStatus]
                              : null;

                            return (
                              <div
                                key={`${win.id}:${tab.id}`}
                                style={{
                                  padding: '10px 12px',
                                  borderRadius: 'var(--radius-sm)',
                                  background: 'var(--bg-elevated)',
                                  border: '1px solid var(--line-subtle)',
                                }}
                                className="stack-xs"
                              >
                                <div
                                  className="row-between"
                                  style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}
                                >
                                  <div
                                    className="row"
                                    style={{
                                      alignItems: 'flex-start',
                                      minWidth: 0,
                                      flex: '1 1 280px',
                                      gap: 10,
                                    }}
                                  >
                                    <span
                                      className="mono-pill"
                                      style={{ marginTop: 1, flexShrink: 0 }}
                                      title={`窗口内序号 index=${tab.index}，tabId=${tab.id}`}
                                    >
                                      #{tab.index + 1}
                                    </span>

                                    <div className="stack-xs" style={{ minWidth: 0, flex: 1, gap: 3 }}>
                                      <div className="row" style={{ gap: 6, minWidth: 0 }}>
                                        <strong
                                          className="truncate"
                                          style={{ fontSize: 13.5, color: 'var(--ink-primary)' }}
                                          title={tab.title || tab.url}
                                        >
                                          {tab.title || urlParts.display}
                                        </strong>
                                        <a
                                          href={tab.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="btn btn-ghost btn-icon"
                                          style={{ width: 22, height: 22, flexShrink: 0 }}
                                          title="在新标签打开链接"
                                          aria-label={`打开 ${tab.title || tab.url}`}
                                        >
                                          <ExternalLink size={12} />
                                        </a>
                                      </div>

                                      <div
                                        className="mono text-xs truncate text-muted"
                                        title={tab.url}
                                      >
                                        {urlParts.display}
                                      </div>

                                      <div className="row-wrap" style={{ gap: 5, marginTop: 2 }}>
                                        <span className="mono-pill" style={{ fontSize: 10.5 }}>
                                          T{tab.id}
                                        </span>
                                        {tab.pinned ? (
                                          <span className="badge badge-brass">
                                            <Pin size={10} />
                                            <span>固定</span>
                                          </span>
                                        ) : null}
                                        {tab.active ? (
                                          <span className="badge badge-mint">活动</span>
                                        ) : null}
                                        {statusMeta ? (
                                          <span className={`badge ${statusMeta.className}`}>
                                            {statusMeta.label}
                                          </span>
                                        ) : null}
                                        <span
                                          className={`badge ${
                                            tab.hasText ? 'badge-mint' : 'badge-neutral'
                                          }`}
                                        >
                                          {tab.hasText ? '含正文' : '无正文'}
                                        </span>
                                        {tab.truncated ? (
                                          <span className="badge badge-signal">已截断</span>
                                        ) : null}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="row-wrap" style={{ gap: 6, flexShrink: 0 }}>
                                    <button
                                      type="button"
                                      className="btn btn-secondary btn-xs"
                                      onClick={() => openInspector(detail, win, tab)}
                                    >
                                      <BookOpenText size={12} />
                                      <span>正文 / 摘要</span>
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-primary btn-xs"
                                      onClick={() =>
                                        setPendingRestore({
                                          kind: 'tab',
                                          batch: detail,
                                          win,
                                          tab,
                                        })
                                      }
                                    >
                                      <RotateCcw size={12} />
                                      <span>恢复标签</span>
                                    </button>
                                  </div>
                                </div>

                                {tab.summary ? (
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
                                    <span style={{ lineHeight: 1.55 }}>{tab.summary}</span>
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </>
          )}
        </section>
      </div>

      {/* Tab Inspector Drawer */}
      <TabInspectorDrawer
        target={inspectorTarget}
        onClose={() => setInspectorTarget(null)}
        ctx={ctx}
      />

      {/* Restore Confirmation Dialog (Batch / Window / Tab) */}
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
                恢复范围：
                {pendingRestore.kind === 'batch' ? (
                  <>
                    整批 <span className="mono">{shortId(pendingRestore.batch.id)}</span>（
                    {pendingRestore.batch.windows.length} 个窗口，共{' '}
                    {formatNumber(countBatchTabs(pendingRestore.batch))} 个标签）
                  </>
                ) : pendingRestore.kind === 'window' ? (
                  <>
                    批次 <span className="mono">{shortId(pendingRestore.batch.id)}</span> 中的窗口{' '}
                    <span className="mono">#{pendingRestore.win.id}</span>（
                    {formatNumber(pendingRestore.win.tabs.length)} 个标签）
                  </>
                ) : (
                  <>
                    <strong>{pendingRestore.tab.title || pendingRestore.tab.url}</strong>（批次{' '}
                    <span className="mono">{shortId(pendingRestore.batch.id)}</span> ·{' '}
                    <span className="mono">
                      W{pendingRestore.win.id}/T{pendingRestore.tab.id}
                    </span>
                    ）
                  </>
                )}
              </div>
              <div className="text-xs" style={{ opacity: 0.9 }}>
                安全与边界说明：TabOOM 严格禁止跨 Profile 恢复，仅按已存 ID 向原配置派发恢复命令；仅恢复 URL、窗口归属、标签顺序、固定与激活状态，
                <strong>不会</strong>恢复表单草稿、Cookie 或页面滚动状态。
              </div>
            </div>
          ) : null
        }
      />

      {/* Delete Batch Danger Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        busy={deleting}
        tone="danger"
        title="删除归档批次"
        confirmLabel="确认永久删除"
        description={
          deleteTarget ? (
            <div className="stack-xs">
              <div>
                即将永久删除{' '}
                <strong>
                  {deleteTarget.browser} · {deleteTarget.profileName}
                </strong>{' '}
                的归档批次 <span className="mono">{shortId(deleteTarget.id)}</span>（
                {deleteTarget.windows.length} 个窗口 / {formatNumber(countBatchTabs(deleteTarget))}{' '}
                个标签）。
              </div>
              <div className="text-xs" style={{ opacity: 0.9 }}>
                此操作会从本机 SQLite 数据库中移除该批次的所有窗口快照、已保存正文与关联记录，且不可撤销。
              </div>
            </div>
          ) : null
        }
      />
    </div>
  );
}
