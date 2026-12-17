import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  CONTENT_SCOPE as NARRATIVE_CONTENT_SCOPE,
  FACTUAL_SOURCE as NARRATIVE_FACTUAL_SOURCE,
  NARRATIVE_SCHEMA_VERSION,
  buildSafePoiInput,
  computeSourceHash,
  estimateCostUsd,
} from './poi-narratives-validator.mjs';
import { estimateTtsCostUsd } from './pack2-validator.mjs';
import {
  AUDIO_GUIDE_ALIASES,
  PACKA_CONTENT_SCOPE,
  PACKA_DEFAULT_TEXT_MODEL,
  PACKA_DEFAULT_TTS_MODEL,
  PACKA_FACTUAL_SOURCE,
  PACKEF_CHAPTER_SPECS,
  PACKEF_EN_CLICHE_PATTERNS,
  PACKEF_EN_MAX_WORDS,
  PACKEF_EN_MIN_WORDS,
  PACKEF_EN_PROMPT_MAX_WORDS,
  PACKEF_EN_PROMPT_MIN_WORDS,
  PACKEF_EN_SECONDS_PER_CHAR,
  PACKEF_EN_TARGET_WORDS,
  buildPackEFCatalog,
  countEnglishWords,
  safeAudioId,
  sha256Hex,
  validatePackEFDraft,
} from './packEF-guides-catalog.mjs';
import {
  PACKC_CONTENT_SCOPE,
  PACKC_FACTUAL_SOURCE,
  PACKC_RADIO_ROUTES,
  PACKC_SCHEMA_VERSION,
} from './packC-stories-catalog.mjs';

export {
  AUDIO_GUIDE_ALIASES,
  NARRATIVE_CONTENT_SCOPE,
  NARRATIVE_FACTUAL_SOURCE,
  NARRATIVE_SCHEMA_VERSION,
  PACKA_CONTENT_SCOPE,
  PACKA_DEFAULT_TEXT_MODEL,
  PACKA_DEFAULT_TTS_MODEL,
  PACKA_FACTUAL_SOURCE,
  PACKC_CONTENT_SCOPE,
  PACKC_FACTUAL_SOURCE,
  PACKC_SCHEMA_VERSION,
  PACKEF_EN_PROMPT_MAX_WORDS,
  PACKEF_EN_PROMPT_MIN_WORDS,
  PACKEF_EN_SECONDS_PER_CHAR,
  countEnglishWords,
  safeAudioId,
  sha256Hex,
};

export const PACKG_PROMPT_VERSION = 'v1-packG';
export const PACKG_DEFAULT_TEXT_MODEL = PACKA_DEFAULT_TEXT_MODEL;
export const PACKG_DEFAULT_TTS_MODEL = PACKA_DEFAULT_TTS_MODEL;

export const PACKG_HOSTS_EN = Object.freeze({
  marin: Object.freeze({
    voice: 'marin',
    speaker: 'Lin Xi',
    role: 'Star City Walk Radio co-host with a bright, attentive voice tuned to street light, footsteps, and everyday soundscapes.',
  }),
  cedar: Object.freeze({
    voice: 'cedar',
    speaker: 'Zhou Nan',
    role: 'Star City Walk Radio co-host with a warm, grounded voice rooted in Xiang river history and neighborhood memory.',
  }),
});

export const PACKG_RADIO_EN_SPECS = Object.freeze({
  minWords: 110,
  maxWords: 220,
  targetWords: 165,
  minTurns: 4,
  maxTurns: 4,
  turnMinWords: 14,
  turnMaxWords: 80,
  avgInputTokens: 1320,
  avgOutputTokens: 520,
});

export const PACKG_NARRATIVE_EN_SPECS = Object.freeze({
  avgInputTokens: 980,
  avgOutputTokens: 340,
});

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

