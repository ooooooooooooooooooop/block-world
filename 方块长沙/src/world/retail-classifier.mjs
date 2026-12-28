/**
 * Unified retail / commercial format classifier with explicit source confidence.
 *
 * Pure ES module with zero DOM, Three.js, or gameplay dependencies (leaf module:
 * imports nothing from the repository, so it cannot introduce module cycles).
 *
 * Contract:
 * - Explicit OSM `shop` tags always win over name heuristics and footprint area:
 *   `mall` -> `mall`, `department_store` -> `department_store`,
 *   `convenience` -> `convenience`, `supermarket` -> `supermarket`.
 * - Other explicit `shop` values preserve their atomic OSM subtype (`shopSubtype`)
 *   and fall into the neutral `retail` class (`retailClass: 'retail'`).
 * - Footprint area / span is ONLY exposed as `spatialScale` metadata for spatial
 *   sizing adaptation; it NEVER overrides an explicit tag or turns a large
 *   convenience store into a mall (or vice versa).
 * - `mall` / department-store semantics (including generic names containing
 *   百货 / 商场 / 购物中心) are never downgraded to `convenience`.
 * - Zero hardcoded individual store names (rules are 100% generic).
 */

export const RETAIL_CLASSIFIER_VERSION = 'retail-classifier-v1';

export const COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE = 'commercial-public-entry';
export const CONVENIENCE_MART_ARCHETYPE = 'shop-convenience-mart';

export const RETAIL_CLASSES = Object.freeze([
  'mall',
  'department_store',
  'convenience',
  'supermarket',
  'retail',
  'non-retail',
]);

export const RETAIL_CLASS_TO_ARCHETYPE = Object.freeze({
  mall: COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE,
  department_store: COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE,
  convenience: CONVENIENCE_MART_ARCHETYPE,
  supermarket: CONVENIENCE_MART_ARCHETYPE,
  retail: COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE,
  'non-retail': null,
});

// Generic commercial / retail building tag values (OSM building=*).
const COMMERCIAL_BUILDING_TAGS = new Set([
  'mall',
  'department_store',
  'commercial',
  'retail',
  'supermarket',
]);

// Non-retail POI amenities that must not be absorbed into generic retail.
const NON_RETAIL_AMENITIES = new Set([
  'hospital', 'clinic', 'doctors', 'pharmacy_office',
  'school', 'university', 'college', 'kindergarten',
  'townhall', 'courthouse', 'police', 'fire_station', 'post_office',
  'community_centre', 'public_building', 'shelter', 'toilets',
  'place_of_worship', 'library', 'museum', 'theatre', 'arts_centre',
]);

const NON_RETAIL_BUILDING_TAGS = new Set([
  'hospital', 'school', 'university', 'college', 'kindergarten',
  'church', 'mosque', 'temple', 'civic', 'public', 'government',
  'garage', 'garages', 'shed', 'roof', 'ruins', 'construction',
  'residential', 'apartments', 'house', 'detached', 'terrace', 'dormitory',
]);

// Generic category lexicon (never brand- or branch-specific).
const MALL_NAME_RE = /(?:购物中心|购物广场|商场|商城|商业广场|shopping\s*mall|shopping\s*centre|shopping\s*center|\bmall\b)/i;
const DEPARTMENT_STORE_NAME_RE = /(?:百货(?:大楼|商场|公司|中心|商店|总店)?$|百货(?:大楼|商场|公司|中心)|department\s*store)/i;
const CONVENIENCE_NAME_RE = /(?:便利店|便利超市|小卖部|便民商店|convenience\s*store)/i;
const SUPERMARKET_NAME_RE = /(?:大型超市|生活超市|生鲜超市|连锁超市|超级市场|大卖场|supermarket|hypermarket)/i;

function cleanToken(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim().toLowerCase();
  return s.length > 0 ? s : null;
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function readTags(input) {
  if (!input || typeof input !== 'object') return {};
  const nested = input.tags ?? input.osmTags ?? input.assetSource?.tags ?? null;
  const out = {};
  if (nested && typeof nested === 'object') {
    for (const [k, v] of Object.entries(nested)) {
      if (typeof v === 'string' && v.trim()) out[k] = v.trim();
      else if (typeof v === 'number' && Number.isFinite(v)) out[k] = String(v);
    }
  }
  // Also accept a bare tag map ({ shop: 'mall' }) or top-level tag fields on a building object.
  for (const key of ['shop', 'amenity', 'building', 'brand', 'office', 'access']) {
    if (out[key] === undefined && input[key] !== undefined && input[key] !== null) {
      const s = String(input[key]).trim();
      if (s) out[key] = s;
    }
  }
  return out;
}

function readSpanM(input, tags) {
  let w = Number(input?.footprintWidthM ?? input?.widthM);
  let d = Number(input?.footprintDepthM ?? input?.depthM);
  if ((!Number.isFinite(w) || w <= 0 || !Number.isFinite(d) || d <= 0) && Array.isArray(input?.polygon) && input.polygon.length >= 3) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const pt of input.polygon) {
      const px = Array.isArray(pt) ? Number(pt[0]) : Number(pt?.x);
      const pz = Array.isArray(pt) ? Number(pt[1]) : Number(pt?.z);
      if (!Number.isFinite(px) || !Number.isFinite(pz)) continue;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
    if (Number.isFinite(minX) && Number.isFinite(maxX) && maxX > minX) w = maxX - minX;
    if (Number.isFinite(minZ) && Number.isFinite(maxZ) && maxZ > minZ) d = maxZ - minZ;
  }
  if (!Number.isFinite(w) || w <= 0) w = null;
  if (!Number.isFinite(d) || d <= 0) d = null;
  void tags;
  return { widthM: w, depthM: d };
}

