import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AUDIO_SAMPLE_IDS,
  NPC_CONTENT_SCOPE,
  buildDialogueBuckets,
  safeAudioId,
  selectAudioGuideTargets,
  validateAudioGuideTranscript,
  validateNpcDialogueEntry,
} from '../scripts/lib/pack2-validator.mjs';

const poisDocument = JSON.parse(readFileSync(new URL('../data/pois.json', import.meta.url), 'utf8'));
const records = poisDocument.records;
const poiById = new Map(records.map((poi) => [poi.id, poi]));
const tianxin = poiById.get('cs-a-2025-0022');
const academy = poiById.get('cs-prd-4612f9c845');
const buckets = buildDialogueBuckets();
const bucketByKey = new Map(buckets.map((bucket) => [bucket.bucketKey, bucket]));

function validNpcEntry(bucket = bucketByKey.get('wuyi:traveler:night')) {
  return {
    id: `${bucket.bucketKey}:01`,
    greeting: '夜里来五一商圈慢慢逛，街灯一亮，白天急匆匆的步子也不知不觉松了下来。',
    followUp: '我喜爱看街角人来人往，各有各的去处，也各有各的悠闲。',
    directionLead: '沿着灯火慢慢散步，留心街角的光影',
    mood: '松弛',
  };
}

function errorsFor(entry, bucket, code) {
  return validateNpcDialogueEntry(entry, bucket).errors.filter((error) => error.code === code);
}

function validTranscript(poi = tianxin) {
  if (poi.id === academy.id) {
    return '走近岳麓书院，先把脚步放慢一点。古树、院落与书斋轮廓在幽静的山林间彼此映衬，也让人自然联想到绵延的湖湘文脉。这里适合一边散步，一边留意屋檐、墙面和树影形成的层次。无需急着寻找固定视角，在开阔处停一停，听脚步落在院外小径上，便能体会书卷气与山林清气交融的从容。若光线柔和，建筑细部会显得更加温润，适合把这一刻安静记下。';
  }
  return '走近长沙天心阁，先把脚步放慢一点。老城墙与阁楼轮廓在树影间相互衬托，天心区的城市日常也在四周缓缓展开。这里适合一边散步，一边留意屋檐、墙面和天空形成的层次，从外部街景感受古城记忆。无需急着寻找固定视角，在开阔处停一停，看行人与绿荫从眼前经过，便能体会历史意象与当代生活交织的从容。若光线柔和，建筑轮廓会显得更加温润，适合把这一刻安静记下。';
}

function transcriptErrors(transcript, poi, code) {
  return validateAudioGuideTranscript(transcript, poi).errors.filter((error) => error.code === code);
}

test('NPC 矩阵精确生成 102 桶、366 组对话且桶键唯一', () => {
  assert.equal(buckets.length, 102);
  assert.equal(buckets.reduce((sum, bucket) => sum + bucket.count, 0), 366);
  assert.equal(new Set(buckets.map((bucket) => bucket.bucketKey)).size, 102);
  assert.equal(buckets.filter((bucket) => bucket.zoneId === 'street-default').length, 12);
  assert.ok(buckets.every((bucket) => ['day', 'sunset', 'night'].includes(bucket.time)));
  assert.equal(bucketByKey.get('yuelu:student:day').role, '高校学生');
});

test('NPC R1 合法条目通过，缺 id 与各字段字数越界被拦截', () => {
  const bucket = bucketByKey.get('wuyi:traveler:night');
  assert.deepEqual(validateNpcDialogueEntry(validNpcEntry(bucket), bucket).errors, []);
  const invalid = validNpcEntry(bucket);
  invalid.id = '';
  invalid.greeting = '太短';
  invalid.followUp = '也太短';
  invalid.directionLead = '短';
  invalid.mood = '一个明显过长的氛围词';
  const errors = errorsFor(invalid, bucket, 'R1');
  assert.deepEqual(new Set(errors.map((error) => error.field)), new Set(['id', 'greeting', 'followUp', 'directionLead', 'mood']));
});

test('NPC 复用红线拦截坐标、门牌、票价时刻、尺寸入口与营销词', () => {
  const bucket = bucketByKey.get('old-street:local-elder:sunset');
  const cases = [
    ['R2', '经纬度112.98附近的老街黄昏，总有让人愿意停下来的树影和墙影。'],
    ['R3', '地铁2号线旁边的老街黄昏，总有让人愿意停下来的树影和墙影。'],
    ['R4', '免费开放的老街黄昏，总有让人愿意停下来的树影、墙影和悠闲脚步。'],
    ['R5', '营业时间之外的老街黄昏，总有让人愿意停下来的树影和墙影。'],
    ['R7', '三层楼阁旁的老街黄昏，总有让人愿意停下来的树影、墙影和悠闲脚步。'],
    ['R8', '从东门进入后的老街黄昏，总有让人愿意停下来的树影、墙影和脚步。'],
    ['R10', '网红打卡地的老街黄昏，总有让人愿意停下来的树影、墙影和悠闲脚步。'],
  ];
  for (const [code, greeting] of cases) {
    const entry = validNpcEntry(bucket);
    entry.greeting = greeting;
    assert.ok(errorsFor(entry, bucket, code).length > 0, `${code}: ${greeting}`);
  }
});

