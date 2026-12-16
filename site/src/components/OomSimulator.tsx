import { useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  Edit3,
  Pin,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Undo2,
  Volume2
} from 'lucide-react'
import {
  canonicalizeUrl,
  extractSiteHost,
  INITIAL_SIM_TABS,
  SIM_PROFILES,
  SPAWN_TAB_POOL,
  type ArchivedOccurrence,
  type DeduplicatedPage,
  type ProtectionKind,
  type SimTab
} from '../data/taboomData'

const OOM_CAPACITY_MB = 6400
const OOM_REDLINE_MB = 4600

interface ProtocolFeedback {
  kind: 'success' | 'error'
  code: string
  message: string
}

const PROTECTION_META: Record<ProtectionKind, { label: string; badgeClass: string }> = {
  pinned: { label: '固定标签', badgeClass: 'pill pill--brass' },
  audible: { label: '播放声音', badgeClass: 'pill pill--brass' },
  draft: { label: '未保存草稿', badgeClass: 'pill pill--vermilion' }
}

export function OomSimulator() {
  const [openTabs, setOpenTabs] = useState<SimTab[]>(INITIAL_SIM_TABS)
  const [archivedOccurrences, setArchivedOccurrences] = useState<ArchivedOccurrence[]>([])
  const [traceStage, setTraceStage] = useState<number>(0) // 0=idle, 1..4 active, 5=completed
  const [isArchiving, setIsArchiving] = useState(false)
  const [highlightedProfileId, setHighlightedProfileId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<ProtocolFeedback | null>(null)
  const [batchCounter, setBatchCounter] = useState(1)

  const nextTabIdRef = useRef(400)
  const spawnOffsetRef = useRef(0)

  const totalRamMb = useMemo(
    () => openTabs.reduce((sum, tab) => sum + tab.ramMb, 0),
    [openTabs]
  )

  const protectedCount = useMemo(
    () => openTabs.filter((t) => Boolean(t.protection)).length,
    [openTabs]
  )

  const closableCount = openTabs.length - protectedCount

  // Detect duplicate canonical URLs across open tabs
  const openCanonicalCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const tab of openTabs) {
      const key = canonicalizeUrl(tab.url)
      map.set(key, (map.get(key) ?? 0) + 1)
    }
    return map
  }, [openTabs])

  const duplicateOpenCount = useMemo(() => {
    let dup = 0
    openCanonicalCounts.forEach((count) => {
      if (count > 1) dup += count - 1
    })
    return dup
  }, [openCanonicalCounts])

  // Build deduplicated SQLite page view preserving every occurrence
  const deduplicatedPages = useMemo<DeduplicatedPage[]>(() => {
    const map = new Map<string, DeduplicatedPage>()
    for (const occ of archivedOccurrences) {
      const canonicalUrl = canonicalizeUrl(occ.originalUrl)
      const existing = map.get(canonicalUrl)
      if (existing) {
        existing.occurrences.push(occ)
      } else {
        map.set(canonicalUrl, {
          canonicalUrl,
          hostname: extractSiteHost(canonicalUrl),
          title: occ.title,
          excerpt: `已保存正文摘录（本机零网络提取）· URL 规范化已移除 utm_* 追踪参数，保留原 Profile 出现来源。`,
          occurrences: [occ]
        })
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.occurrences.length - a.occurrences.length
    )
  }, [archivedOccurrences])

  const ramPercent = Math.min(100, Math.round((totalRamMb / OOM_CAPACITY_MB) * 100))
  const isOomDanger = totalRamMb >= OOM_REDLINE_MB
  const isRamElevated = totalRamMb >= 3200 && !isOomDanger

  const barColor = isOomDanger
    ? 'var(--vermilion)'
    : isRamElevated
      ? 'var(--brass)'
      : '#55B194'

  const handleSpawnTabs = () => {
    if (isArchiving) return
    const created: SimTab[] = []
    for (let i = 0; i < 12; i += 1) {
      const template = SPAWN_TAB_POOL[(spawnOffsetRef.current + i) % SPAWN_TAB_POOL.length]
      const profile = SIM_PROFILES[(spawnOffsetRef.current + i) % SIM_PROFILES.length]
      nextTabIdRef.current += 1
      created.push({
        uid: `spawn-${nextTabIdRef.current}-${Date.now()}`,
        tabId: nextTabIdRef.current,
        profileId: profile.id,
        windowId: profile.windowId,
        title: template.title,
        url: template.url,
        ramMb: template.ramMb,
        protection: template.protection
      })
    }
    spawnOffsetRef.current += 12
    setOpenTabs((prev) => [...prev, ...created])
    setFeedback({
      kind: 'success',
      code: 'SIMULATOR_LOAD',
      message: `已在 3 个 Profile 中新增 12 个活跃标签（含跨 Profile 重复 URL 与草稿），内存迅速攀升。`
    })
  }

  const handleAtomicArchive = () => {
    if (isArchiving || openTabs.length === 0) return

    if (closableCount === 0) {
      setFeedback({
        kind: 'error',
        code: 'ONLY_PROTECTED_OPEN',
        message: '当前打开的全部标签均处于受保护状态（固定 / 音频 / 草稿）。点击「+ 模拟开启 12 个标签」后再触发归档释放内存。'
      })
      return
    }

    setIsArchiving(true)
    setFeedback(null)
    setTraceStage(1)

    const snapshotTabs = [...openTabs]
    const currentBatchSeq = batchCounter
    const batchHex = currentBatchSeq.toString(16).padStart(4, '0')
    const nowTime = new Date().toLocaleTimeString('zh-CN', { hour12: false })

    // Step 1 -> Step 2 (SQLite single-transaction write -> persisted: true)
    window.setTimeout(() => {
      setTraceStage(2)
    }, 460)

    // Step 2 -> Step 3 (Close ordinary tabs, keep pinned / audible / draft open)
    window.setTimeout(() => {
      setTraceStage(3)
      const newOccurrences: ArchivedOccurrence[] = []
      for (const tab of snapshotTabs) {
        // Real TabOOM behavior: draft inputs are NEVER written to archive text; ordinary tabs are archived & closed.
        // Protected tabs stay open; pinned/audible can be recorded as metadata while staying open, draft kept safe.
        if (tab.protection === 'draft') {
          continue
        }
        const profile = SIM_PROFILES.find((p) => p.id === tab.profileId)!
        newOccurrences.push({
          occurrenceId: `occ-${batchHex}-${tab.profileId.slice(0, 4)}-${tab.tabId}-${Math.random().toString(36).slice(2, 6)}`,
          batchId: `69aeaf67-batch-${batchHex}`,
          profileId: profile.id,
          profileLabel: `${profile.browser} · ${profile.name}`,
          browser: profile.browser,
          windowId: tab.windowId,
          tabId: tab.tabId,
          originalUrl: tab.url,
          title: tab.title,
          ramMb: tab.ramMb,
          savedAt: nowTime
        })
      }

      setArchivedOccurrences((prev) => [...newOccurrences, ...prev])
      setOpenTabs((prev) => prev.filter((tab) => Boolean(tab.protection)))
      setBatchCounter((c) => c + 1)
    }, 980)

    // Step 3 -> Step 4 (Memory released & Deduplicated ledger updated)
    window.setTimeout(() => {
      setTraceStage(5)
      setIsArchiving(false)
      const releasedMb = snapshotTabs
        .filter((t) => !t.protection)
        .reduce((sum, t) => sum + t.ramMb, 0)
      const keptProtected = snapshotTabs.filter((t) => Boolean(t.protection)).length
      setFeedback({
        kind: 'success',
        code: 'HTTP 201 · persisted: true',
        message: `SQLite 事务落盘已确认！安全关闭 ${closableCount} 个普通标签并释放 ${(releasedMb / 1024).toFixed(2)} GB 内存；${keptProtected} 个受保护标签（固定/音频/草稿）保持打开，草稿内容未写入正文。`
      })
    }, 1480)
  }

  const handleRestoreOriginal = (occ: ArchivedOccurrence) => {
    if (isArchiving) return
    nextTabIdRef.current += 1
    const restoredTab: SimTab = {
      uid: `restored-${nextTabIdRef.current}-${Date.now()}`,
      tabId: occ.tabId,
      profileId: occ.profileId,
      windowId: occ.windowId,
      title: occ.title,
      url: occ.originalUrl,
      ramMb: occ.ramMb,
      restoredHighlight: true
    }

    setOpenTabs((prev) => [restoredTab, ...prev])
    setHighlightedProfileId(occ.profileId)
    setFeedback({
      kind: 'success',
      code: 'POST /api/v1/commands · restore → 原 Profile',
      message: `已按归档引用（batch=${occ.batchId}, win=#${occ.windowId}, tab=#${occ.tabId}）将页面严格路由恢复至「${occ.profileLabel}」，其余 Profile 保持原状。`
    })

    window.setTimeout(() => {
      setHighlightedProfileId(null)
    }, 1800)
  }

  const handleTestCrossProfileBlock = (occ: ArchivedOccurrence) => {
    const wrongProfile = SIM_PROFILES.find((p) => p.id !== occ.profileId)!
    setFeedback({
      kind: 'error',
      code: 'HTTP 409 · PROFILE_MISMATCH（跨 Profile 恢复已拦截）',
      message: `拒绝将属于「${occ.profileLabel}」的批次 ${occ.batchId} 恢复到「${wrongProfile.browser} · ${wrongProfile.name}」。TabOOM 严禁跨 Profile 打开网页，也不接受命令中注入任意 URL，确保账号 Cookie 环境绝不串号。`
    })
  }

  const handleReset = () => {
    if (isArchiving) return
    setOpenTabs(INITIAL_SIM_TABS)
    setArchivedOccurrences([])
    setTraceStage(0)
    setFeedback(null)
    setBatchCounter(1)
    setHighlightedProfileId(null)
  }

  const traceSteps = [
    {
      step: 1,
      code: '01 · POST /api/v1/commands',
      label: 'queued → leased (30s 租约) → started 确认'
    },
    {
      step: 2,
      code: '02 · POST /api/v1/batches',
      label: 'SQLite 单事务写入 → 返回 persisted: true'
    },
    {
      step: 3,
      code: '03 · SAFE CLOSE GUARD',
      label: '关闭普通标签，保护固定 / 音频 / 草稿标签'
    },
    {
      step: 4,
      code: '04 · DEDUP & RELEASE',
      label: '释放浏览器内存，去重并保留全部原 Profile 来源'
    }
  ]

  return (
    <section id="simulator" className="archival-section archival-section--tinted">
      <div className="container">
        <div className="section-header">
          <div>
            <div className="folio-tag">
              <span className="folio-tag__num">§ 01</span>
              <span>INTERACTIVE BENCH · TAB-OOM PRESSURE SIMULATOR</span>
            </div>
            <h2 className="section-title">
              亲手触发一次 Tab-OOM，
              <br />
              观察原子归档与原 Profile 隔离。
            </h2>
          </div>
          <p className="section-lead">
            下方沙盒完整模拟 TabOOM 的多 Profile 协议：先叠加开启标签将内存推向红线，再触发原子归档——观察系统如何先落盘确认{' '}
            <code className="mono">persisted: true</code>、自动保留固定/声音/草稿页、去重合并重复网址，并在恢复时严格拦截跨 Profile 越权请求。
          </p>
        </div>

        <div className="sim-shell">
          {/* Top RAM Gauge + Action Controls */}
          <div className="sim-topbar">
            <div>
              <div className="sim-ram__header">
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span className="mono" style={{ fontSize: '11.5px', opacity: 0.78 }}>
                    BROWSER MEMORY FOOTPRINT
                  </span>
                  {isOomDanger ? (
                    <span className="pill pill--vermilion" style={{ background: '#D95D39', color: '#fff', borderColor: '#D95D39' }}>
                      <AlertTriangle size={11} />
                      OOM 临界告警
                    </span>
                  ) : isRamElevated ? (
                    <span className="pill pill--brass" style={{ background: 'rgba(184,128,46,0.28)', color: '#F7D9A0' }}>
                      内存压力升高
                    </span>
                  ) : (
                    <span className="pill pill--leaf" style={{ background: 'rgba(85,177,148,0.2)', color: '#A5E3CD' }}>
                      内存健康
                    </span>
                  )}
                </div>
                <span
                  className="sim-ram__value"
                  style={{ color: isOomDanger ? '#FF9472' : '#FCFBF8' }}
                >
                  {(totalRamMb / 1024).toFixed(2)} GB{' '}
                  <span style={{ fontSize: '12.5px', fontWeight: 400, opacity: 0.68 }}>
                    ({totalRamMb.toLocaleString()} MB)
                  </span>
                </span>
              </div>

              <div className="sim-ram__track" role="progressbar" aria-valuenow={ramPercent} aria-valuemin={0} aria-valuemax={100}>
                <div
                  className="sim-ram__bar"
                  style={{ width: `${ramPercent}%`, backgroundColor: barColor }}
                />
                <div className="sim-ram__threshold" title="OOM 预警线 4.5 GB" />
              </div>

              <div className="sim-ram__meta">
                <span>活跃标签: {openTabs.length}</span>
                <span>可归档释放: {closableCount}</span>
                <span>受保护保持打开: {protectedCount}</span>
                <span>跨 Profile 重复 URL: {duplicateOpenCount}</span>
              </div>
            </div>

            <div className="sim-controls">
              <button
                type="button"
                className="btn btn--vellum btn--sm"
                onClick={handleSpawnTabs}
                disabled={isArchiving}
              >
                <Plus size={15} />
                模拟开启 12 个标签
              </button>
              <button
                type="button"
                className="btn btn--vermilion btn--sm"
                onClick={handleAtomicArchive}
                disabled={isArchiving || openTabs.length === 0}
              >
                <Archive size={15} />
                {isArchiving ? '正在执行原子归档…' : '执行原子归档并释放内存'}
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                style={{ color: '#FCFBF8', borderColor: 'rgba(244,241,234,0.28)' }}
                onClick={handleReset}
                disabled={isArchiving}
                title="重置模拟器"
              >
                <RotateCcw size={14} />
                重置
              </button>
            </div>
          </div>

          {/* 4-Stage Protocol Trace Ribbon */}
          <div className="sim-trace" aria-live="polite">
            {traceSteps.map((item) => {
              const isDone = traceStage > item.step || traceStage === 5
              const isActive = traceStage === item.step
              return (
                <div
                  key={item.step}
                  className={`trace-step ${isActive ? 'trace-step--active' : ''} ${isDone ? 'trace-step--done' : ''}`}
                >
                  <div className="trace-step__code">
                    {isDone ? '✓ ' : isActive ? '● ' : '○ '}
                    {item.code}
                  </div>
                  <div className="trace-step__label">{item.label}</div>
                </div>
              )
            })}
          </div>

          {/* Dual Pane Workspace */}
          <div className="sim-workspace">
            {/* LEFT: 3 Simulated Browser Profiles */}
            <div className="sim-pane sim-pane--profiles">
              <div className="sim-pane__head">
                <h3 className="sim-pane__title">
                  多 Profile 浏览器实时标签
                </h3>
                <span className="pill">3 个已登记独立 UUID</span>
              </div>

              <div className="profile-grid">
                {SIM_PROFILES.map((profile) => {
                  const profileTabs = openTabs.filter((t) => t.profileId === profile.id)
                  const profileRam = profileTabs.reduce((s, t) => s + t.ramMb, 0)
                  const isHighlighted = highlightedProfileId === profile.id

                  return (
                    <div
                      key={profile.id}
                      className={`profile-card ${isHighlighted ? 'profile-card--highlight' : ''}`}
                    >
                      <div className="profile-card__head">
                        <div className="profile-card__id">
                          <span className={`pill ${profile.browser === 'Edge' ? 'pill--leaf' : 'pill--spruce'}`}>
                            {profile.browser}
                          </span>
                          <span>{profile.name}</span>
                          <span className="profile-card__meta">
                            ({profile.directory} · Win #{profile.windowId})
                          </span>
                        </div>
                        <span className="profile-card__meta">
                          {profileTabs.length} 标签 · {profileRam} MB
                        </span>
                      </div>

                      <div className="tab-list">
                        {profileTabs.length === 0 ? (
                          <div
                            style={{
                              padding: '14px',
                              fontSize: '12px',
                              color: 'var(--ink-muted)',
                              textAlign: 'center'
                            }}
                          >
                            当前无活跃普通标签 — 内存已释放
                          </div>
                        ) : (
                          profileTabs.map((tab) => {
                            const canonical = canonicalizeUrl(tab.url)
                            const isDup = (openCanonicalCounts.get(canonical) ?? 0) > 1
                            return (
                              <div
                                key={tab.uid}
                                className={`tab-row ${tab.protection ? 'tab-row--protected' : ''} ${tab.restoredHighlight ? 'tab-row--restored' : ''}`}
                              >
                                <div className="tab-row__main">
                                  <div className="tab-row__title">{tab.title}</div>
                                  <div className="tab-row__url">{tab.url}</div>
                                </div>

                                <div className="tab-row__badges">
                                  {isDup && (
                                    <span className="pill" title="跨窗口或跨 Profile 重复 URL">
                                      重复 URL
                                    </span>
                                  )}
                                  {tab.protection && (
                                    <span className={PROTECTION_META[tab.protection].badgeClass}>
                                      {tab.protection === 'pinned' && <Pin size={10} />}
                                      {tab.protection === 'audible' && <Volume2 size={10} />}
                                      {tab.protection === 'draft' && <Edit3 size={10} />}
                                      {PROTECTION_META[tab.protection].label}
                                    </span>
                                  )}
                                  <span className="mono" style={{ fontSize: '11px', color: 'var(--ink-muted)', minWidth: '48px', textAlign: 'right' }}>
                                    {tab.ramMb} MB
                                  </span>
                                </div>
                              </div>
                            )
                          })
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* RIGHT: Deduplicated SQLite Archive Ledger */}
            <div className="sim-pane sim-pane--ledger">
              <div className="sim-pane__head">
                <h3 className="sim-pane__title">
                  <Database size={17} color="var(--leaf)" />
                  SQLite 去重网页库
                </h3>
                <span className="pill pill--leaf">
                  {deduplicatedPages.length} 去重页 / {archivedOccurrences.length} 出现记录
                </span>
              </div>

              {feedback && (
                <div
                  className={`ledger-alert ${feedback.kind === 'error' ? 'ledger-alert--error' : 'ledger-alert--success'}`}
                  role="status"
                >
                  {feedback.kind === 'error' ? (
                    <ShieldAlert size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
                  ) : (
                    <CheckCircle2 size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
                  )}
                  <div>
                    <div className="mono" style={{ fontSize: '11.5px', fontWeight: 600, marginBottom: '2px' }}>
                      {feedback.code}
                    </div>
                    <div>{feedback.message}</div>
                  </div>
                </div>
              )}

              {deduplicatedPages.length === 0 ? (
                <div className="ledger-empty">
                  <p style={{ margin: '0 0 8px', fontWeight: 600, color: 'var(--spruce)' }}>
                    归档库尚为空（尚未触发持久化）
                  </p>
                  <p style={{ margin: 0, fontSize: '12.5px' }}>
                    点击上方 <strong>「+ 模拟开启 12 个标签」</strong> 体验 OOM 红线压力，再点击{' '}
                    <strong>「执行原子归档并释放内存」</strong> 查看去重后的网页索引与原 Profile 恢复路由。
                  </p>
                </div>
              ) : (
                <div className="ledger-list">
                  {deduplicatedPages.map((page) => (
                    <article key={page.canonicalUrl} className="ledger-card">
                      <div className="ledger-card__top">
                        <div className="ledger-card__title">{page.title}</div>
                        <span className="pill pill--spruce">
                          {page.occurrences.length} 次出现
                        </span>
                      </div>
                      <div className="ledger-card__url">
                        [{page.hostname}] {page.canonicalUrl}
                      </div>

                      <div className="occurrence-list">
                        {page.occurrences.map((occ) => (
                          <div key={occ.occurrenceId} className="occurrence-row">
                            <div className="occurrence-row__meta">
                              <span style={{ fontWeight: 600, color: 'var(--spruce)' }}>
                                {occ.profileLabel}
                              </span>
                              <span style={{ color: 'var(--ink-muted)' }}>
                                Win #{occ.windowId} · Tab #{occ.tabId} · {occ.savedAt}
                              </span>
                            </div>

                            <div className="occurrence-row__actions">
                              <button
                                type="button"
                                className="btn btn--primary btn--xs"
                                onClick={() => handleRestoreOriginal(occ)}
                                disabled={isArchiving}
                              >
                                <Undo2 size={12} />
                                恢复至原 Profile
                              </button>
                              <button
                                type="button"
                                className="btn btn--ghost btn--xs"
                                onClick={() => handleTestCrossProfileBlock(occ)}
                                disabled={isArchiving}
                                title="模拟向错误 Profile 派发恢复命令"
                              >
                                <ShieldCheck size={12} />
                                测跨 Profile 拦截
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
