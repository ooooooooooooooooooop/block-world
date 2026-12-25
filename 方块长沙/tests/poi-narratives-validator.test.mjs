import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CONTENT_SCOPE,
  FACTUAL_SOURCE,
  MODEL_PRICING,
  NARRATIVE_SCHEMA_VERSION,
  SAMPLE_POI_IDS,
  buildSafePoiInput,
  computeSourceHash,
  estimateCostUsd,
  selectPoisByScope,
  validateNarrativeEntry,
  validateNarrativesDocument,
} from '../scripts/lib/poi-narratives-validator.mjs';

const poisDocument = JSON.parse(readFileSync(new URL('../data/pois.json', import.meta.url), 'utf8'));
const records = poisDocument.records;
const poiById = new Map(records.map((poi) => [poi.id, poi]));
const tianxin = poiById.get('cs-a-2025-0022');
const academy = poiById.get('cs-prd-4612f9c845');
const martyrsPark = poiById.get('cs-prd-5e5f29b166');

function validEntry(poi = tianxin) {
  return {
    id: poi.id,
    name: poi.name,
    contentScope: CONTENT_SCOPE,
    factualSource: FACTUAL_SOURCE,
    tagline: '古城楼影里慢读长沙风华',
    culturalIntro: '古城风貌与人文记忆在街巷间缓缓展开，步行其中可以感受城市历史与日常生活的交织，也可以从建筑轮廓和树影变化里体会从容的游览节奏。',
    detail: '沿树影慢走，细看屋檐与老墙相互映衬',
    stamp: '阁城寻踪',
    stampNote: '收下城楼剪影，也收下一段慢游记忆',
    photoGuide: {
      visualFocus: '把城楼屋檐与近处树影放在同一画面',
      framing: '在步道上稍退后，以前景枝叶衬托建筑轮廓，保留天空与街道的呼吸感',
      suggestedTime: 'day',
      timeReason: '柔和侧光更能显出屋檐与墙面的层次',
    },
  };
}

function ruleErrors(entry, poi, code) {
  const result = validateNarrativeEntry(entry, poi);
  return result.errors.filter((error) => error.code === code);
}

