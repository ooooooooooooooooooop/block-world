const EMPTY_SCOPE = 'expressive-visual-only';

function emptyPoiVisuals() {
  return {
    schemaVersion: 1,
    contentScope: EMPTY_SCOPE,
    aliases: {},
    postcards: [],
    stamps: [],
  };
}

function validRecord(record) {
  return record && typeof record === 'object' && !Array.isArray(record)
    && typeof record.id === 'string' && record.id.length > 0
    && typeof record.name === 'string' && record.name.length > 0
    && typeof record.path === 'string' && /^assets\/ui\/(postcards|stamps)\/[^/]+\.webp$/.test(record.path);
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
      || !Array.isArray(data.postcards) || !Array.isArray(data.stamps)) return emptyPoiVisuals();
    const aliases = Object.fromEntries(Object.entries(data.aliases)
      .filter(([id, alias]) => id && typeof alias === 'string' && alias));
    return {
      ...data,
      aliases,
      postcards: data.postcards.filter(validRecord),
      stamps: data.stamps.filter(validRecord),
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

export function stampDisplayName(name) {
  const characters = Array.from(name);
  return characters.length >= 4 && characters.every(character => /\p{Script=Han}/u.test(character))
    ? [characters.slice(0,Math.ceil(characters.length/2)).join(''),characters.slice(Math.ceil(characters.length/2)).join('')]
    : [name];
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
