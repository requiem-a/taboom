import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Clock,
  Edit3,
  ExternalLink,
  Filter,
  FolderOpen,
  Globe,
  Info,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { generateUuid } from '../api/idempotency';
import {
  BrowserIcon,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  Modal,
  PresenceBadge,
} from '../components/ui';
import type { BrowserType, Profile } from '../types/api';
import type { ViewProps } from '../types/views';
import {
  formatLocalDateTime,
  formatRelativeTime,
  getProfilePresence,
  humanizeApiError,
} from '../utils/format';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RevealedTokenBanner {
  profileId: string;
  profileName: string;
  browser: BrowserType;
  token: string;
  reason: 'register' | 'rotate';
}

interface WakeNotice {
  profileId: string;
  profileName: string;
  browser: BrowserType;
  directory: string;
  requestedAt: number;
}

export function ProfilesView({ ctx }: ViewProps) {
  const [refreshing, setRefreshing] = useState(false);

  const [revealedToken, setRevealedToken] = useState<RevealedTokenBanner | null>(null);
  const [wakeNotice, setWakeNotice] = useState<WakeNotice | null>(null);

  const [registerOpen, setRegisterOpen] = useState(false);
  const [regId, setRegId] = useState('');
  const [regBrowser, setRegBrowser] = useState<BrowserType>('Chrome');
  const [regName, setRegName] = useState('');
  const [regDirectory, setRegDirectory] = useState('');
  const [regError, setRegError] = useState<string | null>(null);
  const [regBusy, setRegBusy] = useState(false);

  const [editTarget, setEditTarget] = useState<Profile | null>(null);
  const [editName, setEditName] = useState('');
  const [editDirectory, setEditDirectory] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);

  const [rotateTarget, setRotateTarget] = useState<Profile | null>(null);
  const [rotateBusy, setRotateBusy] = useState(false);
  const [wakingId, setWakingId] = useState<string | null>(null);

  const presenceSummary = useMemo(() => {
    let online = 0;
    let offline = 0;
    for (const p of ctx.profiles) {
      const state = getProfilePresence(p.lastSeenAt).state;
      if (state === 'online' || state === 'recent') online += 1;
      else offline += 1;
    }
    return { total: ctx.profiles.length, online, offline };
  }, [ctx.profiles]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await ctx.refreshProfiles();
    } finally {
      setRefreshing(false);
    }
  };

  const openRegisterModal = () => {
    setRegId('');
    setRegBrowser('Chrome');
    setRegName('');
    setRegDirectory('');
    setRegError(null);
    setRegisterOpen(true);
  };

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const id = regId.trim();
    const name = regName.trim();
    const directory = regDirectory.trim();

    if (!UUID_RE.test(id)) {
      setRegError('请输入合法的标准 UUID（推荐由扩展 initProfile() 生成，或点击右侧生成）。');
      return;
    }
    if (!name) {
      setRegError('请输入 Profile 名称。');
      return;
    }

    setRegError(null);
    setRegBusy(true);
    try {
      const res = await ctx.client.registerProfile({
        id,
        name,
        browser: regBrowser,
        ...(directory ? { directory } : {}),
      });
      await ctx.refreshProfiles();
      setRegisterOpen(false);
      if (res.token) {
        setRevealedToken({
          profileId: res.profile.id,
          profileName: res.profile.name,
          browser: res.profile.browser,
          token: res.token,
          reason: 'register',
        });
        ctx.toast.success(
          `已登记配置「${res.profile.name}」`,
          '一次性扩展令牌已在页面顶部显示，请立即复制保存。'
        );
      } else {
        ctx.toast.info(`已更新配置「${res.profile.name}」`, '该 UUID 已存在，未重新签发令牌。');
      }
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      setRegError(`${title}（${detail}）`);
    } finally {
      setRegBusy(false);
    }
  };

  const openEditModal = (profile: Profile) => {
    setEditTarget(profile);
    setEditName(profile.name);
    setEditDirectory(profile.directory);
    setEditError(null);
  };

  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    const name = editName.trim();
    if (!name) {
      setEditError('Profile 名称不能为空。');
      return;
    }
    setEditError(null);
    setEditBusy(true);
    try {
      const updated = await ctx.client.updateProfile(editTarget.id, {
        name,
        directory: editDirectory.trim(),
      });
      await ctx.refreshProfiles();
      setEditTarget(null);
      ctx.toast.success(`已保存「${updated.name}」`);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      setEditError(`${title}（${detail}）`);
    } finally {
      setEditBusy(false);
    }
  };

  const handleWake = async (profile: Profile) => {
    setWakingId(profile.id);
    try {
      const res = await ctx.client.wakeProfile(profile.id);
      if (res.requested) {
        setWakeNotice({
          profileId: res.profileId,
          profileName: profile.name,
          browser: res.browser,
          directory: res.directory,
          requestedAt: Date.now(),
        });
        ctx.toast.info(
          '已向本机发出启动请求 (202)',
          '请观察 Profile 心跳与命令状态，不要将启动请求等同于已连接或已恢复。'
        );
      }
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setWakingId(null);
    }
  };

  const handleRotateConfirm = async () => {
    if (!rotateTarget) return;
    setRotateBusy(true);
    try {
      const res = await ctx.client.rotateProfileToken(rotateTarget.id);
      setRevealedToken({
        profileId: res.profileId,
        profileName: rotateTarget.name,
        browser: rotateTarget.browser,
        token: res.token,
        reason: 'rotate',
      });
      ctx.toast.warning(
        `已轮换「${rotateTarget.name}」令牌`,
        '旧令牌已立即失效，请立即更新对应浏览器扩展配置。'
      );
      setRotateTarget(null);
      await ctx.refreshProfiles();
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
    } finally {
      setRotateBusy(false);
    }
  };

  return (
    <div className="stack-lg">
      {/* Header */}
      <div className="view-header">
        <div>
          <h1 className="view-title">浏览器配置</h1>
          <p className="view-subtitle">
            管理已登记的 Chrome / Edge 稳定 UUID 配置、扩展心跳状态、一次性令牌轮换与 Windows 目录唤起
          </p>
        </div>

        <div className="row">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
          >
            <RefreshCw size={13} className={refreshing ? 'spin' : undefined} />
            <span>刷新心跳</span>
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={openRegisterModal}>
            <Plus size={14} />
            <span>登记新 Profile</span>
          </button>
        </div>
      </div>

      {/* Summary Strip Card */}
      <section className="card card-padded">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div className="row-wrap tabular" style={{ gap: 16, fontSize: 13.5 }}>
            <span className="row" style={{ gap: 7, fontWeight: 700 }}>
              <Globe size={16} style={{ color: 'var(--accent-primary)' }} />
              <span>已登记配置：{presenceSummary.total}</span>
            </span>
            <span className="row text-secondary" style={{ gap: 5 }}>
              <span className="status-dot status-dot-online" />
              <span>在线 / 近期活跃：{presenceSummary.online}</span>
            </span>
            <span className="row text-secondary" style={{ gap: 5 }}>
              <span className="status-dot status-dot-offline" />
              <span>离线：{presenceSummary.offline}</span>
            </span>
          </div>
          <span className="text-xs text-muted">扩展后台约每 30 秒通过心跳上报在线状态</span>
        </div>
      </section>

      {/* One-Time Token Reveal Banner */}
      {revealedToken ? (
        <section
          className="card card-padded stack-sm"
          role="alert"
          style={{ borderColor: 'var(--amber-200)', background: '#FFFDF7' }}
        >
          <div className="row-between" style={{ flexWrap: 'wrap' }}>
            <div className="row" style={{ gap: 10 }}>
              <span
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 9,
                  background: 'var(--blue-50)',
                  border: '1px solid var(--blue-200)',
                  color: 'var(--accent-primary)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <KeyRound size={16} />
              </span>
              <div>
                <div className="row-wrap" style={{ gap: 6 }}>
                  <strong style={{ fontSize: 14.5 }}>
                    {revealedToken.reason === 'register'
                      ? '一次性 Profile 令牌已签发'
                      : 'Profile 令牌轮换成功'}
                  </strong>
                  <span className="badge badge-blue">
                    {revealedToken.browser} · {revealedToken.profileName}
                  </span>
                </div>
                <div className="mono text-xs text-muted">{revealedToken.profileId}</div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setRevealedToken(null)}
            >
              <X size={14} />
              <span>我已保存并关闭</span>
            </button>
          </div>

          <div className="callout callout-amber">
            <ShieldAlert size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              <strong>安全提醒：</strong>此令牌仅展示一次，请立即复制到对应浏览器的 TabOOM
              扩展中；关闭后将无法再次查看原文。
            </span>
          </div>

          <div className="code-block row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
            <code style={{ wordBreak: 'break-all' }}>{revealedToken.token}</code>
            <CopyButton
              value={revealedToken.token}
              label="复制令牌"
              copiedLabel="已复制"
              className="btn btn-primary btn-xs"
            />
          </div>
        </section>
      ) : null}

      {/* Non-Deceptive Wake 202 Notice */}
      {wakeNotice ? (
        <div className="callout callout-info" role="status">
          <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1, flexWrap: 'wrap', gap: 10 }}>
            <div className="stack-xs" style={{ gap: 2 }}>
              <strong>
                已向本机发出启动请求 (202) · {wakeNotice.profileName} ({wakeNotice.browser} /{' '}
                <code className="mono">{wakeNotice.directory}</code>)
              </strong>
              <span className="text-xs">
                请观察 Profile 心跳与命令状态，不要将启动请求等同于已连接或已恢复。
              </span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => void handleRefresh()}
              >
                刷新心跳
              </button>
              <button
                type="button"
                className="btn btn-primary btn-xs"
                onClick={() => ctx.navigate('commands', { profileId: wakeNotice.profileId })}
              >
                <span>命令状态</span>
                <ArrowRight size={12} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{ width: 24, height: 24 }}
                onClick={() => setWakeNotice(null)}
                aria-label="关闭"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Profiles Grid */}
      {ctx.profiles.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Globe size={22} />}
            title="尚未登记任何浏览器 Profile"
            description="已安装 TabOOM？右键扩展图标，进入「选项」，填写本机服务端口和控制令牌。连接后在这里刷新心跳，扩展会自动登记当前个人资料。"
            action={
              <button type="button" className="btn btn-primary btn-sm" onClick={openRegisterModal}>
                <Plus size={14} />
                <span>手动登记 Profile</span>
              </button>
            }
          />
        </div>
      ) : (
        <div className="grid-2">
          {ctx.profiles.map((profile) => {
            const isScoped = ctx.selectedProfileId === profile.id;
            const isWaking = wakingId === profile.id;

            return (
              <article
                key={profile.id}
                className="card card-padded stack-md"
                style={
                  isScoped
                    ? {
                        borderColor: 'var(--blue-500)',
                        boxShadow: '0 0 0 1px rgba(37, 99, 235, 0.16), var(--shadow-xs)',
                      }
                    : undefined
                }
              >
                <div className="row-between" style={{ alignItems: 'flex-start' }}>
                  <div className="row" style={{ gap: 11, minWidth: 0 }}>
                    <BrowserIcon browser={profile.browser} size={28} />
                    <div style={{ minWidth: 0 }}>
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <h2
                          className="truncate"
                          style={{
                            fontFamily: 'var(--font-display)',
                            fontSize: 15.5,
                            fontWeight: 700,
                          }}
                        >
                          {profile.browser} - {profile.name}
                        </h2>
                        {isScoped ? <span className="badge badge-blue">当前筛选</span> : null}
                      </div>
                      <div className="row-wrap" style={{ gap: 8, marginTop: 3 }}>
                        <PresenceBadge lastSeenAt={profile.lastSeenAt} />
                        <span
                          className="text-xs text-muted"
                          title={formatLocalDateTime(profile.lastSeenAt)}
                        >
                          最近心跳：{formatRelativeTime(profile.lastSeenAt)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Metadata Box */}
                <div
                  className="stack-xs"
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-surface-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <span className="text-xs text-muted">稳定 UUID</span>
                    <div className="row" style={{ gap: 4 }}>
                      <span
                        className="mono text-xs truncate"
                        style={{ maxWidth: 230 }}
                        title={profile.id}
                      >
                        {profile.id}
                      </span>
                      <CopyButton value={profile.id} label="复制" />
                    </div>
                  </div>

                  <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <span className="text-xs text-muted row" style={{ gap: 5 }}>
                      <FolderOpen size={12} />
                      <span>启动目录</span>
                    </span>
                    {profile.directory ? (
                      <span className="mono-pill">{profile.directory}</span>
                    ) : (
                      <span className="badge badge-amber">未配置目录 · 无法唤起</span>
                    )}
                  </div>

                  <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <span className="text-xs text-muted row" style={{ gap: 5 }}>
                      <Clock size={12} />
                      <span>登记时间</span>
                    </span>
                    <span className="text-xs text-secondary tabular">
                      {formatLocalDateTime(profile.createdAt)}
                    </span>
                  </div>
                </div>

                {/* Actions */}
                <div className="row-wrap" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    onClick={() => ctx.openCaptureModal(profile.id)}
                  >
                    <Archive size={12} />
                    <span>发起归档</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={() => void handleWake(profile)}
                    disabled={isWaking}
                  >
                    {isWaking ? <Loader2 size={12} className="spin" /> : <ExternalLink size={12} />}
                    <span>唤起配置</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={() => openEditModal(profile)}
                  >
                    <Edit3 size={12} />
                    <span>编辑</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-soft btn-xs"
                    onClick={() => setRotateTarget(profile)}
                  >
                    <KeyRound size={12} />
                    <span>轮换令牌</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => ctx.navigate('pages', { profileId: profile.id, site: '' })}
                  >
                    <Filter size={12} />
                    <span>查看归档</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Register Profile Modal */}
      <Modal
        open={registerOpen}
        onClose={regBusy ? () => undefined : () => setRegisterOpen(false)}
        title="登记新浏览器 Profile"
        subtitle="首次登记将一次性签发 tp_... 扩展专属令牌，用于该 Profile 扩展通信"
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setRegisterOpen(false)}
              disabled={regBusy}
            >
              取消
            </button>
            <button
              type="submit"
              form="register-profile-form"
              className="btn btn-primary"
              disabled={regBusy}
            >
              {regBusy ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}
              <span>登记并签发令牌</span>
            </button>
          </>
        }
      >
        <form id="register-profile-form" className="stack-md" onSubmit={(e) => void handleRegisterSubmit(e)}>
          {regError ? (
            <div className="callout callout-danger" role="alert">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{regError}</span>
            </div>
          ) : null}

          <div className="field">
            <label className="field-label" htmlFor="reg-profile-id">
              <span>Profile 稳定 UUID</span>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => {
                  setRegId(generateUuid());
                  setRegError(null);
                }}
              >
                <Sparkles size={12} />
                <span>生成随机 UUID</span>
              </button>
            </label>
            <input
              id="reg-profile-id"
              type="text"
              className="input input-mono"
              value={regId}
              onChange={(e) => setRegId(e.target.value)}
              placeholder="例如 b74a46a6-3788-4ae4-b190-256fa49388d6"
              required
            />
            <span className="field-hint">
              推荐让扩展通过 enrollAgent() 使用其本地固定 UUID 自动登记。
            </span>
          </div>

          <div className="field">
            <span className="field-label">浏览器类型（登记后不可更改）</span>
            <div className="segmented" role="radiogroup" aria-label="浏览器类型">
              {(['Chrome', 'Edge'] as BrowserType[]).map((b) => (
                <button
                  key={b}
                  type="button"
                  role="radio"
                  aria-checked={regBrowser === b}
                  className={`segmented-btn row ${regBrowser === b ? 'active' : ''}`}
                  style={{ gap: 6 }}
                  onClick={() => setRegBrowser(b)}
                >
                  <BrowserIcon browser={b} size={14} />
                  <span>{b}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="reg-profile-name">
              <span>显示名称</span>
            </label>
            <input
              id="reg-profile-name"
              type="text"
              className="input"
              value={regName}
              onChange={(e) => setRegName(e.target.value)}
              placeholder="例如 工作主配置 / 个人研究"
              required
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="reg-profile-dir">
              <span>Windows 启动目录名（可选）</span>
              <span className="field-hint">如 Default、Profile 2</span>
            </label>
            <input
              id="reg-profile-dir"
              type="text"
              className="input input-mono"
              value={regDirectory}
              onChange={(e) => setRegDirectory(e.target.value)}
              placeholder="Default 或 Profile 2（仅末级目录名）"
            />
          </div>
        </form>
      </Modal>

      {/* Edit Profile Modal */}
      <Modal
        open={Boolean(editTarget)}
        onClose={editBusy ? () => undefined : () => setEditTarget(null)}
        title="编辑浏览器配置"
        subtitle={editTarget ? `${editTarget.browser} · ${editTarget.id}` : undefined}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setEditTarget(null)}
              disabled={editBusy}
            >
              取消
            </button>
            <button
              type="submit"
              form="edit-profile-form"
              className="btn btn-primary"
              disabled={editBusy}
            >
              {editBusy ? <Loader2 size={14} className="spin" /> : null}
              <span>保存更改</span>
            </button>
          </>
        }
      >
        <form id="edit-profile-form" className="stack-md" onSubmit={(e) => void handleEditSubmit(e)}>
          {editError ? (
            <div className="callout callout-danger" role="alert">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{editError}</span>
            </div>
          ) : null}

          <div className="field">
            <label className="field-label" htmlFor="edit-profile-name">
              <span>显示名称</span>
            </label>
            <input
              id="edit-profile-name"
              type="text"
              className="input"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="edit-profile-dir">
              <span>启动目录名（用于 Windows 唤起）</span>
            </label>
            <input
              id="edit-profile-dir"
              type="text"
              className="input input-mono"
              value={editDirectory}
              onChange={(e) => setEditDirectory(e.target.value)}
              placeholder="例如 Default 或 Profile 2"
            />
            <span className="field-hint">
              查看 chrome://version 或 edge://version 中「个人资料路径」的最后一级目录名。
            </span>
          </div>
        </form>
      </Modal>

      {/* Rotate Token Confirm */}
      <ConfirmDialog
        open={Boolean(rotateTarget)}
        onClose={() => setRotateTarget(null)}
        onConfirm={handleRotateConfirm}
        busy={rotateBusy}
        tone="danger"
        title="确认轮换 Profile 令牌？"
        confirmLabel="确认轮换并作废旧令牌"
        description={
          rotateTarget ? (
            <div className="stack-xs">
              <div>
                即将为{' '}
                <strong>
                  {rotateTarget.browser} · {rotateTarget.name}
                </strong>{' '}
                签发新令牌。
              </div>
              <div className="text-xs">
                旧令牌将立即失效：未开始命令会被取消，已开始命令将转入{' '}
                <code className="mono">unknown</code> 状态以避免旧代理继续确认。
              </div>
            </div>
          ) : null
        }
      />
    </div>
  );
}
