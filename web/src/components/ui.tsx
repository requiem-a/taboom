import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Globe,
  Loader2,
  ShieldAlert,
  Timer,
  X,
  XCircle,
} from 'lucide-react';
import type { BrowserType, CommandStatus, SummaryJobStatus } from '../types/api';
import { getProfilePresence } from '../utils/format';

export function BrandMark({ size = 34 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <rect
        width="36"
        height="36"
        rx="8"
        fill="#17382F"
        stroke="rgba(244,241,234,0.18)"
        strokeWidth="1"
      />
      <rect x="7" y="8.5" width="22" height="4.8" rx="1.8" fill="#F4F1EA" fillOpacity="0.26" />
      <rect x="7" y="15.6" width="22" height="4.8" rx="1.8" fill="#F4F1EA" fillOpacity="0.58" />
      <rect x="7" y="22.7" width="14.5" height="4.8" rx="1.8" fill="#F4F1EA" />
      <circle cx="26.2" cy="25.1" r="3.4" fill="#D95D39" />
    </svg>
  );
}

type AnyStatus = CommandStatus | SummaryJobStatus;

const STATUS_META: Record<
  AnyStatus,
  { label: string; className: string; icon: 'clock' | 'timer' | 'spin' | 'ok' | 'fail' | 'cancel' | 'unknown' }
> = {
  queued: { label: '排队中', className: 'badge-queued', icon: 'clock' },
  leased: { label: '已领取', className: 'badge-leased', icon: 'timer' },
  started: { label: '执行中', className: 'badge-started', icon: 'spin' },
  running: { label: '运行中', className: 'badge-running', icon: 'spin' },
  succeeded: { label: '已完成', className: 'badge-succeeded', icon: 'ok' },
  failed: { label: '已失败', className: 'badge-failed', icon: 'fail' },
  cancelled: { label: '已取消', className: 'badge-cancelled', icon: 'cancel' },
  unknown: { label: '结果未知 · 需核对', className: 'badge-unknown', icon: 'unknown' },
};

export function StatusBadge({ status, showCode = false }: { status: AnyStatus; showCode?: boolean }) {
  const meta = STATUS_META[status];
  const iconSize = 12;

  return (
    <span className={`badge ${meta.className}`} title={status}>
      {meta.icon === 'clock' && <Clock size={iconSize} />}
      {meta.icon === 'timer' && <Timer size={iconSize} />}
      {meta.icon === 'spin' && <Loader2 size={iconSize} className="spin" />}
      {meta.icon === 'ok' && <CheckCircle2 size={iconSize} />}
      {meta.icon === 'fail' && <XCircle size={iconSize} />}
      {meta.icon === 'cancel' && <Ban size={iconSize} />}
      {meta.icon === 'unknown' && <ShieldAlert size={iconSize} />}
      <span>{meta.label}</span>
      {showCode ? <span className="mono" style={{ opacity: 0.72, fontSize: 10.5 }}>{status}</span> : null}
    </span>
  );
}

export function BrowserBadge({ browser }: { browser: BrowserType }) {
  return (
    <span
      className={`badge ${browser === 'Chrome' ? 'badge-browser-chrome' : 'badge-browser-edge'}`}
    >
      <Globe size={11} />
      <span>{browser}</span>
    </span>
  );
}

export function PresenceBadge({ lastSeenAt }: { lastSeenAt: number }) {
  const presence = getProfilePresence(lastSeenAt);
  return (
    <span className="row" style={{ gap: 6, fontSize: 12, color: 'var(--ink-secondary)' }}>
      <span className={`status-dot ${presence.dotClass}`} />
      <span>{presence.label}</span>
    </span>
  );
}

export function CopyButton({
  value,
  label = '复制',
  copiedLabel = '已复制',
  className = 'btn btn-ghost btn-xs',
}: {
  value: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback textarea copy
      const el = document.createElement('textarea');
      el.value = value;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <button type="button" className={className} onClick={handleCopy}>
      {copied ? <Check size={13} /> : <Copy size={13} />}
      <span>{copied ? copiedLabel : label}</span>
    </button>
  );
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {eyebrow ? <div className="page-eyebrow">{eyebrow}</div> : null}
        <h1 className="page-title">{title}</h1>
        {subtitle ? <p className="page-subtitle">{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </header>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  onClick,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: ReactNode;
  onClick?: () => void;
}) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      className={`stat-card ${onClick ? 'interactive' : ''}`}
      onClick={onClick}
      style={onClick ? { textAlign: 'left' } : undefined}
    >
      <div className="stat-card-top">
        <span>{label}</span>
        {icon ? <span style={{ color: 'var(--accent-leaf)' }}>{icon}</span> : null}
      </div>
      <div className="stat-card-value">{value}</div>
      {hint ? <div className="stat-card-hint">{hint}</div> : null}
    </Tag>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon ? <div className="empty-state-icon">{icon}</div> : null}
      <div className="empty-state-title">{title}</div>
      {description ? <div className="empty-state-desc">{description}</div> : null}
      {action ? <div style={{ marginTop: 6 }}>{action}</div> : null}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  size?: 'md' | 'lg';
  footer?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`modal-panel ${size === 'lg' ? 'modal-panel-lg' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-header">
          <div>
            <h2 className="modal-title">{title}</h2>
            {subtitle ? <div className="modal-subtitle">{subtitle}</div> : null}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="关闭窗口"
          >
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-footer">{footer}</div> : null}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = '确认执行',
  cancelLabel = '取消',
  tone = 'danger',
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary' | 'signal';
  busy?: boolean;
}) {
  const btnClass =
    tone === 'danger' ? 'btn-danger' : tone === 'signal' ? 'btn-signal' : 'btn-primary';

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={title}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${btnClass}`}
            onClick={() => void onConfirm()}
            disabled={busy}
          >
            {busy ? <Loader2 size={14} className="spin" /> : null}
            <span>{confirmLabel}</span>
          </button>
        </>
      }
    >
      <div className={`callout ${tone === 'danger' ? 'callout-danger' : 'callout-signal'}`}>
        <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>{description}</div>
      </div>
    </Modal>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  headerActions,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerActions?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="drawer-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className="drawer-panel" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-header">
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2 className="modal-title truncate">{title}</h2>
            {subtitle ? <div className="modal-subtitle truncate">{subtitle}</div> : null}
          </div>
          <div className="row" style={{ flexShrink: 0 }}>
            {headerActions}
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={onClose}
              aria-label="关闭侧边抽屉"
            >
              <X size={18} />
            </button>
          </div>
        </div>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>
  );
}
