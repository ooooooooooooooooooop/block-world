import { toWorld } from './geo.mjs';
import {
  classifyRetail,
  COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE,
} from './world/retail-classifier.mjs';

export const ARCHETYPE_IDS = Object.freeze({
  SHOP_MILKTEA_BAR: 'shop-milktea-bar',
  SHOP_NOODLE_HOUSE: 'shop-noodle-house',
  SHOP_CONVENIENCE_MART: 'shop-convenience-mart',
  SHOP_STREET_BARBER: 'shop-street-barber',
  OFFICE_TOWER_LOBBY: 'office-tower-lobby',
  COMMERCIAL_PUBLIC_ENTRY: COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE,
  OLD_WALKUP_2BR: 'changsha-old-walkup-2br',
  MODERN_HIGHRISE_3BR: 'changsha-modern-highrise-3br',
  RIVERVIEW_FLAT: 'changsha-riverview-flat',
});

export const BUILDING_KINDS = Object.freeze([
  'residential',
  'commercial',
  'mixed-use',
  'office',
  'civic',
  'historic',
]);

export const UPPER_FLOOR_USAGES = Object.freeze([
  'residential',
  'office',
  'commercial',
  'civic',
  'unknown',
]);

export const PROVENANCE_TYPES = Object.freeze([
  'osm-verified-poi',
  'osm-building-tag',
  'osm-tags-inferred',
]);

const DEFAULT_CELL_SIZE_M = 60;
const DEFAULT_MAX_DISTANCE_M = 35;
const MAX_GROUND_FLOOR_SHOPS = 8;
const BUILDING_MATCH_RADIUS_M = 15;

// Integer cell-key packing supports signed grid coords in [-1048576, 1048575]
// (~62,900 km at 60 m cells) within IEEE-754 safe integer range with zero string allocation.
const CELL_KEY_OFFSET = 0x100000;
const CELL_KEY_STRIDE = 0x200000;

const RESIDENTIAL_BUILDING_TAGS = new Set([
  'residential',
  'apartments',
  'house',
  'detached',
  'semidetached_house',
  'terrace',
  'dormitory',
  'bungalow',
  'static_caravan',
]);

const COMMERCIAL_BUILDING_TAGS = new Set([
  'commercial',
  'retail',
  'supermarket',
  'kiosk',
  'hotel',
  'mall',
  'shop',
]);

const OFFICE_BUILDING_TAGS = new Set([
  'office',
  'industrial',
  'warehouse',
]);

const CIVIC_BUILDING_TAGS = new Set([
  'school',
  'university',
  'college',
  'kindergarten',
  'hospital',
  'clinic',
  'civic',
  'public',
  'government',
  'museum',
  'library',
  'train_station',
  'transportation',
  'stadium',
  'sports_hall',
  'fire_station',
  'police',
  'church',
  'mosque',
]);

const HISTORIC_BUILDING_TAGS = new Set([
  'temple',
  'shrine',
  'pagoda',
  'castle',
  'ruins',
  'monument',
]);

const CIVIC_AMENITIES = new Set([
  'school',
  'university',
  'college',
  'kindergarten',
  'hospital',
  'clinic',
  'library',
  'museum',
  'theatre',
  'arts_centre',
  'community_centre',
  'townhall',
  'courthouse',
  'police',
  'fire_station',
  'post_office',
  'shelter',
  'toilets',
  'public_building',
]);

const COMMERCIAL_AMENITIES = new Set([
  'cafe',
  'restaurant',
  'fast_food',
  'food_court',
  'bar',
  'pub',
  'ice_cream',
  'pharmacy',
  'marketplace',
  'cinema',
  'nightclub',
  'bank',
  'biergarten',
]);

const NON_SHOP_CATEGORIES = new Set([
  '公园',
  'A级景区',
  '历史街区',
  '线性景观',
  '游览路线',
  '湖泊游览区',
  '主题游览区',
  '山岳景区',
  '洲岛景区',
  '雕塑地标',
  '乡村游览点',
  '考古遗址',
  '街区游览点',
]);

const HISTORIC_CATEGORIES = new Set([
  '历史建筑',
  '历史文化',
  '故居',
  '历史遗迹',
  '寺庙',
  '纪念地',
  '考古遗址',
]);

const CIVIC_CATEGORIES = new Set([
  '博物馆',
  '美术馆',
  '文化建筑',
  '校园公共游览点',
  '学校',
  '医院',
  '政务',
]);

const GENERIC_RESIDENTIAL_TAG_VALUES = new Set([
  'yes',
  'no',
  'urban',
  'rural',
  'apartments',
  'halting_site',
  'single_family',
  'multi_family',
  'gated',
]);

