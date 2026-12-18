import { useCallback, useMemo, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastApi } from '../types/views';

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title: string;
  description?: string;
}

export function useToast() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const seqRef = useRef(0);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (tone: ToastTone, title: string, description?: string) => {
      const id = `toast-${++seqRef.current}`;
      setToasts((prev) => [...prev.slice(-3), { id, tone, title, description }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, tone === 'error' ? 5200 : 3800);
    },
    []
  );

  const toast = useMemo<ToastApi & { dismiss: (id: string) => void }>(
    () => ({
      success: (title, description) => push('success', title, description),
      error: (title, description) => push('error', title, description),
      warning: (title, description) => push('warning', title, description),
      info: (title, description) => push('info', title, description),
      dismiss,
    }),
    [push, dismiss]
  );

  return { toasts, toast };
}

export function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-viewport" role="status" aria-live="polite">
      {toasts.map((item) => {
        const Icon =
          item.tone === 'success'
            ? CheckCircle2
            : item.tone === 'error'
              ? AlertCircle
              : item.tone === 'warning'
                ? AlertTriangle
                : Info;
        const iconColor =
          item.tone === 'success'
            ? 'var(--emerald-600)'
            : item.tone === 'error'
              ? 'var(--rose-600)'
              : item.tone === 'warning'
                ? 'var(--amber-600)'
                : 'var(--accent-primary)';

        return (
          <div key={item.id} className={`toast-item toast-${item.tone}`}>
            <Icon size={16} style={{ color: iconColor, flexShrink: 0, marginTop: 2 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-primary)' }}>
                {item.title}
              </div>
              {item.description ? (
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--ink-secondary)',
                    marginTop: 2,
                    wordBreak: 'break-word',
                  }}
                >
                  {item.description}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              style={{ width: 22, height: 22 }}
              onClick={() => onDismiss(item.id)}
              aria-label="关闭通知"
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
