import { AlertCircle, CheckCircle2 } from 'lucide-react'
import { BOUNDARY_ITEMS, VERIFIED_ITEMS } from '../data/taboomData'

export function BoundariesSection() {
  return (
    <section id="boundaries" className="archival-section">
      <div className="container">
        <div className="section-header">
          <div>
            <div className="folio-tag">
              <span className="folio-tag__num">§ 04</span>
              <span>ENGINEERING TRANSPARENCY · VALIDATION LEDGER</span>
            </div>
            <h2 className="section-title">
              哪些已经真机验证，
              <br />
              哪些明确划定为当前边界。
            </h2>
          </div>
          <p className="section-lead">
            我们直接依据仓库中的 <code className="mono">docs/VALIDATION.md</code> 与{' '}
            <code className="mono">docs/API.md</code> 诚实披露实测范围与未覆盖项——绝不把模拟测试包装成已全面验收的生产承诺。
          </p>
        </div>

        <div className="boundaries-grid">
          {/* Verified Column */}
          <div className="boundary-card">
            <div className="boundary-card__head boundary-card__head--verified">
              <div>
                <div className="mono" style={{ fontSize: '11px', color: 'var(--leaf)', fontWeight: 600 }}>
                  VERIFIED ON WINDOWS · NODE v22.22.3
                </div>
                <h3 className="display" style={{ margin: '3px 0 0', fontSize: '21px', color: 'var(--spruce)' }}>
                  已实测验证的能力
                </h3>
              </div>
              <span className="pill pill--leaf">113 PASS · 0 FAIL</span>
            </div>

            <ul className="boundary-list">
              {VERIFIED_ITEMS.map((item) => (
                <li key={item.title} className="boundary-item">
                  <CheckCircle2
                    size={17}
                    color="var(--leaf)"
                    style={{ flexShrink: 0, marginTop: '3px' }}
                  />
                  <div>
                    <strong>{item.title}</strong>
                    <div style={{ color: 'var(--ink-muted)', marginTop: '3px' }}>{item.detail}</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {/* Unverified & Honest Boundaries Column */}
          <div className="boundary-card">
            <div className="boundary-card__head boundary-card__head--limits">
              <div>
                <div className="mono" style={{ fontSize: '11px', color: '#8A5D1B', fontWeight: 600 }}>
                  HONEST BOUNDARIES &amp; PENDING VALIDATION
                </div>
                <h3 className="display" style={{ margin: '3px 0 0', fontSize: '21px', color: 'var(--spruce)' }}>
                  当前边界与待验证范围
                </h3>
              </div>
              <span className="pill pill--brass">透明披露</span>
            </div>

            <ul className="boundary-list">
              {BOUNDARY_ITEMS.map((item) => (
                <li key={item.title} className="boundary-item">
                  <AlertCircle
                    size={17}
                    color="var(--brass)"
                    style={{ flexShrink: 0, marginTop: '3px' }}
                  />
                  <div>
                    <strong>{item.title}</strong>
                    <div style={{ color: 'var(--ink-muted)', marginTop: '3px' }}>{item.detail}</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  )
}
