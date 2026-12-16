import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Clock,
  Edit3,
  ExternalLink,
  Filter,
  FolderOpen,
  Info,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { generateUuid, makeIdempotencyKey } from '../api/idempotency';
import {
  BrowserBadge,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  Modal,
  PageHeader,
  PresenceBadge,
} from '../components/ui';
import type { BrowserType, CapturePayload, Profile } from '../types/api';
import type { ViewProps } from '../types/views';
import {
  formatLocalDateTime,
  formatRelativeTime,
  humanizeApiError,
  shortId,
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

interface CaptureNotice {
  commandId: string;
  profileId: string;
  profileName: string;
  close: boolean;
  readText: boolean;
}

function parseWindowIds(
  raw: string
): { valid: true; ids?: number[] } | { valid: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true };
  }
  const parts = trimmed
    .split(/[,\s，、]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { valid: true };
  }

  const seen = new Set<number>();
  const ids: number[] = [];

  for (const part of parts) {
    if (!/^[1-9]\d*$/.test(part)) {
      return {
        valid: false,
        message: `窗口 ID “${part}” 无效：请输入以逗号分隔的正整数（例如 21, 24）。`,
      };
    }
    const num = Number(part);
    if (!Number.isSafeInteger(num) || num <= 0) {
      return {
        valid: false,
        message: `窗口 ID “${part}” 超出有效正整数范围。`,
      };
    }
    if (!seen.has(num)) {
      seen.add(num);
      ids.push(num);
    }
  }

  return { valid: true, ids };
}

