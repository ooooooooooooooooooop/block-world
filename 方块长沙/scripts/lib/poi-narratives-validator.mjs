import { createHash } from 'node:crypto';

export const NARRATIVE_SCHEMA_VERSION = 1;
export const CONTENT_SCOPE = 'expressive-narrative-only';
export const FACTUAL_SOURCE = 'pois.json';
export const CURRENT_PROMPT_VERSION = 'v1';
export const SAMPLE_POI_IDS = Object.freeze([
  'cs-a-2025-0022',
  'cs-prd-4612f9c845',
  'cs-prd-5e5f29b166',
]);

const TEXT_LIMITS = Object.freeze({
  tagline: [10, 24],
  culturalIntro: [55, 115],
  detail: [16, 36],
  stamp: [4, 8],
  stampNote: [12, 26],
  'photoGuide.visualFocus': [10, 28],
  'photoGuide.framing': [24, 54],
  'photoGuide.timeReason': [10, 26],
});

const DISTRICT_PATTERN = /芙蓉区|天心区|岳麓区|开福区|雨花区|望城区|长沙县|浏阳市|宁乡市/g;
const CHINESE_DIGITS = '零〇一二两三四五六七八九十百千万亿';
const NUMBER_OR_CN = `(?:\\d+(?:\\.\\d+)?|[${CHINESE_DIGITS}]+)`;

export function selectPoisByScope(records, scope = 'urban') {
  if (!Array.isArray(records)) throw new TypeError('records 必须是数组');
  if (scope === 'all') return [...records];
  if (scope === 'urban') {
    return records.filter((record) => record.productionScope?.status === 'included-urban');
  }
  if (scope === 'sample') {
    const byId = new Map(records.map((record) => [record.id, record]));
    return SAMPLE_POI_IDS.map((id) => byId.get(id)).filter(Boolean);
  }
  throw new RangeError(`未知 POI 范围：${scope}`);
}

function lookupPoi(poiById, id) {
  if (!id || !poiById) return null;
  if (poiById instanceof Map) return poiById.get(id) ?? null;
  return poiById[id] ?? null;
}

function cleanStringArray(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const result = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}

function districtsForPoi(poi) {
  return cleanStringArray([
    ...(Array.isArray(poi?.districts) ? poi.districts : []),
    ...(poi?.district != null ? [poi.district] : []),
  ]);
}

export function buildSafePoiInput(poi, poiById) {
  const parent = lookupPoi(poiById, poi?.parentId);
  const childNames = (Array.isArray(poi?.childIds) ? poi.childIds : [])
    .map((id) => lookupPoi(poiById, id)?.name)
    .filter((name) => typeof name === 'string' && name.length > 0);

  return {
    id: poi?.id ?? null,
    name: poi?.name ?? null,
    aliases: cleanStringArray(poi?.aliases),
    districts: districtsForPoi(poi),
    category: poi?.category ?? null,
    grade: poi?.grade ?? null,
    parentName: parent?.name ?? null,
    childNames,
  };
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalize(value[key])]),
    );
  }
  return value;
}

export function computeSourceHash(safeInput) {
  const normalized = JSON.stringify(canonicalize(safeInput));
  return createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 12);
}

function addError(errors, code, field, message) {
  errors.push({ code, field, message });
}

function valueAtPath(entry, path) {
  if (path.startsWith('photoGuide.')) return entry?.photoGuide?.[path.slice('photoGuide.'.length)];
  return entry?.[path];
}

function scanPattern(errors, code, fields, combinedText, pattern, message) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  let added = false;
  for (const { field, text } of fields) {
    const matches = [...text.matchAll(new RegExp(pattern.source, flags))].map((match) => match[0]);
    if (matches.length > 0) {
      addError(errors, code, field, `${message}：${[...new Set(matches)].join('、')}`);
      added = true;
    }
  }
  if (!added && fields.length > 1) {
    const matches = [...combinedText.matchAll(new RegExp(pattern.source, flags))].map((match) => match[0]);
    if (matches.length > 0) {
      addError(errors, code, 'combined', `${message}：${[...new Set(matches)].join('、')}`);
    }
  }
}

function gradeMentions(text) {
  const mentions = [];
  const numericPattern = /([1-5一二三四五])[AaＡａ]级?/g;
  const letterPattern = /(?<![A-Za-z])(?:([AaＡａ]{2,5})(?:级)?(?:景区)?|([AaＡａ])(?:级(?:景区)?|景区))(?![A-Za-z])/g;
  const chineseLevels = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5 };

  for (const match of text.matchAll(numericPattern)) {
    const token = match[1];
    mentions.push({
      level: chineseLevels[token] ?? Number(token),
      start: match.index,
      end: match.index + match[0].length,
      text: match[0],
    });
  }
  for (const match of text.matchAll(letterPattern)) {
    const start = match.index;
    const end = start + match[0].length;
    if (mentions.some((item) => start < item.end && end > item.start)) continue;
    const letters = match[1] ?? match[2] ?? '';
    mentions.push({ level: letters.length, start, end, text: match[0] });
  }
  return mentions;
}

