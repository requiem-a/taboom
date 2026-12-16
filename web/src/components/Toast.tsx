import { useCallback, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastApi, ToastMessage, ToastTone } from '../types/views';
import { generateUuid } from '../api/idempotency';

const AUTO_DISMISS_MS = 4600;

export function useToast(): { toasts: ToastMessage[]; toast: ToastApi } {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const show = useCallback(
    (tone: ToastTone, title: string, detail?: string) => {
      const id = generateUuid();
      setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail }]);
      window.setTimeout(() => {
        dismiss(id);
      }, tone === 'error' ? 6800 : AUTO_DISMISS_MS);
    },
    [dismiss]
  );

  const toast = useMemo<ToastApi>(
    () => ({
      show,
      success: (title, detail) => show('success', title, detail),
      error: (title, detail) => show('error', title, detail),
      info: (title, detail) => show('info', title, detail),
      warning: (title, detail) => show('warning', title, detail),
      dismiss,
    }),
    [show, dismiss]
  );

  return { toasts, toast };
}

function ToneIcon({ tone }: { tone: ToastTone }) {
  if (tone === 'success') return <CheckCircle2 size={17} color="#1E7A56" />;
  if (tone === 'error') return <XCircle size={17} color="#B33A2E" />;
  if (tone === 'warning') return <AlertTriangle size={17} color="#D95D39" />;
  return <Info size={17} color="#235347" />;
}

export function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((item) => (
        <div key={item.id} className={`toast-item toast-item-${item.tone}`}>
          <div style={{ marginTop: 1, flexShrink: 0 }}>
            <ToneIcon tone={item.tone} />
          </div>
          <div className="toast-content">
            <div className="toast-title">{item.title}</div>
            {item.detail ? <div className="toast-detail">{item.detail}</div> : null}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            style={{ width: 24, height: 24 }}
            onClick={() => onDismiss(item.id)}
            aria-label="关闭通知"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