const COMMUNITY_SUFFIX_RE = /(?:花园|家园|小区|公寓|大厦|新村|公馆|华府|名城|雅苑|山庄|佳苑|美郡|宿舍|豪庭|世家|首府|国际城|广场|锦绣|上城|新城|御景|天城|苑|城|府|邸|轩|庭|里|湾|郡)$/;
const RESIDENTIAL_COMMUNITY_RE = /(?:花园|家园|小区|公寓|新村|华府|雅苑|山庄|佳苑|美郡|宿舍|豪庭|世家|首府|苑|邸|轩|庭|里)$/;
const RIVERVIEW_NAME_RE = /(?:江景|滨江|湘江|江畔|江岸|江湾|河畔|水岸|橘子洲|沿江|临江|江边)/;
const HISTORIC_NAME_RE = /(?:旧址|故居|纪念馆|烈士|古寺|古塔|文庙|书院|天符宫|江阁|城楼|牌坊|祠堂|遗址|公馆旧址)/;
const CIVIC_NAME_RE = /(?:中学|小学|大学|学院|幼儿园|教学楼|实验楼|科学馆|图书馆|博物馆|美术馆|体育馆|医院|卫生院|派出所|法院|检察院|人民政府|政务|街道办|社区服务中心)/;
const OFFICE_NAME_RE = /(?:写字楼|办公楼|银行|证券|保险|研发中心|总部|科技大厦|金融中心|商务大厦|国际大厦|中心大厦|大厦)$/;

const MILKTEA_NAME_RE = /(?:茶颜|奶茶|茶饮|果茶|咖啡|星巴克|瑞幸|蜜雪|霸王茶姬|喜茶|古茗|茶百道|沪上阿姨|书亦|柠季|甜品|清吧|酒吧|饮品|茶室|茶馆|茶社|tea|coffee|cafe|bar|pub)/i;
const NOODLE_NAME_RE = /(?:粉馆|粉店|米粉|面馆|面条|螺蛳粉|臭豆腐|糖油粑粑|小吃|湘菜|川菜|餐馆|餐厅|饭店|饭庄|酒楼|烧烤|火锅|龙虾|烤肉|卤味|包子|饺子|粥|食堂|快餐|汉堡|披萨|炸鸡|烘焙|面包|蛋糕|菜馆|noodle|restaurant|bakery|food)/i;
const BARBER_NAME_RE = /(?:理发|美发|造型|发艺|剪发|洗剪吹|美容|美甲|美睫|养生|足浴|洗衣|干洗|裁缝|改衣|维修|配钥匙|开锁|barber|hair|salon|beauty|laundry)/i;
const SHOP_NAME_RE = /(?:店|馆|超市|便利|芙蓉兴盛|罗森|美宜佳|药房|药店|大药房|水果|生鲜|百货|商场|购物|烟酒|副食|茶|咖啡|粉|面|餐|饭|烧烤|火锅|小吃|理发|造型|美发|清吧|酒吧|酒店|宾馆|画廊|驿站|银行|mart|shop|store|market)/i;

const KIND_LABELS_ZH = Object.freeze({
  residential: '住宅',
  commercial: '商业',
  'mixed-use': '商住混合',
  office: '办公',
  civic: '公共建筑',
  historic: '历史建筑',
});

const KIND_LABELS_EN = Object.freeze({
  residential: 'Residential',
  commercial: 'Commercial',
  'mixed-use': 'Mixed-use',
  office: 'Office',
  civic: 'Civic',
  historic: 'Historic',
});

const UPPER_LABELS_ZH = Object.freeze({
  residential: '住宅',
  office: '办公',
  commercial: '商业',
  civic: '公共空间',
  unknown: '未知',
});

const UPPER_LABELS_EN = Object.freeze({
  residential: 'Residential',
  office: 'Office',
  commercial: 'Commercial',
  civic: 'Civic',
  unknown: 'Unknown',
});

// Scratch buffer reused inside synchronous resolveBuildingDirectory calls to minimize GC pressure.
const QUERY_SCRATCH = [];

