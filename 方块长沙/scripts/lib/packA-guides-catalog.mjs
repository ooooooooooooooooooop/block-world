import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { PHOTO_LOOKOUTS } from '../../src/city-experience.mjs';
import { SCENIC_DATA } from '../../src/scenic-routes.mjs';
import {
  CONTENT_SCOPE as NARRATIVE_CONTENT_SCOPE,
  FACTUAL_SOURCE as NARRATIVE_FACTUAL_SOURCE,
  MODEL_PRICING,
  buildSafePoiInput,
  computeSourceHash,
  estimateCostUsd,
  validateNarrativeEntry,
} from './poi-narratives-validator.mjs';
import {
  AUDIO_GUIDE_ALIASES,
  estimateTtsCostUsd,
  safeAudioId,
  selectAudioGuideTargets,
} from './pack2-validator.mjs';

export { AUDIO_GUIDE_ALIASES, MODEL_PRICING, safeAudioId };

export const PACKA_SCHEMA_VERSION = 2;
export const PACKA_CONTENT_SCOPE = 'expressive-audio-guide-only';
export const PACKA_FACTUAL_SOURCE = 'pois.json+PHOTO_LOOKOUTS+SCENIC_DATA';
export const PACKA_PROMPT_VERSION = 'v2-packA';
export const PACKA_DEFAULT_TEXT_MODEL = 'gpt-6.2-astra';
export const PACKA_DEFAULT_TTS_MODEL = 'gpt-4o-mini-tts-2025-12-15';
export const PACKA_CORE_LIMIT = 120;
export const PACKA_SECONDS_PER_CHAR = 0.25;
export const PACKA_OPUS_KBPS = 24;

export const PACKA_CHAPTER_SPECS = Object.freeze({
  primary: Object.freeze({
    chapter: 'primary',
    label: '主章导览',
    targetChars: 155,
    minChars: 120,
    maxChars: 195,
    voices: Object.freeze(['sage', 'coral']),
    avgInputTokens: 980,
    avgOutputTokens: 380,
  }),
  night: Object.freeze({
    chapter: 'night',
    label: '暮色/夜游二章',
    targetChars: 165,
    minChars: 125,
    maxChars: 205,
    voices: Object.freeze(['ballad', 'marin']),
    avgInputTokens: 1020,
    avgOutputTokens: 410,
  }),
  deep: Object.freeze({
    chapter: 'deep',
    label: '风物深读三章',
    targetChars: 210,
    minChars: 165,
    maxChars: 255,
    voices: Object.freeze(['cedar', 'ash']),
    avgInputTokens: 1080,
    avgOutputTokens: 490,
  }),
  stop: Object.freeze({
    chapter: 'stop',
    label: '景区游线子站',
    targetChars: 145,
    minChars: 110,
    maxChars: 185,
    voices: Object.freeze(['sage', 'alloy']),
    avgInputTokens: 920,
    avgOutputTokens: 360,
  }),
});

export const PACKA_PILOT_KEYS = Object.freeze([
  'primary:cs-a-2025-0022',
  'night:cs-prd-04272c9c79',
  'deep:cs-prd-4612f9c845',
]);

export const PACKA_CLICHE_PATTERNS = Object.freeze([
  '不妨把脚步放慢些',
  '不妨放慢脚步',
  '走进这里仿佛穿越',
  '仿佛穿越回',
  '仿佛穿越时空',
  '欢迎来到',
  '亲爱的游客',
  '各位游客朋友',
  '大家好，欢迎',
  '令人流连忘返',
  '美不胜收',
]);

const CLICHE_REGEX = new RegExp(
  PACKA_CLICHE_PATTERNS.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
  'g',
);

const COMMERCIAL_BRAND_PATTERN = /茶颜悦色|文和友|超级文和友|费大厨|笨萝卜|黑色经典|墨茉点心局|柠季|古茗|喜茶|星巴克|麦当劳|肯德基|瑞幸|海底捞|炊烟小炒黄牛肉/g;

