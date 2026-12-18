import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Globe,
  Loader2,
  X,
} from 'lucide-react';
import type { BrowserType, CommandStatus, SummaryJobStatus } from '../types/api';
import { getProfilePresence } from '../utils/format';

/* ==========================================================================
   Crisp Browser Vector Icons (Chrome & Edge) matching the reference mockups
   ========================================================================== */

export function BrowserIcon({ browser, size = 18 }: { browser: BrowserType; size?: number }) {
  if (browser === 'Chrome') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        style={{ flexShrink: 0 }}
      >
        <circle cx="12" cy="12" r="10" fill="#FFFFFF" />
        <path
          d="M12 2C16.07 2 19.57 4.43 21.13 7.92H12C9.79 7.92 8 9.71 8 11.92C8 12.66 8.2 13.35 8.55 13.95L4.35 6.67C6.17 3.86 8.88 2 12 2Z"
          fill="#EA4335"
        />
        <path
          d="M21.13 7.92C21.69 9.17 22 10.55 22 12C22 17.52 17.52 22 12 22L15.46 16C15.81 15.41 16 14.73 16 14C16 11.79 14.21 10 12 10H21.13V7.92Z"
          fill="#FBBC05"
        />
        <path
          d="M12 22C6.48 22 2 17.52 2 12C2 10 2.59 8.14 3.6 6.58L8.55 15.15C9.24 16.35 10.53 17.16 12 17.16C13.47 17.16 14.76 16.35 15.45 15.15L12 22Z"
          fill="#34A853"
        />
        <circle cx="12" cy="12" r="4.6" fill="#FFFFFF" />
        <circle cx="12" cy="12" r="3.5" fill="#1A73E8" />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <defs>
        <linearGradient id="edge-top" x1="3" y1="3" x2="21" y2="15" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#35C1F1" />
          <stop offset="55%" stopColor="#1D9BF0" />
          <stop offset="100%" stopColor="#0E6EC7" />
        </linearGradient>
        <linearGradient id="edge-bot" x1="4" y1="12" x2="19" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0C59A4" />
          <stop offset="100%" stopColor="#2CD1A0" />
        </linearGradient>
      </defs>
      <path
        d="M20.6 14.8C19.6 15.4 18.2 15.7 16.7 15.7C12.3 15.7 8.9 12.9 8.9 9.5C8.9 8 9.7 6.8 11 6.2C6.6 6.4 3.2 9.8 3.2 14.1C3.2 18.5 7 21.8 11.7 21.8C15.8 21.8 19.3 19.3 20.6 14.8Z"
        fill="url(#edge-bot)"
      />
      <path
        d="M12.2 2.2C7.1 2.2 2.9 6.1 2.4 11.1C3.9 8.4 7.2 6.8 10.8 6.8C13.7 6.8 15.6 8.3 15.6 10.3C15.6 11.6 14.5 12.6 12.8 12.8C13.9 13.5 15.4 13.9 17.1 13.9C19.4 13.9 21.1 13 21.9 11.6C21.6 6.3 17.4 2.2 12.2 2.2Z"
        fill="url(#edge-top)"
      />
    </svg>
  );
}

export function BrowserBadge({ browser }: { browser: BrowserType }) {
  return (
    <span className={`badge ${browser === 'Chrome' ? 'badge-blue' : 'badge-emerald'}`}>
      <BrowserIcon browser={browser} size={13} />
      <span>{browser}</span>
    </span>
  );
}

/* ==========================================================================
   Site Domain Glyph Tile (Crisp recognizable badges for popular dev domains)
   ========================================================================== */

interface GlyphSpec {
  label: string;
  bg: string;
  fg: string;
  border: string;
}

const KNOWN_GLYPHS: Array<{ match: (host: string) => boolean; spec: GlyphSpec }> = [
  {
    match: (h) => h.includes('react.dev') || h.includes('reactjs.org'),
    spec: { label: 'Re', bg: '#0E1726', fg: '#58C4DC', border: '#1E293B' },
  },
  {
    match: (h) => h.includes('github.com'),
    spec: { label: 'GH', bg: '#161B22', fg: '#FFFFFF', border: '#2D333B' },
  },
  {
    match: (h) => h.includes('mozilla.org') || h.includes('mdn'),
    spec: { label: 'M', bg: '#111827', fg: '#FFFFFF', border: '#1F2937' },
  },
  {
    match: (h) => h.includes('sqlite.org'),
    spec: { label: 'SQ', bg: '#EBF5FF', fg: '#0F5298', border: '#BDD9F7' },
  },
  {
    match: (h) => h.includes('tokio.rs') || h.includes('rust-lang.org'),
    spec: { label: 'Rs', bg: '#18181B', fg: '#F4F4F5', border: '#27272A' },
  },
  {
    match: (h) => h.includes('ollama.com'),
    spec: { label: 'OL', bg: '#F8FAFC', fg: '#0F172A', border: '#CBD5E1' },
  },
  {
    match: (h) => h.includes('huggingface.co'),
    spec: { label: 'HF', bg: '#FEF9C3', fg: '#92400E', border: '#FDE047' },
  },
  {
    match: (h) => h.includes('arxiv.org'),
    spec: { label: 'Ar', bg: '#FEF2F2', fg: '#B91C1C', border: '#FECACA' },
  },
  {
    match: (h) => h.includes('bilibili.com'),
    spec: { label: 'Bi', bg: '#EFF6FF', fg: '#0284C7', border: '#BAE6FD' },
  },
  {
    match: (h) => h.includes('juejin.cn'),
    spec: { label: '掘', bg: '#EFF6FF', fg: '#1E80FF', border: '#BFDBFE' },
  },
  {
    match: (h) => h.includes('wikipedia.org'),
    spec: { label: 'W', bg: '#F8FAFC', fg: '#1E293B', border: '#CBD5E1' },
  },
  {
    match: (h) => h.includes('chrome.com') || h.includes('web.dev'),
    spec: { label: 'Cr', bg: '#EFF6FF', fg: '#1D4ED8', border: '#BFDBFE' },
  },
  {
    match: (h) => h.includes('microsoft.com'),
    spec: { label: 'Ms', bg: '#ECFDF5', fg: '#047857', border: '#A7F3D0' },
  },
  {
    match: (h) => h.includes('martinfowler.com'),
    spec: { label: 'MF', bg: '#F5F3FF', fg: '#6D28D9', border: '#DDD6FE' },
  },
  {
    match: (h) => h.includes('owasp.org'),
    spec: { label: 'OW', bg: '#FFF7ED', fg: '#C2410C', border: '#FED7AA' },
  },
  {
    match: (h) => h.includes('smashingmagazine.com'),
    spec: { label: 'Sm', bg: '#FEF2F2', fg: '#DC2626', border: '#FECACA' },
  },
];

