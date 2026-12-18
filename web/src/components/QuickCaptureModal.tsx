import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Archive, Loader2, ShieldCheck } from 'lucide-react';
import { makeIdempotencyKey } from '../api/idempotency';
import type { CapturePayload, Profile, TabOomClient } from '../types/api';
import type { ToastApi } from '../types/views';
import { humanizeApiError, shortId } from '../utils/format';
import { BrowserIcon, Modal, PresenceBadge } from './ui';

function parseWindowIds(
  raw: string
): { valid: true; ids?: number[] } | { valid: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true };
  const parts = trimmed
    .split(/[,\s，、]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return { valid: true };

  const seen = new Set<number>();
  const ids: number[] = [];
  for (const part of parts) {
    if (!/^[1-9]\d*$/.test(part)) {
      return {
        valid: false,
        message: `窗口 ID “${part}” 无效：请输入逗号分隔的正整数（例如 21, 24）。`,
      };
    }
    const num = Number(part);
    if (!Number.isSafeInteger(num) || num <= 0) {
      return { valid: false, message: `窗口 ID “${part}” 超出有效范围。` };
    }
    if (!seen.has(num)) {
      seen.add(num);
      ids.push(num);
    }
  }
  return { valid: true, ids };
}

export function QuickCaptureModal({
  open,
  onClose,
  profiles,
  initialProfileId,
  client,
  toast,
  onDispatched,
}: {
  open: boolean;
  onClose: () => void;
  profiles: Profile[];
  initialProfileId?: string;
  client: TabOomClient;
  toast: ToastApi;
  onDispatched: (commandId: string, profileId: string) => void;
}) {
  const [profileId, setProfileId] = useState('');
  const [readText, setReadText] = useState(true);
  const [closeTabs, setCloseTabs] = useState(false);
  const [windowIdsText, setWindowIdsText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const defaultId =
      initialProfileId && profiles.some((p) => p.id === initialProfileId)
        ? initialProfileId
        : profiles[0]?.id ?? '';
    setProfileId(defaultId);
    setReadText(true);
    setCloseTabs(false);
    setWindowIdsText('');
    setError(null);
  }, [open, initialProfileId, profiles]);

  const selectedProfile = profiles.find((p) => p.id === profileId) ?? null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProfile) {
      setError('请先选择一个已登记的浏览器 Profile。');
      return;
    }

    const parsed = parseWindowIds(windowIdsText);
    if (!parsed.valid) {
      setError(parsed.message);
      return;
    }

    const payload: CapturePayload = {
      close: closeTabs,
      readText,
      ...(parsed.ids ? { windowIds: parsed.ids } : {}),
    };

    setError(null);
    setBusy(true);
    try {
      const cmd = await client.createCommand(
        {
          profileId: selectedProfile.id,
          type: 'capture',
          payload,
        },
        makeIdempotencyKey('capture')
      );
      toast.success(
        `已向「${selectedProfile.name}」派发归档命令`,
        `命令 ${shortId(cmd.id)} 已入队 · 扩展约每 30 秒轮询领取`
      );
      onDispatched(cmd.id, selectedProfile.id);
      onClose();
    } catch (err) {
      const { title, detail } = humanizeApiError(err);
      setError(`${title}（${detail}）`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title="立刻发起归档抓取"
      subtitle="向指定浏览器 Profile 的 TabOOM 扩展派发一条安全、幂等的归档命令"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="submit"
            form="quick-capture-form"
            className="btn btn-primary"
            disabled={busy || profiles.length === 0}
          >
            {busy ? <Loader2 size={14} className="spin" /> : <Archive size={14} />}
            <span>派发归档命令</span>
          </button>
        </>
      }
    >
      {profiles.length === 0 ? (
        <div className="callout callout-amber">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            尚未登记任何浏览器 Profile。请先在「浏览器配置」登记或通过扩展完成首次接入。
          </div>
        </div>
      ) : (
        <form id="quick-capture-form" className="stack-md" onSubmit={(e) => void handleSubmit(e)}>
          {error ? (
            <div className="callout callout-danger" role="alert">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{error}</span>
            </div>
          ) : null}

          <div className="field">
            <label className="field-label" htmlFor="capture-profile-select">
              <span>目标浏览器配置</span>
              {selectedProfile ? <PresenceBadge lastSeenAt={selectedProfile.lastSeenAt} /> : null}
            </label>
            <select
              id="capture-profile-select"
              className="select"
              value={profileId}
              onChange={(e) => setProfileId(e.target.value)}
              disabled={busy}
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.browser} · {p.name} {p.directory ? `(${p.directory})` : ''}
                </option>
              ))}
            </select>
            {selectedProfile ? (
              <div className="row text-xs text-muted" style={{ gap: 6, marginTop: 2 }}>
                <BrowserIcon browser={selectedProfile.browser} size={13} />
                <span className="mono">{selectedProfile.id}</span>
              </div>
            ) : null}
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={readText}
              onChange={(e) => setReadText(e.target.checked)}
              disabled={busy}
            />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>提取并保存网页正文文本</div>
              <div className="text-xs text-muted">
                允许离线全文检索、本机原句摘录及后续按需 AI 摘要（单标签上限 120,000 字符）。
              </div>
            </div>
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={closeTabs}
              onChange={(e) => setCloseTabs(e.target.checked)}
              disabled={busy}
            />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>归档确认落盘后关闭普通标签</div>
              <div className="text-xs text-muted">
                扩展只有在收到本机 SQLite 的 <code className="mono">persisted: true</code>{' '}
                确认后才会尝试关闭；固定页、发声页、检测到草稿或无法检查的页面会被保留。
              </div>
            </div>
          </label>

          <div className="field">
            <label className="field-label" htmlFor="capture-window-ids">
              <span>限定窗口 ID（可选）</span>
              <span className="field-hint">留空表示抓取该 Profile 所有普通窗口</span>
            </label>
            <input
              id="capture-window-ids"
              type="text"
              className="input input-mono"
              value={windowIdsText}
              onChange={(e) => setWindowIdsText(e.target.value)}
              placeholder="例如 21, 24（留空处理全部窗口）"
              disabled={busy}
            />
          </div>

          <div className="callout callout-info">
            <ShieldCheck size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              命令由目标 Profile 扩展主动领取并执行，服务端绝不直接关闭浏览器标签。如目标
              Profile 离线，命令将安全保持排队状态。
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}
