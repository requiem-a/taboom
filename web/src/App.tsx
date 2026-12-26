import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Bell,
  ChevronLeft,
  ChevronRight,
  Download,
  Folder,
  Globe,
  HelpCircle,
  Home,
  Loader2,
  PanelLeft,
  Radio,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  PanelsTopLeft,
  X,
} from 'lucide-react';
import { createHttpClient } from './api/httpClient';
import { DEFAULT_BASE_URL, loadConnectionConfig, saveConnectionConfig } from './api/storage';
import { clearDevSession, fetchDevSession } from './api/devSession';
import { trustedBackendBaseUrl, verifyEndpoint } from './api/discovery';
import { BrowserSetup } from './components/BrowserSetup';
import { ConnectionModal } from './components/ConnectionModal';
import { CaptureFeedback, isPendingCapture } from './components/CaptureFeedback';
import { QuickCaptureModal } from './components/QuickCaptureModal';
import { useOpenWindows } from './api/useOpenWindows';
import { RightInspectorDock } from './components/TabInspectorDrawer';
import { ToastViewport, useToast } from './components/Toast';
import { BrowserIcon, EmptyState, SiteGlyph, StatusBadge } from './components/ui';
import type {
  Capabilities,
  Command,
  ConnectionConfig,
  Profile,
  Site,
} from './types/api';
import type { NavigateOptions, NavRoute, TabInspectorTarget, ViewContext } from './types/views';
import {
  formatBytes,
  formatNumber,
  formatRelativeTime,
  getProfilePresence,
  humanizeApiError,
} from './utils/format';
import { BatchesView } from './views/BatchesView';
import { CommandsView } from './views/CommandsView';
import { OverviewView } from './views/OverviewView';
import { PagesView } from './views/PagesView';
import { ProfilesView } from './views/ProfilesView';
import { SummariesView } from './views/SummariesView';
import { WindowsView } from './views/WindowsView';

interface NavDef {
  route: NavRoute;
  label: string;
  icon: typeof Home;
}

const NAV_ITEMS: NavDef[] = [
  { route: 'overview', label: '总览', icon: Home },
  { route: 'windows', label: '窗口整理', icon: PanelsTopLeft },
  { route: 'pages', label: '网页库', icon: Folder },
  { route: 'batches', label: '归档批次', icon: Archive },
  { route: 'profiles', label: '浏览器配置', icon: Globe },
  { route: 'commands', label: '命令中心', icon: Terminal },
  { route: 'summaries', label: 'AI 摘要', icon: Sparkles },
];

