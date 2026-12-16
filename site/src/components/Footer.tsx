import { ArrowUpRight } from 'lucide-react'
import { TaboomEmblem } from './Navbar'

export function Footer() {
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer__grid">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '11px', marginBottom: '12px' }}>
              <TaboomEmblem size={32} onDark />
              <div>
                <div className="display" style={{ fontSize: '20px', fontWeight: 700, color: '#FCFBF8' }}>
                  TabOOM
                </div>
                <div className="mono" style={{ fontSize: '10.5px', color: 'rgba(244,241,234,0.62)' }}>
                  LOCAL-FIRST MULTI-PROFILE TAB ARCHIVER
                </div>
              </div>
            </div>
            <p style={{ margin: 0, maxWidth: '46ch', fontSize: '13.5px', color: 'rgba(244,241,234,0.74)', lineHeight: 1.7 }}>
              取自 Tab 与 OOM（Out of Memory）。采用 Node.js 22 内置 HTTP 与 SQLite，让重度多 Profile 浏览器用户在释放内存的同时，完整保存网页正文与原始来源。
            </p>
          </div>

          <div>
            <div className="mono" style={{ fontSize: '11px', color: '#E2C58E', marginBottom: '11px', letterSpacing: '0.08em' }}>
              REPOSITORY &amp; DOCS
            </div>
            <div className="footer__links">
              <a href="https://github.com/requiem-a/taboom" target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                GitHub · requiem-a/taboom <ArrowUpRight size={13} />
              </a>
              <a href="https://github.com/requiem-a/taboom/blob/main/docs/API.md" target="_blank" rel="noreferrer">
                API 接入文档（docs/API.md）
              </a>
              <a href="https://github.com/requiem-a/taboom/blob/main/server/openapi.json" target="_blank" rel="noreferrer">
                OpenAPI 3.1 机器可读契约
              </a>
              <a href="https://github.com/requiem-a/taboom/blob/main/docs/VALIDATION.md" target="_blank" rel="noreferrer">
                后端验证记录（docs/VALIDATION.md）
              </a>
            </div>
          </div>

          <div>
            <div className="mono" style={{ fontSize: '11px', color: '#E2C58E', marginBottom: '11px', letterSpacing: '0.08em' }}>
              LICENSE &amp; ATTRIBUTION
            </div>
            <p style={{ margin: '0 0 10px', fontSize: '13px', color: 'rgba(244,241,234,0.76)', lineHeight: 1.65 }}>
              本项目采用 <strong>MIT License</strong> 开源。
            </p>
            <p style={{ margin: 0, fontSize: '12.5px', color: 'rgba(244,241,234,0.64)', lineHeight: 1.65 }}>
              正文提取部分逻辑改编自 <strong>Kaivou v2.2.38</strong>，原 MIT 版权与许可保留于{' '}
              <code className="mono">extension/upstream-license.txt</code>，仓库不包含后续 AGPL 主分支代码。
            </p>
          </div>
        </div>

        <div className="footer__bottom">
          <span>DEFAULT BIND · http://127.0.0.1:43127 · DATA DIR .tabloom-data</span>
          <span>MIT LICENSE · KAIVOU v2.2.38 UPSTREAM ATTRIBUTION</span>
        </div>
      </div>
    </footer>
  )
}
