export const PACK6_ART_SCHEMA_VERSION = 1;
export const PACK6_ART_CONTENT_SCOPE = 'expressive-visual-only';
export const NPC_DIALOGUES_V2_SCHEMA_VERSION = 2;
export const NPC_DIALOGUES_V2_CONTENT_SCOPE = 'expressive-dialogue-only';
export const WALK_STORIES_SCHEMA_VERSION = 1;
export const POI_CHRONICLES_SCHEMA_VERSION = 1;
export const PACKC_CONTENT_SCOPE = 'expressive-stories-and-chronicles-only';

export const PACK6_PORTRAIT_ROLES = Object.freeze([
  'local-elder',
  'shop-assistant',
  'student',
  'traveler',
  'photographer',
  'morning-elder',
  'night-runner',
]);

const ROLE_ALIASES = Object.freeze({
  'local-elder': 'local-elder',
  老口子: 'local-elder',
  本地老口子: 'local-elder',
  citizen: 'local-elder',
  散步的市民: 'local-elder',
  'shop-assistant': 'shop-assistant',
  店员: 'shop-assistant',
  'tea-clerk': 'shop-assistant',
  茶饮店员: 'shop-assistant',
  worker: 'shop-assistant',
  附近的上班族: 'shop-assistant',
  student: 'student',
  学生: 'student',
  高校学生: 'student',
  traveler: 'traveler',
  游客: 'traveler',
  旅行者: 'traveler',
  photographer: 'photographer',
  摄影爱好者: 'photographer',
  'morning-elder': 'morning-elder',
  晨练老人: 'morning-elder',
  'night-runner': 'night-runner',
  夜跑青年: 'night-runner',
});

const TIME_LABELS = Object.freeze({
  day: '晴日',
  sunset: '黄昏',
  night: '夜色',
});

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function hashSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (Math.trunc(seed) >>> 0);
  }
  const text = String(seed ?? '');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function normalizeTimeMode(timeMode) {
  return timeMode === 'sunset' || timeMode === 'night' ? timeMode : 'day';
}

export function normalizePortraitRole(role) {
  if (isPlainObject(role)) {
    return normalizePortraitRole(role.roleKey ?? role.role ?? '');
  }
  if (typeof role !== 'string' || !role) return null;
  return Object.hasOwn(ROLE_ALIASES, role) ? ROLE_ALIASES[role] : null;
}

export function validPack6Art(data) {
  if (!isPlainObject(data)) return false;
  if (data.schemaVersion !== PACK6_ART_SCHEMA_VERSION) return false;
  if (data.contentScope !== PACK6_ART_CONTENT_SCOPE) return false;

  const cover = data.welcomeCover;
  if (!isPlainObject(cover)
    || !isNonEmptyString(cover.id)
    || !isNonEmptyString(cover.name)
    || !isNonEmptyString(cover.path)
    || !/^assets\/ui\/[^/\\]+\.webp$/.test(cover.path)) {
    return false;
  }

  if (!Array.isArray(data.banners) || data.banners.length === 0) return false;
  for (const banner of data.banners) {
    if (!isPlainObject(banner)
      || !isNonEmptyString(banner.id)
      || !isNonEmptyString(banner.routeId)
      || !isNonEmptyString(banner.name)
      || !isNonEmptyString(banner.path)
      || !/^assets\/ui\/banners\/[^/\\]+\.webp$/.test(banner.path)) {
      return false;
    }
  }

  if (!isPlainObject(data.portraitsByRole)) return false;
  const roleKeys = Object.keys(data.portraitsByRole);
  if (roleKeys.length === 0) return false;
  for (const roleKey of roleKeys) {
    const items = data.portraitsByRole[roleKey];
    if (!Array.isArray(items) || items.length === 0) return false;
    for (const portrait of items) {
      if (!isPlainObject(portrait)
        || !isNonEmptyString(portrait.id)
        || !isNonEmptyString(portrait.role)
        || !isNonEmptyString(portrait.variant)
        || !isNonEmptyString(portrait.path)
        || !/^assets\/ui\/portraits\/[^/\\]+\.webp$/.test(portrait.path)) {
        return false;
      }
    }
  }
  return true;
}

