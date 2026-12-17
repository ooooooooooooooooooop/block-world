import { PHOTO_LOOKOUTS } from '../../src/city-experience.mjs';
import {
  CONTENT_SCOPE as NARRATIVE_CONTENT_SCOPE,
  FACTUAL_SOURCE as NARRATIVE_FACTUAL_SOURCE,
  buildSafePoiInput,
  computeSourceHash,
  estimateCostUsd,
  validateNarrativeEntry,
} from './poi-narratives-validator.mjs';

export const NPC_DIALOGUE_SCHEMA_VERSION = 1;
export const NPC_CONTENT_SCOPE = 'expressive-dialogue-only';
export const AUDIO_GUIDE_SCHEMA_VERSION = 1;
export const AUDIO_CONTENT_SCOPE = 'expressive-audio-guide-only';
export const AUDIO_FACTUAL_SOURCE = 'pois.json+PHOTO_LOOKOUTS';
export const PACK2_PROMPT_VERSION = 'v1';
export const DIALOGUE_TIMES = Object.freeze(['day', 'sunset', 'night']);

const BASE_ROLES = Object.freeze([
  Object.freeze({ roleKey: 'citizen', role: '散步的市民' }),
  Object.freeze({ roleKey: 'traveler', role: '旅行者' }),
  Object.freeze({ roleKey: 'worker', role: '附近的上班族' }),
]);
const ROLE = Object.freeze({
  photographer: Object.freeze({ roleKey: 'photographer', role: '摄影爱好者' }),
  teaClerk: Object.freeze({ roleKey: 'tea-clerk', role: '茶饮店员' }),
  student: Object.freeze({ roleKey: 'student', role: '高校学生' }),
  localElder: Object.freeze({ roleKey: 'local-elder', role: '本地老口子' }),
});

export const DIALOGUE_ZONES = Object.freeze([
  Object.freeze({ zoneId: 'wuyi', zoneLabel: '五一商圈', count: 4, roles: Object.freeze([...BASE_ROLES, ROLE.photographer, ROLE.teaClerk]) }),
  Object.freeze({ zoneId: 'yuelu', zoneLabel: '岳麓山与大学城', count: 4, roles: Object.freeze([...BASE_ROLES, ROLE.student, ROLE.photographer]) }),
  Object.freeze({ zoneId: 'juzizhou', zoneLabel: '橘子洲', count: 4, roles: Object.freeze([...BASE_ROLES, ROLE.localElder, ROLE.photographer]) }),
  Object.freeze({ zoneId: 'old-street', zoneLabel: '老街旧城', count: 4, roles: Object.freeze([...BASE_ROLES, ROLE.localElder, ROLE.teaClerk]) }),
  Object.freeze({ zoneId: 'riverfront', zoneLabel: '湘江与滨江水岸', count: 3, roles: Object.freeze([...BASE_ROLES, ROLE.localElder, ROLE.photographer]) }),
  Object.freeze({ zoneId: 'park-culture', zoneLabel: '公园与文博', count: 3, roles: Object.freeze([...BASE_ROLES, ROLE.localElder, ROLE.student]) }),
  Object.freeze({ zoneId: 'street-default', zoneLabel: '长沙街头', count: 3, roles: Object.freeze([...BASE_ROLES, ROLE.localElder]) }),
]);

export const DIALOGUE_ROLES = Object.freeze([...new Map(
  DIALOGUE_ZONES.flatMap((zone) => zone.roles).map((role) => [role.roleKey, role]),
).values()]);

export function buildDialogueBuckets() {
  return DIALOGUE_ZONES.flatMap((zone) => zone.roles.flatMap(({ roleKey, role }) => (
    DIALOGUE_TIMES.map((time) => ({
      bucketKey: `${zone.zoneId}:${roleKey}:${time}`,
      zoneId: zone.zoneId,
      zoneLabel: zone.zoneLabel,
      role,
      roleKey,
      time,
      count: zone.count,
    }))
  )));
}