function scanEnglishRules(errors, field, text, expectedGrade = null) {
  if (/[\r\n*#`]|https?:\/\//i.test(text)) {
    addError(errors, 'R10', field, '不得包含换行、Markdown 或 URL');
  }
  for (const [code, pattern, msg] of [
    ['R14', EN_CLICHE_REGEX, '不得使用英文模板腔或陈词滥调'],
    ['R2', EN_COORDINATE_PATTERN, '不得编造或提及 GPS、经纬度与坐标'],
    ['R3', EN_ADDRESS_TRANSIT_PATTERN, '不得编造门牌地址或公共交通路线出口'],
    ['R4', EN_TICKET_PATTERN, '不得断言票价、预约或收费信息'],
    ['R5', EN_HOURS_PATTERN, '不得断言开放、营业或关闭时间'],
    ['R7', EN_MEASUREMENT_PATTERN, '不得编造具体尺寸、距离、面积、海拔或楼层'],
    ['R8', EN_UNVERIFIED_ACCESS_PATTERN, '不得断言具体入口、完整复刻或未核实入内参观'],
    ['R11', EN_COMMERCIAL_BRAND_PATTERN, '不得虚构或植入商业品牌'],
  ]) {
    const matches = [...text.matchAll(new RegExp(pattern.source, 'gi'))].map((m) => m[0]);
    if (matches.length) addError(errors, code, field, `${msg}：${[...new Set(matches)].join('、')}`);
  }
  const gradeMentions = [...text.matchAll(/\b([1-5])A(?:-rated|\s+rated|\s+scenic)?\b/gi)];
  const expected = String(expectedGrade ?? '').match(/[1-5]/)?.[0] ?? null;
  const invalidGrades = gradeMentions.filter((m) => !expected || m[1] !== expected);
  if (invalidGrades.length) {
    addError(errors, 'R6', field, `英文 A 级评级必须与源数据一致：${invalidGrades.map((m) => m[0]).join('、')}`);
  }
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

export function packGSourceHash(item) {
  return computeSourceHash({
    key: item.key,
    subpack: item.subpack,
    chapter: item.chapter,
    voice: item.voice ?? null,
    safeInput: item.safeInput,
  });
}

export function buildPackGCatalog({ poisRecords, narrativesDocument = null, walkStoriesDocument = null } = {}) {
  const packEF = buildPackEFCatalog({ poisRecords, narrativesDocument });
  const poiById = new Map((Array.isArray(poisRecords) ? poisRecords : []).map((poi) => [poi.id, poi]));
  const zhStoriesByRoute = new Map(
    (Array.isArray(walkStoriesDocument?.routes) ? walkStoriesDocument.routes : []).map((r) => [r.routeId, r]),
  );

  // G1: 剩余 282 处城区景点英文导览
  const remainingPrimarySet = new Set(packEF.remainingPrimaryIds);
  const g1Items = packEF.packA.byChapter.primary
    .filter((item) => remainingPrimarySet.has(item.sourceId))
    .map((base) => {
      const safeId = base.safeId ?? safeAudioId(base.sourceId);
      const item = {
        ...base,
        subpack: 'G1',
        pack: 'G',
        language: 'en',
        key: `en:${base.sourceId}`,
        chapter: 'en',
        voice: resolveEnglishVoice(base),
        audioPath: `assets/audio/guides-en/${safeId}.ogg`,
        targetWords: PACKEF_EN_TARGET_WORDS,
        minWords: PACKEF_EN_MIN_WORDS,
        maxWords: PACKEF_EN_MAX_WORDS,
      };
      delete item.targetChars;
      delete item.minChars;
      delete item.maxChars;
      return { ...item, sourceHash: packGSourceHash(item) };
    });

  // G2: 12 条路线 × 9 集 = 108 集英文双人漫步电台
  const g2Items = [];
  for (const route of PACKC_RADIO_ROUTES) {
    const zhRoute = zhStoriesByRoute.get(route.routeId);
    const zhEpisodeByCode = new Map(
      (Array.isArray(zhRoute?.episodes) ? zhRoute.episodes : []).map((ep) => [ep.episodeCode, ep]),
    );
    for (const plan of route.episodePlans) {
      const focusPoi = poiById.get(plan.focusPoiId) ?? null;
      const zhEp = zhEpisodeByCode.get(plan.episodeCode) ?? null;
      const safeInput = {
        routeId: route.routeId,
        routeTitleZh: route.title,
        routeSubtitleZh: route.subtitle,
        routeThemeZh: route.theme,
        routeMoodZh: route.mood,
        episodeNumber: plan.episodeNumber,
        episodeCode: plan.episodeCode,
        focusPoi: focusPoi ? buildSafePoiInput(focusPoi, poiById) : { id: plan.focusPoiId, name: plan.focusPoiId },
        angleZh: plan.angle,
        timeMood: plan.timeMood,
        zhTitleRef: zhEp?.title ?? null,
        zhSummaryRef: zhEp?.summary ?? null,
      };
      const key = `radio-en:${route.routeId}:${plan.episodeCode}`;
      const item = {
        key,
        subpack: 'G2',
        pack: 'G',
        chapter: 'radio-en',
        language: 'en',
        routeId: route.routeId,
        routeTitleZh: route.title,
        routeThemeZh: route.theme,
        routeMoodZh: route.mood,
        scenicAreaId: route.scenicAreaId,
        poiIds: [...route.poiIds],
        episodeNumber: plan.episodeNumber,
        episodeCode: plan.episodeCode,
        focusPoiId: plan.focusPoiId,
        focusPoiName: focusPoi?.name ?? plan.focusPoiId,
        grade: focusPoi?.grade ?? null,
        timeMood: plan.timeMood,
        safeInput,
      };
      g2Items.push({ ...item, sourceHash: packGSourceHash(item) });
    }
  }

  // G3: 503 条全城景点英文图鉴文案
  const zhNarrById = narrativesDocument?.byId ?? {};
  const g3Items = (Array.isArray(poisRecords) ? poisRecords : []).map((poi) => {
    const zhNarr = zhNarrById[poi.id] ?? null;
    const safeInput = {
      ...buildSafePoiInput(poi, poiById),
      zhTaglineRef: zhNarr?.tagline ?? null,
      zhStampRef: zhNarr?.stamp ?? null,
      zhSuggestedTimeRef: zhNarr?.photoGuide?.suggestedTime ?? null,
    };
    const item = {
      key: `narrative-en:${poi.id}`,
      subpack: 'G3',
      pack: 'G',
      chapter: 'narrative-en',
      language: 'en',
      sourceId: poi.id,
      name: poi.name,
      category: poi.category ?? null,
      grade: poi.grade ?? null,
      districts: safeInput.districts,
      safeInput,
    };
    return { ...item, sourceHash: packGSourceHash(item) };
  });

  const items = [...g1Items, ...g2Items, ...g3Items];
  const pilotKeys = [
    g1Items[0]?.key,
    'radio-en:wuyi-old-street:ep01',
    'narrative-en:cs-a-2025-0022',
  ].filter(Boolean);

  return {
    items,
    byKey: new Map(items.map((item) => [item.key, item])),
    bySubpack: { G1: g1Items, G2: g2Items, G3: g3Items },
    pilotKeys,
    counts: {
      G1: g1Items.length,
      G2: g2Items.length,
      G2Clips: g2Items.length * 4,
      G3: g3Items.length,
      total: items.length,
      mergedGuidesEnTotal: 166 + g1Items.length,
    },
  };
}

export function loadPackGCatalog(rootDir) {
  const poisDoc = JSON.parse(readFileSync(path.join(rootDir, 'data', 'pois.json'), 'utf8'));
  const poisRecords = Array.isArray(poisDoc) ? poisDoc : poisDoc.records;
  let narrativesDocument = null;
  let walkStoriesDocument = null;
  try {
    narrativesDocument = JSON.parse(readFileSync(path.join(rootDir, 'data', 'poi-narratives.json'), 'utf8'));
  } catch {
    narrativesDocument = null;
  }
  try {
    walkStoriesDocument = JSON.parse(readFileSync(path.join(rootDir, 'data', 'walk-stories.json'), 'utf8'));
  } catch {
    walkStoriesDocument = null;
  }
  return buildPackGCatalog({ poisRecords, narrativesDocument, walkStoriesDocument });
}

export function validatePackGRadioEn(item, draft) {
  const errors = [];
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    return { ok: false, errors: [{ code: 'R1', field: 'draft', message: '电台稿件必须是 JSON 对象' }] };
  }
  for (const [field, minW, maxW] of [
    ['routeTitleEn', 2, 12],
    ['title', 3, 16],
    ['summary', 10, 42],
  ]) {
    const val = draft[field];
    if (typeof val !== 'string' || !val.trim()) {
      addError(errors, 'R1', field, `${field} 必填且不能为空`);
    } else {
      const w = countEnglishWords(val);
      if (w < minW || w > maxW) addError(errors, 'R1', field, `${field} 词数为 ${w}，需在 ${minW}–${maxW} 之间`);
      scanEnglishRules(errors, field, val, item.grade);
    }
  }
  if (!Array.isArray(draft.turns) || draft.turns.length !== PACKG_RADIO_EN_SPECS.minTurns) {
    addError(errors, 'R1', 'turns', `turns 必须包含恰好 ${PACKG_RADIO_EN_SPECS.minTurns} 轮对话`);
  } else {
    let totalWords = 0;
    const voicesSeen = new Set();
    draft.turns.forEach((turn, idx) => {
      const prefix = `turns[${idx}]`;
      if (!turn || typeof turn !== 'object') {
        addError(errors, 'R1', prefix, '对话轮次必须是对象');
        return;
      }
      if (!['marin', 'cedar'].includes(turn.voice)) {
        addError(errors, 'R1', `${prefix}.voice`, 'voice 必须为 marin 或 cedar');
      } else {
        voicesSeen.add(turn.voice);
      }
      if (typeof turn.text !== 'string' || !turn.text.trim()) {
        addError(errors, 'R1', `${prefix}.text`, '对白不能为空');
      } else {
        const w = countEnglishWords(turn.text);
        totalWords += w;
        if (w < PACKG_RADIO_EN_SPECS.turnMinWords || w > PACKG_RADIO_EN_SPECS.turnMaxWords) {
          addError(errors, 'R1', `${prefix}.text`, `单轮词数为 ${w}，需在 ${PACKG_RADIO_EN_SPECS.turnMinWords}–${PACKG_RADIO_EN_SPECS.turnMaxWords} 之间`);
        }
        scanEnglishRules(errors, `${prefix}.text`, turn.text, item.grade);
      }
      if (typeof turn.ttsInstructions !== 'string' || turn.ttsInstructions.trim().length < 12 || turn.ttsInstructions.trim().length > 220) {
        addError(errors, 'R1', `${prefix}.ttsInstructions`, 'ttsInstructions 长度需在 12–220 字符之间');
      }
    });
    if (voicesSeen.size < 2) addError(errors, 'R1', 'turns', '必须由 marin 与 cedar 两位主播共同主持');
    if (totalWords < PACKG_RADIO_EN_SPECS.minWords || totalWords > PACKG_RADIO_EN_SPECS.maxWords) {
      addError(errors, 'R1', 'turns', `全集总词数为 ${totalWords}，需在 ${PACKG_RADIO_EN_SPECS.minWords}–${PACKG_RADIO_EN_SPECS.maxWords} 之间`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function validatePackGNarrativeEn(item, draft) {
  const errors = [];
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    return { ok: false, errors: [{ code: 'R1', field: 'draft', message: '图鉴稿件必须是 JSON 对象' }] };
  }
  for (const [field, minW, maxW] of [
    ['englishName', 1, 14],
    ['tagline', 5, 22],
    ['culturalIntro', 28, 85],
    ['detail', 8, 28],
    ['stamp', 2, 6],
    ['stampNote', 6, 22],
  ]) {
    const val = draft[field];
    if (typeof val !== 'string' || !val.trim()) {
      addError(errors, 'R1', field, `${field} 必填且不能为空`);
    } else {
      const w = countEnglishWords(val);
      if (w < minW || w > maxW) addError(errors, 'R1', field, `${field} 词数为 ${w}，需在 ${minW}–${maxW} 之间`);
      scanEnglishRules(errors, field, val, item.grade);
    }
  }
  const pg = draft.photoGuide;
  if (!pg || typeof pg !== 'object' || Array.isArray(pg)) {
    addError(errors, 'R1', 'photoGuide', 'photoGuide 必须是对象');
  } else {
    if (!['day', 'sunset', 'night'].includes(pg.suggestedTime)) {
      addError(errors, 'R1', 'photoGuide.suggestedTime', 'suggestedTime 必须为 day/sunset/night');
    }
    for (const [sub, minW, maxW] of [
      ['visualFocus', 5, 24],
      ['framing', 10, 42],
      ['timeReason', 5, 22],
    ]) {
      const val = pg[sub];
      if (typeof val !== 'string' || !val.trim()) {
        addError(errors, 'R1', `photoGuide.${sub}`, `photoGuide.${sub} 必填且不能为空`);
      } else {
        const w = countEnglishWords(val);
        if (w < minW || w > maxW) addError(errors, 'R1', `photoGuide.${sub}`, `photoGuide.${sub} 词数为 ${w}，需在 ${minW}–${maxW} 之间`);
        scanEnglishRules(errors, `photoGuide.${sub}`, val, item.grade);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

export function validatePackGDraft(item, draft) {
  if (!item || typeof item !== 'object') {
    return { ok: false, errors: [{ code: 'R1', field: 'item', message: '条目无效' }] };
  }
  if (item.subpack === 'G1') return validatePackEFDraft(item, draft);
  if (item.subpack === 'G2') return validatePackGRadioEn(item, draft);
  if (item.subpack === 'G3') return validatePackGNarrativeEn(item, draft);
  return { ok: false, errors: [{ code: 'R1', field: 'subpack', message: `未知子包：${item.subpack}` }] };
}

export function estimatePackGCostUsd(catalog, {
  textModel = PACKG_DEFAULT_TEXT_MODEL,
  ttsModel = PACKG_DEFAULT_TTS_MODEL,
  batch = true,
} = {}) {
  const g1Count = catalog?.bySubpack?.G1?.length ?? 0;
  const g2Count = catalog?.bySubpack?.G2?.length ?? 0;
  const g3Count = catalog?.bySubpack?.G3?.length ?? 0;

  const g1Chars = g1Count * PACKEF_EN_TARGET_WORDS * 6;
  const g1Min = g1Count * PACKEF_EN_TARGET_WORDS / 150;
  const g1TextUsd = estimateCostUsd({
    model: textModel,
    count: g1Count,
    batch,
    avgInputTokens: PACKEF_CHAPTER_SPECS.en.avgInputTokens,
    avgOutputTokens: PACKEF_CHAPTER_SPECS.en.avgOutputTokens,
  });
  const g1TtsUsd = estimateTtsCostUsd({ ttsModel, characters: g1Chars, minutes: g1Min });
  const g1OpusMb = g1Min * 60 * 24_000 / 8 / 1_000_000;

  const g2Chars = g2Count * PACKG_RADIO_EN_SPECS.targetWords * 6;
  const g2Min = g2Count * PACKG_RADIO_EN_SPECS.targetWords / 150;
  const g2TextUsd = estimateCostUsd({
    model: textModel,
    count: g2Count,
    batch,
    avgInputTokens: PACKG_RADIO_EN_SPECS.avgInputTokens,
    avgOutputTokens: PACKG_RADIO_EN_SPECS.avgOutputTokens,
  });
  const g2TtsUsd = estimateTtsCostUsd({ ttsModel, characters: g2Chars, minutes: g2Min });
  const g2OpusMb = g2Min * 60 * 24_000 / 8 / 1_000_000;

  const g3TextUsd = estimateCostUsd({
    model: textModel,
    count: g3Count,
    batch,
    avgInputTokens: PACKG_NARRATIVE_EN_SPECS.avgInputTokens,
    avgOutputTokens: PACKG_NARRATIVE_EN_SPECS.avgOutputTokens,
  });

  const subpacks = {
    G1: { count: g1Count, clips: g1Count, textUsd: g1TextUsd, ttsUsd: g1TtsUsd, totalUsd: g1TextUsd + g1TtsUsd, minutes: g1Min, opusMb: g1OpusMb },
    G2: { count: g2Count, clips: g2Count * 4, textUsd: g2TextUsd, ttsUsd: g2TtsUsd, totalUsd: g2TextUsd + g2TtsUsd, minutes: g2Min, opusMb: g2OpusMb },
    G3: { count: g3Count, clips: 0, textUsd: g3TextUsd, ttsUsd: 0, totalUsd: g3TextUsd, minutes: 0, opusMb: 0 },
  };
  const total = {
    count: g1Count + g2Count + g3Count,
    clips: g1Count + g2Count * 4,
    textUsd: g1TextUsd + g2TextUsd + g3TextUsd,
    ttsUsd: g1TtsUsd + g2TtsUsd,
    totalUsd: g1TextUsd + g1TtsUsd + g2TextUsd + g2TtsUsd + g3TextUsd,
    minutes: g1Min + g2Min,
    opusMb: g1OpusMb + g2OpusMb,
  };
  return { textModel, ttsModel, batch, subpacks, total };
}