export function ProfilesView({ ctx }: ViewProps) {
  const [refreshing, setRefreshing] = useState(false);

  // One-time token reveal & non-deceptive operational banners
  const [revealedToken, setRevealedToken] = useState<RevealedTokenBanner | null>(null);
  const [wakeNotice, setWakeNotice] = useState<WakeNotice | null>(null);
  const [captureNotice, setCaptureNotice] = useState<CaptureNotice | null>(null);

  // Register Profile Modal
  const [registerOpen, setRegisterOpen] = useState(false);
  const [regId, setRegId] = useState('');
  const [regBrowser, setRegBrowser] = useState<BrowserType>('Chrome');
  const [regName, setRegName] = useState('');
  const [regDirectory, setRegDirectory] = useState('');
  const [regError, setRegError] = useState<string | null>(null);
  const [regBusy, setRegBusy] = useState(false);

  // Edit Profile Modal
  const [editTarget, setEditTarget] = useState<Profile | null>(null);
  const [editName, setEditName] = useState('');
  const [editDirectory, setEditDirectory] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);

  // Capture Dispatch Modal
  const [captureTarget, setCaptureTarget] = useState<Profile | null>(null);
  const [capClose, setCapClose] = useState(false);
  const [capReadText, setCapReadText] = useState(true);
  const [capWindowIds, setCapWindowIds] = useState('');
  const [capError, setCapError] = useState<string | null>(null);
  const [capBusy, setCapBusy] = useState(false);

  // Rotate Token ConfirmDialog
  const [rotateTarget, setRotateTarget] = useState<Profile | null>(null);
  const [rotateBusy, setRotateBusy] = useState(false);

  // Wake action busy state
  const [wakingId, setWakingId] = useState<string | null>(null);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await ctx.refreshProfiles();
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      ctx.toast.error(title, detail);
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

  const handleRegisterSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const id = regId.trim();
    const name = regName.trim();
    const directory = regDirectory.trim();

    if (!UUID_RE.test(id)) {
      setRegError('请输入合法的 UUID（例如由扩展 initProfile() 生成，或点击右侧“生成随机 UUID”）。');
      return;
    }
    if (!name) {
      setRegError('请输入 Profile 名称，以便在控制台和归档记录中区分。');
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
          `已登记 Profile「${res.profile.name}」`,
          '新签发的一次性 Profile 令牌已在页面顶部显示，请立即复制配置到扩展中。'
        );
      } else {
        ctx.toast.info(
          `已更新已有 Profile「${res.profile.name}」`,
          '该 UUID 已存在，仅更新了元数据，未重新签发令牌。如需新令牌请执行“轮换令牌”。'
        );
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

  const handleEditSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editTarget) return;

    const name = editName.trim();
    const directory = editDirectory.trim();
    if (!name) {
      setEditError('Profile 名称不能为空。');
      return;
    }

    setEditError(null);
    setEditBusy(true);
    try {
      const updated = await ctx.client.updateProfile(editTarget.id, {
        name,
        directory,
      });
      await ctx.refreshProfiles();
      setEditTarget(null);
      ctx.toast.success(`已保存「${updated.name}」配置`);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      setEditError(`${title}（${detail}）`);
    } finally {
      setEditBusy(false);
    }
  };

  const openCaptureModal = (profile: Profile) => {
    setCaptureTarget(profile);
    setCapClose(false);
    setCapReadText(true);
    setCapWindowIds('');
    setCapError(null);
  };

  const handleCaptureSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!captureTarget) return;

    const parsedWindows = parseWindowIds(capWindowIds);
    if (!parsedWindows.valid) {
      setCapError(parsedWindows.message);
      return;
    }

    const payload: CapturePayload = {
      close: capClose,
      readText: capReadText,
      ...(parsedWindows.ids ? { windowIds: parsedWindows.ids } : {}),
    };

    setCapError(null);
    setCapBusy(true);
    try {
      const cmd = await ctx.client.createCommand(
        {
          profileId: captureTarget.id,
          type: 'capture',
          payload,
        },
        makeIdempotencyKey('capture')
      );
      setCaptureNotice({
        commandId: cmd.id,
        profileId: captureTarget.id,
        profileName: captureTarget.name,
        close: payload.close,
        readText: payload.readText,
      });
      ctx.toast.success(
        `已向「${captureTarget.name}」派发归档命令`,
        `命令 ID: ${shortId(cmd.id)} · 可前往命令中心查看执行进度。`
      );
      setCaptureTarget(null);
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      setCapError(`${title}（${detail}）`);
    } finally {
      setCapBusy(false);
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
        `已轮换「${rotateTarget.name}」的 Profile 令牌`,
        '旧令牌已失效，请立即复制页面顶部的新令牌并更新浏览器扩展配置。'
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
      <PageHeader
        eyebrow="Profile Registry"
        title="浏览器配置"
        subtitle={`管理 ${ctx.profiles.length} 个稳定 UUID 浏览器 Profile、一次性扩展令牌轮换与 Windows 启动目录唤起。`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
            >
              <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
              <span>刷新心跳</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={openRegisterModal}>
              <Plus size={15} />
              <span>登记新 Profile</span>
            </button>
          </>
        }
      />

      {/* One-Time Token Reveal Banner */}
      {revealedToken ? (
        <section
          className="card-elevated card-padded stack-sm"
          role="alert"
          aria-live="assertive"
          style={{
            borderColor: 'var(--accent-brass)',
            borderWidth: 1.5,
            background: 'linear-gradient(135deg, #FBF5EA 0%, #FCFBF8 55%, #EEF5F1 100%)',
          }}
        >
          <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div className="row" style={{ gap: 10 }}>
              <span
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--accent-leaf)',
                  color: 'var(--ink-inverse)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <KeyRound size={18} />
              </span>
              <div>
                <div className="row-wrap" style={{ gap: 8 }}>
                  <h2 style={{ fontSize: 15.5 }}>
                    {revealedToken.reason === 'register'
                      ? '一次性 Profile 令牌已签发'
                      : 'Profile 令牌轮换成功'}
                  </h2>
                  <BrowserBadge browser={revealedToken.browser} />
                  <span className="badge badge-brass">{revealedToken.profileName}</span>
                </div>
                <div className="text-xs text-muted mono" style={{ marginTop: 2 }}>
                  Profile UUID: {revealedToken.profileId}
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setRevealedToken(null)}
              aria-label="关闭一次性令牌提示"
            >
              <X size={15} />
              <span>我已保存并关闭</span>
            </button>
          </div>

          <div className="callout callout-brass">
            <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>安全提醒：</strong>
              此 Profile 令牌仅显示这一次，请立即配置到对应浏览器的 TabOOM
              扩展中；关闭此提示后将无法再次查看原令牌。
            </div>
          </div>

          <div
            className="code-block row-between"
            style={{ gap: 12, alignItems: 'center', flexWrap: 'wrap' }}
          >
            <code style={{ wordBreak: 'break-all', fontSize: 12.5 }}>{revealedToken.token}</code>
            <CopyButton
              value={revealedToken.token}
              label="复制令牌"
              copiedLabel="已复制令牌"
              className="btn btn-primary btn-sm"
            />
          </div>
        </section>
      ) : null}

      {/* Wake 202 Non-Deceptive Info Banner */}
      {wakeNotice ? (
        <div className="callout callout-info" role="status" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div className="row" style={{ alignItems: 'flex-start', gap: 10, flex: 1, minWidth: 260 }}>
            <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div className="stack-xs">
              <div>
                <strong>
                  已向本机发出启动请求 (202) · {wakeNotice.profileName} ({wakeNotice.browser} /{' '}
                  <span className="mono">{wakeNotice.directory}</span>)
                </strong>
              </div>
              <div>
                已向本机发出启动请求 (202)，请观察 Profile 心跳与命令状态，不要将启动请求等同于已连接或已恢复。
              </div>
              <div className="text-xs" style={{ opacity: 0.8 }}>
                请求时间：{formatLocalDateTime(wakeNotice.requestedAt)}
              </div>
            </div>
          </div>
          <div className="row-wrap" style={{ flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
            >
              <RefreshCw size={12} className={refreshing ? 'spin' : ''} />
              <span>刷新心跳</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-xs"
              onClick={() => ctx.navigate('commands', { profileId: wakeNotice.profileId })}
            >
              <span>查看命令状态</span>
              <ArrowRight size={12} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => setWakeNotice(null)}
              aria-label="关闭唤起提示"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      ) : null}

      {/* Capture Command Dispatched Quick Banner */}
      {captureNotice ? (
        <div className="callout callout-mint" role="status" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div className="row" style={{ alignItems: 'flex-start', gap: 10, flex: 1, minWidth: 260 }}>
            <Archive size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div className="stack-xs">
              <div>
                <strong>
                  归档命令已入队 · {captureNotice.profileName}
                </strong>{' '}
                <span className="mono-pill">{shortId(captureNotice.commandId)}</span>
              </div>
              <div className="text-xs">
                参数：{captureNotice.close ? '落盘后关闭普通标签' : '仅归档不关闭标签'} ·{' '}
                {captureNotice.readText ? '提取页面正文' : '仅保存标签元数据'}
              </div>
            </div>
          </div>
          <div className="row-wrap" style={{ flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-primary btn-xs"
              onClick={() => ctx.navigate('commands', { profileId: captureNotice.profileId })}
            >
              <span>前往命令中心</span>
              <ArrowRight size={12} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => setCaptureNotice(null)}
              aria-label="关闭归档派发提示"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      ) : null}

      {/* Profile Cards Grid */}
      {ctx.profiles.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Users size={24} />}
            title="尚未登记任何浏览器 Profile"
            description="每个独立的 Chrome 或 Edge Profile 都通过稳定 UUID 与独立令牌接入本机 TabOOM 服务。请先登记一个 Profile 以签发扩展令牌。"
            action={
              <button type="button" className="btn btn-primary" onClick={openRegisterModal}>
                <Plus size={15} />
                <span>登记第一个 Profile</span>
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
                className="card stack-md"
                style={{
                  padding: '18px 20px',
                  borderColor: isScoped ? 'var(--accent-leaf)' : undefined,
                  boxShadow: isScoped ? '0 0 0 1px rgba(35, 83, 71, 0.2), var(--shadow-sm)' : undefined,
                }}
              >
                {/* Header */}
                <div className="row-between" style={{ alignItems: 'flex-start', gap: 10 }}>
                  <div className="stack-xs" style={{ minWidth: 0, flex: 1 }}>
                    <div className="row-wrap" style={{ gap: 8 }}>
                      <h2
                        className="truncate"
                        style={{ fontSize: 16.5, fontFamily: 'var(--font-display)' }}
                        title={profile.name}
                      >
                        {profile.name}
                      </h2>
                      <BrowserBadge browser={profile.browser} />
                      {isScoped ? <span className="badge badge-mint">当前筛选范围</span> : null}
                    </div>
                    <div className="row-wrap" style={{ gap: 10 }}>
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

                {/* Metadata Grid */}
                <div
                  className="stack-xs"
                  style={{
                    padding: '11px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-paper)',
                    border: '1px solid var(--line-subtle)',
                  }}
                >
                  <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <span className="text-xs text-muted">稳定 UUID</span>
                    <div className="row" style={{ gap: 6, minWidth: 0 }}>
                      <span
                        className="mono text-xs truncate"
                        style={{ maxWidth: 260, color: 'var(--ink-primary)' }}
                        title={profile.id}
                      >
                        {profile.id}
                      </span>
                      <CopyButton value={profile.id} label="复制" copiedLabel="已复制" />
                    </div>
                  </div>

                  <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <span className="text-xs text-muted row" style={{ gap: 5 }}>
                      <FolderOpen size={12} />
                      <span>启动目录</span>
                    </span>
                    {profile.directory ? (
                      <span className="mono-pill">{profile.directory}</span>
                    ) : (
                      <span className="badge badge-brass">
                        <AlertTriangle size={11} />
                        <span>未配置目录 · 无法唤起</span>
                      </span>
                    )}
                  </div>

                  <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <span className="text-xs text-muted row" style={{ gap: 5 }}>
                      <Clock size={12} />
                      <span>登记时间</span>
                    </span>
                    <span className="text-xs text-secondary tabular">
                      {formatLocalDateTime(profile.createdAt)}
                    </span>
                  </div>
                </div>

                <hr className="divider" />

                {/* Action Buttons */}
                <div className="row-wrap" style={{ gap: 7 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => openCaptureModal(profile)}
                  >
                    <Archive size={13} />
                    <span>发起归档 (Capture)</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handleWake(profile)}
                    disabled={isWaking}
                    title={
                      profile.directory
                        ? `尝试唤起 ${profile.browser} (${profile.directory})`
                        : '未配置启动目录；点击查看配置引导或先点击“编辑”填写目录名'
                    }
                  >
                    {isWaking ? <Loader2 size={13} className="spin" /> : <ExternalLink size={13} />}
                    <span>唤起配置 (Wake)</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => openEditModal(profile)}
                  >
                    <Edit3 size={13} />
                    <span>编辑</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-danger-soft btn-sm"
                    onClick={() => setRotateTarget(profile)}
                  >
                    <KeyRound size={13} />
                    <span>轮换令牌</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      ctx.setSelectedProfileId(profile.id);
                      ctx.navigate('pages', { profileId: profile.id });
                    }}
                  >
                    <Filter size={13} />
                    <span>按此筛选</span>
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
        subtitle="新登记的 Profile 将一次性签发 tp_... 扩展令牌，用于与本机服务通信。"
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
              <div>{regError}</div>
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
              请优先使用浏览器扩展内 <code className="mono">initProfile()</code> 生成并持久化的稳定
              UUID；若需先在控制台预登记，可生成随机 UUID 后填入扩展。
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
                  className={`segmented-btn ${regBrowser === b ? 'active' : ''}`}
                  onClick={() => setRegBrowser(b)}
                  style={{ flex: 1 }}
                >
                  {b}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="reg-profile-name">
              <span>Profile 名称</span>
            </label>
            <input
              id="reg-profile-name"
              type="text"
              className="input"
              value={regName}
              onChange={(e) => setRegName(e.target.value)}
              placeholder="例如 工作主配置 / 个人研究"
              maxLength={80}
              required
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="reg-profile-dir">
              <span>启动目录名（可选，用于本机唤起）</span>
            </label>
            <input
              id="reg-profile-dir"
              type="text"
              className="input input-mono"
              value={regDirectory}
              onChange={(e) => setRegDirectory(e.target.value)}
              placeholder="例如 Default 或 Profile 2"
              maxLength={80}
            />
            <span className="field-hint">
              仅填写 User Data 下的末级目录名（如 <code className="mono">Default</code>、
              <code className="mono">Profile 2</code>），不要填写完整磁盘路径。
            </span>
          </div>
        </form>
      </Modal>

      {/* Edit Profile Modal */}
      <Modal
        open={editTarget !== null}
        onClose={editBusy ? () => undefined : () => setEditTarget(null)}
        title="编辑 Profile 配置"
        subtitle={editTarget ? `UUID: ${editTarget.id}` : undefined}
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
        {editTarget ? (
          <form id="edit-profile-form" className="stack-md" onSubmit={(e) => void handleEditSubmit(e)}>
            {editError ? (
              <div className="callout callout-danger" role="alert">
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>{editError}</div>
              </div>
            ) : null}

            <div className="field">
              <span className="field-label">浏览器类型</span>
              <div className="row-between" style={{ padding: '8px 11px', borderRadius: 'var(--radius-sm)', background: 'var(--bg-paper)', border: '1px solid var(--line-subtle)' }}>
                <BrowserBadge browser={editTarget.browser} />
                <span className="text-xs text-muted">只读 · 已登记 Profile 的浏览器类型不可更改</span>
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="edit-profile-name">
                <span>Profile 名称</span>
              </label>
              <input
                id="edit-profile-name"
                type="text"
                className="input"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                maxLength={80}
                required
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="edit-profile-dir">
                <span>启动目录名</span>
              </label>
              <input
                id="edit-profile-dir"
                type="text"
                className="input input-mono"
                value={editDirectory}
                onChange={(e) => setEditDirectory(e.target.value)}
                placeholder="例如 Default 或 Profile 2（留空表示禁用唤起）"
                maxLength={80}
              />
              <span className="field-hint">
                配置后可在 Windows 标准安装环境下通过“唤起配置”请求打开对应原 Profile。
              </span>
            </div>
          </form>
        ) : null}
      </Modal>

      {/* Capture Dispatch Modal */}
      <Modal
        open={captureTarget !== null}
        onClose={capBusy ? () => undefined : () => setCaptureTarget(null)}
        title="发起归档命令 (Capture)"
        subtitle={
          captureTarget
            ? `目标原 Profile：${captureTarget.name} (${captureTarget.browser} · ${shortId(captureTarget.id)})`
            : undefined
        }
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setCaptureTarget(null)}
              disabled={capBusy}
            >
              取消
            </button>
            <button
              type="submit"
              form="capture-dispatch-form"
              className="btn btn-primary"
              disabled={capBusy}
            >
              {capBusy ? <Loader2 size={14} className="spin" /> : <Archive size={14} />}
              <span>派发归档命令</span>
            </button>
          </>
        }
      >
        {captureTarget ? (
          <form id="capture-dispatch-form" className="stack-md" onSubmit={(e) => void handleCaptureSubmit(e)}>
            {capError ? (
              <div className="callout callout-danger" role="alert">
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>{capError}</div>
              </div>
            ) : null}

            <div
              className="row-between"
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-paper)',
                border: '1px solid var(--line-subtle)',
              }}
            >
              <div className="row" style={{ gap: 8 }}>
                <BrowserBadge browser={captureTarget.browser} />
                <strong>{captureTarget.name}</strong>
              </div>
              <PresenceBadge lastSeenAt={captureTarget.lastSeenAt} />
            </div>

            <div className="stack-sm">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={capClose}
                  onChange={(e) => setCapClose(e.target.checked)}
                />
                <div className="stack-xs">
                  <span style={{ fontWeight: 600 }}>归档确认后关闭普通标签 (close)</span>
                  <span className="field-hint">
                    仅在后端返回 <code className="mono">persisted: true</code> 确认落盘后关闭普通标签；固定、播放音频或含未保存草稿的标签将保持打开。
                  </span>
                </div>
              </label>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={capReadText}
                  onChange={(e) => setCapReadText(e.target.checked)}
                />
                <div className="stack-xs">
                  <span style={{ fontWeight: 600 }}>提取网页正文文本 (readText)</span>
                  <span className="field-hint">
                    保存页面正文以支持本机全文搜索、离线抽取式摘录及按需 AI 摘要；休眠或受限页面会自动标记状态并跳过。
                  </span>
                </div>
              </label>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="capture-window-ids">
                <span>指定窗口 ID（可选）</span>
              </label>
              <input
                id="capture-window-ids"
                type="text"
                className="input input-mono"
                value={capWindowIds}
                onChange={(e) => {
                  setCapWindowIds(e.target.value);
                  if (capError) setCapError(null);
                }}
                placeholder="留空表示归档全部窗口；或输入正整数，例如 21, 24"
              />
              <span className="field-hint">
                使用逗号分隔的正整数窗口 ID；本次派发将自动附带新的幂等键（Idempotency-Key）。
              </span>
            </div>
          </form>
        ) : null}
      </Modal>

      {/* Rotate Token Danger ConfirmDialog */}
      <ConfirmDialog
        open={rotateTarget !== null}
        onClose={() => setRotateTarget(null)}
        onConfirm={handleRotateConfirm}
        tone="danger"
        busy={rotateBusy}
        title={rotateTarget ? `轮换「${rotateTarget.name}」的 Profile 令牌？` : '轮换 Profile 令牌？'}
        confirmLabel="确认轮换令牌"
        description={
          <div className="stack-xs">
            <div>
              旧令牌立即失效，未开始的排队/租约命令将被取消，已开始的命令将进入{' '}
              <code className="mono">unknown</code> 状态。
            </div>
            <div className="text-xs">
              轮换后新令牌仅会显示一次，您必须立即将其更新到对应浏览器 Profile 的 TabOOM 扩展配置中。
            </div>
          </div>
        }
      />
    </div>
  );
}