function cleanString(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function cellKey(cx, cz) {
  return (cx + CELL_KEY_OFFSET) * CELL_KEY_STRIDE + (cz + CELL_KEY_OFFSET);
}

function unwrapPoiCollection(pois) {
  if (Array.isArray(pois)) return pois;
  if (pois && typeof pois === 'object') {
    if (Array.isArray(pois.records)) return pois.records;
    if (Array.isArray(pois.pois)) return pois.pois;
    if (Array.isArray(pois.items)) return pois.items;
    if (Array.isArray(pois.features)) return pois.features;
  }
  return [];
}

function extractPointCoords(obj) {
  if (!obj || typeof obj !== 'object') return null;

  const wx = finiteNumber(obj.world?.x);
  const wz = finiteNumber(obj.world?.z);
  if (wx !== null && wz !== null) return { x: wx, z: wz };

  const dx = finiteNumber(obj.x);
  const dz = finiteNumber(obj.z);
  if (dx !== null && dz !== null) return { x: dx, z: dz };

  const bx = finiteNumber(obj.baseDatum?.x);
  const bz = finiteNumber(obj.baseDatum?.z);
  if (bx !== null && bz !== null) return { x: bx, z: bz };

  const cx = finiteNumber(obj.center?.x);
  const cz = finiteNumber(obj.center?.z);
  if (cx !== null && cz !== null) return { x: cx, z: cz };

  const px = finiteNumber(obj.position?.x);
  const pz = finiteNumber(obj.position?.z);
  if (px !== null && pz !== null) return { x: px, z: pz };

  const lon = finiteNumber(obj.position?.lon ?? obj.position?.lng ?? obj.lon ?? obj.lng);
  const lat = finiteNumber(obj.position?.lat ?? obj.lat);
  if (lon !== null && lat !== null) {
    try {
      return toWorld(lon, lat);
    } catch {
      return null;
    }
  }

  return null;
}

function extractPolygonCentroid(polygon) {
  if (!Array.isArray(polygon) || polygon.length === 0) return null;
  let sumX = 0;
  let sumZ = 0;
  let count = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const pt = polygon[i];
    if (!pt) continue;
    const x = Array.isArray(pt) ? finiteNumber(pt[0]) : finiteNumber(pt.x);
    const z = Array.isArray(pt) ? finiteNumber(pt[1]) : finiteNumber(pt.z);
    if (x !== null && z !== null) {
      sumX += x;
      sumZ += z;
      count += 1;
    }
  }
  if (count === 0) return null;
  return { x: sumX / count, z: sumZ / count };
}

function extractBuildingCenter(building) {
  if (!building || typeof building !== 'object') return null;
  const direct = extractPointCoords(building);
  if (direct) return direct;
  const sourceCenter = extractPolygonCentroid(building.sourceFootprint?.polygon);
  if (sourceCenter) return sourceCenter;
  return extractPolygonCentroid(building.polygon);
}

function mergeTags(...sources) {
  const merged = {};
  for (let i = 0; i < sources.length; i += 1) {
    const src = sources[i];
    if (!src || typeof src !== 'object') continue;
    for (const [k, v] of Object.entries(src)) {
      if (v !== undefined && v !== null && v !== '') {
        merged[k] = typeof v === 'string' ? v.trim() : v;
      }
    }
  }
  return merged;
}

function classifyShopArchetype({ name, category, tags }) {
  const retail = classifyRetail({ name: name ?? '', tags });
  const shop = String(tags?.shop ?? '').toLowerCase();
  const amenity = String(tags?.amenity ?? '').toLowerCase();
  const office = String(tags?.office ?? '').toLowerCase();
  const cat = String(category ?? '').toLowerCase();
  const text = `${name ?? ''} ${cat}`;

  // Explicit OSM shop formats win over name keywords and nearby POI guesses:
  // mall / department_store always use the public commercial entry space,
  // never convenience-mart (and never hijacked by 茶/粉/百货 text alone).
  if (retail.retailClass === 'mall' || retail.retailClass === 'department_store') {
    return ARCHETYPE_IDS.COMMERCIAL_PUBLIC_ENTRY;
  }
  if (retail.explicitShopTag && (retail.retailClass === 'convenience' || retail.retailClass === 'supermarket')) {
    return ARCHETYPE_IDS.SHOP_CONVENIENCE_MART;
  }

  if (
    amenity === 'cafe'
    || amenity === 'bar'
    || amenity === 'pub'
    || amenity === 'ice_cream'
    || shop === 'tea'
    || shop === 'coffee'
    || shop === 'beverages'
    || shop === 'bubble_tea'
    || MILKTEA_NAME_RE.test(text)
  ) {
    return ARCHETYPE_IDS.SHOP_MILKTEA_BAR;
  }

  if (
    amenity === 'restaurant'
    || amenity === 'fast_food'
    || amenity === 'food_court'
    || shop === 'bakery'
    || shop === 'pastry'
    || shop === 'deli'
    || shop === 'butcher'
    || shop === 'seafood'
    || NOODLE_NAME_RE.test(text)
  ) {
    return ARCHETYPE_IDS.SHOP_NOODLE_HOUSE;
  }

  if (
    shop === 'hairdresser'
    || shop === 'beauty'
    || shop === 'laundry'
    || shop === 'dry_cleaning'
    || shop === 'tailor'
    || shop === 'massage'
    || BARBER_NAME_RE.test(text)
  ) {
    return ARCHETYPE_IDS.SHOP_STREET_BARBER;
  }

  if (
    office
    || amenity === 'bank'
    || CIVIC_AMENITIES.has(amenity)
    || CIVIC_CATEGORIES.has(category)
    || HISTORIC_CATEGORIES.has(category)
  ) {
    return ARCHETYPE_IDS.OFFICE_TOWER_LOBBY;
  }

  if (retail.retailClass === 'convenience' || retail.retailClass === 'supermarket') {
    return ARCHETYPE_IDS.SHOP_CONVENIENCE_MART;
  }

  // Generic non-convenience retail or commercial fallback: neutral public commercial
  // entry space, never a fabricated 16x14 convenience store.
  return ARCHETYPE_IDS.COMMERCIAL_PUBLIC_ENTRY;
}

