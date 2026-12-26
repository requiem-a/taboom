import { windowCounts } from '../api/windowCounts';
import type { LiveWindows } from '../api/useOpenWindows';
import { RefreshWindows, WindowList } from '../components/WindowList';
import { BrowserIcon } from '../components/ui';
import type { ViewProps } from '../types/views';
import { formatRelativeTime } from '../utils/format';
import { openDuplicateReview } from '../api/extensionBridge';
import { CopyCheck } from 'lucide-react';

export function WindowsView({ ctx, live }: ViewProps & { live: LiveWindows }) {
  const profiles = ctx.profiles.filter(p => !ctx.selectedProfileId || p.id === ctx.selectedProfileId);
  return (
    <div className="stack-lg">
      <div className="view-header">
        <div>
          <h1 className="view-title">窗口整理</h1>
          <p className="view-subtitle">展开查看网页，按窗口归档。无痕窗口不显示，内部页和控制台不参与归档。</p>
        </div>
        <RefreshWindows live={live} />
      </div>
      {live.error && <div className="callout callout-amber" role="alert">无法更新窗口，请检查本机服务是否已启动并更新到最新版本。</div>}
      {!profiles.length && (
        <div className="card card-padded row-wrap">
          请先在扩展选项中连接本机服务。
          <button className="btn btn-secondary btn-sm" onClick={() => ctx.navigate('profiles')}>浏览器配置</button>
        </div>
      )}
      {profiles.map(profile => {
        const report = live.reports?.find(item => item.profileId === profile.id);
        const counts = report && windowCounts(report.windows);
        return (
          <section key={profile.id} className="card" aria-label={`${profile.browser} · ${profile.name}`}>
            <div className="card-header">
              <div className="row">
                <BrowserIcon browser={profile.browser} size={26} />
                <div>
                  <h2 className="card-title">{profile.browser} · {profile.name}</h2>
                  {report && counts && <p className="card-subtitle">
                    {counts.windows} 个窗口 · {counts.total.toLocaleString()} 个标签页 · {counts.eligible.toLocaleString()} 个可归档网页 · {formatRelativeTime(report.updatedAt)}更新
                  </p>}
                </div>
              </div>
              <div className="row-wrap">
                <button className="btn btn-secondary btn-sm" onClick={async () => {
                  if (!await openDuplicateReview(profile.id)) {
                    ctx.toast.warning('请在目标个人资料中打开整理页',
                      '在该浏览器的 TabOOM 扩展选项中点击「整理重复标签」。更新扩展后请重新加载扩展并刷新控制台。');
                  }
                }}><CopyCheck size={15} />整理重复标签</button>
                <button className="btn btn-primary btn-sm" disabled={!counts?.eligible || live.error}
                  onClick={() => ctx.openCaptureModal(profile.id)}>选择多个窗口</button>
              </div>
            </div>
            {report ? (
              <WindowList windows={report.windows} disabled={live.error} onCapture={id => ctx.openCaptureModal(profile.id, id)} />
            ) : (
              <p className="card-padded text-secondary">
                {!live.reports && !live.error ? '正在读取窗口…' : '尚未收到窗口列表。请打开此浏览器配置，确认扩展已重新加载并连接，等待约 30 秒。'}
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}
