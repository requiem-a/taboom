import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Layers,
  LayoutDashboard,
  Menu,
  Plug,
  Search,
  Settings2,
  Sparkles,
  TerminalSquare,
  Users,
  X,
} from 'lucide-react';
import { createDemoClient } from './api/demoClient';
import { createHttpClient } from './api/httpClient';
import { loadConnectionConfig, saveConnectionConfig } from './api/storage';
import { ConnectionModal } from './components/ConnectionModal';
import { ToastViewport, useToast } from './components/Toast';
import { BrandMark } from './components/ui';
import type { Capabilities, ConnectionConfig, Profile, TabOomClient } from './types/api';
import type { NavigateOptions, NavRoute, ViewContext } from './types/views';
import { getProfilePresence, humanizeApiError } from './utils/format';
import { BatchesView } from './views/BatchesView';
import { CommandsView } from './views/CommandsView';
import { OverviewView } from './views/OverviewView';
import { PagesView } from './views/PagesView';
import { ProfilesView } from './views/ProfilesView';
import { SummariesView } from './views/SummariesView';

interface NavItemDef {
  route: NavRoute;
  label: string;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItemDef[] = [
  { route: 'overview', label: '总览', icon: LayoutDashboard },
  { route: 'pages', label: '网页库', icon: BookOpen },
  { route: 'batches', label: '归档批次', icon: Layers },
  { route: 'profiles', label: '浏览器配置', icon: Users },
  { route: 'commands', label: '命令中心', icon: TerminalSquare },
  { route: 'summaries', label: 'AI 摘要', icon: Sparkles },
];

export function App() {
  const [config, setConfig] = useState<ConnectionConfig>(() => loadConnectionConfig());
  const [route, setRoute] = useState<NavRoute>('overview');
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const [globalQuery, setGlobalQuery] = useState<string>('');
  const [searchDraft, setSearchDraft] = useState<string>('');
  const [selectedSite, setSelectedSite] = useState<string>('');
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [connectionOk, setConnectionOk] = useState<boolean>(true);
  const [connectionModalOpen, setConnectionModalOpen] = useState<boolean>(false);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const demoClientRef = useRef<TabOomClient | null>(null);
  const { toasts, toast } = useToast();

  const client = useMemo<TabOomClient>(() => {
    if (config.mode === 'demo') {
      if (!demoClientRef.current) {
        demoClientRef.current = createDemoClient();
      }
      return demoClientRef.current;
    }
    return createHttpClient(config.baseUrl, config.token);
  }, [config.mode, config.baseUrl, config.token]);

  const refreshProfiles = useCallback(async () => {
    try {
      const list = await client.listProfiles();
      setProfiles(list);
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
    let active = true;
    void (async () => {
      try {
        const [caps, list] = await Promise.all([
          client.getCapabilities(),
          client.listProfiles(),
        ]);
        if (!active) return;
        setCapabilities(caps);
        setProfiles(list);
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
  }, [client, toast]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const navigate = useCallback((nextRoute: NavRoute, opts?: NavigateOptions) => {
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
    setRoute(nextRoute);
    setMobileNavOpen(false);
  }, []);

  const handleSaveConnection = useCallback(
    (next: ConnectionConfig, verifiedCapabilities?: Capabilities) => {
      saveConnectionConfig(next);
      setConfig(next);
      setSelectedProfileId('');
      setSelectedSite('');
      if (verifiedCapabilities) {
        setCapabilities(verifiedCapabilities);
      }
      setConnectionOk(true);
      if (next.mode === 'live') {
        toast.success('已连接本机 TabOOM 后端', next.baseUrl);
      } else {
        toast.info('已切换至离线演示模式', '所有变更仅在当前浏览器内存中模拟执行');
      }
    },
    [toast]
  );

  const selectedProfile = useMemo(
    () => profiles.find((p) => p.id === selectedProfileId) ?? null,
    [profiles, selectedProfileId]
  );

  const viewContext = useMemo<ViewContext>(
    () => ({
      client,
      mode: config.mode,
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
      navigate,
      refreshProfiles,
      toast,
      capabilities,
      openConnectionModal: () => setConnectionModalOpen(true),
    }),
    [
      client,
      config.mode,
      profiles,
      selectedProfileId,
      globalQuery,
      selectedSite,
      navigate,
      refreshProfiles,
      toast,
      capabilities,
    ]
  );

  const handleGlobalSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = searchDraft.trim();
    setGlobalQuery(cleaned);
    setRoute('pages');
    setMobileNavOpen(false);
  };

  const connectionDotClass =
    config.mode === 'demo'
      ? 'status-dot-demo'
      : connectionOk
        ? 'status-dot-online'
        : 'status-dot-error';

  return (
    <div className="app-shell">
      {mobileNavOpen ? (
        <div
          className="sidebar-backdrop"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      ) : null}

      <aside className={`sidebar ${mobileNavOpen ? 'open' : ''}`} aria-label="主导航栏">
        <div className="sidebar-brand">
          <BrandMark size={34} />
          <div className="sidebar-brand-text">
            <span className="sidebar-brand-title">TabOOM</span>
            <span className="sidebar-brand-sub">Archival Controller</span>
          </div>
        </div>

        <div className="sidebar-scroll">
          <nav aria-label="功能分区">
            <div className="sidebar-section-label">
              <span>工作台</span>
            </div>
            <div className="nav-list">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = route === item.route;
                return (
                  <button
                    key={item.route}
                    type="button"
                    className={`nav-item ${active ? 'active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setRoute(item.route);
                      setMobileNavOpen(false);
                    }}
                  >
                    <Icon size={16} className="nav-icon" />
                    <span>{item.label}</span>
                    {item.route === 'profiles' && profiles.length > 0 ? (
                      <span className="nav-item-badge">{profiles.length}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </nav>

          <div>
            <div className="sidebar-section-label">
              <span>配置筛选范围</span>
              {selectedProfileId ? (
                <button
                  type="button"
                  onClick={() => setSelectedProfileId('')}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: '#E78D6F',
                    fontSize: 11,
                    padding: 0,
                  }}
                >
                  清除
                </button>
              ) : null}
            </div>
            <div className="nav-list">
              <button
                type="button"
                className={`profile-rail-item ${selectedProfileId === '' ? 'active' : ''}`}
                onClick={() => {
                  setSelectedProfileId('');
                  setMobileNavOpen(false);
                }}
              >
                <span className="status-dot status-dot-online" style={{ opacity: 0.7 }} />
                <div className="profile-rail-meta">
                  <span className="profile-rail-name">全部浏览器配置</span>
                  <span className="profile-rail-sub">{profiles.length} 个已登记来源</span>
                </div>
              </button>

              {profiles.map((profile) => {
                const presence = getProfilePresence(profile.lastSeenAt);
                const active = selectedProfileId === profile.id;
                return (
                  <button
                    key={profile.id}
                    type="button"
                    className={`profile-rail-item ${active ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedProfileId(profile.id);
                      setMobileNavOpen(false);
                    }}
                    title={`${profile.browser} · ${profile.name} (${presence.label})`}
                  >
                    <span className={`status-dot ${presence.dotClass}`} />
                    <div className="profile-rail-meta">
                      <span className="profile-rail-name">{profile.name}</span>
                      <span className="profile-rail-sub">
                        <span>{profile.browser}</span>
                        <span>·</span>
                        <span>{presence.label}</span>
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            className="connection-pill"
            onClick={() => setConnectionModalOpen(true)}
          >
            <span className={`status-dot ${connectionDotClass}`} />
            <div className="connection-pill-info">
              <span className="connection-pill-title">
                {config.mode === 'demo'
                  ? '演示模式 · 离线沙盒'
                  : connectionOk
                    ? '本机后端 · 已连接'
                    : '本机后端 · 连接异常'}
              </span>
              <span className="connection-pill-sub">
                {config.mode === 'demo' ? '点击连接 127.0.0.1:43127' : config.baseUrl}
              </span>
            </div>
            <Settings2 size={15} style={{ opacity: 0.75, flexShrink: 0 }} />
          </button>

          <div className="sidebar-footnote">
            <span className="mono">
              {capabilities ? `${capabilities.storage.engine} · API ${capabilities.apiVersion}` : 'Local Controller'}
            </span>
            <button
              type="button"
              onClick={() => setConnectionModalOpen(true)}
              style={{
                border: 'none',
                background: 'transparent',
                color: 'rgba(244, 241, 234, 0.72)',
                padding: 0,
                fontSize: 11,
              }}
            >
              接口能力与说明
            </button>
          </div>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <button
            type="button"
            className="mobile-menu-btn"
            onClick={() => setMobileNavOpen(true)}
            aria-label="打开导航菜单"
          >
            <Menu size={18} />
          </button>

          <form className="search-box" onSubmit={handleGlobalSearchSubmit} role="search">
            <Search size={15} className="search-box-icon" />
            <input
              ref={searchInputRef}
              type="search"
              className="search-box-input"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
              placeholder="检索标题、URL、AI 摘要或已存正文，回车跳转网页库…"
              aria-label="全局检索归档网页"
            />
            {searchDraft ? (
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{
                  position: 'absolute',
                  right: 54,
                  width: 24,
                  height: 24,
                }}
                onClick={() => {
                  setSearchDraft('');
                  setGlobalQuery('');
                }}
                aria-label="清空搜索词"
              >
                <X size={13} />
              </button>
            ) : null}
            <span className="search-kbd">Ctrl K</span>
          </form>

          <div className="topbar-actions">
            {selectedProfile ? (
              <span className="scope-indicator" title="当前视图已按此浏览器配置过滤">
                <span>
                  {selectedProfile.browser} · {selectedProfile.name}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedProfileId('')}
                  aria-label="取消配置过滤"
                >
                  <X size={13} />
                </button>
              </span>
            ) : null}

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setConnectionModalOpen(true)}
            >
              <Plug size={14} />
              <span>{config.mode === 'demo' ? '连接本机后端' : '连接设置'}</span>
            </button>
          </div>
        </header>

        {config.mode === 'demo' ? (
          <div className="demo-banner" role="region" aria-label="演示模式提示">
            <div className="demo-banner-left">
              <span className="demo-tag">Demo Mode</span>
              <span>
                当前正在浏览内置演示归档数据（支持完整状态交互与模拟变更，不触发真实浏览器操作）。
              </span>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-xs"
              onClick={() => setConnectionModalOpen(true)}
            >
              <Plug size={12} />
              <span>连接本机后端</span>
            </button>
          </div>
        ) : null}

        <main className="main-content">
          {route === 'overview' && <OverviewView ctx={viewContext} />}
          {route === 'pages' && <PagesView ctx={viewContext} />}
          {route === 'batches' && <BatchesView ctx={viewContext} />}
          {route === 'profiles' && <ProfilesView ctx={viewContext} />}
          {route === 'commands' && <CommandsView ctx={viewContext} />}
          {route === 'summaries' && <SummariesView ctx={viewContext} />}
        </main>
      </div>

      <ConnectionModal
        open={connectionModalOpen}
        onClose={() => setConnectionModalOpen(false)}
        config={config}
        onSave={handleSaveConnection}
      />

      <ToastViewport toasts={toasts} onDismiss={toast.dismiss} />
    </div>
  );
}

export default App;
