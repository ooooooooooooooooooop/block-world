import { readFileSync } from 'node:fs';
import path from 'node:path';
import { computeSourceHash, estimateCostUsd } from './poi-narratives-validator.mjs';
import { estimateTtsCostUsd } from './pack2-validator.mjs';
import {
  AUDIO_GUIDE_ALIASES,
  PACKA_CHAPTER_SPECS,
  PACKA_CONTENT_SCOPE,
  PACKA_DEFAULT_TEXT_MODEL,
  PACKA_DEFAULT_TTS_MODEL,
  PACKA_FACTUAL_SOURCE,
  PACKA_SECONDS_PER_CHAR,
  buildPackACatalog,
  safeAudioId,
  sha256Hex,
  validatePackAGuideText,
} from './packA-guides-catalog.mjs';

export {
  AUDIO_GUIDE_ALIASES,
  PACKA_CONTENT_SCOPE,
  PACKA_DEFAULT_TEXT_MODEL,
  PACKA_DEFAULT_TTS_MODEL,
  PACKA_FACTUAL_SOURCE,
  PACKA_SECONDS_PER_CHAR,
  safeAudioId,
  sha256Hex,
};

export const PACKEF_PROMPT_VERSION = 'v1-packEF';
export const PACKEF_SCHEMA_VERSION = 1;
export const PACKEF_EN_SECONDS_PER_CHAR = 0.065;
export const PACKEF_EN_TARGET_WORDS = 145;
export const PACKEF_EN_MIN_WORDS = 90;
export const PACKEF_EN_MAX_WORDS = 200;
export const PACKEF_EN_PROMPT_MIN_WORDS = 120;
export const PACKEF_EN_PROMPT_MAX_WORDS = 170;

export const PACKEF_CHAPTER_SPECS = Object.freeze({
  night: Object.freeze({ ...PACKA_CHAPTER_SPECS.night, pack: 'E', language: 'zh-CN' }),
  deep: Object.freeze({ ...PACKA_CHAPTER_SPECS.deep, pack: 'E', language: 'zh-CN' }),
  en: Object.freeze({
    chapter: 'en',
    label: 'English cultural guide',
    pack: 'F',
    language: 'en',
    targetWords: PACKEF_EN_TARGET_WORDS,
    minWords: PACKEF_EN_MIN_WORDS,
    maxWords: PACKEF_EN_MAX_WORDS,
    voices: Object.freeze(['marin', 'cedar', 'sage']),
    avgInputTokens: 1450,
    avgOutputTokens: 360,
  }),
  'en-stop': Object.freeze({
    chapter: 'en-stop',
    label: 'English scenic-route stop guide',
    pack: 'F',
    language: 'en',
    targetWords: PACKEF_EN_TARGET_WORDS,
    minWords: PACKEF_EN_MIN_WORDS,
    maxWords: PACKEF_EN_MAX_WORDS,
    voices: Object.freeze(['marin', 'cedar', 'sage']),
    avgInputTokens: 1320,
    avgOutputTokens: 360,
  }),
});

export const PACKEF_EN_CLICHE_PATTERNS = Object.freeze([
  'welcome to',
  'step back in time',
  'hidden gem',
  'journey through time',
  'rich tapestry',
  'something for everyone',
  'immerse yourself',
  'must-see',
  'must see',
  'must-visit',
  'must visit',
  'unforgettable experience',
  'a testament to',
]);

const EN_CLICHE_REGEX = new RegExp(
  `\\b(?:${PACKEF_EN_CLICHE_PATTERNS
    .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'))
    .join('|')})\\b`,
  'gi',
);