const NON_LANDMARK_NOISE_PATTERN = /有限公司|公司|驾校|幼儿园|幼稚园|快递|物流|中国联通|地板|工业园|动物实验楼|车友俱乐部|^(?:西门|南门|东门|北门|大门)$/;

const MODERN_RIVERFRONT_PATTERN = /平和堂|国金|五一|黄兴|商圈|广场|步行街|湘江|滨江|江岸|江边|码头|大桥|摩天轮|梅溪湖|洋湖|后湖|艺术|剧场|音乐厅|美术馆|海洋|海底|世界之窗|方特|电影小镇|创意/;

const HISTORIC_CULTURAL_PATTERN = /书院|博物馆|故居|古镇|文庙|古城|城墙|天心阁|遗址|寺|庙|宫|塔|亭|阁|纪念馆|烈士|老街|古街|历史|文物|窑|岳麓山|麓山/;

function hasUsableWorld(poi) {
  return Boolean(poi?.world && Number.isFinite(poi.world.x) && Number.isFinite(poi.world.z));
}

function byId(a, b) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function normalizePhotoLookout(lookout) {
  return {
    ...lookout,
    name: lookout.title,
    aliases: lookout.short ? [lookout.short] : [],
    category: '摄影观景点',
    grade: null,
    districts: lookout.id === 'photo:heiwado' ? ['天心区', '芙蓉区'] : [],
    productionScope: { status: 'included-urban' },
    isPhotoLookout: true,
  };
}

function districtsOf(poi) {
  const values = [
    ...(Array.isArray(poi?.districts) ? poi.districts : []),
    ...(typeof poi?.district === 'string' && poi.district.trim() ? [poi.district.trim()] : []),
  ];
  return [...new Set(values)];
}

function resolveChapterVoice(chapter, poi, extra = {}) {
  const text = `${poi?.name ?? ''} ${poi?.category ?? ''} ${(poi?.aliases ?? []).join(' ')}`;
  if (chapter === 'primary') {
    if (poi?.isPhotoLookout || MODERN_RIVERFRONT_PATTERN.test(text) || /城市公共空间|主题游览区|美术馆|文化建筑/.test(String(poi?.category ?? ''))) {
      return 'coral';
    }
    return 'sage';
  }
  if (chapter === 'night') {
    if (poi?.isPhotoLookout || MODERN_RIVERFRONT_PATTERN.test(text) || /湖泊游览区|洲岛景区|城市公共空间|主题游览区/.test(String(poi?.category ?? ''))) {
      return 'marin';
    }
    return 'ballad';
  }
  if (chapter === 'deep') {
    if (HISTORIC_CULTURAL_PATTERN.test(text) || /博物馆|故居|历史|寺庙|雕塑地标|A级景区/.test(String(poi?.category ?? ''))) {
      return 'cedar';
    }
    return 'ash';
  }
  if (chapter === 'stop') {
    if (['orange-isle', 'yuelu-mountain'].includes(extra.areaId) || HISTORIC_CULTURAL_PATTERN.test(`${extra.stopName ?? ''} ${extra.areaName ?? ''}`)) {
      return 'sage';
    }
    return 'alloy';
  }
  return 'sage';
}

function extraCoreWeight(poi, scenicAreaPoiIds) {
  let score = 0;
  if (scenicAreaPoiIds.has(poi.id)) score += 120;
  if (poi.grade === '5A') score += 90;
  else if (poi.grade === '4A') score += 75;
  else if (poi.grade === '3A') score += 55;
  if (/^cs-a-/.test(poi.id)) score += 45;
  else if (/^cs-prd-/.test(poi.id)) score += 40;
  if (poi.productionScope?.status === 'included-urban') score += 24;

  const category = String(poi.category ?? '');
  if (/A级景区|历史街区|历史建筑|山岳景区|洲岛景区|湖泊游览区|博物馆|美术馆|文化建筑|雕塑地标|寺庙|故居|历史遗迹/.test(category)) score += 18;
  else if (/主题游览区|城市公共空间|历史文化/.test(category)) score += 14;
  else if (/城市游览/.test(category)) score += 8;
  else if (/公园/.test(category)) score += 5;

  const name = String(poi.name ?? '');
  if (MODERN_RIVERFRONT_PATTERN.test(name)) score += 10;
  if (HISTORIC_CULTURAL_PATTERN.test(name)) score += 10;
  if (/山|岭|洲|湖|江|河|街|巷|桥|塔|阁|亭|园/.test(name)) score += 4;
  if (NON_LANDMARK_NOISE_PATTERN.test(name) || [...name.trim()].length <= 1) score -= 200;
  return score;
}

