import { useMemo, useState } from 'react'
import { Check, Copy, Search } from 'lucide-react'
import {
  API_DOMAINS,
  API_ENDPOINTS,
  SYSTEM_LIMITS,
  type ApiDomainId
} from '../data/taboomData'

const QUICKSTART_STEPS = [
  {
    id: 'step-1',
    num: 'STEP 01 · ZERO-DEP BACKEND',
    title: '启动本机后端并授权 Web Origin',
    code: `# 需 Node.js 22.22+，后端零第三方依赖\nnpm start\n\n# 或显式授权本地前端工作台 Origin\nnode server/main.mjs start --data-dir .\\.tabloom-data --ui-origin http://localhost:5173`,
    note: '默认监听 http://127.0.0.1:43127，不监听局域网，启动不会扫描任何浏览器 Profile。'
  },
  {
    id: 'step-2',
    num: 'STEP 02 · SAFE TOKEN CHECK',
    title: '安全读取控制端令牌并验活',
    code: `# 读取控制令牌至变量（不向终端明文打印）\n$controller = (Get-Content -LiteralPath .\\.tabloom-data\\controller.token -Raw).Trim()\n$headers = @{ Authorization = "Bearer $controller" }\nInvoke-RestMethod -Uri http://127.0.0.1:43127/api/v1/capabilities -Headers $headers`,
    note: '控制端令牌仅交给可信控制台；每个 Chrome/Edge Profile 扩展使用各自独立的 Profile 令牌。'
  },
  {
    id: 'step-3',
    num: 'STEP 03 · WEB UI & EXTENSION',
    title: '启动前端工作台并加载 Profile 扩展',
    code: `# 启动前端工作台（默认 5173 端口）\ncd web; npm install; npm run dev\n\n# 运行全量自动化验证（147 项测试）\nnpm run test:backend; npm test`,
    note: '在需要归档的每个 Chrome/Edge Profile 加载 extension/ 目录（固定扩展 ID：idmhanbmflcepmihpaclmdiaekddehhm）。'
  }
]

export function ApiQuickstartSection() {
  const [activeDomain, setActiveDomain] = useState<ApiDomainId>('all')
  const [searchTerm, setSearchTerm] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const filteredEndpoints = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    return API_ENDPOINTS.filter((ep) => {
      if (activeDomain !== 'all' && ep.domain !== activeDomain) {
        return false
      }
      if (!q) return true
      return (
        ep.path.toLowerCase().includes(q) ||
        ep.method.toLowerCase().includes(q) ||
        ep.summary.toLowerCase().includes(q) ||
        ep.auth.toLowerCase().includes(q)
      )
    })
  }, [activeDomain, searchTerm])

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      window.setTimeout(() => setCopiedId(null), 1800)
    } catch {
      // Fallback for restricted clipboard contexts
      const textarea = document.createElement('textarea')
      textarea.value = text
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      document.body.removeChild(textarea)
      setCopiedId(id)
      window.setTimeout(() => setCopiedId(null), 1800)
    }
  }

  return (
    <section id="quickstart" className="archival-section archival-section--tinted">
      <div className="container">
        {/* Quickstart Header */}
        <div className="section-header">
          <div>
            <div className="folio-tag">
              <span className="folio-tag__num">§ 03</span>
              <span>POWERSHELL QUICKSTART &amp; 35-ENDPOINT OPENAPI 3.1</span>
            </div>
            <h2 className="section-title">
              三步在本机跑起来，
              <br />
              按标准 OpenAPI 3.1 契约接入。
            </h2>
          </div>
          <p className="section-lead">
            后端仅依赖 Node.js 22.22+ 内置模块，无需安装任何 npm 包。携带控制端令牌请求{' '}
            <code className="mono">GET /openapi.json</code> 可获取完整 35 个操作定义，并复用仓库内{' '}
            <code className="mono">server/api-types.d.ts</code>。
          </p>
        </div>

        {/* 3-Step Copyable PowerShell Cards */}
        <div className="quickstart-grid">
          {QUICKSTART_STEPS.map((step) => {
            const isCopied = copiedId === step.id
            return (
              <div key={step.id} className="step-card">
                <div className="step-card__head">
                  <div>
                    <div className="step-card__num">{step.num}</div>
                    <h3 className="step-card__title">{step.title}</h3>
                  </div>
                  <button
                    type="button"
                    className="copy-btn"
                    onClick={() => handleCopy(step.id, step.code)}
                  >
                    {isCopied ? <Check size={13} /> : <Copy size={13} />}
                    {isCopied ? '已复制' : '复制'}
                  </button>
                </div>
                <pre className="step-card__code">
                  <code>{step.code}</code>
                </pre>
                <div className="step-card__note">{step.note}</div>
              </div>
            )
          })}
        </div>

        {/* Interactive 35-Endpoint OpenAPI 3.1 Directory */}
        <div id="api-contract" className="api-box">
          <div className="api-toolbar">
            <div className="domain-tabs" role="tablist" aria-label="API 领域分类">
              {API_DOMAINS.map((domain) => (
                <button
                  key={domain.id}
                  type="button"
                  role="tab"
                  aria-selected={activeDomain === domain.id}
                  className={`domain-tab ${activeDomain === domain.id ? 'domain-tab--active' : ''}`}
                  onClick={() => setActiveDomain(domain.id)}
                >
                  {domain.label}{' '}
                  <span className="mono" style={{ opacity: 0.72, fontSize: '11px' }}>
                    ({domain.count})
                  </span>
                </button>
              ))}
            </div>

            <div className="api-search">
              <Search size={14} className="api-search__icon" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="筛选路径、方法、权限或关键词…"
                aria-label="搜索 API 端点"
              />
            </div>
          </div>

          <div className="api-table-wrap">
            <table className="api-table">
              <thead>
                <tr>
                  <th style={{ width: '88px' }}>方法</th>
                  <th style={{ width: '34%' }}>端点路径</th>
                  <th style={{ width: '132px' }}>鉴权角色</th>
                  <th>行为契约摘要</th>
                </tr>
              </thead>
              <tbody>
                {filteredEndpoints.length === 0 ? (
                  <tr>
                    <td colSpan={4} style={{ textAlign: 'center', padding: '28px', color: 'var(--ink-muted)' }}>
                      未找到匹配「{searchTerm}」的端点，请清空筛选词重试。
                    </td>
                  </tr>
                ) : (
                  filteredEndpoints.map((ep) => (
                    <tr key={`${ep.method}-${ep.path}`}>
                      <td>
                        <span className={`method-badge method-badge--${ep.method}`}>
                          {ep.method}
                        </span>
                      </td>
                      <td className="mono" style={{ fontSize: '12px', color: 'var(--spruce)', fontWeight: 500 }}>
                        {ep.path}
                      </td>
                      <td>
                        <span
                          className={`pill ${
                            ep.auth === '无 Bearer'
                              ? 'pill--leaf'
                              : ep.auth === '控制端'
                                ? 'pill--spruce'
                                : ep.auth === '自身 Profile' || ep.auth === '目标 Profile'
                                  ? 'pill--brass'
                                  : ''
                          }`}
                        >
                          {ep.auth}
                        </span>
                      </td>
                      <td style={{ color: 'var(--ink-muted)', fontSize: '13px' }}>{ep.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="limits-strip" aria-label="系统输入与运行限制">
            {SYSTEM_LIMITS.map((limit) => (
              <div key={limit.label} className="limit-cell">
                <div className="limit-cell__val">{limit.value}</div>
                <div className="limit-cell__label">{limit.label}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