const EN_COMMERCIAL_BRAND_PATTERN = /\b(?:Starbucks|McDonald'?s|KFC|Luckin Coffee|Haidilao)\b|茶颜悦色|文和友|费大厨|笨萝卜|黑色经典/gi;
const EN_COORDINATE_PATTERN = /\b(?:GPS|WGS\s*84|latitude|longitude|coordinates?)\b|\b(?:[NnSs])\s*\d{1,2}(?:\.\d+)?\s*[°º]|\b(?:[EW])\s*\d{1,3}(?:\.\d+)?\s*[°º]|\b(?:2[7-9]|11[1-4])\.\d{2,}\s*[,，]\s*(?:2[7-9]|11[1-4])\.\d{2,}/gi;
const EN_ADDRESS_TRANSIT_PATTERN = /\b\d+\s+(?:[A-Za-z]+\s+){0,4}(?:Road|Street|Avenue|Lane|Alley)\b|\b(?:metro|subway)\s+(?:line\s+)?\d+\b|\bbus\s+(?:route\s+)?\d+\b|\bexit\s+\d+\b/gi;
const EN_TICKET_PATTERN = /\b(?:tickets?|ticket\s+price|admission(?:\s+fee)?|entry\s+fee|entrance\s+fee|booking\s+fee|reservations?|book(?:ing)?\s+(?:a\s+)?tickets?|free\s+(?:entry|admission)|free\s+of\s+charge)\b|(?:RMB|CNY|¥|\$)\s*\d+|\b\d+\s*(?:RMB|CNY|yuan)\b/gi;
const EN_HOURS_PATTERN = /\b(?:opening|business|visiting)\s+hours\b|\bopen(?:s|ed)?\s+(?:daily|from|at|until|around\s+the\s+clock|24\s+hours)\b|\bclosed\s+(?:at|from|until)\b|\b\d{1,2}:\d{2}\s*(?:a\.?\s?m\.?|p\.?\s?m\.?)?\b|\b24-hour\s+opening\b/gi;
const EN_MEASUREMENT_PATTERN = /\b(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand)\s*(?:square\s+)?(?:meters?|metres?|kilometers?|kilometres?|hectares?|acres?|feet|foot|ft\.?|miles?|mi\.?|km\.?|m\.?)\b|\b\d+\s*(?:storey|storeys|story|stories|floors?)\b|\b(?:altitude|elevation|floor\s+area|covers\s+an\s+area)\b/gi;
const EN_UNVERIFIED_ACCESS_PATTERN = /\b(?:enter|entering|access)\s+(?:through|via)\s+(?:the\s+)?(?:north|south|east|west|main|side|rear)\s+(?:gate|entrance)\b|\b1\s*:\s*1\s+(?:replica|reconstruction)\b|\b(?:exact|full-scale)\s+replica\b|\bstep\s+inside\s+the\s+(?:museum|hall|gallery|exhibition|interior)\b/gi;

const MODERN_RIVERFRONT_PATTERN = /平和堂|国金|五一|黄兴|商圈|广场|步行街|湘江|滨江|江岸|江边|码头|大桥|摩天轮|梅溪湖|洋湖|后湖|艺术|剧场|音乐厅|美术馆|海洋|海底|世界之窗|方特|电影小镇|创意/;
const HISTORIC_CULTURAL_PATTERN = /书院|博物馆|故居|古镇|文庙|古城|城墙|天心阁|遗址|寺|庙|宫|塔|亭|阁|纪念馆|烈士|老街|古街|历史|文物|窑|岳麓山|麓山/;

function addError(errors, code, field, message) {
  errors.push({ code, field, message });
}

function scanEnglishPattern(errors, code, transcript, pattern, message) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const matches = [...transcript.matchAll(new RegExp(pattern.source, flags))].map((match) => match[0]);
  if (matches.length) addError(errors, code, 'transcript', `${message}：${[...new Set(matches)].join('、')}`);
}

