import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHOTO_LOOKOUTS } from '../src/city-experience.mjs';
import { SCENIC_DATA } from '../src/scenic-routes.mjs';
import { selectAudioGuideTargets } from '../scripts/lib/pack2-validator.mjs';
import {
  PACKA_CHAPTER_SPECS,
  PACKA_PILOT_KEYS,
  buildPackACatalog,
  estimatePackACostUsd,
  validatePackAGuideText,
} from '../scripts/lib/packA-guides-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const poisDocument = JSON.parse(readFileSync(path.join(ROOT, 'data', 'pois.json'), 'utf8'));
const narrativesDocument = JSON.parse(readFileSync(path.join(ROOT, 'data', 'poi-narratives.json'), 'utf8'));
const records = poisDocument.records;
const catalog = buildPackACatalog({ poisRecords: records, narrativesDocument });

function makeValidDraft(item) {
  const samples = {
    primary: '站在天心区的街角抬头望向长沙天心阁，古城墙厚重的轮廓在绿树与街景之间格外醒目。旧时城垣的石砖纹理与高挑的飞檐彼此呼应，把老城的地势起伏悄悄写进日常。顺着墙垣外侧慢慢走过，看光影落在翘角与青砖之上，既能感受到历代文人登临远眺的雅意，也能体会四周街巷里温和鲜活的长沙烟火。停下来静看片刻，风从檐下掠过，老城记忆就在眼前铺开。',
    night: '暮色沉下来的时候，橘子洲头的湘江水面渐渐映出两岸起伏的灯火。白天显得辽阔的洲岸此刻柔和了许多，江风带着微凉的水汽穿过树影，把远处的城景揉成一片流动的暖光。站在岳麓区这片长洲的步道边，脚下是安静的江岸，隔水望去是连绵的灯带与山影。此刻不必急着赶路，听着江水轻拍石岸的节奏，夜色里的星城反而展现出最从容沉静的一面。',
    deep: '岳麓书院隐在岳麓山的林木深处，青瓦灰墙顺着山势错落排布，千年学府的沉静气度在院外就能隐约感知。宋代以来，这里一直是湖湘学术薪火相传的重要所在，朱张会讲的余韵与实事求是的学风，都悄悄沉淀在这片书斋与庭院之间。沿山麓小径缓缓经过，古树浓荫压低了外界的喧声，石阶、墙影与风声共同构成一种不急不躁的节奏。细看屋檐简朴而端庄的线条，便能明白湖湘文化既有经世致用的笃实，也保有山水间的清气与定力。这种历经岁月仍不失温润的书卷气息，正是长沙最耐读的底色。',
    stop: '行至橘子洲拱极楼外公共游道，视野随着洲岸弧线自然舒展开来。一侧是树影婆娑的园林坡岸，另一侧隔着湘江就能望见对岸绵延的城市轮廓。站在岳麓区这段洲头步道上，能真切感到江风穿过亭檐与林梢的通透气息。放眼四周，水面、古建意象与洲岛绿意层层叠开，让这一段沿江步行多了几分开阔与沉静。',
  };
  return {
    transcript: samples[item.chapter],
    ttsInstructions: '以温润克制、贴近同行者交谈的中文普通话讲述，语速自然平稳，句间留出舒展呼吸，切忌景区广播腔。',
  };
}

test('包 A 清册总数严格为 399 + 120 + 120 + 46 = 685，且 key/audioPath 唯一且确定', () => {
  assert.equal(catalog.counts.primary, 399);
  assert.equal(catalog.counts.urbanLocated, 298);
  assert.equal(catalog.counts.outerLocated, 99);
  assert.equal(catalog.counts.photoLookouts, 2);
  assert.equal(catalog.counts.night, 120);
  assert.equal(catalog.counts.deep, 120);
  assert.equal(catalog.counts.stop, 46);
  assert.equal(catalog.counts.total, 685);
  assert.equal(catalog.items.length, 685);

  assert.equal(new Set(catalog.items.map((item) => item.key)).size, 685);
  assert.equal(new Set(catalog.items.map((item) => item.audioPath)).size, 685);

  const repeated = buildPackACatalog({ poisRecords: records, narrativesDocument });
  assert.deepEqual(
    catalog.items.map((item) => `${item.key}|${item.voice}|${item.sourceHash}`),
    repeated.items.map((item) => `${item.key}|${item.voice}|${item.sourceHash}`),
  );
});