export const NPC_SAMPLE_BUCKET_KEYS = Object.freeze([
  'wuyi:traveler:night',
  'yuelu:student:day',
  'old-street:local-elder:sunset',
]);

const NPC_TEXT_LIMITS = Object.freeze({
  greeting: [24, 78],
  followUp: [18, 56],
  directionLead: [10, 28],
  mood: [2, 6],
});
const CHINESE_DIGITS = '零〇一二两三四五六七八九十百千万亿';
const NUMBER_OR_CN = `(?:\\d+(?:\\.\\d+)?|[${CHINESE_DIGITS}]+)`;
const COMMERCIAL_BRAND_PATTERN = /茶颜悦色|文和友|超级文和友|费大厨|笨萝卜|黑色经典|墨茉点心局|柠季|古茗|喜茶|星巴克|麦当劳|肯德基|瑞幸|海底捞|炊烟小炒黄牛肉/g;
const DIRECTION_OR_DISTANCE_PATTERN = /往(?:东|西|南|北)|向(?:东|西|南|北)|\d+\s*(?:米|公里|分钟)/g;

function addError(errors, code, field, message) {
  errors.push({ code, field, message });
}

function scanPattern(errors, code, fields, pattern, message) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  for (const { field, text } of fields) {
    const matches = [...text.matchAll(new RegExp(pattern.source, flags))].map((match) => match[0]);
    if (matches.length) addError(errors, code, field, `${message}：${[...new Set(matches)].join('、')}`);
  }
}

export function validateNpcDialogueEntry(entry, bucket) {
  const errors = [];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    addError(errors, 'R1', 'entry', '条目必须是对象');
    return { ok: false, errors };
  }
  if (typeof entry.id !== 'string' || !entry.id.trim()) addError(errors, 'R1', 'id', 'id 必填且必须是非空字符串');
  if (bucket?.bucketKey && typeof entry.id === 'string' && !entry.id.startsWith(`${bucket.bucketKey}:`)) {
    addError(errors, 'R1', 'id', 'id 必须以所属 bucketKey 为前缀');
  }
  for (const [field, [minimum, maximum]] of Object.entries(NPC_TEXT_LIMITS)) {
    const value = entry[field];
    if (typeof value !== 'string') {
      addError(errors, 'R1', field, '字段必填且必须是字符串');
      continue;
    }
    const length = [...value].length;
    if (length < minimum || length > maximum) {
      addError(errors, 'R1', field, `字符数为 ${length}，必须在 ${minimum}–${maximum} 之间`);
    }
  }

  const fields = Object.keys(NPC_TEXT_LIMITS)
    .map((field) => ({ field, text: entry[field] }))
    .filter(({ text }) => typeof text === 'string');
  scanPattern(errors, 'R2', fields,
    /(?<![\d.])(?:11[1-4]|2[7-9])\.\d+|东经|西经|北纬|南纬|WGS84|经纬度|坐标.{0,12}\d/gi,
    '不得包含经纬度或坐标数字');
  scanPattern(errors, 'R3', fields,
    /\d+号(?:院|楼|栋)?|(?:路|街|巷|大道)\d+号|地铁\d+号线|公交\d+路|[1-9]号口/g,
    '不得包含门牌号或具体公交地铁口');
  scanPattern(errors, 'R4', fields,
    /门票|票价|入园费|收费|免费开放|免门票|免预约|需预约|购票|售票|\d+(?:元|块|RMB|¥)|¥\d+/gi,
    '不得断言票价、预约或收费信息');
  scanPattern(errors, 'R5', fields,
    /\d{1,2}[:：]\d{2}|开放时间|营业时间|闭馆|停止入园|全天开放|24小时开放|(?:上午|下午|早|晚)\d+点/g,
    '不得断言开放时间或闭馆时刻');
  scanPattern(errors, 'R7', fields,
    new RegExp(`(?:${NUMBER_OR_CN}\\s*(?:平方公里|平方千米|平方米|平米|公里|千米|公顷|级台阶|米|亩|㎡|(?:km|m)(?![A-Za-z]))|\\d+\\s*层(?:高|楼)?|[二两三四五六七八九十百千]+\\s*层(?:高|楼|建筑|塔|阁)|海拔|占地|建筑面积|高达\\s*${NUMBER_OR_CN})`, 'gi'),
    '不得包含精确尺寸、面积、海拔或楼层');
  scanPattern(errors, 'R8', fields,
    /(?:从|由|经|沿|至|在)(?:东|西|南|北|东南|西南|东北|西北|正|主|侧|后)(?:大?门|入口|出口|检票口|游客中心)|(?:东|西|南|北|正)门(?:进入|入园|开放|通行|可达)|完整还原|1[:：]1(?:还原|复刻)|高度还原|精细建模|实景复刻|步入(?:馆内|展厅|室内|殿内)|进入(?:展厅|内部|室内)参观|场馆内陈列/g,
    '不得断言具体方位入口、完整还原或入内参观');
  scanPattern(errors, 'R10', fields,
    /[\r\n*#`]|https?:\/\/|网红打卡|打卡圣地|必去景点|绝对不容错过|绝美出片|宝藏打卡|天花板/gi,
    '不得包含换行、Markdown、URL 或廉价营销词');
  scanPattern(errors, 'R11', fields, COMMERCIAL_BRAND_PATTERN, '不得虚构或植入商业品牌');
  if (typeof entry.directionLead === 'string') {
    scanPattern(errors, 'R11', [{ field: 'directionLead', text: entry.directionLead }],
      DIRECTION_OR_DISTANCE_PATTERN, 'directionLead 不得包含具体方位或距离、耗时数字');
  }
  return { ok: errors.length === 0, errors };
}