export function validNpcDialoguesV2(data) {
  if (!isPlainObject(data)) return false;
  if (data.schemaVersion !== NPC_DIALOGUES_V2_SCHEMA_VERSION) return false;
  if (data.contentScope !== NPC_DIALOGUES_V2_CONTENT_SCOPE) return false;
  if (!isPlainObject(data.byBucket)) return false;

  const buckets = Object.values(data.byBucket);
  if (buckets.length === 0) return false;
  for (const bucket of buckets) {
    if (!isPlainObject(bucket)
      || !isNonEmptyString(bucket.zoneId)
      || !isNonEmptyString(bucket.roleKey)
      || !isNonEmptyString(bucket.time)
      || !Array.isArray(bucket.entries)
      || bucket.entries.length === 0) {
      return false;
    }
    for (const entry of bucket.entries) {
      if (!isPlainObject(entry)
        || !isNonEmptyString(entry.id)
        || !isNonEmptyString(entry.greeting)
        || !isNonEmptyString(entry.followUp)
        || !isNonEmptyString(entry.storyTurn)
        || !isNonEmptyString(entry.photoLine)) {
        return false;
      }
      if (entry.audio !== undefined) {
        if (!isPlainObject(entry.audio)) return false;
        for (const field of ['greeting', 'followUp', 'storyTurn', 'photoLine']) {
          if (entry.audio[field] === undefined) continue;
          const clip = entry.audio[field];
          if (!isPlainObject(clip)
            || !isNonEmptyString(clip.audioPath)
            || !/^assets\/audio\/npc\/[^/\\]+\/[^/\\]+\.ogg$/.test(clip.audioPath)) {
            return false;
          }
        }
      }
    }
  }
  return true;
}

export function validWalkStories(data) {
  if (!isPlainObject(data)) return false;
  if (data.schemaVersion !== WALK_STORIES_SCHEMA_VERSION) return false;
  if (data.contentScope !== PACKC_CONTENT_SCOPE) return false;
  if (!Array.isArray(data.routes) || data.routes.length === 0) return false;

  for (const route of data.routes) {
    if (!isPlainObject(route)
      || !isNonEmptyString(route.routeId)
      || !isNonEmptyString(route.title)
      || !Array.isArray(route.poiIds)
      || route.poiIds.length === 0
      || !Array.isArray(route.episodes)
      || route.episodes.length === 0) {
      return false;
    }
    for (const episode of route.episodes) {
      if (!isPlainObject(episode)
        || !isNonEmptyString(episode.key)
        || !isNonEmptyString(episode.title)
        || !isNonEmptyString(episode.summary)
        || !Array.isArray(episode.clips)
        || episode.clips.length === 0) {
        return false;
      }
      for (const clip of episode.clips) {
        if (!isPlainObject(clip)
          || !isNonEmptyString(clip.speaker)
          || !isNonEmptyString(clip.voice)
          || !isNonEmptyString(clip.text)
          || !isNonEmptyString(clip.audioPath)
          || !/^assets\/audio\/radio\/[^/\\]+\/[^/\\]+\.ogg$/.test(clip.audioPath)) {
          return false;
        }
      }
    }
  }
  return true;
}

export function validWalkStoriesEn(data) {
  if (!isPlainObject(data)) return false;
  if (data.schemaVersion !== WALK_STORIES_SCHEMA_VERSION) return false;
  if (data.contentScope !== PACKC_CONTENT_SCOPE) return false;
  if (data.lang !== 'en') return false;
  if (!Array.isArray(data.routes) || data.routes.length === 0) return false;

  for (const route of data.routes) {
    if (!isPlainObject(route)
      || !isNonEmptyString(route.routeId)
      || !isNonEmptyString(route.title)
      || !Array.isArray(route.poiIds)
      || route.poiIds.length === 0
      || !Array.isArray(route.episodes)
      || route.episodes.length === 0) {
      return false;
    }
    for (const episode of route.episodes) {
      if (!isPlainObject(episode)
        || !isNonEmptyString(episode.key)
        || !isNonEmptyString(episode.title)
        || !isNonEmptyString(episode.summary)
        || !Array.isArray(episode.clips)
        || episode.clips.length === 0) {
        return false;
      }
      for (const clip of episode.clips) {
        if (!isPlainObject(clip)
          || !isNonEmptyString(clip.speaker)
          || !isNonEmptyString(clip.voice)
          || !isNonEmptyString(clip.text)
          || !isNonEmptyString(clip.audioPath)
          || !/^assets\/audio\/radio-en\/[^/\\]+\/[^/\\]+\.ogg$/.test(clip.audioPath)) {
          return false;
        }
      }
    }
  }
  return true;
}

export function validPoiNarrativesEn(data) {
  if (!isPlainObject(data)) return false;
  if (data.schemaVersion !== 1) return false;
  if (data.contentScope !== 'expressive-narrative-only') return false;
  if (data.lang !== 'en') return false;
  if (!isPlainObject(data.byId) || Object.keys(data.byId).length === 0) return false;
  for (const entry of Object.values(data.byId)) {
    if (!isPlainObject(entry)
      || !isNonEmptyString(entry.id)
      || !isNonEmptyString(entry.englishName)
      || !isNonEmptyString(entry.tagline)
      || !isNonEmptyString(entry.culturalIntro)
      || !isNonEmptyString(entry.detail)) {
      return false;
    }
  }
  return true;
}

