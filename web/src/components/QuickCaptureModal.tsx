import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Archive, Loader2, ShieldCheck } from 'lucide-react';
import { makeIdempotencyKey } from '../api/idempotency';
import type { LiveWindows } from '../api/useOpenWindows';
import { RefreshWindows, WindowList } from './WindowList';
import type { CapturePayload, Command, Profile, TabOomClient } from '../types/api';
import { humanizeApiError } from '../utils/format';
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
  if (parts.length === 0) return { valid: false, message: '请输入有效窗口 ID。' };

  const seen = new Set<number>();
  const ids: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      return {
        valid: false,
        message: `窗口 ID “${part}” 无效，请输入逗号分隔的数字（例如 21, 24）。`,
      };
    }
    const num = Number(part);
    if (!Number.isSafeInteger(num)) {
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
  live,
  initialWindowId,
  onClose,
  profiles,
  initialProfileId,
  client,
  pending,
  onDispatched,
}: {
  live: LiveWindows;
  initialWindowId?: number;
  onClose: () => void;
  profiles: Profile[];
  initialProfileId?: string;
  client: TabOomClient;
  pending: Command[];
  onDispatched: (command: Command) => void;
}) {
  const [targetId, setTargetId] = useState(initialProfileId ?? profiles[0]?.id);
  const profileId = targetId ?? profiles[0]?.id ?? '';
  const [selected, setSelected] = useState<number[] | null>(initialWindowId === undefined ? null : [initialWindowId]);
  const [manual, setManual] = useState(false);
  const [readText, setReadText] = useState(true);
  const [closeTabs, setCloseTabs] = useState(false);
  const [windowIdsText, setWindowIdsText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedProfile = profiles.find((p) => p.id === profileId) ?? null;
  const alreadyQueued = pending.some(cmd => cmd.profileId === profileId);
  const report = live.reports?.find(item => item.profileId === profileId);
  const eligible = report?.windows.filter(win => win.tabs.length) ?? [];
  const chosen = eligible.filter(win => selected?.includes(win.id));
  const tabCount = chosen.reduce((n, win) => n + win.tabs.length, 0);
  const missing = !!selected && chosen.length !== selected.length;
  const tooMany = chosen.length > 100 || tabCount > 2000;
  const blocked = !manual && (!report || live.error || !chosen.length || missing || tooMany);

  // Freeze the initial selection. Subsequent reports must never add windows to a pending capture.
  useEffect(() => {
    if (report && selected === null) setSelected(report.windows.filter(win => win.tabs.length).map(win => win.id));
  }, [report, selected]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || alreadyQueued || blocked) return;
    if (!selectedProfile) {
      setError('请先选择一个已登记的浏览器 Profile。');
      return;
    }

    const parsed = manual ? parseWindowIds(windowIdsText) : { valid: true as const, ids: selected };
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
      onDispatched(cmd);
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
      open
      size="lg"
      onClose={busy ? () => undefined : onClose}
      title="立刻归档"
      subtitle="选择要保存的浏览器资料和窗口。扩展在线时通常几秒内开始执行。"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="submit"
            form="quick-capture-form"
            className="btn btn-primary"
            disabled={busy || !selectedProfile || alreadyQueued || blocked}
          >
            {busy ? <Loader2 size={14} className="spin" /> : <Archive size={14} />}
            <span>{busy ? '正在提交…' : alreadyQueued ? '归档进行中' : closeTabs ? '归档并关闭普通标签' : '开始归档'}</span>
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
              onChange={(e) => {
                if (e.target.value === profileId) return;
                setTargetId(e.target.value);
                setSelected(null);
                setManual(false);
                setWindowIdsText('');
                setCloseTabs(false);
                setError(null);
              }}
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

          <div className="field">
            <div className="row-between row-wrap">
              <strong>按窗口整理</strong>
              <div className="row">
                <button type="button" className="btn btn-ghost btn-xs" disabled={busy}
                  onClick={() => {
                    setManual(!manual);
                    setError(null);
                    setCloseTabs(false);
                  }}>{manual ? '返回窗口列表' : '手动输入 ID'}</button>
                <RefreshWindows live={live} />
              </div>
            </div>
            {manual ? (
              <label className="field">
                <span className="field-hint">留空将处理执行时该配置的全部普通窗口，包括后来新开的窗口。</span>
                <input id="capture-window-ids" type="text" className="input input-mono" value={windowIdsText}
                  onChange={e => setWindowIdsText(e.target.value)} placeholder="例如 21, 24" disabled={busy} />
              </label>
            ) : live.error ? (
              <p role="alert">读取窗口失败，请检查本机服务版本和连接。</p>
            ) : report ? (
              <>
                <div className="row-between row-wrap">
                  <span className="text-xs text-secondary" aria-live="polite">
                    已选 {chosen.length} / {report.windows.length} 个窗口 · 约 {tabCount} 个网页
                  </span>
                  <div className="row">
                    <button type="button" className="btn btn-ghost btn-xs" disabled={busy || !eligible.length}
                      onClick={() => setSelected(eligible.map(win => win.id))}>全选可归档窗口</button>
                    <button type="button" className="btn btn-ghost btn-xs" disabled={busy || !selected?.length}
                      onClick={() => setSelected([])}>清空选择</button>
                  </div>
                </div>
                <div className="window-picker">
                  <WindowList key={profileId} windows={report.windows} selected={selected ?? []} onChange={setSelected} disabled={busy} />
                </div>
                {missing && (
                  <div role="alert" className="callout callout-amber row-wrap">
                    所选窗口已关闭或没有可归档网页。
                    <button type="button" className="btn btn-secondary btn-xs" disabled={busy}
                      onClick={() => setSelected(chosen.map(win => win.id))}>移除失效的选择</button>
                  </div>
                )}
                {tooMany && <p role="alert">单批最多归档 100 个窗口和 2,000 个标签，请分批选择。</p>}
              </>
            ) : (
              <p className="text-secondary">{live.reports
                ? '尚未收到窗口列表。请确认扩展已更新并连接，等待约 30 秒，或手动输入 ID。'
                : '正在读取窗口…'}</p>
            )}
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
                确认保存后尝试关闭。固定页、正在发声或检测到草稿的页面会保留。休眠页可能只保存网址并关闭。
              </div>
            </div>
          </label>

          <div className={`callout ${alreadyQueued || closeTabs ? 'callout-amber' : 'callout-info'}`}>
            <ShieldCheck size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              {alreadyQueued ? '该浏览器已有归档任务，请等待完成或到命令中心查看进度。'
                : closeTabs ? '会尝试关闭执行时所选窗口内的普通标签，包括新开的网页，请先保存草稿。'
                : '只保存，不关闭标签。提交后可在页面顶部查看进度和归档结果。'}
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}
