// Wave 11B WP-R6: Real OSM POI-aligned storefront signs and residential gate plaques.
// Strict provenance contract: every emitted sign maps 1:1 to a real named OSM POI with
// finite world coordinates. Unnamed or unlocated records are skipped; no shop names or
// coordinates are ever fabricated. Zero dynamic point lights; zero animation loops.

function deepFreeze(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val !== null && typeof val === 'object' && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

export const STOREFRONT_PROVENANCE = 'osm-poi-aligned';

export const STOREFRONT_STYLE_PALETTES = deepFreeze({
  tea_coffee: {
    id: 'tea_coffee',
    label: '茶饮/咖啡国风牌匾',
    signForm: 'guofeng-plaque',
    backgroundHex: '#1f3a2e',
    secondaryBackgroundHex: '#efe2c6',
    textHex: '#f2e5c9',
    accentHex: '#b43b2c',
    emissiveHex: '#d9be8c',
    emissiveBase: 0.44,
    fontFamily: '"Noto Serif SC", "Songti SC", "STSong", serif',
    fontWeight: 700,
    letterSpacingEm: 0.14,
    minWidthM: 2.6,
    maxWidthM: 6.4,
    charWidthM: 0.56,
    signHeightM: 1.05,
    mountHeightM: 3.35,
    priority: 72,
  },
  dining_snack: {
    id: 'dining_snack',
    label: '粉馆/湘菜/小吃烟火招牌',
    signForm: 'street-fascia',
    backgroundHex: '#9e2a1f',
    secondaryBackgroundHex: '#d8a648',
    textHex: '#f5dfaa',
    secondaryTextHex: '#1e1712',
    accentHex: '#d9a441',
    emissiveHex: '#e29a58',
    emissiveBase: 0.52,
    fontFamily: '"Noto Serif SC", "Kaiti SC", "STKaiti", serif',
    fontWeight: 700,
    letterSpacingEm: 0.1,
    minWidthM: 2.8,
    maxWidthM: 7.2,
    charWidthM: 0.6,
    signHeightM: 1.15,
    mountHeightM: 3.3,
    priority: 70,
  },
  convenience_mart: {
    id: 'convenience_mart',
    label: '便利店/超市清爽灯箱',
    signForm: 'clean-lightbox',
    backgroundHex: '#1d5b96',
    secondaryBackgroundHex: '#d96f26',
    textHex: '#f2f6fa',
    accentHex: '#e07a2f',
    emissiveHex: '#b8d4ee',
    emissiveBase: 0.5,
    fontFamily: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
    fontWeight: 700,
    letterSpacingEm: 0.06,
    minWidthM: 3.0,
    maxWidthM: 8.0,
    charWidthM: 0.58,
    signHeightM: 1.1,
    mountHeightM: 3.4,
    priority: 66,
  },
  pharmacy_medical: {
    id: 'pharmacy_medical',
    label: '药房/医疗规范灯箱',
    signForm: 'standard-lightbox',
    backgroundHex: '#166b5e',
    textHex: '#effaf6',
    accentHex: '#cdeae2',
    emissiveHex: '#9ad6c8',
    emissiveBase: 0.48,
    fontFamily: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
    fontWeight: 700,
    letterSpacingEm: 0.08,
    minWidthM: 2.8,
    maxWidthM: 7.4,
    charWidthM: 0.58,
    signHeightM: 1.05,
    mountHeightM: 3.35,
    priority: 68,
  },
  bank_finance: {
    id: 'bank_finance',
    label: '银行/金融稳重招牌',
    signForm: 'corporate-fascia',
    backgroundHex: '#152c4e',
    textHex: '#dcc07a',
    accentHex: '#b8964c',
    emissiveHex: '#c8b27c',
    emissiveBase: 0.42,
    fontFamily: '"Noto Sans SC", "Source Han Sans SC", sans-serif',
    fontWeight: 700,
    letterSpacingEm: 0.1,
    minWidthM: 3.4,
    maxWidthM: 8.8,
    charWidthM: 0.62,
    signHeightM: 1.2,
    mountHeightM: 3.7,
    priority: 74,
  },
  mall_plaza: {
    id: 'mall_plaza',
    label: '商场/综合体主招牌',
    signForm: 'landmark-facade',
    backgroundHex: '#26211c',
    textHex: '#f1e3c6',
    accentHex: '#b89452',
    emissiveHex: '#dfcba2',
    emissiveBase: 0.56,
    fontFamily: '"Noto Sans SC", "PingFang SC", sans-serif',
    fontWeight: 700,
    letterSpacingEm: 0.14,
    minWidthM: 5.2,
    maxWidthM: 14.0,
    charWidthM: 0.88,
    signHeightM: 2.1,
    mountHeightM: 6.4,
    priority: 90,
  },
  residential_gate: {
    id: 'residential_gate',
    label: '住宅小区大门石碑铭牌',
    signForm: 'granite-stele',
    backgroundHex: '#30343a',
    textHex: '#d7b462',
    accentHex: '#b38e42',
    emissiveHex: '#c9aa63',
    emissiveBase: 0.34,
    fontFamily: '"KaiTi", "STKaiti", "Kaiti SC", "Noto Serif SC", serif',
    fontWeight: 600,
    letterSpacingEm: 0.16,
    minWidthM: 3.2,
    maxWidthM: 7.6,
    charWidthM: 0.64,
    signHeightM: 1.35,
    mountHeightM: 1.85,
    priority: 78,
  },
  civic_institution: {
    id: 'civic_institution',
    label: '学校/医院/公共文化牌匾',
    signForm: 'civic-plaque',
    backgroundHex: '#1f3147',
    secondaryBackgroundHex: '#434950',
    textHex: '#ece6da',
    accentHex: '#93a6ba',
    emissiveHex: '#c6d1dc',
    emissiveBase: 0.36,
    fontFamily: '"Noto Serif SC", "Songti SC", "STSong", serif',
    fontWeight: 700,
    letterSpacingEm: 0.12,
    minWidthM: 3.6,
    maxWidthM: 10.2,
    charWidthM: 0.68,
    signHeightM: 1.45,
    mountHeightM: 3.9,
    priority: 84,
  },
});

const WEATHER_ATTENUATION = Object.freeze({
  clear: 1.0,
  sunny: 1.0,
  overcast: 0.94,
  cloudy: 0.94,
  mist: 0.78,
  fog: 0.76,
  haze: 0.8,
  rain: 0.72,
  drizzle: 0.75,
  storm: 0.68,
  snow: 0.74,
});

const RE_TEA_COFFEE = /茶颜|茶饮|奶茶|咖啡|茶馆|茶楼|茶社|饮品|古茗|霸王茶姬|喜茶|奈雪|瑞幸|星巴克|蜜雪|沪上阿姨|书亦|茶百道|柠季|\bcafe\b|\bcoffee\b|\btea\b/i;
const RE_DINING_SNACK = /粉馆|米粉|面馆|湘菜|小吃|臭豆腐|糖油粑粑|烧烤|龙虾|夜市|餐饮|饭店|酒楼|大排档|烤肉|火锅|饺子|包子|卤味|炸鸡|汉堡|食府|私房菜|菜馆|粥铺|早点|餐厅|美食|茶餐厅|小炒/i;
const RE_CONVENIENCE_MART = /便利店|超市|生鲜|小卖部|罗森|全家|7-?11|美宜佳|芙蓉兴盛|今天便利|汇米巴|步步高超市|沃尔玛|麦德龙|盒马|山姆|零食很忙|赵一鸣|好特卖|\bmart\b|\bsupermarket\b/i;
const RE_PHARMACY_MEDICAL = /大药房|药房|药店|医药|益丰|老百姓|千金|养天和|诊所|口腔|体检|中医馆|卫生室|社康|药业|\bpharmacy\b|\bclinic\b/i;
const RE_BANK_FINANCE = /银行|农商行|信用社|证券|保险|金融|期货|信托|典当|财险|人寿|支行|分行|营业部|\bbank\b/i;
const RE_CIVIC_STRONG = /医院|湘雅|人民医院|中医院|学校|大学|中学|小学|学院|书院|博物馆|美术馆|图书馆|纪念馆|规划展示馆|规划馆|文化艺术中心|文化馆|体育馆|体育中心|大剧院|音乐厅|历史|景区|公园|寺|宫|阁|亭|故居|遗址|古城墙|烈士|校园/i;
const RE_MALL_PLAZA = /商场|购物中心|商业中心|综合体|百货大楼|万达|国金|\bIFS\b|悦方|荟聚|凯德|大悦城|吾悦|海信广场|友阿|王府井|平和堂|奥特莱斯|步行街|商业街|广场|\bmall\b|\bplaza\b/i;
const RE_RESIDENTIAL_GATE = /小区|社区|家园|佳园|花园|公馆|华府|雅苑|名城|新村|公寓|锦苑|御景|府邸|兰庭|世家|壹号|天城|星城|丽景|畔山|豪庭|名筑|华城|里$|苑$/i;

const TAG_TEA_AMENITY = new Set(['cafe', 'tea', 'bubble_tea']);
const TAG_TEA_SHOP = new Set(['tea', 'coffee', 'beverages']);
const TAG_DINING_AMENITY = new Set(['restaurant', 'fast_food', 'food_court', 'ice_cream', 'pub', 'bar']);
const TAG_DINING_SHOP = new Set(['bakery', 'pastry', 'confectionery', 'deli', 'seafood', 'butcher']);
const TAG_MART_SHOP = new Set(['convenience', 'supermarket', 'kiosk', 'general', 'variety_store', 'department_store', 'greengrocer']);
const TAG_PHARMACY_AMENITY = new Set(['pharmacy', 'clinic', 'dentist', 'doctors']);
const TAG_BANK_AMENITY = new Set(['bank', 'atm', 'bureau_de_change']);
const TAG_BANK_OFFICE = new Set(['financial', 'insurance', 'accountant']);
const TAG_CIVIC_AMENITY = new Set([
  'school', 'university', 'college', 'kindergarten', 'hospital', 'library',
  'theatre', 'arts_centre', 'community_centre', 'townhall', 'courthouse', 'place_of_worship',
]);
const TAG_CIVIC_TOURISM = new Set(['museum', 'gallery', 'attraction', 'theme_park', 'zoo']);
const TAG_CIVIC_LEISURE = new Set(['park', 'garden', 'nature_reserve', 'stadium', 'water_park']);
const TAG_RESIDENTIAL_BUILDING = new Set(['residential', 'apartments', 'dormitory']);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function extractMergedTags(poi) {
  const merged = {};
  const osmTags = poi?.position?.osmTags;
  if (osmTags && typeof osmTags === 'object') {
    for (const [k, v] of Object.entries(osmTags)) {
      if (v != null) merged[k] = String(v).trim().toLowerCase();
    }
  }
  const directTags = poi?.tags;
  if (directTags && typeof directTags === 'object') {
    for (const [k, v] of Object.entries(directTags)) {
      if (v != null) merged[k] = String(v).trim().toLowerCase();
    }
  }
  return merged;
}

/**
 * Classifies a real POI into one of the deeply frozen storefront/plaque style palettes
 * based on its real name, category, and OSM tags. Never mutates or alters the POI name.
 */
export function classifyStorefrontPalette(poi) {
  if (!poi || typeof poi !== 'object') {
    return STOREFRONT_STYLE_PALETTES.civic_institution;
  }

  const name = typeof poi.name === 'string' ? poi.name.trim() : '';
  const category = typeof poi.category === 'string' ? poi.category.trim() : '';
  const tags = extractMergedTags(poi);
  const text = `${name} ${category}`.trim();

  const amenity = tags.amenity || '';
  const shop = tags.shop || '';
  const cuisine = tags.cuisine || '';
  const office = tags.office || '';
  const building = tags.building || '';
  const landuse = tags.landuse || '';
  const leisure = tags.leisure || '';
  const tourism = tags.tourism || '';
  const historic = tags.historic || '';
  const healthcare = tags.healthcare || '';

  // 1. Tea & coffee
  if (
    TAG_TEA_AMENITY.has(amenity) ||
    TAG_TEA_SHOP.has(shop) ||
    /tea|coffee|milk_tea|bubble_tea/.test(cuisine) ||
    RE_TEA_COFFEE.test(text)
  ) {
    return STOREFRONT_STYLE_PALETTES.tea_coffee;
  }

  // 2. Pharmacy & street clinics (hospitals are classified as civic_institution below)
  if (
    TAG_PHARMACY_AMENITY.has(amenity) ||
    (healthcare && healthcare !== 'hospital') ||
    shop === 'chemist' ||
    RE_PHARMACY_MEDICAL.test(text)
  ) {
    return STOREFRONT_STYLE_PALETTES.pharmacy_medical;
  }

  // 3. Bank & finance
  if (
    TAG_BANK_AMENITY.has(amenity) ||
    TAG_BANK_OFFICE.has(office) ||
    RE_BANK_FINANCE.test(text)
  ) {
    return STOREFRONT_STYLE_PALETTES.bank_finance;
  }

  // 4. Convenience stores & supermarkets
  if (TAG_MART_SHOP.has(shop) || RE_CONVENIENCE_MART.test(text)) {
    return STOREFRONT_STYLE_PALETTES.convenience_mart;
  }

  // 5. Dining, rice noodles, Hunan cuisine & street snacks
  if (
    TAG_DINING_AMENITY.has(amenity) ||
    TAG_DINING_SHOP.has(shop) ||
    Boolean(cuisine) ||
    RE_DINING_SNACK.test(text)
  ) {
    return STOREFRONT_STYLE_PALETTES.dining_snack;
  }

  // 6. Explicit civic/public/cultural/park/historic institutions
  if (
    TAG_CIVIC_AMENITY.has(amenity) ||
    TAG_CIVIC_TOURISM.has(tourism) ||
    TAG_CIVIC_LEISURE.has(leisure) ||
    Boolean(historic) ||
    healthcare === 'hospital' ||
    RE_CIVIC_STRONG.test(text)
  ) {
    // Allow major commercial plazas like 五一广场 / 步行街 to take mall_plaza if not a park/museum/historic site
    if (
      !TAG_CIVIC_AMENITY.has(amenity) &&
      !TAG_CIVIC_TOURISM.has(tourism) &&
      !TAG_CIVIC_LEISURE.has(leisure) &&
      !historic &&
      RE_MALL_PLAZA.test(text) &&
      !/文化|艺术|历史|烈士|博物馆|纪念|公园|景区|学校|医院/.test(text)
    ) {
      return STOREFRONT_STYLE_PALETTES.mall_plaza;
    }
    return STOREFRONT_STYLE_PALETTES.civic_institution;
  }

  // 7. Malls, commercial complexes & pedestrian plazas
  if (
    shop === 'mall' ||
    shop === 'wholesale' ||
    landuse === 'retail' ||
    RE_MALL_PLAZA.test(text)
  ) {
    return STOREFRONT_STYLE_PALETTES.mall_plaza;
  }

  // 8. Residential compound gates & granite steles
  if (
    landuse === 'residential' ||
    TAG_RESIDENTIAL_BUILDING.has(building) ||
    RE_RESIDENTIAL_GATE.test(text)
  ) {
    return STOREFRONT_STYLE_PALETTES.residential_gate;
  }

  // Dignified default for remaining named real OSM places
  return STOREFRONT_STYLE_PALETTES.civic_institution;
}

/**
 * Computes low-overexposure emissive intensity linked to time of day and weather.
 * - Noon / bright day (08:00..16:30): strictly 0.
 * - Blue hour (19.05h) and night: soft glow scaled by palette emissiveBase.
 * - Rain / fog / mist: attenuated to prevent bloom washout and overexposure.
 */
export function computeStorefrontEmissiveIntensity({
  hour = 19,
  weather = 'clear',
  palette = STOREFRONT_STYLE_PALETTES.civic_institution,
} = {}) {
  const safeHour = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 19;
  const base = Number.isFinite(palette?.emissiveBase) ? palette.emissiveBase : 0.42;

  let timeFactor = 0;
  if (safeHour >= 8.0 && safeHour <= 16.5) {
    timeFactor = 0;
  } else if (safeHour > 16.5 && safeHour < 19.5) {
    timeFactor = smoothstep(16.5, 19.5, safeHour);
  } else if (safeHour > 5.5 && safeHour < 8.0) {
    timeFactor = 1 - smoothstep(5.5, 8.0, safeHour);
  } else if (safeHour >= 0.5 && safeHour <= 4.5) {
    timeFactor = 0.82;
  } else {
    timeFactor = 1.0;
  }

  const weatherKey = typeof weather === 'string' ? weather.trim().toLowerCase() : 'clear';
  const weatherFactor = WEATHER_ATTENUATION[weatherKey] ?? 1.0;

  const raw = clamp(base * timeFactor * weatherFactor, 0, 0.85);
  return Number(raw.toFixed(4));
}

function normalizeChunkBounds(chunkBounds) {
  if (!chunkBounds || typeof chunkBounds !== 'object') return null;

  let minX;
  let maxX;
  let minZ;
  let maxZ;

  if (
    Number.isFinite(chunkBounds.minX) &&
    Number.isFinite(chunkBounds.maxX) &&
    Number.isFinite(chunkBounds.minZ) &&
    Number.isFinite(chunkBounds.maxZ)
  ) {
    minX = chunkBounds.minX;
    maxX = chunkBounds.maxX;
    minZ = chunkBounds.minZ;
    maxZ = chunkBounds.maxZ;
  } else if (
    Number.isFinite(chunkBounds.x0) &&
    Number.isFinite(chunkBounds.x1) &&
    Number.isFinite(chunkBounds.z0) &&
    Number.isFinite(chunkBounds.z1)
  ) {
    minX = chunkBounds.x0;
    maxX = chunkBounds.x1;
    minZ = chunkBounds.z0;
    maxZ = chunkBounds.z1;
  } else if (chunkBounds.min && chunkBounds.max) {
    minX = chunkBounds.min.x;
    maxX = chunkBounds.max.x;
    minZ = Number.isFinite(chunkBounds.min.z) ? chunkBounds.min.z : chunkBounds.min.y;
    maxZ = Number.isFinite(chunkBounds.max.z) ? chunkBounds.max.z : chunkBounds.max.y;
  } else {
    return null;
  }

  if (![minX, maxX, minZ, maxZ].every(Number.isFinite)) return null;
  return {
    minX: Math.min(minX, maxX),
    maxX: Math.max(minX, maxX),
    minZ: Math.min(minZ, maxZ),
    maxZ: Math.max(minZ, maxZ),
  };
}

function extractWorldCoords(poi) {
  if (!poi || typeof poi !== 'object') return null;

  if (poi.world && typeof poi.world === 'object') {
    const { x, z, y } = poi.world;
    if (Number.isFinite(x) && Number.isFinite(z)) {
      return { x, y: Number.isFinite(y) ? y : 0, z };
    }
  }
  if (Number.isFinite(poi.x) && Number.isFinite(poi.z)) {
    return { x: poi.x, y: Number.isFinite(poi.y) ? poi.y : 0, z: poi.z };
  }
  return null;
}

const VALID_OSM_TYPES = new Set(['node', 'way', 'relation']);
const POSITIVE_OSM_ID_RE = /^[1-9]\d*$/;
const OSM_ENTITY_KEY_RE = /^(?:node|way|relation)\/[1-9]\d*$/;

function isValidOsmType(value) {
  return typeof value === 'string' && VALID_OSM_TYPES.has(value);
}

function isValidOsmId(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0;
  }
  if (typeof value === 'string') {
    return POSITIVE_OSM_ID_RE.test(value);
  }
  return false;
}

