import { useState } from 'react'
import { ArrowUpRight, Menu, Terminal, X } from 'lucide-react'

export function TaboomEmblem({ size = 38, onDark = false }: { size?: number; onDark?: boolean }) {
  const img = (
    <img
      src="./logo-192.png"
      width={size}
      height={size}
      alt="TabOOM"
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        display: 'block',
        flexShrink: 0,
      }}
    />
  )

  if (!onDark) return img

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size + 6,
        height: size + 6,
        borderRadius: '9px',
        background: '#FFFFFF',
        padding: '3px',
        flexShrink: 0,
      }}
    >
      {img}
    </span>
  )
}

const NAV_LINKS = [
  { href: '#architecture', label: '工作原理' },
  { href: '#simulator', label: '实时模拟' },
  { href: '#lifecycle', label: '安全契约' },
  { href: '#api-contract', label: 'API 契约' },
  { href: '#quickstart', label: '快速开始' },
  { href: '#faq', label: '常见问题' }
]

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false)

  return (
    <header className="nav">
      <div className="container nav__inner">
        <a href="#top" className="brand" aria-label="TabOOM 首页">
          <TaboomEmblem size={38} />
          <span className="brand__text">
            <span className="brand__name">TabOOM</span>
            <span className="brand__sub">Archival Workbench · v0.1</span>
          </span>
        </a>

        <nav className="nav__links" aria-label="主导航">
          {NAV_LINKS.map((item) => (
            <a key={item.href} href={item.href} className="nav__link">
              {item.label}
            </a>
          ))}
        </nav>

        <div className="nav__actions">
          <a
            href="https://github.com/requiem-a/taboom"
            target="_blank"
            rel="noreferrer"
            className="btn btn--ghost btn--sm"
          >
            GitHub
            <ArrowUpRight size={14} />
          </a>
          <a href="#quickstart" className="btn btn--primary btn--sm">
            <Terminal size={14} />
            启动本地工作台
          </a>
        </div>

        <button
          type="button"
          className="nav__menu-btn"
          aria-label={mobileOpen ? '关闭菜单' : '打开菜单'}
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((prev) => !prev)}
        >
          {mobileOpen ? <X size={19} /> : <Menu size={19} />}
        </button>
      </div>

      {mobileOpen && (
        <div className="nav__mobile-drawer">
          {NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="nav__link"
              onClick={() => setMobileOpen(false)}
            >
              {item.label}
            </a>
          ))}
          <div style={{ display: 'flex', gap: '10px', paddingTop: '8px' }}>
            <a
              href="https://github.com/requiem-a/taboom"
              target="_blank"
              rel="noreferrer"
              className="btn btn--vellum btn--sm"
              style={{ flex: 1 }}
            >
              GitHub
              <ArrowUpRight size={14} />
            </a>
            <a
              href="#quickstart"
              className="btn btn--primary btn--sm"
              style={{ flex: 1 }}
              onClick={() => setMobileOpen(false)}
            >
              启动本地工作台
            </a>
          </div>
        </div>
      )}
    </header>
  )
}