export function selectPackACoreLandmarks(poisRecords, {
  limit = PACKA_CORE_LIMIT,
  photoLookouts = PHOTO_LOOKOUTS,
  scenicData = SCENIC_DATA,
} = {}) {
  if (!Array.isArray(poisRecords)) throw new TypeError('poisRecords 必须是数组');
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit 必须是正整数');

  const pack2Top80 = selectAudioGuideTargets(poisRecords, { limit: Math.min(80, limit) });
  if (limit <= pack2Top80.length) return pack2Top80.slice(0, limit);

  const chosenIds = new Set(pack2Top80.map((poi) => poi.id));
  const scenicAreaPoiIds = new Set((scenicData?.areas ?? []).map((area) => area.poiId).filter(Boolean));
  const located = [
    ...poisRecords.filter(hasUsableWorld),
    ...photoLookouts.map(normalizePhotoLookout),
  ];

  const remaining = located
    .filter((poi) => !chosenIds.has(poi.id))
    .sort((a, b) => (extraCoreWeight(b, scenicAreaPoiIds) - extraCoreWeight(a, scenicAreaPoiIds)) || byId(a, b));

  return [...pack2Top80, ...remaining.slice(0, limit - pack2Top80.length)];
}

function buildToneReference(narrativesById, poiId) {
  const entry = poiId ? narrativesById?.[poiId] : null;
  if (!entry) return null;
  return {
    tagline: entry.tagline ?? null,
    culturalIntro: entry.culturalIntro ?? null,
    detail: entry.detail ?? null,
  };
}

function buildPoiChapterItem(chapter, poi, poiById, narrativesById) {
  const spec = PACKA_CHAPTER_SPECS[chapter];
  const safeId = safeAudioId(poi.id);
  const voice = resolveChapterVoice(chapter, poi);
  const safeInput = buildSafePoiInput(poi, poiById);
  const districts = districtsOf(poi);
  const zoneTag = districts[0] ?? (poi.productionScope?.status === 'included-urban' ? '长沙城区' : '长沙市域');
  return {
    key: `${chapter}:${poi.id}`,
    chapter,
    sourceKind: poi.isPhotoLookout ? 'photo-lookout' : 'poi',
    sourceId: poi.id,
    poiId: poi.id,
    safeId,
    name: poi.name,
    category: poi.category ?? null,
    grade: poi.grade ?? null,
    districts,
    zoneTag,
    productionStatus: poi.productionScope?.status ?? null,
    voice,
    targetChars: spec.targetChars,
    minChars: spec.minChars,
    maxChars: spec.maxChars,
    audioPath: `assets/audio/guides-v2/${chapter}/${safeId}.ogg`,
    safeInput,
    toneReference: buildToneReference(narrativesById, poi.id),
    validationPoi: {
      id: poi.id,
      name: poi.name,
      grade: poi.grade ?? null,
      districts,
      district: districts[0] ?? null,
    },
  };
}