export function App() {
  const [config, setConfig] = useState<ConnectionConfig>(() => ({...loadConnectionConfig(), token: ''}));
  const [isLaunch] = useState(() => new URLSearchParams(location.search).has('taboom-dev-key'));
  const [launchState, setLaunchState] = useState<'opening'|'opened'|'failed'>('opening');
  const [historyStack, setHistoryStack] = useState<NavRoute[]>(['overview']);
  const [historyIndex, setHistoryIndex] = useState<number>(0);

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth > 768 : true
  );
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const [profileSites, setProfileSites] = useState<Site[]>([]);
  const [recentCommands, setRecentCommands] = useState<Command[]>([]);

  const [globalQuery, setGlobalQuery] = useState<string>('');
  const [searchDraft, setSearchDraft] = useState<string>('');
  const [selectedSite, setSelectedSite] = useState<string>('');
  const [focusedBatchId, setFocusedBatchId] = useState<string>('');
  const [refreshDataEpoch, setRefreshDataEpoch] = useState<number>(0);

  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [connectionOk, setConnectionOk] = useState(false);

  const [connectionModalOpen, setConnectionModalOpen] = useState(false);
  const [autoConnecting, setAutoConnecting] = useState<boolean>(true);
  const [waitingForServer, setWaitingForServer] = useState<boolean>(false);
  const [captureModalOpen, setCaptureModalOpen] = useState<boolean>(false);
  const [captureWindowId, setCaptureWindowId] = useState<number>();
  const [captureInitialProfileId, setCaptureInitialProfileId] = useState<string | undefined>(
    undefined
  );

  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);
  const [inspectedTarget, setInspectedTarget] = useState<TabInspectorTarget | null>(null);

  const [bellOpen, setBellOpen] = useState<boolean>(false);
  const [helpOpen, setHelpOpen] = useState<boolean>(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const { toasts, toast } = useToast();

  const route = historyStack[historyIndex] ?? 'overview';

  const client = useMemo(
    () => createHttpClient(config.baseUrl, config.token),
    [config.baseUrl, config.token]
  );
  const live = useOpenWindows(client, !!config.token && (route === 'windows' || route === 'overview' || captureModalOpen));

  const openConsole = useCallback(async () => {
    setLaunchState('opening');
    try {
      const response = await fetch('/__taboom/open', {
        method: 'POST', headers: {'X-TabOOM-Launch': '1'},
        credentials: 'omit', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      if ([403, 404, 405].includes(response.status) && location.origin === 'http://localhost:5173') {
        // A static preview has no launcher. Continue on the desktop console.
        location.replace('http://127.0.0.1:5173/');
        return;
      }
      setLaunchState(response.status === 204 || response.status === 429 ? 'opened' : 'failed');
    } catch { setLaunchState('failed'); }
  }, []);

  // Never mount an authenticated view until the local endpoint has been verified.
  useEffect(() => {
    let cancelled = false;
    let retry: number | undefined;
    const stored = loadConnectionConfig();
    const session = fetchDevSession();
    async function attempt() {
      const boot = await session;
      if (cancelled) return;
      clearDevSession();
      const token = boot.token ?? stored.token;
      if (token) {
        const preferred = boot.baseUrl || stored.baseUrl;
        const verified = await verifyEndpoint(preferred, token)
          ? preferred : await trustedBackendBaseUrl(token);
        if (cancelled) return;
        if (verified) {
          const next = {baseUrl:verified, token, rememberToken:stored.rememberToken && stored.token === token};
          saveConnectionConfig(next);

          setConfig(next);
          setWaitingForServer(false);
        } else {
          setWaitingForServer(true);
          retry = window.setTimeout(() => void attempt(), 4500);
        }
      }
      if (!token) {
        if (isLaunch) setLaunchState('failed');
        else void openConsole();
      }
      setAutoConnecting(false);
    }
    void attempt();
    return () => {
      cancelled = true;
      if (retry !== undefined) clearTimeout(retry);
    };
  }, [openConsole, isLaunch]);

  const bumpDataEpoch = useCallback(() => {
    setRefreshDataEpoch((n) => n + 1);
  }, []);

  const refreshProfiles = useCallback(async () => {
    try {
      const [list, cmds] = await Promise.all([
        client.listProfiles(),
        client.listCommands({ limit: 20 }),
      ]);
      setProfiles(list);
      setRecentCommands(cmds);
      setConnectionOk(true);
      setSelectedProfileId((prev) =>
        prev && !list.some((item) => item.id === prev) ? '' : prev
      );
    } catch (err) {
      setConnectionOk(false);
      const { title, detail } = humanizeApiError(err);
      toast.error(title, detail);
    }
  }, [client, toast]);

  useEffect(() => {
    if (live.reports?.some(report => !profiles.some(profile => profile.id === report.profileId))) {
      void refreshProfiles();
    }
  }, [live.reports, profiles, refreshProfiles]);

  useEffect(() => {
    if (!config.token) return;
    let active = true;
    void (async () => {
      try {
        const [caps, list, cmds] = await Promise.all([
          client.getCapabilities(),
          client.listProfiles(),
          client.listCommands({ limit: 20 }),
        ]);
        if (!active) return;
        setCapabilities(caps);
        setProfiles(list);
        setRecentCommands(cmds);
        setConnectionOk(true);
        setSelectedProfileId((prev) =>
          prev && !list.some((item) => item.id === prev) ? '' : prev
        );
      } catch (err) {
        if (!active) return;
        setConnectionOk(false);
        const { title, detail } = humanizeApiError(err);
        toast.error(title, detail);
      }
    })();
    return () => {
      active = false;
    };
  }, [client, config.token, refreshDataEpoch, toast]);

  // Fetch top sites for the currently selected Profile to power sidebar quick sub-tree
  useEffect(() => {
    if (!selectedProfileId) {
      setProfileSites([]);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const res = await client.listSites({ profileId: selectedProfileId, limit: 5 });
        if (!active) return;
        setProfileSites(res.items);
      } catch {
        if (active) setProfileSites([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [client, selectedProfileId, refreshDataEpoch]);

  // Global Ctrl+K shortcut & close popovers on Escape
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (event.key === 'Escape') {
        setBellOpen(false);
        setHelpOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const pushRoute = useCallback(
    (nextRoute: NavRoute) => {
      setHistoryStack((prev) => {
        const current = prev[historyIndex];
        if (current === nextRoute) return prev;
        const sliced = prev.slice(0, historyIndex + 1);
        const next = [...sliced, nextRoute];
        setHistoryIndex(next.length - 1);
        return next;
      });
    },
    [historyIndex]
  );

  const navigate = useCallback(
    (nextRoute: NavRoute, opts?: NavigateOptions) => {
      if (opts?.query !== undefined) {
        setGlobalQuery(opts.query);
        setSearchDraft(opts.query);
      }
      if (opts?.site !== undefined) {
        setSelectedSite(opts.site);
      }
      if (opts?.profileId !== undefined) {
        setSelectedProfileId(opts.profileId);
      }
      if (opts?.batchId !== undefined) {
        setFocusedBatchId(opts.batchId);
      }
      pushRoute(nextRoute);
      if (typeof window !== 'undefined' && window.innerWidth <= 768) {
        setSidebarOpen(false);
      }
    },
    [pushRoute]
  );

  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex < historyStack.length - 1;

  const inspectTab = useCallback((target: TabInspectorTarget) => {
    setInspectedTarget(target);
    setInspectorOpen(true);
  }, []);

  const openCaptureModal = useCallback(
    (profileId?: string, windowId?: number) => {
      setCaptureWindowId(windowId);
      setCaptureInitialProfileId(profileId ?? (selectedProfileId || undefined));
      setCaptureModalOpen(true);
    },
    [selectedProfileId]
  );

  const handleGlobalSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = searchDraft.trim();
    setGlobalQuery(cleaned);
    pushRoute('pages');
  };

  const unknownCommandCount = useMemo(
    () => recentCommands.filter((c) => c.status === 'unknown').length,
    [recentCommands]
  );

  const activeCommandCount = useMemo(
    () =>
      recentCommands.filter(
        (c) => c.status === 'queued' || c.status === 'leased' || c.status === 'started'
      ).length,
    [recentCommands]
  );

  const displayHost = useMemo(() => {
    try {
      const parsed = new URL(config.baseUrl);
      return parsed.host;
    } catch {
      return new URL(DEFAULT_BASE_URL).host;
    }
  }, [config.baseUrl]);

  const viewContext = useMemo<ViewContext>(
    () => ({
      client,
      baseUrl: config.baseUrl,
      profiles,
      selectedProfileId,
      setSelectedProfileId,
      globalQuery,
      setGlobalQuery: (q: string) => {
        setGlobalQuery(q);
        setSearchDraft(q);
      },
      selectedSite,
      setSelectedSite,
      focusedBatchId,
      setFocusedBatchId,
      navigate,
      refreshProfiles,
      refreshDataEpoch,
      bumpDataEpoch,
      toast,
      capabilities,
      openConnectionModal: () => setConnectionModalOpen(true),
      openCaptureModal,
      inspectedTarget,
      inspectTab,
    }),
    [
      client,
      config.baseUrl,
      profiles,
      selectedProfileId,
      globalQuery,
      selectedSite,
      focusedBatchId,
      navigate,
      refreshProfiles,
      refreshDataEpoch,
      bumpDataEpoch,
      toast,
      capabilities,
      openCaptureModal,
      inspectedTarget,
      inspectTab,
    ]
  );

  const connectionDialog = (
    <ConnectionModal
      open={connectionModalOpen}
      onClose={() => setConnectionModalOpen(false)}
      config={config}
      online={connectionOk}
    />
  );

  if (autoConnecting) {
    return (
      <main className="workbench-root" style={{ justifyContent: 'center' }}>
        <EmptyState
          icon={<Loader2 size={22} className="spin" />}
          title="正在连接本机服务…"
          description="正在核对本机服务与已有连接。"
        />
      </main>
    );
  }

  if (!config.token) {
    return (
      <main className="workbench-root" style={{ justifyContent: 'center' }}>
        <EmptyState
          icon={waitingForServer ? <Loader2 size={22} className="spin" /> : <Radio size={22} />}
          title={waitingForServer ? '正在等待本机服务…' : launchState === 'opened' ? '请切换到 Edge 控制台' :
            launchState === 'opening' ? '正在打开 Edge…' : '未能打开本机控制台'}
          description={waitingForServer ? '服务恢复后将自动重连。' : launchState === 'failed'
            ? '请确认 TabOOM 本机服务和 Microsoft Edge 可用，然后重试。'
            : '首次连接时，请在扩展页确认本机访问。之后将自动同步窗口和标签页。'}
          action={<button className="btn btn-secondary" disabled={!waitingForServer && launchState === 'opening'}
            onClick={() => void openConsole()}>重新打开控制台</button>}
        />
      </main>
    );
  }

  return (
    <div className="workbench-root">
      {/* Top Application Toolbar (Matches all 3 reference webps) */}
      <header className="topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="topbar-nav-btn"
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? '收起侧边栏' : '展开侧边栏'}
            aria-label={sidebarOpen ? '收起侧边栏' : '展开侧边栏'}
          >
            <PanelLeft size={16} />
          </button>
          <span className="topbar-divider" aria-hidden="true" />
          <button
            type="button"
            className="topbar-nav-btn"
            disabled={!canGoBack}
            onClick={() => setHistoryIndex((idx) => Math.max(0, idx - 1))}
            title="后退"
            aria-label="返回上一视图"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="topbar-nav-btn"
            disabled={!canGoForward}
            onClick={() =>
              setHistoryIndex((idx) => Math.min(historyStack.length - 1, idx + 1))
            }
            title="前进"
            aria-label="前进下一视图"
          >
            <ChevronRight size={16} />
          </button>
        </div>

        {/* Centered Global Search */}
        <form className="topbar-search-form" onSubmit={handleGlobalSearchSubmit} role="search">
          <Search size={14} className="topbar-search-icon" />
          <input
            ref={searchInputRef}
            type="search"
            className="topbar-search-input"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder="搜标题/URL/正文/摘要..."
            aria-label="全局检索归档网页"
          />
          {searchDraft ? (
            <button
              type="button"
              className="topbar-search-clear"
              onClick={() => {
                setSearchDraft('');
                setGlobalQuery('');
              }}
              aria-label="清空检索关键词"
            >
              <X size={11} />
            </button>
          ) : null}
          <span className="topbar-kbd">Ctrl K</span>
        </form>

        {/* Right Primary Actions */}
        <div className="topbar-right">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => openCaptureModal()}
          >
            <Download size={14} />
            <span>立刻归档</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm hide-mobile"
            onClick={() => setConnectionModalOpen(true)}
          >
            <Radio size={14} />
            <span>连接状态</span>
          </button>

          {/* Activity Bell Popover */}
          <div className="popover-anchor">
            <button
              type="button"
              className="topbar-icon-btn"
              onClick={() => {
                setBellOpen((v) => !v);
                setHelpOpen(false);
              }}
              title="命令回执与安全提醒"
              aria-label="查看命令回执与安全提醒"
            >
              <Bell size={16} />
              {unknownCommandCount > 0 || activeCommandCount > 0 ? (
                <span className="topbar-icon-dot" />
              ) : null}
            </button>

            {bellOpen ? (
              <div className="popover-panel" role="dialog" aria-label="近期命令动态">
                <div className="card-header" style={{ padding: '11px 14px' }}>
                  <span style={{ fontWeight: 700, fontSize: 13 }}>命令回执与提醒</span>
                  <button
                    type="button"
                    className="action-link"
                    onClick={() => {
                      setBellOpen(false);
                      navigate('commands');
                    }}
                  >
                    进入命令中心
                  </button>
                </div>
                <div className="stack-xs" style={{ padding: 12, overflowY: 'auto' }}>
                  {unknownCommandCount > 0 ? (
                    <div className="callout callout-orange text-xs">
                      <ShieldAlert size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                      <span>
                        有 {unknownCommandCount} 条 <code className="mono">unknown</code>{' '}
                        命令需人工核对原浏览器窗口，绝不自动重试。
                      </span>
                    </div>
                  ) : null}
                  {recentCommands.slice(0, 5).map((cmd) => {
                    const prof = profiles.find((p) => p.id === cmd.profileId);
                    return (
                      <button
                        key={cmd.id}
                        type="button"
                        onClick={() => {
                          setBellOpen(false);
                          navigate('commands');
                        }}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '8px 10px',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--border-subtle)',
                          background: 'var(--bg-surface-subtle)',
                        }}
                        className="row-between"
                      >
                        <div className="stack-xs" style={{ gap: 2, minWidth: 0 }}>
                          <span style={{ fontSize: 12.5, fontWeight: 600 }} className="truncate">
                            {cmd.type === 'capture' ? '归档抓取' : '原 Profile 恢复'} ·{' '}
                            {prof?.name ?? cmd.profileId.slice(0, 8)}
                          </span>
                          <span className="text-xs text-muted">
                            {formatRelativeTime(cmd.updatedAt)}
                          </span>
                        </div>
                        <StatusBadge status={cmd.status} />
                      </button>
                    );
                  })}
                  {recentCommands.length === 0 ? (
                    <div className="text-xs text-muted" style={{ padding: '14px 4px', textAlign: 'center' }}>
                      暂无近期命令记录
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>

          {/* Help / Capabilities Popover */}
          <div className="popover-anchor">
            <button
              type="button"
              className="topbar-icon-btn"
              onClick={() => {
                setHelpOpen((v) => !v);
                setBellOpen(false);
              }}
              title="本机服务能力与安全边界"
              aria-label="查看服务能力与安全边界"
            >
              <HelpCircle size={16} />
            </button>

            {helpOpen ? (
              <div className="popover-panel" role="dialog" aria-label="本机服务能力说明">
                <div className="card-header" style={{ padding: '11px 14px' }}>
                  <span style={{ fontWeight: 700, fontSize: 13 }}>TabOOM 本机能力与边界</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    style={{ width: 22, height: 22 }}
                    onClick={() => setHelpOpen(false)}
                    aria-label="关闭"
                  >
                    <X size={13} />
                  </button>
                </div>
                <div className="stack-sm" style={{ padding: 14, fontSize: 12.5 }}>
                  <div className="row-between">
                    <span className="text-muted">存储引擎</span>
                    <span className="mono">{capabilities?.storage.engine ?? 'SQLite'} · 本机优先</span>
                  </div>
                  <div className="row-between">
                    <span className="text-muted">单批归档上限</span>
                    <span className="mono">
                      {capabilities ? `${formatNumber(capabilities.archive.maxTabs)} 标签 / ${capabilities.archive.maxWindows} 窗口` : '2,000 标签'}
                    </span>
                  </div>
                  <div className="row-between">
                    <span className="text-muted">单请求体积上限</span>
                    <span className="mono">
                      {capabilities ? formatBytes(capabilities.archive.maxBodyBytes) : '32 MiB'}
                    </span>
                  </div>
                  <div className="row-between">
                    <span className="text-muted">原 Profile 恢复</span>
                    <span className="badge badge-emerald">强制校验</span>
                  </div>
                  <div className="row-between">
                    <span className="text-muted">AI 自动付费重试</span>
                    <span className="badge badge-neutral">已禁用</span>
                  </div>
                  <hr className="divider" />
                  <p className="text-xs text-muted" style={{ lineHeight: 1.6 }}>
                    所有正文按需加载，统计仅反映归档复现频次，无云端账号与遥测。
                  </p>
                </div>
              </div>
            ) : null}
          </div>

          {/* Local Controller Pill */}
          <button
            type="button"
            className="controller-chip"
            onClick={() => setConnectionModalOpen(true)}
            title="查看本机连接状态"
          >
            <span className="controller-chip-avatar">
              <img src="/logo.png" alt="" />
            </span>
            <span className="controller-chip-text">
              <span className="controller-chip-name">本机控制台</span>
              <span className="controller-chip-role">
                {connectionOk ? 'Controller · Live' : '尚未连接'}
              </span>
            </span>
          </button>
        </div>
      </header>

      <CaptureFeedback
        client={client}
        commands={recentCommands}
        profiles={profiles}
        setCommands={setRecentCommands}
        onComplete={bumpDataEpoch}
        navigate={navigate}
      />

      {/* Main 3-Column Workbench Body */}
      <div className="workbench-body">
        {sidebarOpen ? (
          <div
            className="mobile-backdrop"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
        ) : null}

        {/* Left Sidebar */}
        <aside className={`sidebar ${sidebarOpen ? '' : 'collapsed'}`} aria-label="主导航栏">
          <div className="sidebar-brand">
            <div className="sidebar-brand-logo">
              <img src="/logo.png" alt="TabOOM Logo" />
            </div>
            <div>
              <div className="sidebar-brand-title">TabOOM</div>
              <div className="sidebar-brand-sub">智能标签与网页归档</div>
            </div>
          </div>

          <div className="sidebar-scroll">
            {/* Primary Navigation */}
            <nav className="nav-list" aria-label="工作台视图">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = route === item.route;
                return (
                  <button
                    key={item.route}
                    type="button"
                    className={`nav-item ${active ? 'active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => navigate(item.route)}
                  >
                    <Icon size={16} style={{ flexShrink: 0 }} />
                    <span>{item.label}</span>
                    {item.route === 'commands' && unknownCommandCount > 0 ? (
                      <span className="nav-item-badge alert" title="存在 unknown 命令">
                        {unknownCommandCount}
                      </span>
                    ) : item.route === 'profiles' && profiles.length > 0 ? (
                      <span className="nav-item-badge">{profiles.length}</span>
                    ) : null}
                  </button>
                );
              })}
            </nav>

            {/* Multi-Profile Filter & Quick Tree */}
            <div>
              <div className="sidebar-section-header">
                <span>多 Profile 筛选</span>
                {selectedProfileId ? (
                  <button
                    type="button"
                    className="sidebar-section-action"
                    onClick={() => {
                      setSelectedProfileId('');
                      setSelectedSite('');
                    }}
                    title="显示全部 Profile"
                  >
                    <span>全部</span>
                    <X size={12} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="sidebar-section-action"
                    onClick={() => navigate('profiles')}
                    title="管理浏览器配置"
                  >
                    <SlidersHorizontal size={13} />
                  </button>
                )}
              </div>

              <div className="sidebar-profile-group">
                {profiles.length === 0 ? (
                  <div className="text-xs text-muted" style={{ padding: '6px 10px' }}>
                    尚未登记浏览器配置
                  </div>
                ) : (
                  profiles.map((profile) => {
                    const presence = getProfilePresence(profile.lastSeenAt);
                    const active = selectedProfileId === profile.id;

                    return (
                      <div key={profile.id}>
                        <button
                          type="button"
                          className={`sidebar-profile-item ${active ? 'active' : ''}`}
                          onClick={() => {
                            if (active) {
                              setSelectedProfileId('');
                              setSelectedSite('');
                            } else {
                              setSelectedProfileId(profile.id);
                              setSelectedSite('');
                            }
                          }}
                          title={`${profile.browser} · ${profile.name} (${presence.label})`}
                        >
                          <BrowserIcon browser={profile.browser} size={20} />
                          <div className="sidebar-profile-meta">
                            <span className="sidebar-profile-name">
                              {profile.browser} - {profile.name}
                            </span>
                            <span className={`sidebar-profile-status ${presence.state}`}>
                              <span
                                className={`status-dot ${presence.dotClass}`}
                                style={{ width: 6, height: 6 }}
                              />
                              <span>{presence.label}</span>
                            </span>
                          </div>
                        </button>

                        {/* Dynamic Top Sites Sub-tree under Active Profile */}
                        {active && profileSites.length > 0 ? (
                          <div className="sidebar-profile-subtree" aria-label="该配置下的高频站点">
                            {profileSites.map((s) => (
                              <button
                                key={s.site}
                                type="button"
                                className={`sidebar-subtree-item ${
                                  selectedSite === s.site ? 'active' : ''
                                }`}
                                onClick={() =>
                                  navigate('pages', {
                                    profileId: profile.id,
                                    site: selectedSite === s.site ? '' : s.site,
                                  })
                                }
                              >
                                <SiteGlyph site={s.site} size="sm" />
                                <span className="truncate">{s.site}</span>
                                <span className="sidebar-subtree-count">{s.pages}</span>
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Bottom Local Connection Pill (Exact visual match to all 3 webps!) */}
          <div className="sidebar-footer">
            <button
              type="button"
              className={`connection-card ${!connectionOk ? 'error' : ''}`}
              onClick={() => setConnectionModalOpen(true)}
            >
              <span className="connection-card-icon">
                <Radio size={18} />
              </span>
              <span className="connection-card-body">
                <span className="connection-card-host">本机连接: {displayHost}</span>
                <span className="connection-card-mode">
                  {connectionOk ? 'Live 已连接' : '尚未连接 · 点击检查'}
                </span>
              </span>
            </button>
          </div>
        </aside>

        {/* Main Scrollable View Canvas */}
        <main
          className="main-viewport"
          onClick={() => {
            if (bellOpen) setBellOpen(false);
            if (helpOpen) setHelpOpen(false);
          }}
        >
          <div className="main-inner">
            {(route === 'overview' || route === 'profiles') && <BrowserSetup key={config.baseUrl}
              ctx={viewContext} autoPrompt={true} />}
            {route !== 'overview' && route !== 'profiles' && <div hidden aria-hidden="true">
              <BrowserSetup key={config.baseUrl} ctx={viewContext} autoPrompt={true} />
            </div>}
            {route === 'overview' && <OverviewView ctx={viewContext} live={live} />}
            {route === 'windows' && <WindowsView ctx={viewContext} live={live} />}
            {route === 'pages' && <PagesView ctx={viewContext} />}
            {route === 'batches' && <BatchesView ctx={viewContext} />}
            {route === 'profiles' && <ProfilesView ctx={viewContext} />}
            {route === 'commands' && <CommandsView ctx={viewContext} />}
            {route === 'summaries' && <SummariesView ctx={viewContext} />}
          </div>
        </main>

        {/* Right Docked Inspector Panel & Vertical "网页详情" Edge Rail */}
        <RightInspectorDock
          open={inspectorOpen}
          onToggleOpen={() => setInspectorOpen((v) => !v)}
          target={inspectedTarget}
          onClearTarget={() => setInspectedTarget(null)}
          ctx={viewContext}
        />
      </div>

      {/* Modals & Toasts */}
      {connectionDialog}

      {captureModalOpen && <QuickCaptureModal
        live={live}
        initialWindowId={captureWindowId}
        onClose={() => setCaptureModalOpen(false)}
        profiles={profiles}
        initialProfileId={captureInitialProfileId}
        client={client}
        pending={recentCommands.filter(isPendingCapture)}
        onDispatched={cmd => {
          setRecentCommands(previous => [cmd, ...previous.filter(item => item.id !== cmd.id)].slice(0, 20));
          bumpDataEpoch();
        }}
      />}

      <ToastViewport toasts={toasts} onDismiss={toast.dismiss} />
    </div>
  );
}

export default App;