function hasUsableWorld(poi) {
  return poi?.world && Number.isFinite(poi.world.x) && Number.isFinite(poi.world.z);
}

function byId(a, b) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function photoPoi(id) {
  const lookout = PHOTO_LOOKOUTS.find((item) => item.id === id);
  if (!lookout) throw new Error(`PHOTO_LOOKOUTS 缺少 ${id}`);
  return {
    ...lookout,
    name: lookout.title,
    aliases: [lookout.short],
    category: '摄影观景点',
    grade: null,
    districts: id === 'photo:heiwado' ? ['天心区', '芙蓉区'] : [],
    productionScope: { status: 'included-urban' },
  };
}

const AUDIO_SAMPLE_IDS_INTERNAL = ['cs-prd-04272c9c79', 'cs-prd-4612f9c845', 'cs-a-2025-0022'];
export const AUDIO_SAMPLE_IDS = Object.freeze(AUDIO_SAMPLE_IDS_INTERNAL);
export const AUDIO_GUIDE_ALIASES = Object.freeze({
  'scene:osm:way/52072595': 'photo:heiwado',
  'scene:osm:way/527545453': 'photo:ifs-pair',
  'scene:osm:way/527545451': 'photo:ifs-pair',
});

function audioTargetWeight(poi) {
  const category = String(poi.category ?? '');
  if (/博物馆|美术馆|历史街区|历史建筑|寺庙|故居|历史遗迹|文化建筑|湖泊游览区|雕塑地标/.test(category)) return 3;
  if (/历史文化/.test(category)) return 2;
  if (/公园/.test(category)) return 1;
  return 0;
}

function usableThirdTierName(name) {
  const text = String(name ?? '').trim();
  return [...text].length > 1 && !/^(?:西门|南门|东门|北门)$/.test(text);
}

