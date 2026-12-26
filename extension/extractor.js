// Adapted from Kaivou v2.2.38, Phil Wornath, MIT.
// See upstream-license.txt. This function is self-contained for executeScript.
export function extractPage({ readText = false, maxLength = 120000, duplicateReview = false } = {}) {
  const editorSelector = '[contenteditable]:not([contenteditable="false"]), [role="textbox"], .monaco-editor, .CodeMirror, .cm-editor';
  const roots = [document];
  let incomplete = false;
  if (duplicateReview) {
    // Inspect accessible nested editors too. An opaque frame cannot be
    // certified draft-free from the top document, so keep the tab open.
    for (const root of roots) {
      for (const node of root.querySelectorAll('*')) {
        if (node.shadowRoot) roots.push(node.shadowRoot);
        if (node.tagName === 'IFRAME' || node.tagName === 'FRAME') {
          const frame = node.contentDocument;
          if (!frame || frame.readyState !== 'complete') incomplete = true;
          else roots.push(frame);
        }
      }
    }
  }
  const fields = roots.flatMap(root => [...root.querySelectorAll(`input, textarea, select, ${editorSelector}`)]);
  const hasDraft = roots.some(root => root.designMode === 'on') || fields.some((field) => {
    if (field.disabled || field.readOnly) return false;
    if (field.isContentEditable || (!['INPUT', 'TEXTAREA', 'SELECT'].includes(field.tagName) && field.matches(editorSelector))) {
      return Boolean(field.textContent?.trim());
    }
    if (field.tagName === 'TEXTAREA' && (field.value?.trim() || field.value !== field.defaultValue)) return true;
    if (field.tagName === 'SELECT') {
      const options = [...field.options];
      if (field.multiple) return options.some((o) => o.selected !== o.defaultSelected);
      const initial = options.findIndex((o) => o.defaultSelected);
      return field.selectedIndex !== Math.max(0, initial);
    }
    if (field.type === 'checkbox' || field.type === 'radio') return field.checked !== field.defaultChecked;
    if (['hidden', 'button', 'submit', 'reset', 'image'].includes(field.type)) return false;
    if (field.type === 'file') return Boolean(field.files?.length);
    return (field.type === 'password' && Boolean(field.value)) || field.value !== field.defaultValue;
  });
  const result = { url: location.href, title: document.title, hasDraft, documentKey: String(performance.timeOrigin) };
  if (duplicateReview) {
    if (incomplete) result.incomplete = true;
    if (location.hostname === 'linux.do' && location.pathname.startsWith('/t/')) {
      const y = Math.round(window.scrollY);
      const range = (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight;
      result.reading = { scrollY: y };
      if (range > 0) result.reading.percent = Math.max(0, Math.min(100, Math.round(100 * y / range)));
      // A Discourse URL may lag behind the currently visible reply. Do not
      // collect its contents or confuse an internal post ID with a floor.
      const post = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 3)
        ?.closest('article[data-post-number], article[id^="post_"], .topic-post[data-post-number]');
      const floor = post?.getAttribute('data-post-number') || post?.id?.match(/^post_(\d+)$/)?.[1];
      if (/^[1-9]\d*$/.test(floor)) result.reading.floor = floor;
    }
  }
  if (!readText || !document.body) return result;
  const noise = `script, style, noscript, nav, header, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"], iframe, embed, object, canvas, svg, .ad, .ads, .advertisement, .comments, #comments, .sidebar, #sidebar, [aria-hidden="true"], [hidden], .sr-only, .visually-hidden, .share-tools, .recommended-stories, input, textarea, select, button, [contenteditable], form, ${editorSelector}`;
  const clean = (root) => {
    if (document.designMode === 'on' || root.isContentEditable || root.closest(`input, textarea, select, form, ${editorSelector}`)) return '';
    const clone = root.cloneNode(true);
    for (const element of clone.querySelectorAll(noise)) element.remove();
    return (clone.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  };
  const articles = [...document.querySelectorAll('article, main, [role="main"]')];
  const root = document.querySelector('#storytext') || articles.sort((a, b) => (b.textContent?.length || 0) - (a.textContent?.length || 0))[0] || document.body;
  let text = clean(root);
  if (text.length < 500 && root !== document.body) text = clean(document.body);
  result.text = text.slice(0, maxLength);
  result.truncated = text.length > maxLength;
  return result;
}