function validChronicleRecord(record) {
  if (!isPlainObject(record)) return false;
  if (!isNonEmptyString(record.id)
    || !isNonEmptyString(record.name)
    || !isNonEmptyString(record.dayVignette)
    || !isNonEmptyString(record.sunsetVignette)
    || !isNonEmptyString(record.nightVignette)
    || !isNonEmptyString(record.deepEssay)) {
    return false;
  }
  const captions = record.albumCaptions;
  if (!isPlainObject(captions)
    || !isNonEmptyString(captions.firstVisit)
    || !isNonEmptyString(captions.goldenHour)
    || !isNonEmptyString(captions.nightShot)) {
    return false;
  }
  return true;
}

export function validPoiChronicles(data) {
  if (!isPlainObject(data)) return false;
  if (data.schemaVersion !== POI_CHRONICLES_SCHEMA_VERSION) return false;
  if (data.contentScope !== PACKC_CONTENT_SCOPE) return false;
  if (!isPlainObject(data.byId)) return false;
  if (data.stopsById !== undefined && !isPlainObject(data.stopsById)) return false;
  if (data.lookoutsById !== undefined && !isPlainObject(data.lookoutsById)) return false;

  const groups = [data.byId, data.stopsById ?? {}, data.lookoutsById ?? {}];
  let total = 0;
  for (const group of groups) {
    for (const record of Object.values(group)) {
      if (!validChronicleRecord(record)) return false;
      total += 1;
    }
  }
  return total > 0;
}

export function resolveNpcPortrait(pack6Art, role, seed = 0) {
  if (!isPlainObject(pack6Art?.portraitsByRole)) return null;
  const canonicalRole = normalizePortraitRole(role);
  if (!canonicalRole || !Object.hasOwn(pack6Art.portraitsByRole, canonicalRole)) return null;
  const variants = pack6Art.portraitsByRole[canonicalRole];
  if (!Array.isArray(variants) || variants.length === 0) return null;
  const ordered = [...variants].sort((a, b) => String(a?.variant ?? '').localeCompare(String(b?.variant ?? '')));
  const index = hashSeed(seed) % ordered.length;
  const chosen = ordered[index];
  return isPlainObject(chosen) && isNonEmptyString(chosen.path) ? { ...chosen } : null;
}

export function resolveRouteBanner(pack6Art, routeId) {
  if (!Array.isArray(pack6Art?.banners) || !isNonEmptyString(routeId)) return null;
  const matched = pack6Art.banners.find((item) => item?.routeId === routeId
    || item?.id === routeId
    || item?.poiId === routeId);
  return isPlainObject(matched) && isNonEmptyString(matched.path) ? { ...matched } : null;
}

function findChronicleRecord(chronicles, poiId) {
  if (!isPlainObject(chronicles) || !isNonEmptyString(poiId)) return null;
  for (const map of [chronicles.byId, chronicles.stopsById, chronicles.lookoutsById]) {
    if (isPlainObject(map) && Object.hasOwn(map, poiId)) {
      const record = map[poiId];
      if (validChronicleRecord(record)) return record;
    }
  }
  return null;
}

export function resolvePoiChronicle(chronicles, poiId, timeMode = 'day') {
  const record = findChronicleRecord(chronicles, poiId);
  if (!record) return null;
  const normalizedTime = normalizeTimeMode(timeMode);
  const vignette = normalizedTime === 'night'
    ? record.nightVignette
    : normalizedTime === 'sunset'
      ? record.sunsetVignette
      : record.dayVignette;
  return {
    id: record.id,
    name: record.name,
    sourceKind: record.sourceKind ?? 'poi',
    timeMode: normalizedTime,
    timeLabel: TIME_LABELS[normalizedTime],
    vignette,
    dayVignette: record.dayVignette,
    sunsetVignette: record.sunsetVignette,
    nightVignette: record.nightVignette,
    deepEssay: record.deepEssay,
    albumCaptions: { ...record.albumCaptions },
    record,
  };
}

export function pickAlbumCaption(chronicles, poiId, { timeMode = 'day', firstVisit = false } = {}) {
  const resolved = resolvePoiChronicle(chronicles, poiId, timeMode);
  if (!resolved) return null;
  const { albumCaptions } = resolved;
  const normalizedTime = normalizeTimeMode(timeMode);
  if (normalizedTime === 'night') {
    return albumCaptions.nightShot || albumCaptions.firstVisit || null;
  }
  if (normalizedTime === 'sunset') {
    return albumCaptions.goldenHour || albumCaptions.firstVisit || null;
  }
  if (firstVisit) {
    return albumCaptions.firstVisit || albumCaptions.goldenHour || albumCaptions.nightShot || null;
  }
  return albumCaptions.firstVisit || albumCaptions.goldenHour || albumCaptions.nightShot || null;
}