function buildStopItem(area, stop, poiById, narrativesById) {
  const spec = PACKA_CHAPTER_SPECS.stop;
  const parentPoi = area.poiId ? poiById.get(area.poiId) ?? null : null;
  const linkedPoi = stop.poiId ? poiById.get(stop.poiId) ?? null : null;
  const districts = [...new Set([...districtsOf(parentPoi), ...districtsOf(linkedPoi)])];
  const grade = linkedPoi?.grade ?? parentPoi?.grade ?? null;
  const stopSourceId = `${area.id}:${stop.id}`;
  const safeId = safeAudioId(stopSourceId);
  const voice = resolveChapterVoice('stop', linkedPoi ?? parentPoi, {
    areaId: area.id,
    areaName: area.name,
    stopName: stop.name,
  });
  const safeInput = {
    id: stopSourceId,
    name: stop.name,
    scenicAreaId: area.id,
    scenicAreaName: area.name,
    areaPoiId: area.poiId ?? null,
    linkedPoiId: stop.poiId ?? null,
    linkedPoiName: linkedPoi?.name ?? null,
    districts,
    category: linkedPoi?.category ?? parentPoi?.category ?? '景区游线子站',
    grade,
    role: stop.role ?? 'observation',
  };
  return {
    key: `stop:${stopSourceId}`,
    chapter: 'stop',
    sourceKind: 'scenic-stop',
    sourceId: stopSourceId,
    areaId: area.id,
    areaName: area.name,
    areaPoiId: area.poiId ?? null,
    stopId: stop.id,
    poiId: stop.poiId ?? null,
    safeId,
    name: stop.name,
    category: safeInput.category,
    grade,
    districts,
    zoneTag: area.name,
    productionStatus: parentPoi?.productionScope?.status ?? 'included-urban',
    voice,
    targetChars: spec.targetChars,
    minChars: spec.minChars,
    maxChars: spec.maxChars,
    audioPath: `assets/audio/guides-v2/stop/${safeId}.ogg`,
    safeInput,
    toneReference: buildToneReference(narrativesById, stop.poiId) ?? buildToneReference(narrativesById, area.poiId),
    validationPoi: {
      id: stopSourceId,
      name: stop.name,
      grade,
      districts,
      district: districts[0] ?? null,
    },
  };
}

export function packASourceHash(item) {
  const payload = {
    key: item.key,
    chapter: item.chapter,
    voice: item.voice,
    safeInput: item.safeInput,
  };
  return computeSourceHash(payload);
}

export function buildPackACatalog({
  poisRecords,
  narrativesDocument = null,
  photoLookouts = PHOTO_LOOKOUTS,
  scenicData = SCENIC_DATA,
} = {}) {
  if (!Array.isArray(poisRecords)) throw new TypeError('poisRecords 必须是数组');
  const poiById = new Map(poisRecords.map((poi) => [poi.id, poi]));
  const narrativesById = narrativesDocument?.byId ?? narrativesDocument ?? {};

  const locatedUrban = poisRecords
    .filter((poi) => hasUsableWorld(poi) && poi.productionScope?.status === 'included-urban')
    .sort(byId);
  const locatedOuter = poisRecords
    .filter((poi) => hasUsableWorld(poi) && poi.productionScope?.status !== 'included-urban')
    .sort(byId);
  const lookouts = photoLookouts.map(normalizePhotoLookout).sort(byId);

  const primaryTargets = [...locatedUrban, ...locatedOuter, ...lookouts];
  const core120 = selectPackACoreLandmarks(poisRecords, {
    limit: PACKA_CORE_LIMIT,
    photoLookouts,
    scenicData,
  });

  const primaryItems = primaryTargets.map((poi) => buildPoiChapterItem('primary', poi, poiById, narrativesById));
  const nightItems = core120.map((poi) => buildPoiChapterItem('night', poi, poiById, narrativesById));
  const deepItems = core120.map((poi) => buildPoiChapterItem('deep', poi, poiById, narrativesById));
  const stopItems = (scenicData?.areas ?? []).flatMap((area) => (
    (area.stops ?? []).map((stop) => buildStopItem(area, stop, poiById, narrativesById))
  ));

  const items = [...primaryItems, ...nightItems, ...deepItems, ...stopItems].map((item) => ({
    ...item,
    sourceHash: packASourceHash(item),
  }));

  const byKey = new Map(items.map((item) => [item.key, item]));
  const byChapter = {
    primary: items.filter((item) => item.chapter === 'primary'),
    night: items.filter((item) => item.chapter === 'night'),
    deep: items.filter((item) => item.chapter === 'deep'),
    stop: items.filter((item) => item.chapter === 'stop'),
  };

  return {
    items,
    byKey,
    byChapter,
    counts: {
      primary: byChapter.primary.length,
      night: byChapter.night.length,
      deep: byChapter.deep.length,
      stop: byChapter.stop.length,
      total: items.length,
      urbanLocated: locatedUrban.length,
      outerLocated: locatedOuter.length,
      photoLookouts: lookouts.length,
    },
  };
}

