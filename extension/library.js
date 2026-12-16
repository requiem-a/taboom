/** A conservative identity for a saved web page. Hash routes and URL semantics stay intact. */
export function pageKey(rawUrl) {
  try {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
    const url = new URL(rawUrl);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) return '';
    // Change the query only when necessary. URLSearchParams would otherwise rewrite
    // encodings such as %20 and ~ even for URLs with no tracking parameters.
    const retained = url.search.slice(1).split('&').filter(part => {
      const name = part.split('=', 1)[0];
      try { return !/^utm_/i.test(decodeURIComponent(name.replace(/\+/g, ' '))); }
      catch { return !/^utm_/i.test(name); }
    });
    if (retained.length !== url.search.slice(1).split('&').length) {
      url.search = retained.join('&');
    }
    return url.href;
  } catch {
    return '';
  }
}

/** Site totals deliberately combine www and non-www, while pages remain distinct. */
export function siteKey(rawUrl) {
  const key = pageKey(rawUrl);
  if (!key) return '';
  return new URL(key).hostname.replace(/^www\./i, '');
}

function timestamp(batch) {
  const value = typeof batch.createdAt === 'number' ? batch.createdAt : Date.parse(batch.createdAt);
  return Number.isFinite(value) && Math.abs(value) <= 8.64e15 ? value : 0;
}

function dayOf(time) {
  // Use one timezone across profiles and browsers so merged statistics agree.
  return new Date(time).toISOString().slice(0, 10);
}

function normalized(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase();
}

function searchText(page) {
  return normalized([
    page.site,
    ...page.occurrences.flatMap(({ tab }) => [tab.title, tab.url, tab.note, tab.summary, tab.text])
  ].filter(value => typeof value === 'string').join('\n'));
}

/**
 * Build a display model without changing any archive object.
 * Search selects pages, then keeps all their occurrences in the selected profile/site.
 * Totals describe the returned pages. Dates are counted by UTC calendar day.
 */
export function buildLibrary(batches = [], { profileId = '', query = '', site = '' } = {}) {
  const pagesByKey = new Map();
  const occurrenceMeta = new WeakMap();
  const source = Array.isArray(batches) ? batches : [];
  const ordered = source.map((batch, index) => ({ batch, index }))
    .filter(({ batch }) => batch && typeof batch === 'object')
    .sort((a, b) => timestamp(b.batch) - timestamp(a.batch) || a.index - b.index);

  for (const { batch, index: batchIndex } of ordered) {
    if (profileId && batch.profileId !== profileId) continue;
    const time = timestamp(batch);
    const day = dayOf(time);
    // Object identity scopes snapshots even when an import has missing or repeated IDs.
    const batchToken = batchIndex;
    const windows = Array.isArray(batch.windows) ? batch.windows : [];
    for (let windowIndex = 0; windowIndex < windows.length; windowIndex++) {
      const win = windows[windowIndex];
      if (!win || !Array.isArray(win.tabs)) continue;
      const windowToken = `${batchToken}:${windowIndex}`;
      for (const tab of win.tabs) {
        if (!tab || typeof tab !== 'object') continue;
        const key = pageKey(tab.url);
        if (!key) continue;
        const host = siteKey(key);
        if (site && host !== site) continue;
        let page = pagesByKey.get(key);
        if (!page) {
          page = {
            key, url: tab.url, title: typeof tab.title === 'string' && tab.title ? tab.title : tab.url,
            site: host, latest: time, occurrences: [],
            _windows: new Set(), _batches: new Set(), _days: new Set()
          };
          pagesByKey.set(key, page);
        }
        const occurrence = { batch, win, tab };
        page.occurrences.push(occurrence);
        occurrenceMeta.set(occurrence, { batchToken, windowToken, day });
        page._windows.add(windowToken);
        page._batches.add(batchToken);
        page._days.add(day);
      }
    }
  }

  const terms = normalized(query).trim().split(/\s+/).filter(Boolean);
  const pages = [...pagesByKey.values()]
    .filter(page => {
      if (!terms.length) return true;
      const text = searchText(page);
      return terms.every(term => text.includes(term));
    })
    .map(({ _windows, _batches, _days, ...page }) => ({
      ...page, windows: _windows.size, batches: _batches.size, days: _days.size
    }))
    .sort((a, b) => b.latest - a.latest || a.key.localeCompare(b.key));

  const allBatches = new Set(), allWindows = new Set(), allProfiles = new Set();
  const sitesByKey = new Map();
  let tabs = 0;
  for (const page of pages) {
    let entry = sitesByKey.get(page.site);
    if (!entry) {
      entry = {
        site: page.site, latest: page.latest, tabs: 0, pages: 0,
        _windows: new Set(), _batches: new Set(), _days: new Set(), _profiles: new Set()
      };
      sitesByKey.set(page.site, entry);
    }
    entry.pages++;
    entry.latest = Math.max(entry.latest, page.latest);
    for (const occurrence of page.occurrences) {
      const { batch } = occurrence;
      const { batchToken, windowToken, day } = occurrenceMeta.get(occurrence);
      // Legacy data without a profile ID is grouped by browser, never guessed as
      // the same profile across Chrome and Edge.
      const profile = batch.profileId || `legacy:${batch.browser || 'unknown'}`;
      tabs++;
      entry.tabs++;
      entry._batches.add(batchToken);
      entry._windows.add(windowToken);
      entry._days.add(day);
      entry._profiles.add(profile);
      allBatches.add(batchToken);
      allWindows.add(windowToken);
      allProfiles.add(profile);
    }
  }

  const sites = [...sitesByKey.values()]
    .map(({ _windows, _batches, _days, _profiles, ...entry }) => ({
      ...entry, windows: _windows.size, batches: _batches.size,
      days: _days.size, profiles: _profiles.size
    }))
    .sort((a, b) => b.batches - a.batches || b.windows - a.windows || b.days - a.days
      || b.latest - a.latest || a.site.localeCompare(b.site));

  return {
    pages, sites,
    counts: {
      tabs, pages: pages.length, sites: sites.length, batches: allBatches.size,
      windows: allWindows.size, profiles: allProfiles.size
    }
  };
}