function isCommunityName(name) {
  if (!name) return false;
  if (GENERIC_RESIDENTIAL_TAG_VALUES.has(name.toLowerCase())) return false;
  return COMMUNITY_SUFFIX_RE.test(name);
}

function isGroundFloorShopPoi(poi) {
  const tags = poi.tags;
  const shopTag = cleanString(String(tags.shop ?? ''));
  const amenityTag = String(tags.amenity ?? '').toLowerCase();
  const leisureTag = String(tags.leisure ?? '').toLowerCase();
  const highwayTag = String(tags.highway ?? '').toLowerCase();
  const landuseTag = String(tags.landuse ?? '').toLowerCase();
  const placeTag = String(tags.place ?? '').toLowerCase();
  const cat = poi.category ?? '';

  if (shopTag && shopTag.toLowerCase() !== 'no') return true;
  if (COMMERCIAL_AMENITIES.has(amenityTag)) return true;

  if (
    leisureTag === 'park'
    || leisureTag === 'garden'
    || leisureTag === 'water_park'
    || highwayTag
    || landuseTag === 'residential'
    || placeTag === 'neighbourhood'
    || placeTag === 'quarter'
    || placeTag === 'suburb'
  ) {
    return false;
  }

  if (NON_SHOP_CATEGORIES.has(cat) || HISTORIC_CATEGORIES.has(cat) || CIVIC_CATEGORIES.has(cat)) {
    return false;
  }

  if (
    cat === 'shop'
    || cat === 'retail'
    || cat === 'food'
    || cat === 'drink'
    || cat === 'cafe'
    || cat === 'restaurant'
    || cat === 'service'
    || cat === 'commercial'
    || cat.includes('餐饮')
    || cat.includes('美食')
    || cat.includes('茶饮')
    || cat.includes('奶茶')
    || cat.includes('咖啡')
    || cat.includes('购物')
    || cat.includes('零售')
    || cat.includes('便利')
    || cat.includes('超市')
    || cat.includes('生活服务')
    || cat.includes('理发')
    || cat.includes('美容')
    || cat.includes('药店')
    || cat.includes('底商')
    || cat.includes('门店')
  ) {
    return true;
  }

  if (!tags.tourism && !tags.historic && !tags.leisure && SHOP_NAME_RE.test(poi.name)) {
    return true;
  }

  return false;
}

function isCommunityPoi(poi) {
  const tags = poi.tags;
  const cat = String(poi.category ?? '');
  if (
    tags.landuse === 'residential'
    || tags.place === 'neighbourhood'
    || tags.place === 'quarter'
    || tags.building === 'apartments'
    || tags.building === 'residential'
    || cat.includes('小区')
    || cat.includes('住宅')
    || cat.includes('社区')
    || cat.includes('公寓')
  ) {
    return true;
  }
  return RESIDENTIAL_COMMUNITY_RE.test(poi.name) && !isGroundFloorShopPoi(poi);
}

function isBuildingIdentityPoi(poi) {
  const tags = poi.tags;
  const cat = String(poi.category ?? '');
  if (tags.highway || tags.leisure === 'park' || tags.leisure === 'garden') return false;
  if (cat === '公园' || cat === '历史街区' || cat === '线性景观' || cat === '游览路线') return false;
  if (
    tags.historic
    || tags.tourism === 'attraction'
    || tags.tourism === 'museum'
    || tags.tourism === 'hotel'
    || tags.building
    || HISTORIC_CATEGORIES.has(cat)
    || CIVIC_CATEGORIES.has(cat)
    || cat === '城市游览'
  ) {
    return true;
  }
  return false;
}

function normalizePoi(raw, fallbackIndex) {
  if (!raw || typeof raw !== 'object') return null;

  const coords = extractPointCoords(raw);
  if (!coords) return null;

  const tags = mergeTags(raw.position?.osmTags, raw.osmTags, raw.tags);
  const name = cleanString(
    raw.name
    ?? tags.name
    ?? tags['name:zh']
    ?? tags['name:zh-Hans']
    ?? tags.brand,
  );
  if (!name) return null;

  const rawId = raw.id ?? raw.osmId ?? raw.position?.osmId;
  const id = rawId !== undefined && rawId !== null && String(rawId).trim() !== ''
    ? String(rawId).trim()
    : `osm-poi:${coords.x.toFixed(1)},${coords.z.toFixed(1)}:${fallbackIndex}`;

  const category = cleanString(
    raw.category
    ?? raw.kind
    ?? raw.type
    ?? tags.shop
    ?? tags.amenity
    ?? tags.tourism
    ?? tags.historic
    ?? tags.office
    ?? tags.leisure
    ?? tags.building,
  ) ?? 'poi';

  const osmId = raw.position?.osmId !== undefined && raw.position?.osmId !== null
    ? String(raw.position.osmId)
    : (raw.osmId !== undefined && raw.osmId !== null ? String(raw.osmId) : null);

  const normalized = {
    id,
    osmId,
    name,
    normalizedName: name.toLowerCase(),
    category,
    x: coords.x,
    z: coords.z,
    tags: Object.freeze(tags),
    isShop: false,
    isCommunity: false,
    isBuildingIdentity: false,
    archetypeId: ARCHETYPE_IDS.COMMERCIAL_PUBLIC_ENTRY,
  };

  normalized.isShop = isGroundFloorShopPoi(normalized);
  normalized.isCommunity = isCommunityPoi(normalized);
  normalized.isBuildingIdentity = isBuildingIdentityPoi(normalized);
  normalized.archetypeId = classifyShopArchetype(normalized);

  return Object.freeze(normalized);
}

