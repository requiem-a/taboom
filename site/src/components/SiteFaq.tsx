import { SITE_FAQ } from '../data/faq'

export function SiteFaq() {
  return (
    <section id="faq" className="archival-section archival-section--tinted" aria-labelledby="faq-title">
      <div className="container">
        <div className="section-header">
          <div>
            <div className="folio-tag">
              <span className="folio-tag__num">§ 05</span>
              Frequently asked · 常见问题
            </div>
            <h2 id="faq-title" className="section-title">
              关于 TabOOM 的常见问题
            </h2>
          </div>
          <p className="section-lead">
            先回答最常被问到的问题：它和书签有什么不同、数据是否离开本机、关闭标签是否安全，以及现在能不能日常使用。
          </p>
        </div>

        <div className="faq-grid">
          {SITE_FAQ.map((item, index) => (
            <details key={item.question} className="faq-item" open={index === 0}>
              <summary>{item.question}</summary>
              <p>{item.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