export function loadPackACatalog(rootDir) {
  const poisFile = path.join(rootDir, 'data', 'pois.json');
  const narrativesFile = path.join(rootDir, 'data', 'poi-narratives.json');
  const poisDoc = JSON.parse(readFileSync(poisFile, 'utf8'));
  const poisRecords = Array.isArray(poisDoc) ? poisDoc : poisDoc.records;
  let narrativesDocument = null;
  try {
    narrativesDocument = JSON.parse(readFileSync(narrativesFile, 'utf8'));
  } catch {
    narrativesDocument = null;
  }
  return buildPackACatalog({ poisRecords, narrativesDocument });
}

function addError(errors, code, field, message) {
  errors.push({ code, field, message });
}

function deduplicateErrors(errors) {
  const seen = new Set();
  return errors.filter((error) => {
    const sig = `${error.code}|${error.field}|${error.message}`;
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });
}

export function validatePackAGuideText(item, draft) {
  const errors = [];
  if (!item || typeof item !== 'object') {
    return { ok: false, errors: [{ code: 'R1', field: 'item', message: '导览任务条目缺失或无效' }] };
  }
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    return { ok: false, errors: [{ code: 'R1', field: 'draft', message: '稿件对象必填且必须是 JSON 对象' }] };
  }

  const spec = PACKA_CHAPTER_SPECS[item.chapter] ?? PACKA_CHAPTER_SPECS.primary;
  const minChars = item.minChars ?? spec.minChars;
  const maxChars = item.maxChars ?? spec.maxChars;

  const { transcript, ttsInstructions } = draft;
  if (typeof transcript !== 'string' || !transcript.trim()) {
    addError(errors, 'R1', 'transcript', 'transcript 必填且必须是非空字符串');
  } else {
    const length = [...transcript].length;
    if (length < minChars || length > maxChars) {
      addError(errors, 'R1', 'transcript', `字数为 ${length}，${item.chapter} 章节必须在 ${minChars}–${maxChars} 之间`);
    }
  }

  if (typeof ttsInstructions !== 'string' || !ttsInstructions.trim()) {
    addError(errors, 'R1', 'ttsInstructions', 'ttsInstructions 必填且必须是非空字符串');
  } else {
    const instLen = [...ttsInstructions.trim()].length;
    if (instLen < 12 || instLen > 240) {
      addError(errors, 'R1', 'ttsInstructions', `语气导演指令长度为 ${instLen}，必须在 12–240 之间`);
    }
    if (/[\r\n*#`]|https?:\/\//i.test(ttsInstructions)) {
      addError(errors, 'R10', 'ttsInstructions', 'ttsInstructions 不得包含换行、Markdown 或 URL');
    }
  }

  if (typeof transcript === 'string' && transcript.trim()) {
    const validationPoi = item.validationPoi ?? {
      id: item.sourceId ?? item.poiId ?? 'unknown',
      name: item.name ?? 'unknown',
      grade: item.grade ?? null,
      districts: item.districts ?? [],
      district: item.districts?.[0] ?? null,
    };

    const synthetic = {
      id: validationPoi.id,
      name: validationPoi.name,
      contentScope: NARRATIVE_CONTENT_SCOPE,
      factualSource: NARRATIVE_FACTUAL_SOURCE,
      tagline: transcript,
      culturalIntro: transcript,
      detail: transcript,
      stamp: transcript,
      stampNote: transcript,
      photoGuide: {
        visualFocus: transcript,
        framing: transcript,
        suggestedTime: item.chapter === 'night' ? 'night' : 'day',
        timeReason: transcript,
      },
    };

    const inherited = validateNarrativeEntry(synthetic, validationPoi).errors
      .filter((error) => /^R(?:2|3|4|5|6|7|8|9|10)$/.test(error.code))
      .map((error) => ({ ...error, field: 'transcript' }));
    errors.push(...inherited);

    const brands = [...transcript.matchAll(new RegExp(COMMERCIAL_BRAND_PATTERN.source, 'g'))].map((m) => m[0]);
    if (brands.length) {
      addError(errors, 'R11', 'transcript', `不得虚构或植入商业品牌：${[...new Set(brands)].join('、')}`);
    }

    const cliches = [...transcript.matchAll(new RegExp(CLICHE_REGEX.source, 'g'))].map((m) => m[0]);
    if (cliches.length) {
      addError(errors, 'R14', 'transcript', `不得使用高频套话或景区广播腔：${[...new Set(cliches)].join('、')}`);
    }
  }

  return { ok: errors.length === 0, errors: deduplicateErrors(errors) };
}