function computeSpatialScale(input, tags) {
  const { widthM, depthM } = readSpanM(input, tags);
  if (!widthM || !depthM) {
    return Object.freeze({ scaleClass: null, widthM, depthM, areaM2: null });
  }
  const areaM2 = Math.round(widthM * depthM * 10) / 10;
  const scaleClass = areaM2 < 80
    ? 'compact'
    : (areaM2 < 400 ? 'standard' : (areaM2 < 2500 ? 'large' : 'hall'));
  return Object.freeze({ scaleClass, widthM: Math.round(widthM * 100) / 100, depthM: Math.round(depthM * 100) / 100, areaM2 });
}

function makeResult({
  retailClass,
  shopSubtype = null,
  kind,
  category,
  archetypeId = RETAIL_CLASS_TO_ARCHETYPE[retailClass] ?? null,
  basis,
  confidence,
  explicitShopTag = false,
  spatialScale,
  isRetail = retailClass !== 'non-retail',
  reasonCodes = [],
}) {
  return Object.freeze({
    version: RETAIL_CLASSIFIER_VERSION,
    retailClass,
    shopSubtype,
    kind,
    category,
    venueKind: kind,
    interiorCategory: retailClass === 'convenience' || retailClass === 'supermarket' ? 'convenience' : (retailClass === 'non-retail' ? 'non-retail' : 'retail'),
    archetypeId,
    recommendedArchetypeId: archetypeId,
    basis,
    sourceBasis: basis,
    confidence,
    explicitShopTag,
    isRetail,
    spatialScale: spatialScale.scaleClass,
    footprint: spatialScale,
    reasonCodes: Object.freeze(reasonCodes.slice()),
  });
}

/**
 * Classify a building / POI / tag map into a unified retail format + confidence.
 * Accepts either `{ tags, name, footprintWidthM, footprintDepthM, polygon }`,
 * `{ assetSource: { tags } }`, or a bare OSM tag map `{ shop: 'mall' }`.
 */