export function countEnglishWords(text) {
  if (typeof text !== 'string' || !text.trim()) return 0;
  return text.trim().match(/[A-Za-z]+(?:['’-][A-Za-z]+)*|\d+(?:\.\d+)?/g)?.length ?? 0;
}

function resolveEnglishVoice(item) {
  const text = `${item.name ?? ''} ${item.category ?? ''} ${item.areaName ?? ''}`;
  if (HISTORIC_CULTURAL_PATTERN.test(text) || /博物馆|故居|历史|寺庙|雕塑地标|A级景区/.test(String(item.category ?? ''))) {
    return 'cedar';
  }
  if (item.isPhotoLookout || MODERN_RIVERFRONT_PATTERN.test(text) || /湖泊游览区|洲岛景区|城市公共空间|主题游览区/.test(String(item.category ?? ''))) {
    return 'marin';
  }
  return 'sage';
}

function cloneChapterItem(base, chapter) {
  const spec = PACKEF_CHAPTER_SPECS[chapter];
  const isEnglish = spec.language === 'en';
  const isStop = chapter === 'en-stop';
  const safeId = base.safeId ?? safeAudioId(base.sourceId);
  const item = {
    ...base,
    pack: spec.pack,
    language: spec.language,
    key: `${chapter}:${base.sourceId}`,
    chapter,
    voice: isEnglish ? resolveEnglishVoice(base) : base.voice,
    audioPath: isEnglish
      ? `assets/audio/guides-en/${isStop ? `stop-${safeId}` : safeId}.ogg`
      : `assets/audio/guides-v2/${chapter}/${safeId}.ogg`,
    safeInput: base.safeInput,
    toneReference: base.toneReference,
  };
  if (isEnglish) {
    item.targetWords = spec.targetWords;
    item.minWords = spec.minWords;
    item.maxWords = spec.maxWords;
    delete item.targetChars;
    delete item.minChars;
    delete item.maxChars;
  } else {
    item.targetChars = spec.targetChars;
    item.minChars = spec.minChars;
    item.maxChars = spec.maxChars;
  }
  return item;
}

function cloneRemainingChineseItem(primaryItem, chapter) {
  const spec = PACKEF_CHAPTER_SPECS[chapter];
  const text = `${primaryItem.name ?? ''} ${primaryItem.category ?? ''}`;
  let voice;
  if (chapter === 'night') {
    voice = primaryItem.sourceKind === 'photo-lookout' || MODERN_RIVERFRONT_PATTERN.test(text)
      || /湖泊游览区|洲岛景区|城市公共空间|主题游览区/.test(String(primaryItem.category ?? ''))
      ? 'marin'
      : 'ballad';
  } else {
    voice = HISTORIC_CULTURAL_PATTERN.test(text)
      || /博物馆|故居|历史|寺庙|雕塑地标|A级景区/.test(String(primaryItem.category ?? ''))
      ? 'cedar'
      : 'ash';
  }
  const item = cloneChapterItem(primaryItem, chapter);
  item.voice = voice;
  item.targetChars = spec.targetChars;
  item.minChars = spec.minChars;
  item.maxChars = spec.maxChars;
  return item;
}

export function packEFSourceHash(item) {
  return computeSourceHash({
    key: item.key,
    pack: item.pack,
    chapter: item.chapter,
    language: item.language,
    voice: item.voice,
    safeInput: item.safeInput,
  });
}

export function buildPackEFCatalog(options = {}) {
  const packA = buildPackACatalog(options);
  const existingNightIds = new Set(packA.byChapter.night.map((item) => item.sourceId));
  const existingDeepIds = new Set(packA.byChapter.deep.map((item) => item.sourceId));
  const remainingPrimary = packA.byChapter.primary.filter((item) => (
    !existingNightIds.has(item.sourceId) && !existingDeepIds.has(item.sourceId)
  ));

  const packE = remainingPrimary.flatMap((item) => (
    ['night', 'deep'].map((chapter) => cloneRemainingChineseItem(item, chapter))
  ));
  const packF = [
    ...packA.byChapter.night.map((item) => cloneChapterItem(item, 'en')),
    ...packA.byChapter.stop.map((item) => cloneChapterItem(item, 'en-stop')),
  ];
  const items = [...packE, ...packF].map((item) => ({ ...item, sourceHash: packEFSourceHash(item) }));
  const byChapter = Object.fromEntries(Object.keys(PACKEF_CHAPTER_SPECS).map((chapter) => (
    [chapter, items.filter((item) => item.chapter === chapter)]
  )));

  const threeChapterIds = new Set([
    ...packA.byChapter.night.map((item) => item.sourceId),
    ...byChapter.night.map((item) => item.sourceId),
  ]);

  return {
    packA,
    items,
    byKey: new Map(items.map((item) => [item.key, item])),
    byPack: { E: packE.map((item) => items.find((candidate) => candidate.key === item.key)), F: packF.map((item) => items.find((candidate) => candidate.key === item.key)) },
    byChapter,
    remainingPrimaryIds: remainingPrimary.map((item) => item.sourceId),
    counts: {
      packE: packE.length,
      packF: packF.length,
      total: items.length,
      night: byChapter.night.length,
      deep: byChapter.deep.length,
      en: byChapter.en.length,
      enStop: byChapter['en-stop'].length,
      remainingLocatedPois: remainingPrimary.length,
      threeChapterPoisAfterMerge: threeChapterIds.size,
      originalManifestTotal: packA.counts.total,
      mergedManifestCatalogTotal: packA.counts.total + packE.length,
    },
  };
}

export function loadPackEFCatalog(rootDir) {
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
  return buildPackEFCatalog({ poisRecords, narrativesDocument });
}

function validateEnglishGrade(item, transcript, errors) {
  const mentions = [...transcript.matchAll(/\b([1-5])A(?:-rated|\s+rated|\s+scenic)?\b/gi)];
  const expected = String(item.grade ?? '').match(/[1-5]/)?.[0] ?? null;
  const invalid = mentions.filter((match) => !expected || match[1] !== expected);
  if (invalid.length) {
    addError(errors, 'R6', 'transcript', `英文 A 级评级必须与源数据一致：${invalid.map((match) => match[0]).join('、')}`);
  }
}

export function validatePackEFDraft(item, draft) {
  if (!item || typeof item !== 'object') {
    return { ok: false, errors: [{ code: 'R1', field: 'item', message: '导览任务条目缺失或无效' }] };
  }
  if (item.chapter === 'night' || item.chapter === 'deep') {
    return validatePackAGuideText(item, draft);
  }
  if (item.chapter !== 'en' && item.chapter !== 'en-stop') {
    return { ok: false, errors: [{ code: 'R1', field: 'chapter', message: `未知包 E/F 章节：${item.chapter}` }] };
  }
  const errors = [];
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    return { ok: false, errors: [{ code: 'R1', field: 'draft', message: '稿件对象必填且必须是 JSON 对象' }] };
  }

  const { transcript, ttsInstructions } = draft;
  if (typeof transcript !== 'string' || !transcript.trim()) {
    addError(errors, 'R1', 'transcript', 'transcript 必填且必须是非空英文字符串');
  } else {
    const words = countEnglishWords(transcript);
    if (words < item.minWords || words > item.maxWords) {
      addError(errors, 'R1', 'transcript', `英文词数为 ${words}，必须在 ${item.minWords}–${item.maxWords} 之间`);
    }
    if (/[\r\n*#`]|https?:\/\//i.test(transcript)) {
      addError(errors, 'R10', 'transcript', '英文 transcript 不得包含换行、Markdown 或 URL');
    }
    scanEnglishPattern(errors, 'R14', transcript, EN_CLICHE_REGEX, '不得使用英文模板腔或陈词滥调');
    scanEnglishPattern(errors, 'R2', transcript, EN_COORDINATE_PATTERN, '不得编造或提及 GPS、经纬度与坐标');
    scanEnglishPattern(errors, 'R3', transcript, EN_ADDRESS_TRANSIT_PATTERN, '不得编造门牌地址或具体公共交通路线出口');
    scanEnglishPattern(errors, 'R4', transcript, EN_TICKET_PATTERN, '不得断言票价、预约或收费信息');
    scanEnglishPattern(errors, 'R5', transcript, EN_HOURS_PATTERN, '不得断言开放、营业或关闭时间');
    scanEnglishPattern(errors, 'R7', transcript, EN_MEASUREMENT_PATTERN, '不得编造具体尺寸、距离、面积、海拔或楼层');
    scanEnglishPattern(errors, 'R8', transcript, EN_UNVERIFIED_ACCESS_PATTERN, '不得断言具体入口、完整复刻或未核实入内参观');
    scanEnglishPattern(errors, 'R11', transcript, EN_COMMERCIAL_BRAND_PATTERN, '不得虚构或植入商业品牌');
    validateEnglishGrade(item, transcript, errors);
  }

  if (typeof ttsInstructions !== 'string' || !ttsInstructions.trim()) {
    addError(errors, 'R1', 'ttsInstructions', 'ttsInstructions 必填且必须是非空英文导演指令');
  } else {
    const length = [...ttsInstructions.trim()].length;
    if (length < 12 || length > 240) {
      addError(errors, 'R1', 'ttsInstructions', `英文语气导演指令长度为 ${length}，必须在 12–240 个字符之间`);
    }
    if (/[\r\n*#`]|https?:\/\//i.test(ttsInstructions)) {
      addError(errors, 'R10', 'ttsInstructions', 'ttsInstructions 不得包含换行、Markdown 或 URL');
    }
  }
  return { ok: errors.length === 0, errors };
}

export function estimatePackEFCostUsd(catalog, {
  textModel = PACKA_DEFAULT_TEXT_MODEL,
  ttsModel = PACKA_DEFAULT_TTS_MODEL,
  batch = true,
} = {}) {
  const chapters = {};
  const total = {
    count: 0,
    characters: 0,
    minutes: 0,
    textUsd: 0,
    ttsUsd: 0,
    totalUsd: 0,
    opusMb: 0,
  };
  for (const [chapter, spec] of Object.entries(PACKEF_CHAPTER_SPECS)) {
    const count = catalog?.byChapter?.[chapter]?.length ?? 0;
    const isEnglish = spec.language === 'en';
    const targetUnits = isEnglish ? spec.targetWords : spec.targetChars;
    const characters = isEnglish ? count * spec.targetWords * 6 : count * spec.targetChars;
    const minutes = isEnglish
      ? count * spec.targetWords / 150
      : characters * PACKA_SECONDS_PER_CHAR / 60;
    const textUsd = estimateCostUsd({
      model: textModel,
      count,
      batch,
      avgInputTokens: spec.avgInputTokens,
      avgOutputTokens: spec.avgOutputTokens,
    });
    const ttsUsd = estimateTtsCostUsd({ ttsModel, characters, minutes });
    const opusMb = minutes * 60 * 24_000 / 8 / 1_000_000;
    chapters[chapter] = {
      chapter,
      pack: spec.pack,
      count,
      targetUnits,
      characters,
      minutes,
      textUsd,
      ttsUsd,
      totalUsd: textUsd + ttsUsd,
      opusMb,
    };
    total.count += count;
    total.characters += characters;
    total.minutes += minutes;
    total.textUsd += textUsd;
    total.ttsUsd += ttsUsd;
    total.totalUsd += textUsd + ttsUsd;
    total.opusMb += opusMb;
  }
  return { textModel, ttsModel, batch, chapters, total };
}
