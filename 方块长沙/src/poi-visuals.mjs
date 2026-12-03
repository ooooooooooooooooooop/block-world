const EMPTY_SCOPE = 'expressive-visual-only';

function emptyPoiVisuals() {
  return {
    schemaVersion: 1,
    contentScope: EMPTY_SCOPE,
    aliases: {},
    postcards: [],
    stamps: [],
    silhouettes: [],
  };
}

function validRecord(record) {
  return record && typeof record === 'object' && !Array.isArray(record)
    && typeof record.id === 'string' && record.id.length > 0
    && typeof record.name === 'string' && record.name.length > 0
    && typeof record.path === 'string' && /^assets\/ui\/(postcards|stamps)\/[^/]+\.webp$/.test(record.path);
}

function validSilhouetteRecord(record) {
  return record && typeof record === 'object' && !Array.isArray(record)
    && typeof record.id === 'string' && record.id.length > 0
    && typeof record.name === 'string' && record.name.length > 0
    && typeof record.path === 'string' && /^assets\/ui\/silhouettes\/[^/]+\.webp$/.test(record.path)
    && (record.width === undefined || (Number.isInteger(record.width) && record.width > 0))
    && (record.height === undefined || (Number.isInteger(record.height) && record.height > 0))
    && (record.bytes === undefined || (Number.isInteger(record.bytes) && record.bytes > 0))
    && (record.sha256 === undefined || (typeof record.sha256 === 'string' && record.sha256.length > 0));
}

/**
 * Load optional pack-4 artwork. A missing or malformed manifest never blocks
 * the factual POI data or the rest of the game.
 */
export async function loadPoiVisuals(fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') return emptyPoiVisuals();
  try {
    const response = await fetchImpl('./data/poi-visuals.json');
    if (!response?.ok) return emptyPoiVisuals();
    const data = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)
      || data.schemaVersion !== 1 || data.contentScope !== EMPTY_SCOPE
      || !data.aliases || typeof data.aliases !== 'object' || Array.isArray(data.aliases)
      || !Array.isArray(data.postcards) || !Array.isArray(data.stamps)
      || (data.silhouettes !== undefined && !Array.isArray(data.silhouettes))) return emptyPoiVisuals();
    const aliases = Object.fromEntries(Object.entries(data.aliases)
      .filter(([id, alias]) => id && typeof alias === 'string' && alias));
    return {
      ...data,
      aliases,
      postcards: data.postcards.filter(validRecord),
      stamps: data.stamps.filter(validRecord),
      silhouettes: Array.isArray(data.silhouettes) ? data.silhouettes.filter(validSilhouetteRecord) : [],
    };
  } catch {
    return emptyPoiVisuals();
  }
}

function resolveVisual(visuals, kind, poiId) {
  if (!visuals || typeof poiId !== 'string' || !poiId) return null;
  const records = visuals[kind];
  if (!Array.isArray(records)) return null;
  const alias = visuals.aliases?.[poiId];
  const canonicalId = typeof alias === 'string' && alias ? alias : poiId;
  return records.find(record => record?.id === canonicalId)
    ?? records.find(record => record?.id === poiId)
    ?? null;
}

export function resolvePoiPostcard(visuals, poiId) {
  return resolveVisual(visuals, 'postcards', poiId);
}

export function resolvePoiStamp(visuals, poiId) {
  return resolveVisual(visuals, 'stamps', poiId);
}

export function resolvePoiSilhouette(visuals, poiOrId) {
  const poiId = typeof poiOrId === 'string' ? poiOrId : poiOrId?.id;
  return resolveVisual(visuals, 'silhouettes', poiId);
}

const STAMP_HAN_PREFIXES = [
  '湖南省', '长沙市', '橘子洲', '梅溪湖', '太平街', '天心阁',
  '谢子龙', '李自健', '浏阳河', '潮宗街', '长沙', '湖南',
];
const STAMP_HAN_SUFFIXES = [
  '文化艺术中心', '文化园景区', '文化旅游区', '森林植物园', '影像艺术馆',
  '科学技术馆', '婚庆文化园', '旅游景区', '湿地景区', '艺术雕塑',
  '北口牌坊', '艺术中心', '博物馆', '动物园', '植物园', '艺术馆',
  '美术馆', '文化园', '非遗馆', '古城墙', '天际线', '留影',
  '景区', '广场', '公园', '书院', '故居', '码头',
];

