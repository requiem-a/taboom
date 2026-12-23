import { placeholderRef, referencedTab } from './reopen-plan.js';
import { getBatchMetadata } from './store.js';

async function load() {
  const ref = placeholderRef(location.href);
  const archive = ref && await getBatchMetadata(ref.batch);
  // Profile identity was already created by the review. The archive is in
  // this Profile's extension storage and cannot be read by ordinary sites.
  const tab = ref && archive && referencedTab(archive, ref);
  if (!tab) throw new Error('原归档已不存在');
  document.title = tab.title || '待加载网页 · TabOOM';
  document.getElementById('page-title').textContent = tab.title || '待加载网页';
  document.getElementById('page-url').textContent = tab.url;
  const button = document.getElementById('load-page');
  button.disabled = false;
  button.onclick = () => location.replace(tab.url);
}

load().catch(() => {
  document.getElementById('load-note').textContent = '找不到归档中的网页，请回到 TabOOM 整理页检查。';
});