export function classifyRetail(input = {}) {
  const safe = input && typeof input === 'object' ? input : {};
  const tags = readTags(safe);
  const spatialScale = computeSpatialScale(safe, tags);

  const shop = cleanToken(tags.shop);
  const hasExplicitShop = Boolean(shop && shop !== 'no' && shop !== 'yes');
  const amenity = cleanToken(tags.amenity);
  const bTag = cleanToken(tags.building);
  const name = cleanText(safe.name ?? safe.buildingName ?? tags.name ?? safe.label);
  const brand = cleanText(tags.brand);
  const text = `${name} ${brand}`.trim();

  if (shop === 'no') {
    return makeResult({
      retailClass: 'non-retail', kind: 'non-retail', category: 'non-retail',
      archetypeId: null, basis: 'osm-shop-tag-no', confidence: 0.95, spatialScale,
      isRetail: false, reasonCodes: ['explicit-shop-no'],
    });
  }

  // 1. Explicit OSM `shop=*` tags: highest priority, immune to name or area overrides.
  if (hasExplicitShop) {
    if (shop === 'mall') {
      return makeResult({
        retailClass: 'mall', shopSubtype: 'mall', kind: 'mall', category: 'commercial-public',
        basis: 'osm-shop-tag', confidence: 0.99, explicitShopTag: true, spatialScale,
        reasonCodes: ['explicit-shop-mall'],
      });
    }
    if (shop === 'department_store') {
      return makeResult({
        retailClass: 'department_store', shopSubtype: 'department_store', kind: 'department_store', category: 'commercial-public',
        basis: 'osm-shop-tag', confidence: 0.99, explicitShopTag: true, spatialScale,
        reasonCodes: ['explicit-shop-department-store'],
      });
    }
    if (shop === 'convenience') {
      return makeResult({
        retailClass: 'convenience', shopSubtype: 'convenience', kind: 'convenience', category: 'convenience',
        basis: 'osm-shop-tag', confidence: 0.98, explicitShopTag: true, spatialScale,
        reasonCodes: ['explicit-shop-convenience'],
      });
    }
    if (shop === 'supermarket') {
      return makeResult({
        retailClass: 'supermarket', shopSubtype: 'supermarket', kind: 'supermarket', category: 'supermarket',
        basis: 'osm-shop-tag', confidence: 0.98, explicitShopTag: true, spatialScale,
        reasonCodes: ['explicit-shop-supermarket'],
      });
    }

    // Any other explicit OSM `shop` keeps its atomic OSM value in `shopSubtype`
    // and is grouped under the neutral `retail` class (never forced to convenience).
    return makeResult({
      retailClass: 'retail', shopSubtype: shop, kind: 'retail', category: 'retail',
      basis: 'osm-shop-tag', confidence: 0.95, explicitShopTag: true, spatialScale,
      reasonCodes: [`explicit-shop-subtype:${shop}`],
    });
  }

  // 2. Non-retail civic / residential signals without an explicit shop tag.
  if ((amenity && NON_RETAIL_AMENITIES.has(amenity)) || (bTag && NON_RETAIL_BUILDING_TAGS.has(bTag))) {
    return makeResult({
      retailClass: 'non-retail', kind: 'non-retail', category: 'non-retail',
      archetypeId: null, basis: 'osm-non-retail-tag', confidence: 0.85, spatialScale,
      isRetail: false, reasonCodes: [`non-retail-tag:${amenity ?? bTag}`],
    });
  }

  // 3. OSM `building` commercial type tags (no explicit shop tag present).
  if (bTag === 'mall' || bTag === 'department_store') {
    return makeResult({
      retailClass: bTag === 'mall' ? 'mall' : 'department_store',
      shopSubtype: null,
      kind: bTag === 'mall' ? 'mall' : 'department_store',
      category: 'commercial-public',
      basis: 'osm-building-tag', confidence: 0.86, spatialScale,
      reasonCodes: [`building-tag:${bTag}`],
    });
  }

  // 4. OSM amenity food/drink retail tags are not convenience marts by default.
  if (amenity === 'marketplace') {
    return makeResult({
      retailClass: 'retail', shopSubtype: null, kind: 'retail', category: 'retail',
      basis: 'osm-amenity-tag', confidence: 0.84, spatialScale,
      reasonCodes: ['amenity-marketplace'],
    });
  }
  if (amenity === 'pharmacy') {
    return makeResult({
      retailClass: 'retail', shopSubtype: 'chemist', kind: 'retail', category: 'retail',
      basis: 'osm-amenity-tag', confidence: 0.8, spatialScale,
      reasonCodes: ['amenity-pharmacy'],
    });
  }

  // 5. Generic category words in name (lower confidence than any explicit OSM tag).
  //    Generic 百货 / 商场 names map to public commercial formats, NEVER convenience.
  if (MALL_NAME_RE.test(text)) {
    return makeResult({
      retailClass: 'mall', shopSubtype: null, kind: 'mall', category: 'commercial-public',
      basis: 'name-semantic', confidence: 0.62, spatialScale,
      reasonCodes: ['generic-name-mall'],
    });
  }
  if (DEPARTMENT_STORE_NAME_RE.test(text)) {
    return makeResult({
      retailClass: 'department_store', shopSubtype: null, kind: 'department_store', category: 'commercial-public',
      basis: 'name-semantic', confidence: 0.6, spatialScale,
      reasonCodes: ['generic-name-department-store'],
    });
  }
  if (CONVENIENCE_NAME_RE.test(text)) {
    return makeResult({
      retailClass: 'convenience', shopSubtype: null, kind: 'convenience', category: 'convenience',
      basis: 'name-semantic', confidence: 0.55, spatialScale,
      reasonCodes: ['generic-name-convenience'],
    });
  }
  if (SUPERMARKET_NAME_RE.test(text)) {
    return makeResult({
      retailClass: 'supermarket', shopSubtype: null, kind: 'supermarket', category: 'supermarket',
      basis: 'name-semantic', confidence: 0.55, spatialScale,
      reasonCodes: ['generic-name-supermarket'],
    });
  }

  if (bTag && COMMERCIAL_BUILDING_TAGS.has(bTag)) {
    return makeResult({
      retailClass: 'retail', shopSubtype: null, kind: 'retail', category: 'commercial',
      basis: 'osm-building-tag', confidence: 0.55, spatialScale,
      reasonCodes: [`generic-building-commercial:${bTag}`],
    });
  }

  return makeResult({
    retailClass: 'non-retail', shopSubtype: null, kind: 'non-retail', category: 'unknown',
    archetypeId: null, basis: 'no-retail-signal', confidence: 0.1, spatialScale,
    isRetail: false, reasonCodes: ['no-explicit-retail-signal'],
  });
}

/** Convenience helper returning only `retailClass`. */
export function classifyRetailKind(input = {}) {
  return classifyRetail(input).retailClass;
}

/** Convenience helper returning recommended interior archetype id (or null). */
export function resolveRetailArchetypeId(input = {}) {
  return classifyRetail(input).archetypeId;
}