function splitHanStampName(text, maxLine = 5) {
  const chars = Array.from(text);
  const len = chars.length;
  if (len <= 3) return [text];
  if (len > 9) {
    for (const prefix of STAMP_HAN_PREFIXES) {
      const prefixLen = Array.from(prefix).length;
      if (text.startsWith(prefix) && prefixLen >= 2 && prefixLen <= maxLine && len - prefixLen >= 4) {
        return [prefix, ...splitHanStampName(chars.slice(prefixLen).join(''), maxLine)];
      }
    }
    for (const suffix of STAMP_HAN_SUFFIXES) {
      const suffixLen = Array.from(suffix).length;
      if (text.endsWith(suffix) && suffixLen >= 2 && suffixLen <= maxLine && len - suffixLen >= 4) {
        return [...splitHanStampName(chars.slice(0, len - suffixLen).join(''), maxLine), suffix];
      }
    }
    const lines = Math.ceil(len / maxLine);
    const parts = [];
    let offset = 0;
    for (let idx = 0; idx < lines; idx += 1) {
      const remaining = len - offset;
      const take = Math.ceil(remaining / (lines - idx));
      parts.push(chars.slice(offset, offset + take).join(''));
      offset += take;
    }
    return parts;
  }

  let bestIndex = Math.ceil(len / 2);
  let bestScore = Infinity;
  for (let i = 2; i <= len - 2; i += 1) {
    const left = chars.slice(0, i).join('');
    const right = chars.slice(i).join('');
    const leftLen = i;
    const rightLen = len - i;
    let score = Math.abs(leftLen - len / 2) * 2;
    if (leftLen > maxLine) score += (leftLen - maxLine) * 3;
    if (rightLen > maxLine) score += (rightLen - maxLine) * 3;
    const hasPrefix = STAMP_HAN_PREFIXES.includes(left);
    const hasSuffix = STAMP_HAN_SUFFIXES.includes(right);
    if (hasPrefix && hasSuffix) score -= 5;
    else if (hasPrefix || hasSuffix) score -= 4;
    if (leftLen < rightLen) score += 0.05;
    if (score < bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }
  return [chars.slice(0, bestIndex).join(''), chars.slice(bestIndex).join('')];
}

export function stampDisplayName(name) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return [''];
  const characters = Array.from(trimmed);
  return characters.length >= 4 && characters.every(character => /\p{Script=Han}/u.test(character))
    ? splitHanStampName(trimmed)
    : [trimmed];
}

export function isPhotoStamp(stamp) {
  return Boolean(stamp && (stamp.kind === 'photo' || (typeof stamp.id === 'string' && stamp.id.startsWith('photo:'))));
}

export function isPoiStampUnlocked(visuals, poiOrId, { visitedIds = [], photoStamps = [] } = {}) {
  const poiId = typeof poiOrId === 'string' ? poiOrId : poiOrId?.id;
  const stamp = resolvePoiStamp(visuals, poiId);
  if (!stamp) return false;
  if (isPhotoStamp(stamp)) {
    const stamped = photoStamps instanceof Set ? photoStamps : new Set(photoStamps ?? []);
    return stamped.has(stamp.id);
  }
  const visited = visitedIds instanceof Set ? visitedIds : new Set(visitedIds ?? []);
  if (visited.has(poiId)) return true;
  for (const id of visited) {
    if (resolvePoiStamp(visuals, id)?.id === stamp.id) return true;
  }
  return false;
}

export function resolvePoiStampState(visuals, poiOrId, { visitedIds = [], photoStamps = [] } = {}) {
  const poiId = typeof poiOrId === 'string' ? poiOrId : poiOrId?.id;
  const stamp = resolvePoiStamp(visuals, poiId);
  if (!stamp) return null;
  const unlocked = isPoiStampUnlocked(visuals, poiId, { visitedIds, photoStamps });
  const silhouette = !unlocked ? resolvePoiSilhouette(visuals, poiId) : null;
  return {
    stamp,
    unlocked,
    silhouette,
    isSilhouette: Boolean(silhouette),
    imagePath: silhouette ? silhouette.path : stamp.path,
    badgeClass: unlocked ? 'visited' : 'unvisited',
    labelKey: unlocked ? '已盖章' : '待盖章',
  };
}

export function buildStampWallEntries(visuals, visitedIds = []) {
  if (!Array.isArray(visuals?.stamps)) return [];
  const visited = new Set();
  for (const id of visitedIds ?? []) {
    const stamp = resolvePoiStamp(visuals, id);
    if (stamp) visited.add(stamp.id);
  }
  return visuals.stamps.filter(validRecord).map(stamp => ({
    id: stamp.id,
    name: stamp.name,
    path: stamp.path,
    visited: visited.has(stamp.id),
  }));
}