export function estimatePackACostUsd(catalog, {
  textModel = PACKA_DEFAULT_TEXT_MODEL,
  ttsModel = PACKA_DEFAULT_TTS_MODEL,
  batch = true,
  includePolish = false,
  secondsPerChar = PACKA_SECONDS_PER_CHAR,
  opusKbps = PACKA_OPUS_KBPS,
} = {}) {
  const chapters = {};
  let totalCount = 0;
  let totalCharacters = 0;
  let totalMinutes = 0;
  let totalDraftTextUsd = 0;
  let totalPolishTextUsd = 0;
  let totalTtsUsd = 0;

  for (const chapter of ['primary', 'night', 'deep', 'stop']) {
    const spec = PACKA_CHAPTER_SPECS[chapter];
    const count = catalog?.byChapter?.[chapter]?.length ?? 0;
    const characters = count * spec.targetChars;
    const minutes = characters * secondsPerChar / 60;
    const draftTextUsd = estimateCostUsd({
      model: textModel,
      count,
      batch,
      avgInputTokens: spec.avgInputTokens,
      avgOutputTokens: spec.avgOutputTokens,
    });
    const polishTextUsd = includePolish ? estimateCostUsd({
      model: textModel,
      count,
      batch,
      avgInputTokens: Math.round(spec.avgInputTokens * 1.15),
      avgOutputTokens: spec.avgOutputTokens,
    }) : 0;
    const ttsUsd = estimateTtsCostUsd({ ttsModel, characters, minutes });
    const opusMb = minutes * 60 * (opusKbps * 1000) / 8 / 1_000_000;

    chapters[chapter] = {
      chapter,
      label: spec.label,
      count,
      targetChars: spec.targetChars,
      characters,
      minutes,
      draftTextUsd,
      polishTextUsd,
      textUsd: draftTextUsd + polishTextUsd,
      ttsUsd,
      totalUsd: draftTextUsd + polishTextUsd + ttsUsd,
      opusMb,
    };

    totalCount += count;
    totalCharacters += characters;
    totalMinutes += minutes;
    totalDraftTextUsd += draftTextUsd;
    totalPolishTextUsd += polishTextUsd;
    totalTtsUsd += ttsUsd;
  }

  const totalTextUsd = totalDraftTextUsd + totalPolishTextUsd;
  const totalOpusMb = totalMinutes * 60 * (opusKbps * 1000) / 8 / 1_000_000;

  return {
    textModel,
    ttsModel,
    batch,
    includePolish,
    chapters,
    total: {
      count: totalCount,
      characters: totalCharacters,
      minutes: totalMinutes,
      draftTextUsd: totalDraftTextUsd,
      polishTextUsd: totalPolishTextUsd,
      textUsd: totalTextUsd,
      ttsUsd: totalTtsUsd,
      totalUsd: totalTextUsd + totalTtsUsd,
      opusMb: totalOpusMb,
    },
  };
}

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}
