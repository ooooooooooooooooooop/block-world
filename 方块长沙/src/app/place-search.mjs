/**
 * Unified place merging (same-ID aliases, full names, categories) and
 * cross-category empty search hints for the city map sidebar.
 */

const CATEGORY_LABELS = {
  all: '全部',
  food: '餐饮',
  drink: '茶饮',
  tea: '茶饮',
  fish: '钓鱼',
  fishing: '钓鱼',
  transit: '地铁',
  landmark: '地标',
  park: '公园',
  shop: '商店',
  service: '服务',
  work: '打工',
};

export function getCategoryLabel(category) {
  const key = String(category || 'all').trim().toLowerCase();
  return CATEGORY_LABELS[key] ?? (category || '全部');
}

/**
 * Merge duplicate places by id, preserving aliases, full names, and categories.
 */
export function mergePlaceEntries(entries = []) {
  const byId = new Map();
  for (const item of entries) {
    if (!item || !item.id) continue;
    const existing = byId.get(item.id);
    if (!existing) {
      const aliases = Array.isArray(item.aliases) ? [...new Set(item.aliases.filter(Boolean))] : [];
      byId.set(item.id, { ...item, aliases });
      continue;
    }
    const aliases = new Set([
      ...(Array.isArray(existing.aliases) ? existing.aliases : []),
      ...(Array.isArray(item.aliases) ? item.aliases : []),
      existing.name,
      item.name,
    ].filter(Boolean));
    const mergedName =
      (item.fullName && (!existing.fullName || item.fullName.length >= existing.fullName.length))
        ? item.fullName
        : (existing.fullName || (String(item.name || '').length > String(existing.name || '').length ? item.name : existing.name));
    byId.set(item.id, {
      ...existing,
      ...item,
      name: mergedName || existing.name || item.name,
      category: existing.category || item.category,
      aliases: [...aliases],
    });
  }
  return [...byId.values()];
}

/**
 * Rank places so exact name/alias matches (e.g. "湘韵茶铺") appear first.
 * Each entry is scored once; equal scores keep input order and unmatched
 * (including `undefined`) entries stay at the end.
 */
export function rankPlacesByQuery(places = [], query = '') {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [...places];
  const score = (p) => {
    const name = String(p?.name || '').trim().toLowerCase();
    const fullName = String(p?.fullName || '').trim().toLowerCase();
    const aliases = Array.isArray(p?.aliases) ? p.aliases.map(a => String(a).trim().toLowerCase()) : [];
    if (name === q || fullName === q) return 0;
    if (aliases.includes(q)) return 1;
    if (name.startsWith(q) || fullName.startsWith(q)) return 2;
    if (name.includes(q) || fullName.includes(q)) return 3;
    if (aliases.some(a => a.includes(q))) return 4;
    return 5;
  };
  // Decorate once so the comparator never re-scores; the original index
  // breaks ties explicitly, independent of engine sort stability. Array sort
  // always moves `undefined` entries past every scored entry, so they get a
  // rank above the worst score instead of being scored.
  return [...places]
    .map((place, index) => [place === undefined ? 6 : score(place), index, place])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map(entry => entry[2]);
}

/**
 * Evaluate empty search state when a category filter hides matching places.
 * Returns null if there are no global matches (never show a fake hint).
 */
export function evaluateCrossCategoryHint({
  allMatchesCount = 0,
  activeCategory = 'all',
  query = '',
  hasDistrictFilter = false,
  nearbyOnly = false,
  favoritesOnly = false,
} = {}) {
  const trimmed = String(query || '').trim();
  if (!trimmed || allMatchesCount <= 0) return null;
  const cat = String(activeCategory || 'all').trim();
  if (cat && cat !== 'all') {
    const label = getCategoryLabel(cat);
    return {
      kind: 'cross-category',
      category: cat,
      categoryLabel: label,
      query: trimmed,
      message: `当前【${label}】分类无结果，点击切回全部分类搜索`,
      buttonLabel: '切回全部分类搜索',
    };
  }
  const activeLimits = [
    hasDistrictFilter ? '区域' : null,
    nearbyOnly ? '附近' : null,
    favoritesOnly ? '收藏' : null,
  ].filter(Boolean);
  if (activeLimits.length) {
    const scopeText = activeLimits.join('/');
    return {
      kind: 'scope-limited',
      query: trimmed,
      scopes: activeLimits,
      message: `当前【${scopeText}】筛选下无结果，可清除筛选后查看全部 ${allMatchesCount} 条结果`,
      buttonLabel: '清除筛选并重搜',
    };
  }
  return null;
}
