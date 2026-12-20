import { ChevronRight, Pin, RefreshCw, Volume2 } from 'lucide-react';
import { useState } from 'react';
import type { LiveWindows } from '../api/useOpenWindows';
import type { WindowPreview } from '../types/api';
import { SiteGlyph } from './ui';

export function RefreshWindows({ live }: { live: LiveWindows }) {
  return (
    <button type="button" className="btn btn-secondary btn-sm" disabled={live.refreshing} onClick={live.refresh}>
      <RefreshCw size={13} className={live.refreshing ? 'spin' : undefined} />
      刷新窗口
    </button>
  );
}

type WindowListProps = {
  windows: WindowPreview[];
  disabled?: boolean;
} & (
  | { onCapture: (id: number) => void }
  | { selected: number[]; onChange: (ids: number[]) => void }
);

export function WindowList(props: WindowListProps) {
  const [expanded, setExpanded] = useState<number[]>([]);
  if (!props.windows.length) return <p className="card-padded text-secondary">当前没有打开的普通窗口。</p>;
  return (
    <div>
      {props.windows.map(win => {
        const open = expanded.includes(win.id);
        const checked = 'selected' in props && props.selected.includes(win.id);
        const lead = win.tabs.find(tab => tab.active) ?? win.tabs[0];
        const disabled = props.disabled || !lead;
        return (
          <div className={`window-entry${checked ? ' is-selected' : ''}`} key={win.id}>
            <div className="window-row">
              {'selected' in props && (
                <input
                  type="checkbox"
                  aria-label={`选择窗口 #${win.id}`}
                  autoFocus={checked && props.selected.length === 1}
                  checked={checked}
                  disabled={disabled}
                  onChange={() => props.onChange(checked
                    ? props.selected.filter(id => id !== win.id)
                    : [...props.selected, win.id])}
                />
              )}
              <button type="button" className="window-toggle" disabled={!lead} aria-expanded={open}
                onClick={() => setExpanded(open ? expanded.filter(id => id !== win.id) : [...expanded, win.id])}>
                <ChevronRight size={15} className={open ? 'window-chevron-open' : undefined} />
                <span className="window-label">
                  <span className="row">
                    {lead && <SiteGlyph site={lead.site} size="sm" />}
                    <strong className="truncate" title={lead?.title}>{lead?.title || '没有可归档的网页'}</strong>
                  </span>
                  <span className="row-wrap text-xs text-secondary">
                    <span>窗口 #{win.id}</span>
                    {win.focused && <span className="badge badge-blue">焦点窗口</span>}
                    {win.minimized && <span className="badge badge-neutral">已最小化</span>}
                    <span>
                      {win.total} 个标签{win.total !== win.tabs.length && ` · ${win.tabs.length} 个可归档`}
                    </span>
                  </span>
                </span>
              </button>
              {'onCapture' in props && (
                <button type="button" className="btn btn-secondary btn-sm" disabled={disabled}
                  onClick={() => props.onCapture(win.id)}>归档此窗口</button>
              )}
            </div>
            {open && (
              <ol className="window-tabs" aria-label={`窗口 #${win.id} 可归档的网页`}>
                {win.tabs.map((tab, index) => (
                  <li key={index}>
                    <span className="mono text-xs">{index + 1}</span>
                    <SiteGlyph site={tab.site} size="sm" />
                    <span className="truncate" title={tab.title}>{tab.title}</span>
                    {tab.active && <span className="badge badge-blue">当前页</span>}
                    {tab.pinned && <Pin size={13} aria-label="已固定" />}
                    {tab.audible && <Volume2 size={14} aria-label="正在发声" />}
                    <span className="truncate text-xs text-muted" title={tab.site}>{tab.site}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        );
      })}
    </div>
  );
}