function parseLevels(building, tags) {
  const rawLevels = tags['building:levels']
    ?? building?.heightProvenance?.rawBuildingLevelsTag
    ?? building?.levels;
  const parsed = finiteNumber(rawLevels);
  if (parsed !== null && parsed > 0) return Math.round(parsed);

  const height = finiteNumber(building?.height ?? tags.height);
  if (height !== null && height > 0) {
    return Math.max(1, Math.round(height / 3.2));
  }
  return null;
}

function roundDistance(meters) {
  return Math.round(meters * 100) / 100;
}

function compareCandidates(a, b) {
  if (a.distanceMeters !== b.distanceMeters) return a.distanceMeters - b.distanceMeters;
  if (a.poi.name !== b.poi.name) return a.poi.name < b.poi.name ? -1 : 1;
  return a.poi.id < b.poi.id ? -1 : (a.poi.id > b.poi.id ? 1 : 0);
}

/**
 * Build a zero-dependency 2D spatial grid index over real OSM POIs for O(1) neighborhood lookup.
 */
export function createBuildingDirectoryIndex(pois = [], options = {}) {
  const safeOptions = options && typeof options === 'object' ? options : {};
  const { cellSizeM = DEFAULT_CELL_SIZE_M } = safeOptions;
  const rawCellSize = finiteNumber(cellSizeM);
  const resolvedCellSize = rawCellSize !== null && rawCellSize > 0 ? rawCellSize : DEFAULT_CELL_SIZE_M;
  const invCellSize = 1 / resolvedCellSize;

  const list = unwrapPoiCollection(pois);
  const cells = new Map();
  let count = 0;

  for (let i = 0; i < list.length; i += 1) {
    const normalized = normalizePoi(list[i], i);
    if (!normalized) continue;
    const cx = Math.floor(normalized.x * invCellSize);
    const cz = Math.floor(normalized.z * invCellSize);
    const key = cellKey(cx, cz);
    let bucket = cells.get(key);
    if (!bucket) {
      bucket = [];
      cells.set(key, bucket);
    }
    bucket.push(normalized);
    count += 1;
  }

  function queryRadius(x, z, radiusM = DEFAULT_MAX_DISTANCE_M, out = null) {
    const target = Array.isArray(out) ? out : [];
    target.length = 0;

    const qx = finiteNumber(x);
    const qz = finiteNumber(z);
    const rawRadius = finiteNumber(radiusM);
    const radius = rawRadius !== null && rawRadius >= 0 ? rawRadius : DEFAULT_MAX_DISTANCE_M;
    if (qx === null || qz === null || count === 0) return target;

    const radiusSq = radius * radius;
    const minCx = Math.floor((qx - radius) * invCellSize);
    const maxCx = Math.floor((qx + radius) * invCellSize);
    const minCz = Math.floor((qz - radius) * invCellSize);
    const maxCz = Math.floor((qz + radius) * invCellSize);

    for (let cx = minCx; cx <= maxCx; cx += 1) {
      for (let cz = minCz; cz <= maxCz; cz += 1) {
        const bucket = cells.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const poi = bucket[i];
          const dx = poi.x - qx;
          const dz = poi.z - qz;
          const distSq = dx * dx + dz * dz;
          if (distSq <= radiusSq) {
            target.push({
              poi,
              distanceMeters: Math.sqrt(distSq),
            });
          }
        }
      }
    }

    if (target.length > 1) {
      target.sort(compareCandidates);
    }
    return target;
  }

  return Object.freeze({
    isBuildingDirectoryIndex: true,
    cellSizeM: resolvedCellSize,
    count,
    cellCount: cells.size,
    queryRadius,
  });
}

function queryRawPoisLinear(pois, x, z, radius, out) {
  out.length = 0;
  const list = unwrapPoiCollection(pois);
  if (list.length === 0) return out;

  const radiusSq = radius * radius;
  for (let i = 0; i < list.length; i += 1) {
    const normalized = normalizePoi(list[i], i);
    if (!normalized) continue;
    const dx = normalized.x - x;
    const dz = normalized.z - z;
    const distSq = dx * dx + dz * dz;
    if (distSq <= radiusSq) {
      out.push({
        poi: normalized,
        distanceMeters: Math.sqrt(distSq),
      });
    }
  }

  if (out.length > 1) {
    out.sort(compareCandidates);
  }
  return out;
}

