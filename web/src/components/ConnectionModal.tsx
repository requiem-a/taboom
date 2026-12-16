import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Plug,
  Radio,
  ShieldCheck,
  Terminal,
  AlertTriangle,
} from 'lucide-react';
import { createHttpClient } from '../api/httpClient';
import { DEFAULT_BASE_URL, normalizeBaseUrl } from '../api/storage';
import type { Capabilities, ConnectionConfig, HealthResponse } from '../types/api';
import { formatBytes, formatNumber, humanizeApiError } from '../utils/format';
import { CopyButton, Modal } from './ui';

interface TestResult {
  health: HealthResponse;
  capabilities: Capabilities;
}

export function ConnectionModal({
  open,
  onClose,
  config,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  config: ConnectionConfig;
  onSave: (next: ConnectionConfig, verifiedCapabilities?: Capabilities) => void;
}) {
  const [mode, setMode] = useState<'live' | 'demo'>(config.mode);
  const [baseUrl, setBaseUrl] = useState(config.baseUrl || DEFAULT_BASE_URL);
  const [token, setToken] = useState(config.token);
  const [rememberToken, setRememberToken] = useState(config.rememberToken);
  const [showToken, setShowToken] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [testError, setTestError] = useState<{ title: string; detail: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode(config.mode);
    setBaseUrl(config.baseUrl || DEFAULT_BASE_URL);
    setToken(config.token);
    setRememberToken(config.rememberToken);
    setTestResult(null);
    setTestError(null);
  }, [open, config]);

  const currentOrigin =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : 'http://localhost:5173';
  const startCmd = `node server/main.mjs start --ui-origin ${currentOrigin}`;
  const tokenCmd = `node server/main.mjs token --data-dir .\\.tabloom-data`;

  const runLiveTest = async (): Promise<TestResult | null> => {
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    try {
      const client = createHttpClient(normalizeBaseUrl(baseUrl), token.trim());
      const health = await client.health();
      const capabilities = await client.getCapabilities();
      const result = { health, capabilities };
      setTestResult(result);
      return result;
    } catch (err) {
      setTestError(humanizeApiError(err));
      return null;
    } finally {
      setTesting(false);
    }
  };

  const handleApply = async () => {
    if (mode === 'demo') {
      onSave({
        mode: 'demo',
        baseUrl: normalizeBaseUrl(baseUrl),
        token: token.trim(),
        rememberToken,
      });
      onClose();
      return;
    }

    if (!token.trim()) {
      setTestError({
        title: '请填写控制端 Bearer 令牌',
        detail: '连接本机后端需要 controller.token，避免未授权访问。',
      });
      return;
    }

    const verified = testResult ?? (await runLiveTest());
    if (!verified) return;

    onSave(
      {
        mode: 'live',
        baseUrl: normalizeBaseUrl(baseUrl),
        token: token.trim(),
        rememberToken,
      },
      verified.capabilities
    );
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="连接与运行模式"
      subtitle="在本机 TabOOM HTTP 守护进程与交互式离线演示数据之间自由切换"
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            取消
          </button>
          {mode === 'live' ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void runLiveTest()}
              disabled={testing}
            >
              {testing ? <Loader2 size={14} className="spin" /> : <Radio size={14} />}
              <span>测试 /health & 能力</span>
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleApply()}
            disabled={testing}
          >
            {testing ? <Loader2 size={14} className="spin" /> : <Plug size={14} />}
            <span>{mode === 'live' ? '验证并连接本机后端' : '切换到演示模式'}</span>
          </button>
        </>
      }
    >
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div className="segmented" role="tablist" aria-label="连接模式选择">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'live'}
            className={`segmented-btn ${mode === 'live' ? 'active' : ''}`}
            onClick={() => {
              setMode('live');
              setTestError(null);
            }}
          >
            连接本机后端 (Live)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'demo'}
            className={`segmented-btn ${mode === 'demo' ? 'active' : ''}`}
            onClick={() => {
              setMode('demo');
              setTestError(null);
            }}
          >
            交互演示模式 (Demo)
          </button>
        </div>
        <span className="mono-pill">Origin: {currentOrigin}</span>
      </div>

      {mode === 'demo' ? (
        <div className="callout callout-brass">
          <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>演示模式</strong>内置 3 个浏览器 Profile、4 个归档批次（含跨 Profile 重复 URL、正文摘录与 AI 摘要）、命令生命周期状态（含 <code className="mono">unknown</code> 安全示例）以及 AI 摘要任务队列。所有变更仅保留在当前浏览器内存中，不触发真实网络或浏览器操作。
          </div>
        </div>
      ) : (
        <div className="stack-md">
          <div className="field">
            <label className="field-label" htmlFor="taboom-base-url">
              <span>本机服务地址</span>
              <span className="field-hint">仅监听 127.0.0.1，不使用 Cookie</span>
            </label>
            <input
              id="taboom-base-url"
              type="url"
              className="input input-mono"
              value={baseUrl}
              onChange={(e) => {
                setBaseUrl(e.target.value);
                setTestResult(null);
              }}
              placeholder={DEFAULT_BASE_URL}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="taboom-controller-token">
              <span>控制端 Bearer 令牌 (controller.token)</span>
              <span className="field-hint">仅通过 Authorization 请求头发送</span>
            </label>
            <div className="row" style={{ gap: 6 }}>
              <input
                id="taboom-controller-token"
                type={showToken ? 'text' : 'password'}
                className="input input-mono"
                value={token}
                onChange={(e) => {
                  setToken(e.target.value);
                  setTestResult(null);
                }}
                placeholder="粘贴 .tabloom-data/controller.token 内容"
                autoComplete="off"
              />
              <button
                type="button"
                className="btn btn-secondary btn-icon"
                style={{ width: 38, height: 38, flexShrink: 0 }}
                onClick={() => setShowToken((prev) => !prev)}
                aria-label={showToken ? '隐藏令牌' : '显示令牌'}
              >
                {showToken ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={rememberToken}
              onChange={(e) => setRememberToken(e.target.checked)}
            />
            <span>
              <strong>在此设备记住令牌</strong>
              <span className="text-muted text-sm" style={{ display: 'block' }}>
                默认仅保存在当前标签页会话（sessionStorage）；勾选后会写入本机 localStorage 方便下次打开。
              </span>
            </span>
          </label>

          {testError ? (
            <div className="callout callout-danger">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>{testError.title}</strong>
                <div className="mono text-xs" style={{ marginTop: 4, opacity: 0.9 }}>
                  {testError.detail}
                </div>
              </div>
            </div>
          ) : null}

          {testResult ? (
            <div className="callout callout-mint">
              <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <div className="stack-xs" style={{ flex: 1 }}>
                <div>
                  <strong>连接验证成功</strong> · 服务状态{' '}
                  <span className="mono">{testResult.health.status}</span> · 版本{' '}
                  <span className="mono">v{testResult.health.version}</span>
                </div>
                <div className="row-wrap text-xs" style={{ marginTop: 2 }}>
                  <span className="mono-pill">
                    单批上限 {formatNumber(testResult.capabilities.archive.maxTabs)} 标签 /{' '}
                    {testResult.capabilities.archive.maxWindows} 窗口
                  </span>
                  <span className="mono-pill">
                    正文 {formatNumber(testResult.capabilities.archive.maxTextCharsPerTab)} 字 / 体上限{' '}
                    {formatBytes(testResult.capabilities.archive.maxBodyBytes)}
                  </span>
                  <span className="mono-pill">
                    原 Profile 恢复:{' '}
                    {testResult.capabilities.restore.originalProfileOnly ? '强制' : '否'}
                  </span>
                  <span className="mono-pill">
                    AI 输入 {formatNumber(testResult.capabilities.summaries.maxInputChars)} 字 · 并发{' '}
                    {testResult.capabilities.summaries.concurrency}
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          <div className="card card-padded stack-sm" style={{ background: 'var(--bg-paper)' }}>
            <div className="row-between">
              <span className="row text-sm" style={{ fontWeight: 600 }}>
                <Terminal size={14} color="var(--accent-leaf)" />
                <span>本机启动命令（允许当前前端 Origin）</span>
              </span>
              <CopyButton value={startCmd} label="复制启动命令" />
            </div>
            <pre className="code-block" style={{ margin: 0 }}>
              {startCmd}
            </pre>
            <div className="row-between" style={{ marginTop: 4 }}>
              <span className="text-xs text-muted">查看控制端令牌（仅在可信本机终端运行）：</span>
              <CopyButton value={tokenCmd} label="复制命令" />
            </div>
            <pre className="code-block" style={{ margin: 0 }}>
              {tokenCmd}
            </pre>
          </div>
        </div>
      )}
    </Modal>
  );
}
