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

export function stampDisplayName(name) {
  const characters = Array.from(name);
  return characters.length >= 4 && characters.every(character => /\p{Script=Han}/u.test(character))
    ? [characters.slice(0,Math.ceil(characters.length/2)).join(''),characters.slice(Math.ceil(characters.length/2)).join('')]
    : [name];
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
