import { useState } from 'react'
import {
  ArrowLeftRight,
  Cpu,
  Database,
  FileText,
  Globe,
  KeyRound,
  Layers,
  ShieldAlert,
  Sparkles
} from 'lucide-react'
import { COMMAND_STATES, type CommandStateSpec } from '../data/taboomData'

export function ArchitectureSection() {
  const [selectedStateId, setSelectedStateId] =
    useState<CommandStateSpec['id']>('unknown')

  const activeState =
    COMMAND_STATES.find((s) => s.id === selectedStateId) ?? COMMAND_STATES[0]

  return (
    <section id="architecture" className="archival-section">
      <div className="container">
        <div className="section-header">
          <div>
            <div className="folio-tag">
              <span className="folio-tag__num">§ 02</span>
              <span>LOCAL-FIRST ARCHITECTURE &amp; SAFETY PROTOCOL</span>
            </div>
            <h2 className="section-title">
              集中归档记录，
              <br />
              但不越界触碰任何浏览器账号环境。
            </h2>
          </div>
          <p className="section-lead">
            TabOOM 将「统一存储与检索」与「各 Profile 内浏览器操作」彻底解耦：本机 Node.js 22 服务仅绑定{' '}
            <code className="mono">127.0.0.1:43127</code>，每个 Chrome / Edge Profile 使用独立 UUID 与独立令牌，通过租约协议领取属于自己的命令。
          </p>
        </div>

        {/* 3-Tier Local-First Architecture Blueprint */}
        <div className="arch-diagram" aria-label="TabOOM 三层本地优先架构图">
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '10px',
              marginBottom: '18px',
              paddingBottom: '12px',
              borderBottom: '1px solid var(--line)'
            }}
          >
            <span className="mono" style={{ fontSize: '12px', fontWeight: 600, color: 'var(--spruce)' }}>
              THREE-TIER LOCAL-FIRST TOPOLOGY
            </span>
            <span className="pill pill--leaf">
              固定扩展 ID · idmhanbmflcepmihpaclmdiaekddehhm
            </span>
          </div>

          <div className="arch-tiers">
            {/* Tier 1: Browser Profile Extensions */}
            <div className="tier-box">
              <div className="tier-box__kicker">TIER 01 · PROFILE AGENTS</div>
              <h3 className="tier-box__title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Globe size={18} color="var(--leaf)" />
                Chrome / Edge 多 Profile 扩展
              </h3>
              <ul className="tier-box__list">
                <li>
                  <span>•</span>
                  <span>每个 Profile 独立登记稳定 UUID，仅保存自身 Profile 令牌</span>
                </li>
                <li>
                  <span>•</span>
                  <span>启用后按 30 秒间隔通过 chrome.alarms 轮询领取自身命令</span>
                </li>
                <li>
                  <span>•</span>
                  <span>收到 <code className="mono">persisted: true</code> 且来源匹配后才关闭普通标签</span>
                </li>
                <li>
                  <span>•</span>
                  <span>保护固定、播放声音、有草稿或不可检查页面，原 Profile 恢复</span>
                </li>
              </ul>
            </div>

            <div className="tier-bridge">
              <ArrowLeftRight size={18} color="var(--leaf)" />
              <span>Profile Bearer</span>
              <span>30s Lease</span>
              <span>persisted: true</span>
            </div>

            {/* Tier 2: Local Node.js 22 Core + SQLite */}
            <div className="tier-box tier-box--core">
              <div className="tier-box__kicker">TIER 02 · LOCAL ARCHIVAL ENGINE</div>
              <h3 className="tier-box__title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Database size={18} color="#E2C58E" />
                127.0.0.1:43127 · Node.js 22 + SQLite
              </h3>
              <ul className="tier-box__list">
                <li>
                  <span>•</span>
                  <span>纯 Node.js 22.22+ 内置 HTTP 与 SQLite，零第三方 npm 依赖</span>
                </li>
                <li>
                  <span>•</span>
                  <span>单事务写入不可变批次、窗口快照、出现记录与正文（WAL 模式）</span>
                </li>
                <li>
                  <span>•</span>
                  <span>强校验 Host / Origin、Bearer 角色边界、Idempotency-Key 与目录锁</span>
                </li>
                <li>
                  <span>•</span>
                  <span>本机零网络原句摘录 + 可选持久 AI 摘要队列（Ollama / OpenAI）</span>
                </li>
              </ul>
            </div>

            <div className="tier-bridge">
              <ArrowLeftRight size={18} color="var(--brass)" />
              <span>Controller Token</span>
              <span>OpenAPI 3.1</span>
              <span>Idempotency-Key</span>
            </div>

            {/* Tier 3: Web Controller Console */}
            <div className="tier-box">
              <div className="tier-box__kicker">TIER 03 · CONTROLLER CONSOLE</div>
              <h3 className="tier-box__title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Layers size={18} color="var(--brass)" />
                Web 控制端工作台
              </h3>
              <ul className="tier-box__list">
                <li>
                  <span>•</span>
                  <span>显式通过 <code className="mono">--ui-origin</code> 授权本地开发源访问</span>
                </li>
                <li>
                  <span>•</span>
                  <span>跨 Profile 检索正文/标题/摘要，查看去重网页与网站统计</span>
                </li>
                <li>
                  <span>•</span>
                  <span>派发 capture / restore 命令，登记 Profile 或轮换凭据</span>
                </li>
                <li>
                  <span>•</span>
                  <span>显式触发 Windows 原 Profile 唤起与 AI 摘要任务排队</span>
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* Interactive Command Lease State Machine Explorer */}
        <div id="lifecycle" className="fsm-panel">
          <div className="fsm-graph">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
              <div>
                <div className="mono" style={{ fontSize: '11px', color: 'var(--leaf)', letterSpacing: '0.08em' }}>
                  INTERACTIVE STATE MACHINE · 7 STATES
                </div>
                <h3 className="display" style={{ margin: '4px 0 0', fontSize: '22px', color: 'var(--spruce)' }}>
                  命令租约状态机浏览器
                </h3>
              </div>
              <span className="pill pill--brass">点击状态查看安全语义</span>
            </div>

            <p style={{ margin: '10px 0 0', fontSize: '13.5px', color: 'var(--ink-muted)' }}>
              浏览器操作天然具有不可逆副作用（关标签 / 开窗口）。点击下方任意状态，查看 TabOOM 如何用租约、心跳与{' '}
              <code className="mono">unknown</code> 熔断机制杜绝重复执行。
            </p>

            <div className="fsm-nodes" role="tablist" aria-label="命令生命周期状态">
              {COMMAND_STATES.map((state) => {
                const isSelected = state.id === activeState.id
                return (
                  <button
                    key={state.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`fsm-node ${isSelected ? 'fsm-node--active' : ''} ${state.id === 'unknown' ? 'fsm-node--unknown' : ''}`}
                    onClick={() => setSelectedStateId(state.id)}
                  >
                    <div className="fsm-node__name">
                      <span>{state.label}</span>
                      <span style={{ fontSize: '10.5px', opacity: 0.78 }}>{state.category}</span>
                    </div>
                    <div className="fsm-node__short">{state.short}</div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Right Dossier Detail Card */}
          <div className="fsm-detail" role="tabpanel" aria-live="polite">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                paddingBottom: '14px',
                borderBottom: '1px solid var(--line)',
                marginBottom: '16px'
              }}
            >
              <div>
                <div className="mono" style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>
                  PROTOCOL SPECIFICATION DOSSIER
                </div>
                <div
                  className="mono"
                  style={{
                    fontSize: '26px',
                    fontWeight: 600,
                    color: activeState.id === 'unknown' ? 'var(--vermilion-deep)' : 'var(--spruce)'
                  }}
                >
                  status: &quot;{activeState.label}&quot;
                </div>
              </div>
              <span
                className={`pill ${
                  activeState.id === 'unknown'
                    ? 'pill--vermilion'
                    : activeState.id === 'succeeded'
                      ? 'pill--leaf'
                      : 'pill--brass'
                }`}
              >
                {activeState.category}
              </span>
            </div>

            <p style={{ margin: '0 0 18px', fontSize: '14.5px', lineHeight: 1.75, color: 'var(--ink)' }}>
              {activeState.description}
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div
                style={{
                  padding: '12px 14px',
                  background: 'var(--paper)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--radius-sm)'
                }}
              >
                <div className="mono" style={{ fontSize: '11px', color: 'var(--ink-muted)', marginBottom: '4px' }}>
                  租约与期限约束
                </div>
                <div className="mono" style={{ fontSize: '12.5px', color: 'var(--spruce)', fontWeight: 500 }}>
                  {activeState.timing}
                </div>
              </div>

              <div
                style={{
                  padding: '12px 14px',
                  background: 'var(--paper)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--radius-sm)'
                }}
              >
                <div className="mono" style={{ fontSize: '11px', color: 'var(--ink-muted)', marginBottom: '6px' }}>
                  合法状态流转
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '7px' }}>
                  {activeState.transitions.map((t) => (
                    <span key={t} className="pill">
                      {t}
                    </span>
                  ))}
                </div>
              </div>

              <div
                style={{
                  padding: '12px 14px',
                  background: activeState.id === 'unknown' ? 'var(--vermilion-soft)' : 'var(--leaf-soft)',
                  border: `1px solid ${activeState.id === 'unknown' ? 'rgba(217, 93, 57, 0.36)' : 'rgba(35, 83, 71, 0.28)'}`,
                  borderRadius: 'var(--radius-sm)',
                  display: 'flex',
                  gap: '10px',
                  alignItems: 'flex-start'
                }}
              >
                {activeState.id === 'unknown' ? (
                  <ShieldAlert size={17} color="var(--vermilion-deep)" style={{ flexShrink: 0, marginTop: '2px' }} />
                ) : (
                  <KeyRound size={17} color="var(--leaf)" style={{ flexShrink: 0, marginTop: '2px' }} />
                )}
                <div style={{ fontSize: '13px', lineHeight: 1.6 }}>
                  <strong>安全不变量：</strong>
                  {activeState.guardrail}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Local Extractive Excerpt vs Optional AI Summary */}
        <div className="ai-compare">
          <div className="compare-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="pill pill--leaf">
                <FileText size={12} />
                ZERO-NETWORK DEFAULT
              </span>
              <span className="mono" style={{ fontSize: '11.5px', color: 'var(--ink-muted)' }}>
                GET .../excerpt
              </span>
            </div>
            <h3 className="display" style={{ margin: 0, fontSize: '23px', color: 'var(--spruce)' }}>
              本机原句摘录（零网络、零费用）
            </h3>
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--ink-muted)', lineHeight: 1.7 }}>
              所有归档正文均保存在本机 SQLite。调用 <code className="mono">/excerpt</code>{' '}
              直接从已存正文提取原句片段，不请求外部网络、不需要 API 密钥，也不会因为缺失正文而凭标题杜撰摘要。
            </p>
            <div className="compare-kv">
              <div className="compare-kv__item">
                <div className="compare-kv__label">外部网络请求</div>
                <div className="compare-kv__val">0 次（纯本机计算）</div>
              </div>
              <div className="compare-kv__item">
                <div className="compare-kv__label">正文来源</div>
                <div className="compare-kv__val">SQLite 已存原文</div>
              </div>
              <div className="compare-kv__item">
                <div className="compare-kv__label">按需加载</div>
                <div className="compare-kv__val">列表默认不拉正文</div>
              </div>
              <div className="compare-kv__item">
                <div className="compare-kv__label">中英文检索</div>
                <div className="compare-kv__val">多词 AND 规范子串</div>
              </div>
            </div>
          </div>

          <div className="compare-card compare-card--ai">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="pill pill--brass">
                <Sparkles size={12} />
                EXPLICIT OPT-IN QUEUE
              </span>
              <span className="mono" style={{ fontSize: '11.5px', color: 'var(--ink-muted)' }}>
                POST /api/v1/summary-jobs
              </span>
            </div>
            <h3 className="display" style={{ margin: 0, fontSize: '23px', color: 'var(--spruce)' }}>
              可选持久 AI 摘要队列（Ollama / OpenAI）
            </h3>
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--ink-muted)', lineHeight: 1.7 }}>
              仅当用户显式携带 <code className="mono">Idempotency-Key</code> 创建任务时才调用已配置模型。任务仅记录模型配置指纹，若配置变更则执行前主动失败拦截，绝不静默发往新服务或自动付费重试。
            </p>
            <div className="compare-kv">
              <div className="compare-kv__item">
                <div className="compare-kv__label">输入截断与记录</div>
                <div className="compare-kv__val">前 16,000 字符</div>
              </div>
              <div className="compare-kv__item">
                <div className="compare-kv__label">并发与单次超时</div>
                <div className="compare-kv__val">1~2 并发 · 45 秒</div>
              </div>
              <div className="compare-kv__item">
                <div className="compare-kv__label">配置防漂移</div>
                <div className="compare-kv__val">模型配置摘要指纹</div>
              </div>
              <div className="compare-kv__item">
                <div className="compare-kv__label">取消与重启策略</div>
                <div className="compare-kv__val" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Cpu size={12} /> 无自动付费重试
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
