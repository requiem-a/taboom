import { ArrowDownRight, CheckCircle2, Lock, Play, ShieldCheck, Terminal } from 'lucide-react'

const TELEMETRY_SPECS = [
  {
    label: 'LOCAL RUNTIME',
    value: 'Node.js 22 内置 SQLite',
    sub: '零后端第三方 npm 依赖，数据仅存本机 .tabloom-data'
  },
  {
    label: 'OPENAPI 3.1 CONTRACT',
    value: '34 个 REST 端点',
    sub: '完整机器可读契约 + TypeScript 类型定义与中文文档'
  },
  {
    label: 'PROFILE ISOLATION',
    value: '原 Profile 严格隔离',
    sub: '独立令牌 + UUID 路由，拒绝跨 Profile 恢复与任意 URL'
  },
  {
    label: 'ATOMIC CLOSING',
    value: 'persisted: true 原子确认',
    sub: '单事务写完元数据与正文后，代理才允许关闭普通标签'
  }
]

export function HeroSection() {
  return (
    <section id="top" className="hero">
      <div className="container">
        <div className="hero__grid">
          <div>
            <div className="hero__eyebrow">
              <span className="hero__dot" />
              <span>LOCAL-FIRST ARCHIVAL ENGINE · 127.0.0.1:43127</span>
            </div>

            <h1 className="hero__title">
              在浏览器 <em>Tab-OOM</em> 前，
              <br />
              把标签原子归档进本机 SQLite。
            </h1>

            <p className="hero__lead">
              TabOOM（Tab + Out of Memory）是开源、本地优先的 <strong>Chrome / Edge 多 Profile 标签管理器与标签归档工作台</strong>。
              后端以 Node.js 22 内置 HTTP 与 SQLite 集中保存正文与去重索引，各 Profile 扩展仅在自身账号环境中采集与恢复——先确认{' '}
              <code className="mono" style={{ fontSize: '0.9em', color: 'var(--leaf)', fontWeight: 600 }}>
                persisted: true
              </code>{' '}
              再释放内存，绝不弄丢正在写的草稿。
            </p>

            <div className="hero__cta-row">
              <a href="#simulator" className="btn btn--vermilion">
                <Play size={15} />
                体验 Tab-OOM 实时归档模拟
              </a>
              <a href="#quickstart" className="btn btn--vellum">
                <Terminal size={15} />
                零依赖启动本地服务
              </a>
              <a href="#api-contract" className="btn btn--ghost">
                浏览 34 个 API 契约
                <ArrowDownRight size={15} />
              </a>
            </div>

            <div className="hero__footnote">
              <span>
                <Lock size={13} color="var(--leaf)" />
                仅监听 127.0.0.1，不扫描未登记 Profile
              </span>
              <span>
                <ShieldCheck size={13} color="var(--leaf)" />
                134 项自动测试 + 双 Chromium 真机验证
              </span>
            </div>
          </div>

          {/* Right Asymmetric Editorial Specimen Card */}
          <aside className="specimen-card" aria-label="TabOOM 归档样本预览">
            <div className="specimen-card__bar">
              <span>FOLIO № 043127 · ARCHIVAL SPECIMEN</span>
              <span style={{ color: '#E2C58E' }}>WAL MODE · LOCAL ONLY</span>
            </div>

            <div className="specimen-card__body">
              <div className="specimen-meter">
                <div className="specimen-meter__top">
                  <span style={{ color: 'var(--ink-muted)' }}>MULTI-PROFILE RAM TELEMETRY</span>
                  <strong style={{ color: 'var(--vermilion-deep)' }}>6.4 GB → 1.1 GB</strong>
                </div>
                <div className="specimen-meter__track" aria-hidden="true">
                  <div
                    className="specimen-meter__fill"
                    style={{ width: '18%', background: 'var(--leaf)' }}
                  />
                  <div
                    className="specimen-meter__fill"
                    style={{ width: '64%', background: 'rgba(217, 93, 57, 0.24)' }}
                  />
                </div>
                <div
                  className="mono"
                  style={{
                    marginTop: '7px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: '11px',
                    color: 'var(--ink-muted)'
                  }}
                >
                  <span>保留 3 个受保护标签（固定/草稿/音频）</span>
                  <span style={{ color: 'var(--leaf)', fontWeight: 600 }}>-82% 内存释放</span>
                </div>
              </div>

              <div className="specimen-ledger">
                <div className="specimen-ledger__row">
                  <span className="pill pill--spruce">Chrome · 工作</span>
                  <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    nodejs.org/api/sqlite.html
                  </span>
                  <span className="pill pill--leaf">已闭 · Win#21</span>
                </div>
                <div className="specimen-ledger__row">
                  <span className="pill pill--brass">Chrome · 个人</span>
                  <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    docs.internal.dev/rfc-draft
                  </span>
                  <span className="pill pill--brass">草稿保护</span>
                </div>
                <div className="specimen-ledger__row">
                  <span className="pill">Edge · 研究</span>
                  <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    sqlite.org/wal.html
                  </span>
                  <span className="pill pill--leaf">已闭 · Win#48</span>
                </div>
              </div>

              <div className="specimen-seal">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontWeight: 600 }}>
                  <CheckCircle2 size={15} />
                  SQLITE COMMIT · persisted: true
                </span>
                <span>HTTP 201 · 不可变批次</span>
              </div>
            </div>
          </aside>
        </div>
      </div>

      {/* Full-Width Telemetry Strip */}
      <div className="telemetry-strip">
        <div className="container">
          <div className="telemetry-strip__grid">
            {TELEMETRY_SPECS.map((spec) => (
              <div key={spec.label} className="telemetry-cell">
                <span className="telemetry-cell__label">{spec.label}</span>
                <span className="telemetry-cell__value">{spec.value}</span>
                <span className="telemetry-cell__sub">{spec.sub}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
