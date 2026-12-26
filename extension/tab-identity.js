// Live review uses a stricter identity than the archive search index. Keep the
// full URL as the primary key, even for a known forum post or campaign link.
const list = values => Object.freeze(values);
export const DUPLICATE_RULES = Object.freeze({
  version: '2026.12.26.2',
  topicHost: 'linux.do',
  campaignParameters: list(['utm_source', 'utm_medium', 'utm_campaign']),
  shopHosts: list(['wzyp.cn', 'www.wzyp.cn', '16688.com.cn', 'www.16688.com.cn']),
  productTypes: list(['goods', 'product', 'item', 'commodity']),
  resourceTypes: list(['resource']),
  variantParameters: list(['sku', 'spec', 'variant', 'version', 'size', 'color', 'edition']),
  protectedPathPattern: '(?:(?:my[-_]?)?orders?(?:detail|list|status|confirm|history|info|create|submit|query|success)?|checkout|pay(?:ment)?|cashier|cart|trade|merchant|login|register|oauth|account|refund|complaint|purchase|settlement|订单|支付|收银台|购物车)',
  protectedParameterPattern: '^(?:order|trade|payment)[_-]?(?:id|no|sn|number)?$',
  redirectRoutes: list(['redirect', 'jump', 'out', 'go', 'link']),
  exactDuplicatesSuggested: true,
  contentDuplicatesSuggested: false
});
const shops = new Set(DUPLICATE_RULES.shopHosts);
const campaign = new RegExp('^(?:' + DUPLICATE_RULES.campaignParameters.map(name =>
  name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')$', 'i');
const productTypes = DUPLICATE_RULES.productTypes.join('|');
const resourceTypes = DUPLICATE_RULES.resourceTypes.join('|');
const allDetailTypes = productTypes + '|' + resourceTypes;
const detailPath = new RegExp('^/(?:shop/[A-Za-z0-9_-]+/)?(' + allDetailTypes + ')(?:/detail)?/([A-Za-z0-9_-]+)(?:\\.html)?/?$', 'i');
const detailQuery = new RegExp('^(' + allDetailTypes + ')_?id$', 'i');
const detailRoot = new RegExp('^/(?:shop/[A-Za-z0-9_-]+/)?(' + allDetailTypes + ')(?:/detail)?/?$', 'i');
const variantParameter = new RegExp('^(?:' + DUPLICATE_RULES.variantParameters.join('|') + ')(?:_?id)?$', 'i');
const transaction = new RegExp('(?:^|[/?#&=])' + DUPLICATE_RULES.protectedPathPattern + '(?:[/?#&=._-]|$)', 'i');
const protectedParameter = new RegExp(DUPLICATE_RULES.protectedParameterPattern, 'i');
const redirect = new RegExp('(?:^|/)(?:' + DUPLICATE_RULES.redirectRoutes.join('|') + ')(?:[/.?]|$)', 'i');

function decoded(text) {
  try { return decodeURIComponent(text); } catch { return text; }
}

// URLSearchParams.toString would silently rewrite spaces, escapes and empty
// fields. Strip only the allowlist, retaining order and duplicate parameters.
function withoutCampaign(search, idField) {
  if (!search) return '';
  const kept = search.slice(1).split('&').filter(part => {
    const key = part.split('=', 1)[0];
    return !campaign.test(key) && (idField === undefined || decoded(key) !== idField);
  });
  return kept.length ? '?' + kept.join('&') : '';
}

function protection(url) {
  const hash = url.hash.slice(1).replace(/^!/, '');
  const paths = [decoded(url.pathname), decoded(hash)];
  const params = [...url.searchParams, ...new URLSearchParams(hash.slice(hash.indexOf('?') + 1))];
  for (const [key, value] of params) {
    if (/^(?:action|route|path|view|page|module|controller|mod|m|c|r)$/i.test(key)) paths.push(value);
  }
  if (paths.some(path => transaction.test(path)) ||
    params.some(([key]) => protectedParameter.test(key))) {
    return { kind: 'protected', label: '交易或账户页', protect: true };
  }
  if (paths.some(path => redirect.test(path)) ||
      params.some(([key]) => /^(?:redirect(?:_uri|_url)?|target|url|destination)$/i.test(key))) {
    return { kind: 'redirect', label: '中转链接', protect: true };
  }
  return null;
}

// These route shapes are candidates until checked against the shop's actual
// links. Compare ID aliases only for a matching site, shop path, resource
// type and version. These matches are never actionable content identities.
function shopIdentity(url) {
  const hashRoute = /^#!?\//.test(url.hash);
  const route = hashRoute ? new URL(url.origin + url.hash.replace(/^#!?/, '')) : url;
  const path = route.pathname;
  const match = detailPath.exec(path);
  const pathId = match && !/^(?:detail|list|index|search|category|new|edit)$/i.test(match[2]) ? match[2] : '';
  const root = detailRoot.exec(path);
  const fields = [...route.searchParams];
  const ids = fields.filter(([name]) => detailQuery.test(name) || (/^id$/i.test(name) && (root || pathId)));
  const id = pathId || (ids.length === 1 ? ids[0][1] : '');
  if (!/^[A-Za-z0-9_-]{1,96}$/.test(id) || (pathId && ids.length)) return null;
  const type = pathId ? match[1] : detailQuery.exec(ids[0][0])?.[1] ?? root[1];
  if (root && root[1].toLowerCase() !== type.toLowerCase()) return null;
  const resource = type.toLowerCase() === 'resource';
  const variants = (hashRoute ? [...url.searchParams, ...fields] : fields)
    .filter(([key]) => variantParameter.test(key))
    .map(([key, value]) => key + '=' + value);
  // For example, /shop/A/product/42 and /shop/A/product/detail?id=42
  // can be shown together for manual inspection. Keep every non-ID field.
  const base = pathId ? path.replace(/\/[^/]+\/?$/, '') : path.replace(/\/$/, '');
  const scope = pathId || root ? base.replace(/\/detail$/i, '') : path;
  const key = [url.origin, hashRoute ? url.pathname + withoutCampaign(url.search) + url.hash.split('/')[0] : '',
    scope, type, id, withoutCampaign(route.search, ids[0]?.[0]), route.hash];
  return { kind: resource ? 'resource' : 'product', id, variants, tentative: true,
    key: JSON.stringify(key), label: (resource ? '资源候选 ' : '商品候选 ') + id +
      (variants.length ? ' · ' + variants.join(' · ') : '') };
}

export function classifyTab(raw) {
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    return { kind: 'protected', label: '不可分析', protect: true };
  }
  const guard = protection(url);
  if (guard) return guard;
  // A bare ? or # is still part of the original URL. Keep it distinct from
  // an absent query/fragment even when URL.search / URL.hash return ''.
  const hash = url.hash || (url.href.endsWith('#') ? '#' : '');
  const search = url.search || (url.href.split('#', 1)[0].endsWith('?') ? '?' : '');
  if (url.hostname === DUPLICATE_RULES.topicHost && !/%(?:2f|5c)/i.test(url.pathname)) {
    const match = /^\/t\/(?:(?!\d+\/)[^/]+\/)?([1-9]\d*)(?:\/([1-9]\d*))?\/?$/.exec(url.pathname);
    if (match) {
      const [, id, floor] = match;
      return { kind: 'topic', id, floor, label: '主题 #' + id + (floor ? ' · 第 ' + floor + ' 楼' : ''),
        key: JSON.stringify([url.origin, id, withoutCampaign(search), hash]) };
    }
  }
  if (shops.has(url.hostname)) {
    return shopIdentity(url) ?? { kind: 'shop', label: '小铺链接 · 规则待确认', tentative: true };
  }
  return { kind: 'page', label: '普通网页',
    key: JSON.stringify([url.origin, url.pathname, withoutCampaign(search), hash]) };
}

// Recompute from the original addresses when planning a content cleanup.
// Labels, tab titles, hint groups and unverified shop rules carry no authority.
export function contentKey(raw) {
  const info = classifyTab(raw);
  if (!info.key || info.protect || info.tentative) return null;
  return info.kind + ':' + info.key;
}

// Opening a recorded reading position is an explicit action. Normal restore
// still uses the untouched archived URL, even when the visible floor differed.
export function readingUrl(tab) {
  const info = classifyTab(tab.url);
  if (info.kind !== 'topic') return null;
  const floor = tab.reading?.floor;
  if (!floor || floor === info.floor || !/^[1-9]\d*$/.test(floor) || tab.reading.topic !== info.id) return tab.url;
  const url = new URL(tab.url);
  const path = url.pathname.replace(/\/$/, '');
  url.pathname = (info.floor ? path.slice(0, path.lastIndexOf('/')) : path) + '/' + floor;
  return url.href;
}

function append(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

function group(entries, reason, level) {
  for (const entry of entries) entry.level = level;
  return { site: entries[0].site, reason, entries, level };
}

function describeSite([site, entries]) {
  const total = entries.reduce((sum, entry) => sum + entry.copies.length, 0);
  const exact = entries.filter(entry => entry.copies.length > 1);
  const independent = entries.filter(entry => entry.level === 'single' && entry.copies.length === 1);
  const pending = entries.filter(entry => entry.info.kind === 'shop');
  const shop = shops.has(new URL(entries[0].copies[0].url).hostname);
  return { site, entries, total, exact, independent, pending, shop, content: [], suspected: [],
    extra: total - entries.length, distinct: entries.length };
}

// Count exact copies first. A distinct URL can then contribute to at most one
// content or tentative group. Only verified content reduces the estimate.
export function reviewUrls(byUrl) {
  const candidates = new Map(), titles = new Map(), sites = new Map();
  const related = [], similar = [];
  for (const [url, copies] of byUrl) {
    const site = new URL(url).host;
    const info = classifyTab(url);
    const entry = { site, info, copies, level: 'single' };
    append(sites, site, entry);
    if (info.protect) continue;
    append(candidates, info.key ? info.kind + ':' + info.key : 'url:' + url, entry);
  }
  for (const entries of candidates.values()) {
    const { info, copies, site } = entries[0];
    if (entries.length > 1) {
      const reason = info.kind === 'topic' ? '同一主题 #' + info.id :
        info.tentative ? (info.kind === 'product' ? '同一商品候选 ' : '同一资源候选 ') + info.id + ' · 待确认' :
          '仅跟踪参数不同';
      related.push(group(entries, reason, info.tentative ? 'suspected' : 'content'));
    } else if (!info.id) {
      // A known different post, version or SKU wins over a generic site title.
      const title = copies[0].title?.trim().replace(/\s+/g, ' ');
      if (title && title !== copies[0].url && title !== site && !/^https?:\/\//i.test(title)) {
        append(titles, JSON.stringify([new URL(copies[0].url).origin, title]), entries[0]);
      }
    }
  }
  for (const entries of titles.values()) {
    if (entries.length > 1) similar.push(group(entries, '同标题，网址不同', 'suspected'));
  }
  const bySize = (a, b) => b.entries.length - a.entries.length;
  related.sort(bySize);
  similar.sort(bySize);
  const content = related.filter(item => item.level === 'content');
  const suspected = [...related.filter(item => item.level === 'suspected'), ...similar].sort(bySize);
  const breakdown = [...sites].map(describeSite).sort((a, b) => b.total - a.total || a.site.localeCompare(b.site));
  const bySite = new Map(breakdown.map(item => [item.site, item]));
  for (const item of [...content, ...suspected]) {
    const site = bySite.get(item.site);
    site[item.level].push(item);
    if (item.level === 'content') site.distinct -= item.entries.length - 1;
  }
  const distinct = breakdown.reduce((sum, site) => sum + site.distinct, 0);
  return { unique: byUrl.size, distinct, related, similar, content, suspected, breakdown };
}