export function selectAudioGuideTargets(poisRecords, { limit = 80 } = {}) {
  if (!Array.isArray(poisRecords)) throw new TypeError('poisRecords 必须是数组');
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit 必须是正整数');
  const urban = poisRecords.filter((poi) => poi?.productionScope?.status === 'included-urban' && hasUsableWorld(poi));
  const firstTier = urban.filter((poi) => /^(?:cs-a-|cs-prd-)/.test(poi.id)).sort(byId);
  const secondTier = ['photo:heiwado', 'photo:ifs-pair'].map(photoPoi);
  const selectedIds = new Set([...firstTier, ...secondTier].map((poi) => poi.id));
  const thirdTier = urban
    .filter((poi) => poi.id.startsWith('osm-') && !selectedIds.has(poi.id) && usableThirdTierName(poi.name))
    .sort((a, b) => (audioTargetWeight(b) - audioTargetWeight(a)) || byId(a, b));
  return [...firstTier, ...secondTier, ...thirdTier].slice(0, limit);
}

function deduplicateErrors(errors) {
  const seen = new Set();
  return errors.filter((error) => {
    const key = `${error.code}|${error.field}|${error.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function validateAudioGuideTranscript(transcript, poi) {
  const errors = [];
  if (typeof transcript !== 'string') {
    addError(errors, 'R1', 'transcript', '播音稿必填且必须是字符串');
    return { ok: false, errors };
  }
  const length = [...transcript].length;
  if (length < 120 || length > 185) addError(errors, 'R1', 'transcript', `字符数为 ${length}，必须在 120–185 之间`);

  // 复用叙事校验器的同一组 R2–R10 正则；R1 的叙事字段约束不适用于单段播音稿。
  const synthetic = {
    id: poi?.id,
    name: poi?.name,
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
      suggestedTime: 'day',
      timeReason: transcript,
    },
  };
  const inherited = validateNarrativeEntry(synthetic, poi).errors
    .filter((error) => /^R(?:2|3|4|5|6|7|8|9|10)$/.test(error.code))
    .map((error) => ({ ...error, field: 'transcript' }));
  errors.push(...deduplicateErrors(inherited));
  const broadcasts = [...transcript.matchAll(/欢迎来到|亲爱的游客|各位游客朋友|大家好，欢迎/g)].map((match) => match[0]);
  if (broadcasts.length) addError(errors, 'R12', 'transcript', `不得使用景区广播腔套话：${[...new Set(broadcasts)].join('、')}`);
  return { ok: errors.length === 0, errors: deduplicateErrors(errors) };
}

export function safeAudioId(id) {
  const safe = String(id).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!safe || safe === '.' || safe === '..') throw new Error(`无法生成安全音频文件名：${id}`);
  return safe;
}

export function audioSourceHash(poi, poiById = new Map()) {
  return computeSourceHash(buildSafePoiInput(poi, poiById));
}

export function estimateNpcCostUsd({
  model = 'gpt-6.2-astra',
  bucketCount = 102,
  dialogueCount = 366,
  batch = true,
  avgInputTokens = 950,
  avgOutputTokens = 620,
} = {}) {
  void dialogueCount;
  return estimateCostUsd({ model, count: bucketCount, batch, avgInputTokens, avgOutputTokens });
}

export function estimateTtsCostUsd({ ttsModel = 'gpt-4o-mini-tts-2025-12-15', characters = 0, minutes = 0 } = {}) {
  if (ttsModel.startsWith('gpt-4o-mini-tts')) return (characters * 0.60 / 1_000_000) + (minutes * 0.015);
  if (ttsModel === 'tts-1-hd') return characters * 30 / 1_000_000;
  throw new RangeError(`未配置 TTS 模型单价：${ttsModel}`);
}

export function estimateAudioGuideCostUsd({
  model = 'gpt-6.2-astra',
  ttsModel = 'gpt-4o-mini-tts-2025-12-15',
  count = 80,
  batch = true,
  avgInputTokens = 950,
  avgOutputTokens = 330,
  avgCharacters = 152,
  secondsPerCharacter = 0.25,
} = {}) {
  const characters = count * avgCharacters;
  const minutes = characters * secondsPerCharacter / 60;
  const textUsd = estimateCostUsd({ model, count, batch, avgInputTokens, avgOutputTokens });
  const ttsUsd = estimateTtsCostUsd({ ttsModel, characters, minutes });
  return { count, characters, minutes, textUsd, ttsUsd, totalUsd: textUsd + ttsUsd };
}

export function validateNpcDialoguesDocument(document) {
  const errors = [];
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    return { ok: false, errors: [{ code: 'R1', field: 'document', message: '文档必须是对象' }] };
  }
  if (document.schemaVersion !== NPC_DIALOGUE_SCHEMA_VERSION) addError(errors, 'R1', 'schemaVersion', 'schemaVersion 必须为 1');
  if (document.contentScope !== NPC_CONTENT_SCOPE) addError(errors, 'R1', 'contentScope', `contentScope 必须为 ${NPC_CONTENT_SCOPE}`);
  if (!document.byBucket || typeof document.byBucket !== 'object' || Array.isArray(document.byBucket)) {
    addError(errors, 'R1', 'byBucket', 'byBucket 必须是对象');
    return { ok: false, errors };
  }
  const buckets = new Map(buildDialogueBuckets().map((bucket) => [bucket.bucketKey, bucket]));
  for (const [key, record] of Object.entries(document.byBucket)) {
    const bucket = buckets.get(key);
    if (!bucket) {
      addError(errors, 'R1', `byBucket.${key}`, '未知对话桶');
      continue;
    }
    if (!Array.isArray(record.entries) || record.entries.length !== bucket.count) {
      addError(errors, 'R1', `byBucket.${key}.entries`, `必须恰好包含 ${bucket.count} 条对话`);
      continue;
    }
    const texts = new Set();
    record.entries.forEach((entry, index) => {
      const result = validateNpcDialogueEntry(entry, bucket);
      for (const error of result.errors) addError(errors, error.code, `byBucket.${key}.entries.${index}.${error.field}`, error.message);
      const signature = `${entry.greeting}|${entry.followUp}|${entry.directionLead}`;
      if (texts.has(signature)) addError(errors, 'R11', `byBucket.${key}.entries.${index}`, '同桶对话不得雷同');
      texts.add(signature);
    });
  }
  return { ok: errors.length === 0, errors };
}

export function validateAudioGuidesDocument(document, targets) {
  const errors = [];
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    return { ok: false, errors: [{ code: 'R1', field: 'document', message: '文档必须是对象' }] };
  }
  if (document.schemaVersion !== AUDIO_GUIDE_SCHEMA_VERSION) addError(errors, 'R1', 'schemaVersion', 'schemaVersion 必须为 1');
  if (document.contentScope !== AUDIO_CONTENT_SCOPE) addError(errors, 'R1', 'contentScope', `contentScope 必须为 ${AUDIO_CONTENT_SCOPE}`);
  if (!document.byId || typeof document.byId !== 'object' || Array.isArray(document.byId)) {
    addError(errors, 'R1', 'byId', 'byId 必须是对象');
    return { ok: false, errors };
  }
  const targetById = new Map((Array.isArray(targets) ? targets : []).map((poi) => [poi.id, poi]));
  for (const [id, entry] of Object.entries(document.byId)) {
    const poi = targetById.get(id);
    if (!poi) {
      addError(errors, 'R1', `byId.${id}`, '条目不在确定性导览目标中');
      continue;
    }
    if (entry.id !== id) addError(errors, 'R1', `byId.${id}.id`, '条目 id 必须与键一致');
    const result = validateAudioGuideTranscript(entry.transcript, poi);
    for (const error of result.errors) addError(errors, error.code, `byId.${id}.${error.field}`, error.message);
  }
  return { ok: errors.length === 0, errors };
}