function buildSummaries({
  buildingName,
  communityName,
  buildingKind,
  groundFloorShops,
  upperFloorUsage,
  provenance,
}) {
  const title = buildingName ?? communityName;
  const kindZh = KIND_LABELS_ZH[buildingKind] ?? '建筑';
  const kindEn = KIND_LABELS_EN[buildingKind] ?? 'Building';
  const upperZh = UPPER_LABELS_ZH[upperFloorUsage] ?? '未知';
  const upperEn = UPPER_LABELS_EN[upperFloorUsage] ?? 'Unknown';

  if (groundFloorShops.length > 0) {
    const shopPreviewZh = groundFloorShops.length === 1
      ? groundFloorShops[0].name
      : `${groundFloorShops[0].name}、${groundFloorShops[1].name}等 ${groundFloorShops.length} 家真实门店`;
    const shopPreviewEn = groundFloorShops.length === 1
      ? groundFloorShops[0].name
      : `${groundFloorShops[0].name}, ${groundFloorShops[1].name} (${groundFloorShops.length} OSM shops)`;

    const prefixZh = title ? `${title} · ` : '';
    const prefixEn = title ? `${title} · ` : '';
    const upperSuffixZh = upperFloorUsage !== 'unknown' ? ` · 楼上：${upperZh}` : '';
    const upperSuffixEn = upperFloorUsage !== 'unknown' ? ` · Upper: ${upperEn}` : '';

    return {
      summaryZh: `${prefixZh}底层：${shopPreviewZh}${upperSuffixZh}`,
      summaryEn: `${prefixEn}Ground: ${shopPreviewEn}${upperSuffixEn}`,
    };
  }

  if (title) {
    return {
      summaryZh: `${title} · ${kindZh}`,
      summaryEn: `${title} · ${kindEn}`,
    };
  }

  if (provenance === 'osm-tags-inferred') {
    return {
      summaryZh: `未具名建筑 · ${kindZh}（OSM 标签推断）`,
      summaryEn: `Unnamed building · ${kindEn} (inferred from OSM tags)`,
    };
  }

  return {
    summaryZh: `未具名建筑 · ${kindZh}`,
    summaryEn: `Unnamed building · ${kindEn}`,
  };
}

function createFallbackDirectory() {
  return Object.freeze({
    buildingName: null,
    communityName: null,
    buildingKind: 'residential',
    groundFloorShops: Object.freeze([]),
    upperFloorUsage: 'unknown',
    recommendedArchetypeId: ARCHETYPE_IDS.OLD_WALKUP_2BR,
    retailClass: 'non-retail',
    retailShopSubtype: null,
    retailBasis: 'no-retail-signal',
    retailConfidence: 0,
    provenance: 'osm-tags-inferred',
    summaryZh: '未具名建筑 · 住宅（OSM 标签推断）',
    summaryEn: 'Unnamed building · Residential (inferred from OSM tags)',
  });
}

/**
 * Resolve real OSM building identity, community name, ground-floor shops, upper-floor usage,
 * and recommended interior archetype strictly from real OSM tags and POIs (never fabricated).
 */
