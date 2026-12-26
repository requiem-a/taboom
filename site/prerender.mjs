import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import React from 'react'
import { renderToString } from 'react-dom/server'

/**
 * Post-build step: inject the rendered landing page and FAQPage JSON-LD into
 * dist/index.html so search engines and AI crawlers can read the content
 * without executing JavaScript. The client still boots with createRoot() and
 * replaces the static markup once React loads.
 */
const root = new URL('./', import.meta.url)
const rootDir = fileURLToPath(root)
const file = new URL('./dist/index.html', root)
// Production canonical URL. Override with SITE_URL for a fork or a preview.
const siteUrl = (process.env.SITE_URL?.trim() || 'https://taboom.loc.cc').replace(/\/+$/, '')
const vite = await createServer({
  root: rootDir,
  server: { middlewareMode: true },
  appType: 'custom'
})

try {
  const { App } = await vite.ssrLoadModule('/src/App.tsx')
  const { SITE_FAQ } = await vite.ssrLoadModule('/src/data/faq.ts')

  const markup = renderToString(React.createElement(App))
  let html = await readFile(file, 'utf8')
  const rootPattern = /<div id="root">\s*<\/div>/
  if (!rootPattern.test(html)) throw new Error('dist/index.html does not contain an empty #root')
  html = html.replace(rootPattern, `<div id="root">${markup}</div>`)

  const faqLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: SITE_FAQ.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer }
    }))
  }
  const faqScript = `  <script type="application/ld+json">${JSON.stringify(faqLd)}</script>\n  </head>`
  if (!html.includes('</head>')) throw new Error('dist/index.html has no </head>')
  html = html.replace('</head>', faqScript)

  if (siteUrl) {
    const parsed = new URL(siteUrl)
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('SITE_URL must use http or https')
    const canonical = `  <link rel="canonical" href="${siteUrl}/" />\n  <meta property="og:url" content="${siteUrl}/" />\n  </head>`
    html = html.replace('</head>', canonical)

    const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${siteUrl}/</loc>\n    <lastmod>2026-12-20</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n`
    await writeFile(new URL('./dist/sitemap.xml', root), sitemap, 'utf8')

    const robotsFile = new URL('./dist/robots.txt', root)
    const robots = await readFile(robotsFile, 'utf8')
    const sitemapLine = `Sitemap: ${siteUrl}/sitemap.xml`
    const updatedRobots = /^Sitemap: .*$/m.test(robots)
      ? robots.replace(/^Sitemap: .*$/m, sitemapLine)
      : `${robots.trimEnd()}\n\n${sitemapLine}\n`
    await writeFile(robotsFile, updatedRobots, 'utf8')
    console.log(`Injected canonical and sitemap for ${siteUrl}/`)
  }

  // GitHub Pages serves files as-is when .nojekyll is present in the artifact.
  await writeFile(new URL('./dist/.nojekyll', root), '', 'utf8')
  await writeFile(file, html, 'utf8')
  console.log(`Prerendered ${markup.length.toLocaleString()} characters and injected FAQPage JSON-LD.`)
} finally {
  await vite.close()
}
