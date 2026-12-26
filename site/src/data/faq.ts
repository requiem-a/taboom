export interface SiteFaqItem {
  question: string
  answer: string
}

/** The visible FAQ and the FAQPage JSON-LD are both generated from this list. */
export const SITE_FAQ: SiteFaqItem[] = [
  {
    question: 'TabOOM 是什么？',
    answer:
      'TabOOM 是一款开源、本地优先的 Chrome / Edge 标签管理器与标签归档工具。它把多个浏览器个人资料（Profile）中打开的窗口和标签保存到本机 SQLite，支持按标题、网址、正文或 AI 摘要检索，并恢复到原来的个人资料、窗口和标签顺序。'
  },
  {
    question: 'TabOOM 和书签、OneTab 有什么区别？',
    answer:
      '书签适合保存少量永久链接，OneTab 是列表式标签保存工具；TabOOM 保存按 Profile、按窗口组织的归档，保留去重网页的完整出现来源，支持正文检索，只有落盘确认后才关闭标签，并恢复到原 Profile。三者可以一起使用。'
  },
  {
    question: '支持哪些浏览器？每个 Profile 都要装扩展吗？',
    answer:
      '支持 Chrome 116+ 和 Microsoft Edge 116+（Manifest V3）。每个需要归档的个人资料装一次扩展，同一 Profile 的多个窗口共用它；所有 Profile 共用一个网页控制台和一个本机数据库。'
  },
  {
    question: '自动关闭标签会不会弄丢草稿？',
    answer:
      '关闭是显式选项，只有批次提交到 SQLite 并返回 persisted: true 后才会发生。固定页、正在发声的页面、检测到草稿的页面和无法检查的页面会保留。首次流程默认只保存、不关闭，恢复也不会带回表单输入。'
  },
  {
    question: '数据会上传云端吗？需要联网吗？',
    answer:
      '不会。项目没有埋点、账号或云同步，API 只监听 127.0.0.1。正文唯一的出站路径是你显式创建的 AI 摘要任务，它会把所选正文的前 16,000 个字符发送给已配置的模型；搜索和本机摘录从不联网。'
  },
  {
    question: '需要安装 Node.js、数据库或注册账号吗？',
    answer:
      '需要 Node.js 22.22 或更高版本，以及用于前端的 npm。SQLite 已内置在 Node.js 中，不需要数据库服务器，也不需要 TabOOM 账号；扩展从 extension/ 目录手动加载。'
  },
  {
    question: '恢复能还原表单、Cookie 和滚动位置吗？',
    answer:
      '不能。恢复会重建网址、窗口分组、标签顺序、固定状态和活动标签；表单内容、Cookie、滚动位置、标签组和其他页面运行时状态不在浏览器扩展 API 能重建的范围内。'
  },
  {
    question: '现在适合日常使用吗？有商店版吗？',
    answer:
      '目前是早期 alpha（0.1.0），归档 → 落盘 → 关闭 → 恢复链路已用真实扩展和一次性浏览器个人资料验证，但 Edge 行为、Windows 唤起、真实模型质量和大文库性能仍需完善。暂时没有 Chrome Web Store 或 Edge 加载项版本，需要在开发者模式下手动加载。'
  }
]