/**
 * Verifies that a POI record carries real OSM provenance and is neither estimated
 * nor fabricated. Rejects any record lacking explicit OSM source evidence.
 */
export function hasVerifiedOsmSource(poi) {
  if (!poi || typeof poi !== 'object') return false;
  if (poi.estimated === true || poi.fabricated === true) return false;
  if (poi.position && (poi.position.estimated === true || poi.position.fabricated === true)) {
    return false;
  }

  const pos = poi.position && typeof poi.position === 'object' ? poi.position : null;
  if ('osmType' in poi && poi.osmType != null && !isValidOsmType(poi.osmType)) return false;
  if ('osmId' in poi && poi.osmId != null && !isValidOsmId(poi.osmId)) return false;
  if (pos && 'osmType' in pos && pos.osmType != null && !isValidOsmType(pos.osmType)) return false;
  if (pos && 'osmId' in pos && pos.osmId != null && !isValidOsmId(pos.osmId)) return false;

  if (pos) {
    if (isValidOsmType(pos.osmType) && isValidOsmId(pos.osmId)) return true;
    if (pos.osmTags && typeof pos.osmTags === 'object' && Object.keys(pos.osmTags).length > 0) {
      return true;
    }
  }

  if (isValidOsmType(poi.osmType) && isValidOsmId(poi.osmId)) return true;
  if (poi.source === 'osm' || poi.provenance === 'osm-poi') return true;
  if (OSM_ENTITY_KEY_RE.test(String(poi.id ?? '').trim())) return true;
  if (OSM_ENTITY_KEY_RE.test(String(poi.assetSource?.key ?? '').trim())) return true;

  return false;
}