const FALLBACK_PALETTES: Array<{ bg: string; fg: string; border: string }> = [
  { bg: '#EFF6FF', fg: '#1D4ED8', border: '#BFDBFE' },
  { bg: '#ECFDF5', fg: '#047857', border: '#A7F3D0' },
  { bg: '#F5F3FF', fg: '#6D28D9', border: '#DDD6FE' },
  { bg: '#FFF7ED', fg: '#C2410C', border: '#FED7AA' },
  { bg: '#F1F5F9', fg: '#334155', border: '#CBD5E1' },
];

export function SiteGlyph({ site, size = 'md' }: { site: string; size?: 'sm' | 'md' }) {
  const host = (site || '').toLowerCase().replace(/^www\./, '');
  const matched = KNOWN_GLYPHS.find((entry) => entry.match(host));

  let spec: GlyphSpec;
  if (matched) {
    spec = matched.spec;
  } else {
    let hash = 0;
    for (let i = 0; i < host.length; i++) {
      hash = (hash * 31 + host.charCodeAt(i)) >>> 0;
    }
    const pal = FALLBACK_PALETTES[hash % FALLBACK_PALETTES.length];
    const clean = host.replace(/[^a-z0-9\u4e00-\u9fa5]/gi, '');
    spec = {
      label: clean ? clean.slice(0, 2).toUpperCase() : 'WB',
      ...pal,
    };
  }

  return (
    <span
      className={`site-glyph ${size === 'sm' ? 'site-glyph-sm' : ''}`}
      style={{
        background: spec.bg,
        color: spec.fg,
        borderColor: spec.border,
      }}
      aria-hidden="true"
    >
      {spec.label || <Globe size={size === 'sm' ? 12 : 16} />}
    </span>
  );
}

/* ==========================================================================
   Presence & Status Badges
   ========================================================================== */

export function PresenceBadge({ lastSeenAt }: { lastSeenAt: number }) {
  const info = getProfilePresence(lastSeenAt);
  const badgeClass =
    info.state === 'online'
      ? 'badge-emerald'
      : info.state === 'recent'
        ? 'badge-amber'
        : 'badge-neutral';
  return (
    <span className={`badge ${badgeClass}`}>
      <span className={`status-dot ${info.dotClass}`} />
      <span>{info.label}</span>
    </span>
  );
}

const STATUS_META: Record<
  CommandStatus | SummaryJobStatus,
  { label: string; className: string; dotColor: string }
> = {
  queued: { label: '排队中', className: 'badge-amber', dotColor: '#D97706' },
  leased: { label: '已领取', className: 'badge-blue', dotColor: '#2563EB' },
  started: { label: '执行中', className: 'badge-blue', dotColor: '#2563EB' },
  running: { label: '生成中', className: 'badge-blue', dotColor: '#2563EB' },
  succeeded: { label: '已完成', className: 'badge-emerald', dotColor: '#10B981' },
  failed: { label: '失败', className: 'badge-rose', dotColor: '#DC2626' },
  cancelled: { label: '已取消', className: 'badge-neutral', dotColor: '#94A3B8' },
  unknown: { label: '结果未知', className: 'badge-orange', dotColor: '#EA580C' },
};

export function StatusBadge({
  status,
  showCode = false,
}: {
  status: CommandStatus | SummaryJobStatus;
  showCode?: boolean;
}) {
  const meta = STATUS_META[status];
  return (
    <span className={`badge ${meta.className}`}>
      <span className="status-dot" style={{ background: meta.dotColor }} />
      <span>{meta.label}</span>
      {showCode ? <span className="mono" style={{ opacity: 0.78, fontSize: 10.5 }}>({status})</span> : null}
    </span>
  );
}

/* ==========================================================================
   Copy Button, EmptyState, Modal, ConfirmDialog
   ========================================================================== */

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
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <button type="button" className={className} onClick={() => void handleCopy()}>
      {copied ? <Check size={12} /> : <Copy size={12} />}
      <span>{copied ? copiedLabel : label}</span>
    </button>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-state-icon">{icon}</div>
      <div className="empty-state-title">{title}</div>
      <p className="empty-state-desc">{description}</p>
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`modal-card ${size === 'lg' ? 'lg' : ''}`}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title">{title}</h2>
            {subtitle ? <p className="modal-subtitle">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="关闭弹窗"
          >
            <X size={16} />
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
  confirmLabel = '确认',
  cancelLabel = '取消',
  tone = 'primary',
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger' | 'signal';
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
      <div className={`callout ${tone === 'danger' ? 'callout-danger' : tone === 'signal' ? 'callout-orange' : 'callout-info'}`}>
        <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <div style={{ flex: 1 }}>{description}</div>
      </div>
    </Modal>
  );
}
