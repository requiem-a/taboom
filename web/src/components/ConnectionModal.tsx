import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Plug,
  Radio,
  ShieldCheck,
  Terminal,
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
        detail: '连接本机后端需要 .tabloom-data/controller.token 原文。',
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
      title="连接本机后端"
      subtitle="在本机 TabOOM HTTP 服务 (127.0.0.1:43127) 与离线交互演示模式之间切换"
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
              <span>测试连接</span>
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleApply()}
            disabled={testing}
          >
            {testing ? <Loader2 size={14} className="spin" /> : <Plug size={14} />}
            <span>{mode === 'live' ? '验证并连接本机后端' : '切换到 Demo 模式'}</span>
          </button>
        </>
      }
    >
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div className="segmented" role="tablist" aria-label="运行模式">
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
        <div className="callout callout-info">
          <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Demo 演示模式</strong>内置 4 个 Chrome/Edge Profile、6 个归档批次（含跨
            Profile 重复页面、已保存正文、抽取式摘录与 AI 摘要队列）、命令状态机（含{' '}
            <code className="mono">unknown</code> 安全示例）。所有交互仅在浏览器内存中模拟，不会触碰真实标签页。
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
              <span className="field-hint">仅通过 Authorization 头发送</span>
            </label>
            <div className="row" style={{ gap: 6 }}>
              <input
                id="taboom-controller-token"
                type={showToken ? 'text' : 'password'}
                className="input input-mono"
                style={{ flex: 1 }}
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
                style={{ width: 34, height: 34, flexShrink: 0 }}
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
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>在此设备记住令牌</div>
              <div className="text-xs text-muted">
                默认仅保存在当前标签页会话（sessionStorage）；勾选后写入 localStorage 便于下次打开。
              </div>
            </div>
          </label>

          {testError ? (
            <div className="callout callout-danger" role="alert">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>{testError.title}</strong>
                <div className="mono text-xs" style={{ marginTop: 3, opacity: 0.9 }}>
                  {testError.detail}
                </div>
              </div>
            </div>
          ) : null}

          {testResult ? (
            <div className="callout callout-emerald">
              <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <div className="stack-xs" style={{ flex: 1 }}>
                <div>
                  <strong>连接验证成功</strong> · 服务状态{' '}
                  <span className="mono">{testResult.health.status}</span> · 版本{' '}
                  <span className="mono">v{testResult.health.version}</span>
                </div>
                <div className="row-wrap text-xs">
                  <span className="mono-pill">
                    上限 {formatNumber(testResult.capabilities.archive.maxTabs)} 标签 /{' '}
                    {testResult.capabilities.archive.maxWindows} 窗口
                  </span>
                  <span className="mono-pill">
                    体上限 {formatBytes(testResult.capabilities.archive.maxBodyBytes)}
                  </span>
                  <span className="mono-pill">
                    AI 输入 {formatNumber(testResult.capabilities.summaries.maxInputChars)} 字
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          <div
            className="stack-sm"
            style={{
              padding: '12px 14px',
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-surface-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div className="row-between">
              <span className="row text-sm" style={{ fontWeight: 600 }}>
                <Terminal size={14} style={{ color: 'var(--accent-primary)' }} />
                <span>启动本机服务（放行当前前端 Origin）</span>
              </span>
              <CopyButton value={startCmd} label="复制命令" />
            </div>
            <pre className="code-block" style={{ margin: 0 }}>
              {startCmd}
            </pre>
            <div className="row-between">
              <span className="text-xs text-muted">查看本机控制令牌：</span>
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
