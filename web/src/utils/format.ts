import { TabOomApiError } from '../types/api';

export type ProfilePresence = 'online' | 'recent' | 'offline';

export interface ProfilePresenceInfo {
  state: ProfilePresence;
  label: string;
  dotClass: string;
}

/**
 * Online heuristic per TabOOM extension alarm polling (~30s):
 * <= 90s = 在线, <= 5m = 近期活跃, else = 离线
 */
export function getProfilePresence(lastSeenAt: number, now: number = Date.now()): ProfilePresenceInfo {
  const diff = Math.max(0, now - lastSeenAt);
  if (diff <= 90_000) {
    return { state: 'online', label: '在线', dotClass: 'status-dot-online' };
  }
  if (diff <= 5 * 60_000) {
    return { state: 'recent', label: '近期活跃', dotClass: 'status-dot-recent' };
  }
  return { state: 'offline', label: '离线', dotClass: 'status-dot-offline' };
}

export function formatRelativeTime(ts: number, now: number = Date.now()): string {
  const diff = now - ts;
  if (diff < 0) {
    const aheadSec = Math.round(Math.abs(diff) / 1000);
    if (aheadSec < 60) return `${aheadSec} 秒后`;
    const aheadMin = Math.round(aheadSec / 60);
    if (aheadMin < 60) return `${aheadMin} 分钟后`;
    return formatLocalDateTime(ts);
  }
  const sec = Math.floor(diff / 1000);
  if (sec < 10) return '刚刚';
  if (sec < 60) return `${sec} 秒前`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  const days = Math.floor(hr / 24);
  if (days < 30) return `${days} 天前`;
  return formatUtcDate(ts);
}

export function formatUtcDate(ts: number): string {
  const d = new Date(ts);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day} UTC`;
}

export function formatUtcDateTime(ts: number): string {
  const d = new Date(ts);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}:${ss} UTC`;
}

export function formatLocalDateTime(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function formatUrlParts(rawUrl: string): { host: string; path: string; display: string } {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '');
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    const trimmedPath = path === '/' ? '' : path;
    return {
      host,
      path: trimmedPath,
      display: `${host}${trimmedPath}`,
    };
  } catch {
    return { host: rawUrl, path: '', display: rawUrl };
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KiB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 0 : 1)} MiB`;
}

export function formatNumber(value: number): string {
  return value.toLocaleString('zh-CN');
}

export function shortId(id: string, head = 8): string {
  if (id.length <= head + 4) return id;
  return `${id.slice(0, head)}…${id.slice(-4)}`;
}

const ERROR_CODE_MESSAGES: Record<string, string> = {
  UNAUTHORIZED: 'Bearer 令牌无效或已过期，请在连接设置中检查控制端令牌。',
  CONTROLLER_REQUIRED: '此操作需要控制端令牌（Controller Token），Profile 令牌无权限执行。',
  ORIGIN_REJECTED: '当前前端 Origin 未被后端允许，请使用 --ui-origin 参数重启本机服务。',
  HOST_REJECTED: '本机服务拒绝了非 127.0.0.1 / localhost Host 头。',
  PROFILE_MISMATCH: '无权跨 Profile 访问或操作其他配置的数据。',
  PROFILE_NOT_FOUND: '目标浏览器 Profile 不存在，可能尚未登记。',
  PROFILE_NOT_ENROLLED: '该 Profile 尚未完成令牌签发或扩展接入，暂无法派发命令。',
  PROFILE_DIRECTORY_REQUIRED: '尚未配置该 Profile 的启动目录名（如 Default / Profile 2），无法唤起。',
  PLATFORM_NOT_SUPPORTED: '后端 Profile 唤起功能目前仅支持 Windows 标准安装。',
  PROFILE_LAUNCH_FAILED: '无法唤起原 Profile，请检查 Chrome/Edge 安装及启动目录名。',
  PROFILE_BROWSER_IMMUTABLE: '已登记 Profile 的浏览器类型不可更改。',
  BATCH_NOT_FOUND: '归档批次不存在或已被删除。',
  TAB_NOT_FOUND: '指定的标签记录不存在。',
  RESTORE_PROFILE_MISMATCH: '安全策略限制：只能恢复到该批次所属的原 Profile，禁止跨 Profile 恢复。',
  RESTORE_SELECTION_NOT_FOUND: '指定的恢复窗口或标签在原批次中不存在。',
  COMMAND_NOT_FOUND: '命令记录不存在。',
  COMMAND_NOT_CANCELLABLE: '仅 queued 或 leased 状态的命令允许取消；已开始或 unknown 命令不可取消。',
  JOB_NOT_FOUND: 'AI 摘要任务不存在。',
  JOB_NOT_CANCELLABLE: '仅 queued 或 running 状态的摘要任务可以取消。',
  JOB_NOT_TERMINAL: '仅已结束的摘要任务允许手动重试。',
  SUMMARY_NO_TEXT: '该标签页没有已保存正文，无法基于缺失内容生成 AI 摘要。',
  MODEL_NOT_FOUND: '指定的模型配置不存在，请确认服务端 --models 配置。',
  IDEMPOTENCY_KEY_REQUIRED: '缺少合法的 Idempotency-Key 请求头。',
  IDEMPOTENCY_CONFLICT: '幂等键冲突：相同的 Idempotency-Key 已被用于不同参数的请求。',
  BODY_TOO_LARGE: '请求体积超过 32 MiB 上限。',
  SERVER_STOPPING: '本机 TabOOM 服务正在停止，暂不接受新请求。',
  NETWORK_ERROR: '无法连接到本机 TabOOM 服务，请确认服务已启动且 CORS Origin 已放行。',
};

export function humanizeApiError(err: unknown): { title: string; detail: string } {
  if (err instanceof TabOomApiError) {
    const mapped = ERROR_CODE_MESSAGES[err.code];
    const reqSuffix = err.requestId ? ` (requestId: ${err.requestId.slice(0, 8)})` : '';
    return {
      title: mapped ?? err.message,
      detail: mapped && err.message && err.message !== mapped
        ? `${err.code}: ${err.message}${reqSuffix}`
        : `${err.code}${reqSuffix}`,
    };
  }
  if (err instanceof Error) {
    return { title: '操作失败', detail: err.message };
  }
  return { title: '发生未知错误', detail: String(err) };
}