test('NPC R11 拦截商业品牌以及 directionLead 的方位、距离和耗时', () => {
  const bucket = bucketByKey.get('wuyi:traveler:night');
  for (const brand of ['茶颜悦色', '文和友', '星巴克', '炊烟小炒黄牛肉']) {
    const entry = validNpcEntry(bucket);
    entry.greeting = `夜里经过${brand}附近的街口，看灯火和人流交错，步子也慢慢松了下来。`;
    assert.ok(errorsFor(entry, bucket, 'R11').some((error) => error.field === 'greeting'), brand);
  }
  for (const directionLead of ['往东慢慢走，看看街灯', '向南散步，留意树影', '往前走120米再慢慢看', '走5分钟左右，看看夜色']) {
    const entry = validNpcEntry(bucket);
    entry.directionLead = directionLead;
    assert.ok(errorsFor(entry, bucket, 'R11').some((error) => error.field === 'directionLead'), directionLead);
  }
});

test('语音导览确定性筛选精确 80 条，覆盖 37 核心地标与 2 摄影点', () => {
  const targets = selectAudioGuideTargets(records, { limit: 80 });
  assert.equal(targets.length, 80);
  assert.equal(new Set(targets.map((poi) => poi.id)).size, 80);
  const core = records.filter((poi) => poi.productionScope?.status === 'included-urban'
    && poi.world && Number.isFinite(poi.world.x) && Number.isFinite(poi.world.z)
    && /^(?:cs-a-|cs-prd-)/.test(poi.id));
  assert.equal(core.length, 37);
  for (const poi of core) assert.ok(targets.some((target) => target.id === poi.id), poi.id);
  assert.ok(targets.some((poi) => poi.id === 'photo:heiwado' && poi.name === '平和堂街角'));
  assert.ok(targets.some((poi) => poi.id === 'photo:ifs-pair' && poi.name === '国金双塔同框'));
  const knownIds = new Set([...records.map((poi) => poi.id), 'photo:heiwado', 'photo:ifs-pair']);
  assert.ok(targets.every((poi) => knownIds.has(poi.id)));
  assert.ok(AUDIO_SAMPLE_IDS.every((id) => targets.some((poi) => poi.id === id)));
  assert.deepEqual(targets.slice(0, 80), selectAudioGuideTargets(records, { limit: 80 }));
});

test('语音导览 R1 合法稿件通过，非字符串及字数越界被拦截', () => {
  assert.deepEqual(validateAudioGuideTranscript(validTranscript(), tianxin).errors, []);
  assert.deepEqual(validateAudioGuideTranscript(validTranscript(academy), academy).errors, []);
  assert.ok(transcriptErrors('太短', tianxin, 'R1').length > 0);
  assert.ok(transcriptErrors(null, tianxin, 'R1').length > 0);
  assert.ok(transcriptErrors(`${validTranscript()}${'再慢慢看看。'.repeat(20)}`, tianxin, 'R1').length > 0);
});

test('语音导览拦截广播腔，R6 无评级禁 5A，R8 禁方位入口与入内', () => {
  const broadcast = validTranscript().replace('走近长沙天心阁，', '欢迎来到长沙天心阁，');
  assert.ok(transcriptErrors(broadcast, tianxin, 'R12').length > 0);

  const noGrade = validTranscript(academy).replace('走近岳麓书院，', '走近5A岳麓书院，');
  assert.ok(transcriptErrors(noGrade, academy, 'R6').length > 0);

  const entrance = validTranscript(academy).replace('走近岳麓书院，', '从东门进入岳麓书院，');
  assert.ok(transcriptErrors(entrance, academy, 'R8').length > 0);
  const interior = validTranscript(academy).replace('这里适合一边散步，', '这里适合进入展厅参观，');
  assert.ok(transcriptErrors(interior, academy, 'R8').length > 0);
});

test('音频文件名安全化且 byId 原始摄影点 id 不受文件名影响', () => {
  assert.equal(safeAudioId('photo:heiwado'), 'photo-heiwado');
  assert.equal(safeAudioId('cs-prd-04272c9c79'), 'cs-prd-04272c9c79');
  assert.notEqual(NPC_CONTENT_SCOPE, 'expressive-audio-guide-only');
});
