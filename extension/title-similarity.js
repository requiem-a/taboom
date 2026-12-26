// Optional, read-only cross-site hints. Use the other titles in this profile
// as local context. Neither the text nor the score enters the cleanup planner.
const stop = new Set(['the', 'for', 'and', 'that', 'from', 'with', 'are', 'this', 'how', 'your', 'you']);

function titleTerms(entry) {
  const { title, url } = entry.copies[0];
  if (!title || entry.info.protect || entry.info.tentative || title === url || /^https?:\/\//i.test(title)) return null;
  const text = title.slice(0, 240).normalize('NFKC').toLowerCase().trim()
    .replace(/^\(\d+\)\s*/, '').replace(/\s+(?:\||·|[-–—])\s+[^|·–—]{1,28}$/, '');
  const words = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|[\p{L}\p{N}]+/gu) ?? [];
  const terms = new Set();
  for (const word of words) {
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word)) {
      const chars = [...word];
      for (let i = 1; i < chars.length; i++) terms.add(chars[i-1] + chars[i]);
    } else if (word.length > 1 && !stop.has(word)) terms.add(word);
  }
  if (terms.size < 4 || words.join('').length < 8) return null;
  return { key: words.join(' '), terms, numbers: text.match(/\d+(?:\.\d+)*/g)?.join(' ') ?? '' };
}

function normalize(weights) {
  let squared = 0;
  for (const value of weights.values()) squared += value * value;
  for (const [id, value] of weights) weights.set(id, value / Math.sqrt(squared));
  return weights;
}

function dot(left, right) {
  let score = 0;
  for (const [id, value] of left) score += value * (right.get(id) ?? 0);
  return score;
}

function otherSite(a, b) {
  return a.site.replace(/^www\./, '') !== b.site.replace(/^www\./, '');
}

export function findSimilarTitles(review) {
  const titles = new Map();
  for (const site of review.breakdown) {
    for (const entry of site.entries) {
      const parsed = titleTerms(entry);
      if (!parsed) continue;
      if (!titles.has(parsed.key)) titles.set(parsed.key, { ...parsed, entries: [] });
      titles.get(parsed.key).entries.push(entry);
    }
  }
  const docs = [...titles.values()];
  const postings = new Map();
  for (const doc of docs) {
    for (const term of doc.terms) {
      if (!postings.has(term)) postings.set(term, []);
      postings.get(term).push(doc);
    }
  }
  // Suppress boilerplate and bound the posting lists for very large scans.
  // Equal titles were already grouped above, even for very common terms.
  for (const doc of docs) {
    const weights = new Map();
    for (const term of doc.terms) {
      const count = postings.get(term).length;
      if (count <= 64) weights.set(term, 1 + Math.log((1 + docs.length) / (1 + count)));
    }
    doc.vector = normalize(weights);
  }
  for (const doc of docs) {
    const neighbors = new Map();
    for (const [term, weight] of doc.vector) {
      for (const other of postings.get(term)) {
        if (doc === other) continue;
        neighbors.set(other, (neighbors.get(other) ?? 0) + weight * other.vector.get(term));
      }
    }
    // Cosine against the other titles forms a second vector. Two titles
    // with slightly different wording can share the same nearby documents.
    doc.context = normalize(new Map([...neighbors].filter(([, score]) => score >= 0.2)
      .sort((a, b) => b[1] - a[1]).slice(0, 12)));
  }
  const suggestions = [], used = new Set(), pairs = [];
  function suggest(entries, reason) {
    const sites = [...new Set(entries.map(entry => entry.site))];
    suggestions.push({ site: sites.join(' · '), entries, reason });
  }
  for (const doc of docs) {
    if (doc.entries.some(entry => otherSite(entry, doc.entries[0]))) {
      used.add(doc);
      suggest(doc.entries, '跨站同标题');
    }
    for (const other of doc.context.keys()) {
      if (doc.key >= other.key || !otherSite(doc.entries[0], other.entries[0]) || doc.numbers !== other.numbers) continue;
      const lexical = dot(doc.vector, other.vector);
      const context = dot(doc.context, other.context);
      const score = Math.max(lexical, 0.65 * lexical + 0.35 * context);
      if (score >= 0.72) pairs.push({ doc, other, score });
    }
  }
  for (const { doc, other } of pairs.sort((a, b) => b.score - a.score)) {
    if (used.has(doc) || used.has(other)) continue;
    suggest([...doc.entries, ...other.entries], '跨站相似标题');
    used.add(doc);
    used.add(other);
  }
  return suggestions;
}