function extractPoiId(poi) {
  if (typeof poi.id === 'string' && poi.id.trim().length > 0) return poi.id.trim();
  if (typeof poi.poiId === 'string' && poi.poiId.trim().length > 0) return poi.poiId.trim();
  if (poi.position && poi.position.osmId != null) {
    const prefix = poi.position.osmType ? String(poi.position.osmType).trim() : 'osm';
    return `${prefix}-${poi.position.osmId}`;
  }
  if (poi.osmId != null) return `osm-${poi.osmId}`;
  return null;
}

function measureVisualCharUnits(text) {
  let units = 0;
  for (const ch of text) {
    units += ch.charCodeAt(0) > 0x7f ? 1.0 : 0.58;
  }
  return units;
}

function computeSignWidthM(displayName, palette) {
  const units = measureVisualCharUnits(displayName);
  const raw = units * palette.charWidthM + 0.9;
  return Number(clamp(raw, palette.minWidthM, palette.maxWidthM).toFixed(2));
}

function computePoiRankScore(poi, palette, worldX, worldZ, anchorX, anchorZ) {
  let score = palette.priority;

  if (typeof poi.grade === 'string') {
    if (poi.grade.includes('5A')) score += 20;
    else if (poi.grade.includes('4A')) score += 14;
    else if (poi.grade.includes('3A')) score += 8;
  }
  if (poi.productionScope?.status === 'included-urban') score += 6;

  const osmTags = poi.position?.osmTags || poi.tags;
  if (osmTags && typeof osmTags === 'object') {
    if (osmTags.wikidata || osmTags.wikipedia) score += 6;
    if (osmTags.brand) score += 4;
  }

  const distM = Math.hypot(worldX - anchorX, worldZ - anchorZ);
  // Gentle distance preference toward the anchor/chunk center (max -18 penalty at far range)
  const distPenalty = Math.min(18, distM / 800);
  return score - distPenalty;
}