function expectedGradeLevel(grade) {
  if (grade == null || String(grade).trim() === '') return null;
  const text = String(grade).trim();
  const numeric = text.match(/[1-5]/);
  if (numeric) return Number(numeric[0]);
  const chinese = text.match(/[一二三四五]/);
  if (chinese) return { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5 }[chinese[0]];
  const letters = text.match(/[AaＡａ]{1,5}/);
  return letters ? letters[0].length : null;
}

function scanGrades(errors, fields, combinedText, poi) {
  const expected = expectedGradeLevel(poi?.grade);
  let added = false;
  const check = (field, text) => {
    const mentions = gradeMentions(text);
    const invalid = mentions.filter((mention) => expected == null || mention.level !== expected);
    if (invalid.length > 0) {
      const reason = expected == null
        ? '该 POI 无 A 级评级记录，不得断言评级'
        : `评级必须与 pois.json 的 ${expected}A 一致`;
      addError(errors, 'R6', field, `${reason}：${invalid.map((item) => item.text).join('、')}`);
      added = true;
    }
  };
  for (const { field, text } of fields) check(field, text);
  if (!added && fields.length > 1) check('combined', combinedText);
}

function scanDistricts(errors, fields, combinedText, poi) {
  const legalDistricts = new Set(districtsForPoi(poi));
  let added = false;
  const check = (field, text) => {
    const mentioned = [...text.matchAll(DISTRICT_PATTERN)].map((match) => match[0]);
    const invalid = [...new Set(mentioned.filter((district) => !legalDistricts.has(district)))];
    if (invalid.length > 0) {
      addError(errors, 'R9', field, `行政区不属于该 POI 的合法集合：${invalid.join('、')}`);
      added = true;
    }
  };
  for (const { field, text } of fields) check(field, text);
  if (!added && fields.length > 1) check('combined', combinedText);
}

export function validateNarrativeEntry(entry, poi) {
  const errors = [];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    addError(errors, 'R1', 'entry', '条目必须是对象');
    return { ok: false, errors };
  }

  if (entry.id !== poi?.id) addError(errors, 'R1', 'id', 'id 必填且必须与 POI id 完全一致');
  if (entry.name !== poi?.name) addError(errors, 'R1', 'name', 'name 必填且必须与 POI name 完全一致');
  if (entry.contentScope !== CONTENT_SCOPE) {
    addError(errors, 'R1', 'contentScope', `contentScope 必须为 ${CONTENT_SCOPE}`);
  }
  if (entry.factualSource !== FACTUAL_SOURCE) {
    addError(errors, 'R1', 'factualSource', `factualSource 必须为 ${FACTUAL_SOURCE}`);
  }
  if (!entry.photoGuide || typeof entry.photoGuide !== 'object' || Array.isArray(entry.photoGuide)) {
    addError(errors, 'R1', 'photoGuide', 'photoGuide 必须是对象');
  }

  for (const [field, [minimum, maximum]] of Object.entries(TEXT_LIMITS)) {
    const value = valueAtPath(entry, field);
    if (typeof value !== 'string') {
      addError(errors, 'R1', field, '字段必填且必须是字符串');
      continue;
    }
    const length = [...value].length;
    if (length < minimum || length > maximum) {
      addError(errors, 'R1', field, `字符数为 ${length}，必须在 ${minimum}–${maximum} 之间`);
    }
  }
  if (!['day', 'sunset', 'night'].includes(entry.photoGuide?.suggestedTime)) {
    addError(errors, 'R1', 'photoGuide.suggestedTime', "仅允许 'day'、'sunset' 或 'night'");
  }

  const fields = Object.keys(TEXT_LIMITS)
    .map((field) => ({ field, text: valueAtPath(entry, field) }))
    .filter((item) => typeof item.text === 'string');
  const combinedText = fields.map((item) => item.text).join(' ');

  scanPattern(errors, 'R2', fields, combinedText,
    /(?<![\d.])(?:11[1-4]|2[7-9])\.\d+|东经|西经|北纬|南纬|WGS84|经纬度|坐标.{0,12}\d/gi,
    '不得包含经纬度或坐标数字');
  scanPattern(errors, 'R3', fields, combinedText,
    /\d+号(?:院|楼|栋)?|(?:路|街|巷|大道)\d+号|地铁\d+号线|公交\d+路|[1-9]号口/g,
    '不得包含门牌号或具体公交地铁口');
  scanPattern(errors, 'R4', fields, combinedText,
    /门票|票价|入园费|收费|免费开放|免门票|免预约|需预约|购票|售票|\d+(?:元|块|RMB|¥)|¥\d+/gi,
    '不得断言票价、预约或收费信息');
  scanPattern(errors, 'R5', fields, combinedText,
    /\d{1,2}[:：]\d{2}|开放时间|营业时间|闭馆|停止入园|全天开放|24小时开放|(?:上午|下午|早|晚)\d+点/g,
    '不得断言开放时间或闭馆时刻');
  scanGrades(errors, fields, combinedText, poi);
  scanPattern(errors, 'R7', fields, combinedText,
    new RegExp(`(?:${NUMBER_OR_CN}\\s*(?:平方公里|平方千米|平方米|平米|公里|千米|公顷|级台阶|米|亩|㎡|(?:km|m)(?![A-Za-z]))|\\d+\\s*层(?:高|楼)?|[二两三四五六七八九十百千]+\\s*层(?:高|楼|建筑|塔|阁)|海拔|占地|建筑面积|高达\\s*${NUMBER_OR_CN})`, 'gi'),
    '不得包含精确尺寸、面积、海拔或楼层');
  scanPattern(errors, 'R8', fields, combinedText,
    /(?:从|由|经|沿|至|在)(?:东|西|南|北|东南|西南|东北|西北|正|主|侧|后)(?:大?门|入口|出口|检票口|游客中心)|(?:东|西|南|北|正)门(?:进入|入园|开放|通行|可达)|完整还原|1[:：]1(?:还原|复刻)|高度还原|精细建模|实景复刻|步入(?:馆内|展厅|室内|殿内)|进入(?:展厅|内部|室内)参观|场馆内陈列/g,
    '不得断言具体方位入口、完整还原或入内参观');
  scanDistricts(errors, fields, combinedText, poi);
  scanPattern(errors, 'R10', fields, combinedText,
    /[\r\n*#`]|https?:\/\/|网红打卡|打卡圣地|必去景点|绝对不容错过|绝美出片|宝藏打卡|天花板/gi,
    '不得包含换行、Markdown、URL 或廉价营销词');

  return { ok: errors.length === 0, errors };
}