function closeTo(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} 不等于 ${expected}`);
}

test('selectPoisByScope 按 sample / urban / all 精确筛选', () => {
  const sample = selectPoisByScope(records, 'sample');
  assert.equal(sample.length, 3);
  assert.deepEqual(sample.map((poi) => poi.id), SAMPLE_POI_IDS);
  assert.equal(selectPoisByScope(records, 'urban').length, 298);
  assert.equal(selectPoisByScope(records).length, 298);
  assert.equal(selectPoisByScope(records, 'all').length, 503);
});

test('buildSafePoiInput 严格白名单投影并解析关系名称', () => {
  const safe = buildSafePoiInput(tianxin, poiById);
  assert.deepEqual(Object.keys(safe), [
    'id', 'name', 'aliases', 'districts', 'category', 'grade', 'parentName', 'childNames',
  ]);
  const serialized = JSON.stringify(safe);
  for (const forbidden of ['position', 'world', 'osmTags', 'modelStatus']) {
    assert.equal(serialized.includes(forbidden), false, `泄露了 ${forbidden}`);
  }
  assert.deepEqual(safe.districts, ['天心区']);
  assert.equal(safe.childNames.length, 1);

  const academySafe = buildSafePoiInput(academy, poiById);
  assert.equal(academySafe.parentName, poiById.get(academy.parentId).name);
  const martyrsSafe = buildSafePoiInput(martyrsPark, poiById);
  assert.deepEqual(martyrsSafe.districts, ['芙蓉区', '开福区']);
  assert.deepEqual(buildSafePoiInput({ districts: ['天心区', ''], district: '天心区' }).districts, ['天心区']);
});

test('computeSourceHash 对键顺序稳定且输出 12 位 hex', () => {
  assert.match(computeSourceHash({ b: 2, a: 1 }), /^[0-9a-f]{12}$/);
  assert.equal(computeSourceHash({ b: 2, a: 1 }), computeSourceHash({ a: 1, b: 2 }));
});

test('R1 合法条目通过，缺字段、字数和枚举错误被拦截', () => {
  for (const poi of [tianxin, academy, martyrsPark]) {
    assert.deepEqual(validateNarrativeEntry(validEntry(poi), poi).errors, []);
  }
  const invalid = validEntry();
  invalid.id = 'wrong-id';
  invalid.tagline = '太短';
  invalid.photoGuide.suggestedTime = 'morning';
  const errors = ruleErrors(invalid, tianxin, 'R1');
  assert.deepEqual(new Set(errors.map((error) => error.field)), new Set(['id', 'tagline', 'photoGuide.suggestedTime']));
});

test('R2 拦截经纬度与坐标数字', () => {
  for (const tagline of ['东经112.975度旁慢走', '坐标28.213附近慢读风景', 'WGS84记录里的城市旧影']) {
    const entry = validEntry();
    entry.tagline = tagline;
    assert.ok(ruleErrors(entry, tianxin, 'R2').length > 0, tagline);
  }
});

test('R3 拦截门牌号与具体公交地铁口', () => {
  for (const tagline of ['地铁2号线旁慢读城市风景', '人民路12号旁的旧城风景', '从1号口出发慢读城市风景']) {
    const entry = validEntry();
    entry.tagline = tagline;
    assert.ok(ruleErrors(entry, tianxin, 'R3').length > 0, tagline);
  }
});

test('R4 拦截票价、预约、收费与金额断言', () => {
  for (const tagline of ['免费开放的城市漫步风景', '票价20元的旧城漫步印象', '需预约景点旁的慢走时光']) {
    const entry = validEntry();
    entry.tagline = tagline;
    assert.ok(ruleErrors(entry, tianxin, 'R4').length > 0, tagline);
  }
});

test('R5 拦截开放时间与闭馆时刻', () => {
  for (const tagline of ['营业时间之外也有城市风景', '08:30之后的旧城漫步风景', '晚8点后的城市楼影与树影']) {
    const entry = validEntry();
    entry.tagline = tagline;
    assert.ok(ruleErrors(entry, tianxin, 'R5').length > 0, tagline);
  }
});

test('R6 合法 4A 通过，null grade 或错配 5A 被拦截', () => {
  const legal = validEntry(tianxin);
  legal.tagline = '4A古城楼影里慢读长沙风华';
  assert.equal(validateNarrativeEntry(legal, tianxin).ok, true);

  const noGrade = validEntry(academy);
  noGrade.tagline = '5A书院风光里慢读城市旧影';
  assert.ok(ruleErrors(noGrade, academy, 'R6').length > 0);

  const mismatched = validEntry(tianxin);
  mismatched.tagline = '5A古城楼影里慢读长沙风华';
  assert.ok(ruleErrors(mismatched, tianxin, 'R6').length > 0);
});

test('R7 拦截数字或中文数词尺寸、面积、海拔与楼层', () => {
  for (const tagline of ['120米景观带里的城市记忆', '三层楼阁旁慢读城市旧影', '海拔较高的城市漫步印象']) {
    const entry = validEntry();
    entry.tagline = tagline;
    assert.ok(ruleErrors(entry, tianxin, 'R7').length > 0, tagline);
  }
});

test('R8 拦截方位入口、入内参观与完整还原断言', () => {
  for (const tagline of ['东门进入后慢读古城风景', '步入展厅细看人文旧影', '完整还原后的古城漫步印象']) {
    const entry = validEntry();
    entry.tagline = tagline;
    assert.ok(ruleErrors(entry, tianxin, 'R8').length > 0, tagline);
  }
});

test('R9 合法区县通过，烈士公园写岳麓区被拦截', () => {
  const legal = validEntry(martyrsPark);
  legal.tagline = '开福区树影之间慢读城市风景';
  assert.equal(ruleErrors(legal, martyrsPark, 'R9').length, 0);

  const invalid = validEntry(martyrsPark);
  invalid.tagline = '岳麓区树影之间慢读城市风景';
  assert.ok(ruleErrors(invalid, martyrsPark, 'R9').length > 0);
});

test('R10 拦截换行、Markdown、URL 与廉价营销词', () => {
  const marketing = validEntry();
  marketing.tagline = '网红打卡地里的城市风景';
  assert.ok(ruleErrors(marketing, tianxin, 'R10').length > 0);

  for (const tagline of ['城市楼影*慢读旧城风景', 'https://example.com城市旧影', '城市漫步#旧城楼影慢读']) {
    const entry = validEntry();
    entry.tagline = tagline;
    assert.ok(ruleErrors(entry, tianxin, 'R10').length > 0, tagline);
  }
  const newline = validEntry();
  newline.stampNote = '收下城楼剪影，\n也收下慢游记忆';
  assert.ok(ruleErrors(newline, tianxin, 'R10').length > 0);
});

test('validateNarrativesDocument 校验顶层结构、POI 对应关系与条目', () => {
  const validDocument = {
    schemaVersion: NARRATIVE_SCHEMA_VERSION,
    contentScope: CONTENT_SCOPE,
    factualSource: FACTUAL_SOURCE,
    byId: { [tianxin.id]: validEntry(tianxin) },
  };
  assert.equal(validateNarrativesDocument(validDocument, records).ok, true);

  const invalid = structuredClone(validDocument);
  invalid.byId['missing-poi'] = validEntry(tianxin);
  invalid.byId[tianxin.id].tagline = '太短';
  const result = validateNarrativesDocument(invalid, records);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'byId.missing-poi.id'));
  assert.ok(result.errors.some((error) => error.field === `byId.${tianxin.id}.tagline`));
});

test('estimateCostUsd 正确应用各模型单价、默认输出与 Batch 5折', () => {
  assert.deepEqual(MODEL_PRICING['gpt-4.1'], { input: 2, output: 8 });
  closeTo(estimateCostUsd({ model: 'gpt-4.1', count: 1, batch: false }), 0.0058);
  closeTo(estimateCostUsd({ model: 'gpt-4.1', count: 1, batch: true }), 0.0029);
  closeTo(estimateCostUsd({ model: 'gpt-4.1-mini', count: 1, batch: false }), 0.00116);
  closeTo(estimateCostUsd({ model: 'gpt-5-mini', count: 1, batch: false }), 0.002275);
  closeTo(estimateCostUsd({ model: 'gpt-5-mini', count: 1, batch: true }), 0.0011375);
  closeTo(estimateCostUsd({ model: 'gpt-4o-mini', count: 1, batch: false }), 0.000435);
  closeTo(estimateCostUsd({ model: 'gpt-4.1', count: 298, batch: true }), 0.8642);
});

test('WP-V084-TYPO-LEAK: data/poi-narratives.json 零 old城 错字且太平街条目通过规则校验', () => {
  const raw = readFileSync(new URL('../data/poi-narratives.json', import.meta.url), 'utf8');
  assert.doesNotMatch(raw, /old城/i, 'data/poi-narratives.json 仍包含 old城 错字');
  const doc = JSON.parse(raw);
  const taipingPoi = poiById.get('cs-prd-70eee17876');
  const taipingEntry = doc.byId['cs-prd-70eee17876'];
  assert.ok(taipingPoi, 'pois.json 缺少太平街 POI');
  assert.equal(taipingEntry?.tagline, '麻石路串起太平街的老城烟火');
  const validation = validateNarrativeEntry(taipingEntry, taipingPoi);
  assert.equal(validation.ok, true, `太平街条目规则校验失败: ${JSON.stringify(validation.errors)}`);
});