/**
 * Filters real named OSM POIs (accepting either a POI array or the raw `pois.json` object
 * with `.records`), applies optional `chunkBounds`, deduplicates and enforces minimum
 * anti-overlap spacing, and outputs exact real-position storefront sign render recipes.
 */
export function buildAlignedStorefrontSigns(options) {
  const safe = options && typeof options === 'object' ? options : {};
  const {
    pois = [],
    chunkBounds = null,
    maxSigns = 48,
    hour = 19,
    weather = 'clear',
    minSpacingM = 10,
    anchorX = null,
    anchorZ = null,
  } = safe;
  const limit = Number.isFinite(maxSigns) ? Math.max(0, Math.floor(maxSigns)) : 48;
  if (limit === 0) return Object.freeze([]);

  const rawList = Array.isArray(pois)
    ? pois
    : (pois && Array.isArray(pois.records) ? pois.records : []);

  const bounds = normalizeChunkBounds(chunkBounds);
  const safeMinSpacingM = Number.isFinite(minSpacingM) ? Math.max(0, minSpacingM) : 10;

  const refX = Number.isFinite(anchorX)
    ? anchorX
    : (bounds ? (bounds.minX + bounds.maxX) * 0.5 : 0);
  const refZ = Number.isFinite(anchorZ)
    ? anchorZ
    : (bounds ? (bounds.minZ + bounds.maxZ) * 0.5 : 0);

  const seenIds = new Set();
  const candidates = [];
  let skippedUnverifiedCount = 0;

  for (let i = 0; i < rawList.length; i++) {
    const poi = rawList[i];
    if (!poi || typeof poi !== 'object') continue;

    // Strict OSM provenance gate: reject estimated, fabricated, or unverified POIs.
    if (!hasVerifiedOsmSource(poi)) {
      skippedUnverifiedCount += 1;
      continue;
    }

    // Strict honesty rule: skip unnamed records immediately.
    if (typeof poi.name !== 'string') continue;
    const displayName = poi.name.trim();
    if (displayName.length === 0) continue;

    // Strict finite coordinate check: skip unlocated records.
    const coords = extractWorldCoords(poi);
    if (!coords) continue;

    if (
      bounds &&
      (coords.x < bounds.minX ||
        coords.x > bounds.maxX ||
        coords.z < bounds.minZ ||
        coords.z > bounds.maxZ)
    ) {
      continue;
    }

    const poiId = extractPoiId(poi) ?? `poi-coord-${coords.x.toFixed(2)}-${coords.z.toFixed(2)}`;
    if (seenIds.has(poiId)) continue;
    seenIds.add(poiId);

    const palette = classifyStorefrontPalette(poi);
    const signWidthM = computeSignWidthM(displayName, palette);
    const signHeightM = palette.signHeightM;
    const emissiveIntensity = computeStorefrontEmissiveIntensity({ hour, weather, palette });
    const rankScore = computePoiRankScore(poi, palette, coords.x, coords.z, refX, refZ);

    candidates.push({
      poiId,
      displayName,
      palette,
      paletteId: palette.id,
      category: typeof poi.category === 'string' ? poi.category.trim() : '',
      worldX: coords.x,
      worldY: coords.y,
      worldZ: coords.z,
      signWidthM,
      signHeightM,
      mountHeightM: palette.mountHeightM,
      emissiveIntensity,
      provenance: STOREFRONT_PROVENANCE,
      _rankScore: rankScore,
    });
  }

  // Deterministic ranking: highest priority/proximity first, tie-break by poiId.
  candidates.sort((a, b) => {
    if (b._rankScore !== a._rankScore) return b._rankScore - a._rankScore;
    return a.poiId.localeCompare(b.poiId);
  });

  const signs = [];
  for (let i = 0; i < candidates.length && signs.length < limit; i++) {
    const cand = candidates[i];
    let overlaps = false;
    for (let j = 0; j < signs.length; j++) {
      const placed = signs[j];
      const requiredSpacing = Math.max(
        safeMinSpacingM,
        (cand.signWidthM + placed.signWidthM) * 0.65,
      );
      const dist = Math.hypot(cand.worldX - placed.worldX, cand.worldZ - placed.worldZ);
      if (dist < requiredSpacing) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    signs.push(
      Object.freeze({
        poiId: cand.poiId,
        displayName: cand.displayName,
        palette: cand.palette,
        paletteId: cand.paletteId,
        category: cand.category,
        worldX: cand.worldX,
        worldY: cand.worldY,
        worldZ: cand.worldZ,
        signWidthM: cand.signWidthM,
        signHeightM: cand.signHeightM,
        mountHeightM: cand.mountHeightM,
        emissiveIntensity: cand.emissiveIntensity,
        provenance: cand.provenance,
      }),
    );
  }

  return Object.freeze(signs);
}