export function validateNarrativesDocument(doc, poisRecords) {
  const errors = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { ok: false, errors: [{ code: 'R1', field: 'document', message: '文档必须是对象' }] };
  }
  if (doc.schemaVersion !== NARRATIVE_SCHEMA_VERSION) {
    addError(errors, 'R1', 'schemaVersion', `schemaVersion 必须为 ${NARRATIVE_SCHEMA_VERSION}`);
  }
  if (doc.contentScope !== CONTENT_SCOPE) {
    addError(errors, 'R1', 'contentScope', `文档 contentScope 必须为 ${CONTENT_SCOPE}`);
  }
  if (doc.factualSource !== FACTUAL_SOURCE) {
    addError(errors, 'R1', 'factualSource', `文档 factualSource 必须为 ${FACTUAL_SOURCE}`);
  }
  if (!doc.byId || typeof doc.byId !== 'object' || Array.isArray(doc.byId)) {
    addError(errors, 'R1', 'byId', 'byId 必须是对象');
    return { ok: false, errors };
  }

  const poiById = new Map((Array.isArray(poisRecords) ? poisRecords : []).map((poi) => [poi.id, poi]));
  for (const [key, entry] of Object.entries(doc.byId)) {
    const poi = poiById.get(key);
    if (!poi) {
      addError(errors, 'R1', `byId.${key}.id`, 'byId 条目没有对应的 POI');
      continue;
    }
    const result = validateNarrativeEntry(entry, poi);
    for (const error of result.errors) {
      addError(errors, error.code, `byId.${key}.${error.field}`, error.message);
    }
  }
  return { ok: errors.length === 0, errors };
}

export const MODEL_PRICING = Object.freeze({
  'gpt-4.1': Object.freeze({ input: 2, output: 8 }),
  'gpt-4.1-mini': Object.freeze({ input: 0.4, output: 1.6 }),
  'gpt-5': Object.freeze({ input: 1.25, output: 10 }),
  'gpt-5-mini': Object.freeze({ input: 0.25, output: 2 }),
  'gpt-5.4': Object.freeze({ input: 2.5, output: 15 }),
  'gpt-5.5': Object.freeze({ input: 5, output: 30 }),
  'gpt-6-luna': Object.freeze({ input: 0.1, output: 0.5 }),
  'gpt-6.1-terra': Object.freeze({ input: 1, output: 5 }),
  'gpt-6.1-sol': Object.freeze({ input: 2, output: 10 }),
  'gpt-6.2-sol': Object.freeze({ input: 2, output: 10 }),
  'gpt-6.2-astra': Object.freeze({ input: 8, output: 40 }),
  'gpt-4o-mini': Object.freeze({ input: 0.15, output: 0.6 }),
});

export function estimateCostUsd({
  model,
  count,
  batch = true,
  avgInputTokens = 1100,
  avgOutputTokens,
}) {
  const pricing = MODEL_PRICING[model];
  if (!pricing) throw new RangeError(`未配置模型单价：${model}`);
  const outputTokens = avgOutputTokens ?? (model === 'gpt-5-mini' ? 1000 : 450);
  const standard = (Number(count) * (
    Number(avgInputTokens) * pricing.input + outputTokens * pricing.output
  )) / 1_000_000;
  return standard * (batch ? 0.5 : 1);
}