test('清册 ID 100% 来自真实数据源，night/deep 完全涵盖包 2 的 80 处且同集', () => {
  const realPoiIds = new Set(records.filter((p) => p.world && Number.isFinite(p.world.x) && Number.isFinite(p.world.z)).map((p) => p.id));
  const realPhotoIds = new Set(PHOTO_LOOKOUTS.map((p) => p.id));
  const realStopIds = new Set(SCENIC_DATA.areas.flatMap((area) => area.stops.map((stop) => `${area.id}:${stop.id}`)));

  assert.equal(realPoiIds.size, 397);
  assert.equal(realPhotoIds.size, 2);
  assert.equal(realStopIds.size, 46);

  for (const item of catalog.items) {
    assert.ok(PACKA_CHAPTER_SPECS[item.chapter].voices.includes(item.voice), `声线不合规：${item.key} ${item.voice}`);
    if (item.chapter === 'stop') {
      assert.ok(realStopIds.has(item.sourceId), `未知游线子站：${item.sourceId}`);
    } else {
      assert.ok(realPoiIds.has(item.sourceId) || realPhotoIds.has(item.sourceId), `未知地标：${item.sourceId}`);
    }
  }

  const pack2Top80 = selectAudioGuideTargets(records, { limit: 80 });
  const nightIds = catalog.byChapter.night.map((item) => item.sourceId);
  const deepIds = catalog.byChapter.deep.map((item) => item.sourceId);
  assert.deepEqual(nightIds, deepIds);
  const nightSet = new Set(nightIds);
  for (const poi of pack2Top80) {
    assert.ok(nightSet.has(poi.id), `night 缺少包 2 核心地标：${poi.id}`);
  }

  assert.equal(PACKA_PILOT_KEYS.length, 3);
  const pilotItems = PACKA_PILOT_KEYS.map((key) => catalog.byKey.get(key));
  assert.ok(pilotItems.every(Boolean));
  assert.deepEqual(pilotItems.map((i) => i.chapter), ['primary', 'night', 'deep']);
});

test('validatePackAGuideText 放行各章节合规文案，拦截套话、票价、开放时间、尺寸与字数超限', () => {
  const primaryItem = catalog.byKey.get('primary:cs-a-2025-0022');
  const nightItem = catalog.byKey.get('night:cs-prd-04272c9c79');
  const deepItem = catalog.byKey.get('deep:cs-prd-4612f9c845');
  const stopItem = catalog.byKey.get('stop:orange-isle:gongji');

  for (const item of [primaryItem, nightItem, deepItem, stopItem]) {
    const res = validatePackAGuideText(item, makeValidDraft(item));
    assert.deepEqual(res.errors, [], `预期通过但失败：${item.key}`);
  }

  const clicheCases = ['不妨把脚步放慢些', '不妨放慢脚步', '走进这里仿佛穿越'];
  for (const phrase of clicheCases) {
    const draft = makeValidDraft(primaryItem);
    draft.transcript = draft.transcript.replace('停下来静看片刻', phrase);
    const res = validatePackAGuideText(primaryItem, draft);
    assert.equal(res.ok, false, `未拦截套话：${phrase}`);
    assert.ok(res.errors.some((e) => e.code === 'R14'), `应返回 R14：${phrase}`);
  }

  const ticketDraft = makeValidDraft(primaryItem);
  ticketDraft.transcript = ticketDraft.transcript.replace('停下来静看片刻', '这里门票50元免预约');
  assert.ok(validatePackAGuideText(primaryItem, ticketDraft).errors.some((e) => e.code === 'R4'));

  const hoursDraft = makeValidDraft(primaryItem);
  hoursDraft.transcript = hoursDraft.transcript.replace('停下来静看片刻', '每天营业时间09:00');
  assert.ok(validatePackAGuideText(primaryItem, hoursDraft).errors.some((e) => e.code === 'R5'));

  const altitudeDraft = makeValidDraft(deepItem);
  altitudeDraft.transcript = altitudeDraft.transcript.replace('古树浓荫', '海拔300米古树浓荫');
  assert.ok(validatePackAGuideText(deepItem, altitudeDraft).errors.some((e) => e.code === 'R7'));

  const brandDraft = makeValidDraft(nightItem);
  brandDraft.transcript = brandDraft.transcript.replace('江风带着', '茶颜悦色旁江风带着');
  assert.ok(validatePackAGuideText(nightItem, brandDraft).errors.some((e) => e.code === 'R11'));

  const shortDraft = { ...makeValidDraft(primaryItem), transcript: '字数太短。' };
  assert.ok(validatePackAGuideText(primaryItem, shortDraft).errors.some((e) => e.code === 'R1' && e.field === 'transcript'));

  const longDraft = { ...makeValidDraft(primaryItem), transcript: `${makeValidDraft(primaryItem).transcript}${'再看一眼檐角光影。'.repeat(12)}` };
  assert.ok(validatePackAGuideText(primaryItem, longDraft).errors.some((e) => e.code === 'R1' && e.field === 'transcript'));

  const missingInst = { transcript: makeValidDraft(primaryItem).transcript, ttsInstructions: '' };
  assert.ok(validatePackAGuideText(primaryItem, missingInst).errors.some((e) => e.code === 'R1' && e.field === 'ttsInstructions'));
});

test('费用估算与 CLI --estimate 离线退出码为 0', () => {
  const est = estimatePackACostUsd(catalog);
  assert.equal(est.total.count, 685);
  assert.ok(est.total.textUsd > 0 && est.total.ttsUsd > 0);

  const run = spawnSync(process.execPath, ['scripts/generate-packA-guides.mjs', '--estimate'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, OPENAI_API_KEY: '' },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /685/);
  assert.match(run.stdout, /399/);
  assert.match(run.stdout, /120/);
  assert.match(run.stdout, /46/);
  assert.match(run.stdout, /gpt-6\.2-astra/);
  assert.match(run.stdout, /gpt-4o-mini-tts-2025-12-15/);
});