export function resolveBuildingDirectory(options = {}) {
  if (!options || typeof options !== 'object') {
    return createFallbackDirectory();
  }
  const {
    building,
    poiIndex = null,
    pois = null,
    maxDistanceM = DEFAULT_MAX_DISTANCE_M,
  } = options;
  if (!building || typeof building !== 'object') {
    return createFallbackDirectory();
  }

  const rawMaxDist = finiteNumber(maxDistanceM);
  const resolvedMaxDist = rawMaxDist !== null && rawMaxDist >= 0 ? rawMaxDist : DEFAULT_MAX_DISTANCE_M;

  const tags = mergeTags(building.assetSource?.tags, building.tags);
  const buildingIdStr = building.id !== undefined && building.id !== null ? String(building.id) : null;
  const center = extractBuildingCenter(building);

  const directTagName = cleanString(
    building.name
    ?? tags.name
    ?? tags['name:zh']
    ?? tags['name:zh-Hans']
    ?? tags['addr:housename'],
  );

  // Query nearby real OSM POIs within maxDistanceM
  QUERY_SCRATCH.length = 0;
  if (center) {
    if (poiIndex && typeof poiIndex.queryRadius === 'function') {
      poiIndex.queryRadius(center.x, center.z, resolvedMaxDist, QUERY_SCRATCH);
    } else if (pois) {
      queryRawPoisLinear(pois, center.x, center.z, resolvedMaxDist, QUERY_SCRATCH);
    }
  }

  // Extract ground-floor shops (deduplicated, sorted by distance, max 8)
  const groundFloorShopsList = [];
  const seenShopIds = new Set();
  const seenShopNames = new Set();
  let matchedIdentityPoi = null;
  let matchedCommunityPoi = null;

  for (let i = 0; i < QUERY_SCRATCH.length; i += 1) {
    const entry = QUERY_SCRATCH[i];
    const poi = entry.poi;
    const dist = entry.distanceMeters;

    const exactOsmMatch = buildingIdStr !== null && poi.osmId !== null && poi.osmId === buildingIdStr;
    if (
      !matchedIdentityPoi
      && (exactOsmMatch || (poi.isBuildingIdentity && dist <= Math.min(BUILDING_MATCH_RADIUS_M, resolvedMaxDist)))
    ) {
      matchedIdentityPoi = poi;
    }

    if (!matchedCommunityPoi && poi.isCommunity) {
      matchedCommunityPoi = poi;
    }

    if (poi.isShop && groundFloorShopsList.length < MAX_GROUND_FLOOR_SHOPS) {
      if (!seenShopIds.has(poi.id) && !seenShopNames.has(poi.normalizedName)) {
        seenShopIds.add(poi.id);
        seenShopNames.add(poi.normalizedName);
        groundFloorShopsList.push(Object.freeze({
          id: poi.id,
          name: poi.name,
          category: poi.category,
          floor: '1F',
          distanceMeters: roundDistance(dist),
          archetypeId: poi.archetypeId,
          provenance: 'osm-poi',
        }));
      }
    }
  }

  QUERY_SCRATCH.length = 0;

  // Resolve real buildingName (never fabricated)
  const buildingName = directTagName ?? (matchedIdentityPoi ? matchedIdentityPoi.name : null);

  // Resolve real communityName (never fabricated)
  let communityName = null;
  const tagCommunityCandidates = [
    cleanString(tags['addr:housename']),
    cleanString(tags.residential),
    cleanString(tags['addr:neighbourhood']),
    cleanString(tags['addr:suburb']),
    directTagName,
  ];
  for (let i = 0; i < tagCommunityCandidates.length; i += 1) {
    const candidate = tagCommunityCandidates[i];
    if (candidate && isCommunityName(candidate)) {
      communityName = candidate;
      break;
    }
  }
  if (!communityName && matchedCommunityPoi) {
    communityName = matchedCommunityPoi.name;
  }

  // Classify buildingKind from real OSM tags, matched building POI, and ground-floor shops
  const bTag = String(tags.building ?? '').toLowerCase();
  const amenityTag = String(tags.amenity ?? '').toLowerCase();
  const shopTag = cleanString(String(tags.shop ?? ''));
  const historicTag = cleanString(String(tags.historic ?? ''));
  const officeTag = cleanString(String(tags.office ?? ''));
  const residentialTag = cleanString(String(tags.residential ?? ''));
  const levels = parseLevels(building, tags);
  const heightM = finiteNumber(building.height ?? tags.height);

  const hasHistoricSignal = Boolean(
    (historicTag && historicTag.toLowerCase() !== 'no')
    || HISTORIC_BUILDING_TAGS.has(bTag)
    || (matchedIdentityPoi && (matchedIdentityPoi.tags.historic || HISTORIC_CATEGORIES.has(matchedIdentityPoi.category)))
    || (buildingName && HISTORIC_NAME_RE.test(buildingName)),
  );

  const hasCivicSignal = Boolean(
    CIVIC_BUILDING_TAGS.has(bTag)
    || CIVIC_AMENITIES.has(amenityTag)
    || (matchedIdentityPoi && CIVIC_CATEGORIES.has(matchedIdentityPoi.category))
    || (buildingName && CIVIC_NAME_RE.test(buildingName)),
  );

  const hasOfficeSignal = Boolean(
    OFFICE_BUILDING_TAGS.has(bTag)
    || Boolean(officeTag)
    || amenityTag === 'bank'
    || (buildingName && OFFICE_NAME_RE.test(buildingName)),
  );

  const hasResidentialSignal = Boolean(
    RESIDENTIAL_BUILDING_TAGS.has(bTag)
    || Boolean(residentialTag)
    || (communityName && RESIDENTIAL_COMMUNITY_RE.test(communityName)),
  );

  const hasCommercialSignal = Boolean(
    COMMERCIAL_BUILDING_TAGS.has(bTag)
    || (shopTag && shopTag.toLowerCase() !== 'no')
    || COMMERCIAL_AMENITIES.has(amenityTag),
  );

  const hasGroundShops = groundFloorShopsList.length > 0;
  const isMidOrHighRise = (levels !== null && levels >= 4) || (heightM !== null && heightM > 12);

  let buildingKind = 'residential';
  if (hasHistoricSignal) {
    buildingKind = 'historic';
  } else if (hasCivicSignal) {
    buildingKind = 'civic';
  } else if (hasOfficeSignal) {
    buildingKind = hasGroundShops && hasResidentialSignal ? 'mixed-use' : 'office';
  } else if (hasResidentialSignal && (hasCommercialSignal || hasGroundShops)) {
    buildingKind = 'mixed-use';
  } else if (hasResidentialSignal) {
    buildingKind = 'residential';
  } else if (hasCommercialSignal) {
    buildingKind = 'commercial';
  } else if (hasGroundShops) {
    buildingKind = isMidOrHighRise ? 'mixed-use' : 'commercial';
  } else {
    buildingKind = 'residential';
  }

  // Classify upperFloorUsage
  let upperFloorUsage = 'unknown';
  if (buildingKind === 'residential') {
    upperFloorUsage = 'residential';
  } else if (buildingKind === 'mixed-use') {
    upperFloorUsage = hasOfficeSignal ? 'office' : 'residential';
  } else if (buildingKind === 'office') {
    upperFloorUsage = 'office';
  } else if (buildingKind === 'civic') {
    upperFloorUsage = 'civic';
  } else if (buildingKind === 'historic') {
    upperFloorUsage = (levels !== null && levels >= 2) ? 'civic' : 'unknown';
  } else if (buildingKind === 'commercial') {
    if (bTag === 'kiosk' || bTag === 'roof' || amenityTag === 'shelter' || (levels !== null && levels <= 1)) {
      upperFloorUsage = 'unknown';
    } else if ((levels !== null && levels >= 2) || bTag === 'mall' || bTag === 'hotel' || bTag === 'commercial') {
      upperFloorUsage = 'commercial';
    } else {
      upperFloorUsage = 'unknown';
    }
  }

  // Recommend interior archetype among canonical archetypes.
  // A building's own explicit OSM `shop` tag is authoritative and wins over nearby
  // ground-floor POIs (e.g. a `shop=mall` building stays mall even if a tea POI is 8m away).
  const hasExplicitShopTag = Boolean(shopTag && shopTag.toLowerCase() !== 'no');
  const retailInfo = classifyRetail({
    name: buildingName ?? '',
    tags,
    footprintWidthM: Number(building.footprintWidthM),
    footprintDepthM: Number(building.footprintDepthM),
  });

  let recommendedArchetypeId;
  if (hasExplicitShopTag) {
    recommendedArchetypeId = classifyShopArchetype({
      name: buildingName ?? '',
      category: shopTag,
      tags,
    });
  } else if (hasGroundShops) {
    recommendedArchetypeId = groundFloorShopsList[0].archetypeId;
  } else if (COMMERCIAL_AMENITIES.has(amenityTag)) {
    recommendedArchetypeId = classifyShopArchetype({
      name: buildingName ?? '',
      category: amenityTag,
      tags,
    });
  } else if (buildingKind === 'office' || buildingKind === 'civic' || buildingKind === 'historic') {
    recommendedArchetypeId = ARCHETYPE_IDS.OFFICE_TOWER_LOBBY;
  } else if (buildingKind === 'commercial') {
    // Reuse unified retail archetype so name-only convenience (e.g. building=retail + 便利店) matches classifyRetail.
    recommendedArchetypeId = retailInfo.archetypeId ?? ARCHETYPE_IDS.COMMERCIAL_PUBLIC_ENTRY;
  } else {
    const residentialNameText = `${buildingName ?? ''} ${communityName ?? ''}`;
    if (RIVERVIEW_NAME_RE.test(residentialNameText)) {
      recommendedArchetypeId = ARCHETYPE_IDS.RIVERVIEW_FLAT;
    } else if ((levels !== null && levels >= 8) || (heightM !== null && heightM >= 24)) {
      recommendedArchetypeId = ARCHETYPE_IDS.MODERN_HIGHRISE_3BR;
    } else {
      recommendedArchetypeId = ARCHETYPE_IDS.OLD_WALKUP_2BR;
    }
  }

  // Provenance strictly reflects whether real OSM POIs or explicit building tags backed the resolution
  const hasExplicitBuildingTag = Boolean(
    directTagName
    || (bTag && bTag !== 'yes')
    || shopTag
    || amenityTag
    || historicTag
    || officeTag
    || tags.tourism
    || residentialTag,
  );

  let provenance = 'osm-tags-inferred';
  if (hasGroundShops || matchedIdentityPoi || matchedCommunityPoi) {
    provenance = 'osm-verified-poi';
  } else if (hasExplicitBuildingTag) {
    provenance = 'osm-building-tag';
  }

  const groundFloorShops = Object.freeze(groundFloorShopsList);
  const { summaryZh, summaryEn } = buildSummaries({
    buildingName,
    communityName,
    buildingKind,
    groundFloorShops,
    upperFloorUsage,
    provenance,
  });

  return Object.freeze({
    buildingName,
    communityName,
    buildingKind,
    groundFloorShops,
    upperFloorUsage,
    recommendedArchetypeId,
    retailClass: retailInfo.retailClass,
    retailShopSubtype: retailInfo.shopSubtype,
    retailBasis: retailInfo.basis,
    retailConfidence: retailInfo.confidence,
    provenance,
    summaryZh,
    summaryEn,
  });
}
