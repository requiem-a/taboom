import type { ConnectionConfig } from '../types/api';
import { Modal } from './ui';

export function ConnectionModal({ open, onClose, config, online }: {
  open: boolean;
  onClose: () => void;
  config: ConnectionConfig;
  online: boolean;
}) {
  return <Modal open={open} onClose={onClose} title="本机连接状态"
    subtitle={online ? '已连接本机服务' : '暂时无法连接本机服务'}
    footer={<button type="button" className="btn btn-primary" onClick={() => location.reload()}>
      重新检测
    </button>}>
    <p className="mono">{config.baseUrl}</p>
    <p>控制台会自动验证本机服务。请在「浏览器配置」查看各浏览器的连接状态和窗口心跳。</p>
  </Modal>;
}
