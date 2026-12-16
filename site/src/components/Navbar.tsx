import { useState } from 'react'
import { ArrowUpRight, Menu, Terminal, X } from 'lucide-react'

export function TaboomEmblem({ size = 34 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="10" fill="#0F2620" />
      <rect
        x="10"
        y="13"
        width="44"
        height="38"
        rx="4"
        stroke="#F4F1EA"
        strokeWidth="2.5"
      />
      <path d="M10 23H54" stroke="#F4F1EA" strokeWidth="2" />
      <circle cx="17" cy="18" r="2" fill="#B8802E" />
      <circle cx="24" cy="18" r="2" fill="#F4F1EA" fillOpacity="0.45" />
      <circle cx="47" cy="18" r="2.5" fill="#D95D39" />
      <rect x="16" y="29" width="22" height="5" rx="1.5" fill="#D95D39" />
      <rect x="16" y="38" width="32" height="4" rx="1.5" fill="#B8802E" />
      <rect x="41" y="29" width="7" height="5" rx="1.5" fill="#235347" />
    </svg>
  )
}

const NAV_LINKS = [
  { href: '#architecture', label: '工作原理' },
  { href: '#simulator', label: '实时模拟' },
  { href: '#lifecycle', label: '安全契约' },
  { href: '#api-contract', label: 'API 契约' },
  { href: '#quickstart', label: '快速开始' }
]

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false)

  return (
    <header className="nav">
      <div className="container nav__inner">
        <a href="#top" className="brand" aria-label="TabOOM 首页">
          <TaboomEmblem size={34} />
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
