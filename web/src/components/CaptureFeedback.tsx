import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, X } from 'lucide-react';
import type { Command, Profile, TabOomClient } from '../types/api';
import type { ViewContext } from '../types/views';
import { formatLocalDateTime } from '../utils/format';

export function isPendingCapture(cmd: Command) {
  return cmd.type === 'capture' && ['queued', 'leased', 'started'].includes(cmd.status);
}

function describe(cmd: Command) {
  switch (cmd.status) {
    case 'queued':
      return '等待扩展领取，浏览器在线时通常几秒内开始（后台每 30 秒兜底检查）';
    case 'leased':
      return '扩展已领取，准备归档';
    case 'started':
      return '正在保存标签，请保持浏览器开启';
    case 'cancelled':
      return '已取消归档';
    case 'unknown':
      return '结果未知，请先核对归档批次和原窗口，避免重复操作';
    case 'failed':
      return cmd.error ? `归档失败，${cmd.error}` : '归档失败，请在命令中心查看原因';
    case 'succeeded': {
      const result = cmd.result as { closed?: number; kept?: number; skipped?: number } | undefined;
      if (typeof result?.closed !== 'number' || typeof result.kept !== 'number') return '归档已完成';
      const saved = result.closed + result.kept;
      if (saved === 0) return '没有可归档的普通网页，请检查窗口范围';
      return `已归档 ${saved} 个标签 · 关闭 ${result.closed} 个 · 保留 ${result.kept} 个`
        + (result.skipped ? ` · 跳过 ${result.skipped} 个` : '');
    }
  }
}

interface Props {
  client: TabOomClient;
  commands: Command[];
  profiles: Profile[];
  setCommands: Dispatch<SetStateAction<Command[]>>;
  onComplete: () => void;
  navigate: ViewContext['navigate'];
}

export function CaptureFeedback({ client, commands, profiles, setCommands, onComplete, navigate }: Props) {
  const [dismissed, setDismissed] = useState('');
  const [interrupted, setInterrupted] = useState(false);
  const active = commands.filter(isPendingCapture);
  const tracking = active.map(c => c.id).join(',');
  const previousIds = useRef(new Set<string>());

  // The dispatch response only confirms queueing. Refresh the archive after the
  // extension has acknowledged the command, including after a page reload.
  useEffect(() => {
    const previous = previousIds.current;
    previousIds.current = new Set(commands.filter(isPendingCapture).map(c => c.id));
    if (commands.some(c => previous.has(c.id) && !isPendingCapture(c))) onComplete();
  }, [commands, onComplete]);

  useEffect(() => {
    if (!tracking) return;
    const ids = tracking.split(',');
    let stopped = false;
    let timer: number;
    const poll = async () => {
      try {
        const updated = await Promise.all(ids.map(id => client.getCommand(id)));
        if (stopped) return;
        setInterrupted(false);
        // Don't overwrite a second capture submitted while the list was loading.
        setCommands(list => list.map(c =>
          isPendingCapture(c) ? updated.find(next => next.id === c.id) ?? c : c
        ));
      } catch {
        if (stopped) return;
        setInterrupted(true);
      }
      timer = window.setTimeout(poll, 2000);
    };
    timer = window.setTimeout(poll, 1500);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [client, tracking, setCommands]);

  const cmd = active[0] ?? commands.find(c => c.type === 'capture');
  if (!cmd || cmd.id === dismissed) return null;
  const pending = isPendingCapture(cmd);
  const interruptedNow = interrupted && pending;
  const result = cmd.result as { batchId?: string; closed?: number; kept?: number } | undefined;
  const saved = (result?.closed ?? 0) + (result?.kept ?? 0);
  const batchId = cmd.status === 'succeeded' && saved > 0 ? result?.batchId : undefined;
  const tone = interruptedNow ? 'amber' : pending ? 'info' : batchId ? 'emerald' : 'amber';
  const name = profiles.find(p => p.id === cmd.profileId)?.name ?? cmd.profileId.slice(0, 8);

  return (
    <section className={`capture-feedback callout callout-${tone}`} aria-label="归档动态">
      {pending ? <Loader2 size={16} className="spin" /> :
        batchId ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
      <div role="status" aria-live="polite" aria-atomic="true">
        <strong>{name}</strong> · {interruptedNow ? '暂时无法读取进度，正在重连，请勿重复归档' : describe(cmd)}
        {active.length > 1 && <span> · 共 {active.length} 个归档任务进行中</span>}
        {!pending && <span className="text-xs"> · {formatLocalDateTime(cmd.completedAt ?? cmd.updatedAt)}</span>}
      </div>
      <button
        type="button"
        className="btn btn-secondary btn-xs"
        onClick={() => {
          if (batchId) {
            navigate('batches', { profileId: cmd.profileId, batchId, site: '', query: '' });
          } else {
            navigate('commands', { profileId: cmd.profileId });
          }
        }}
      >
        {batchId ? '查看本次归档' : '查看命令'}
      </button>
      {!pending && (
        <button type="button" className="btn btn-ghost btn-icon" aria-label="关闭归档提示"
          onClick={() => setDismissed(cmd.id)}>
          <X size={15} />
        </button>
      )}
    </section>
  );
}
