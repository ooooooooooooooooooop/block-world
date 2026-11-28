import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPackACatalog } from '../scripts/lib/packA-guides-catalog.mjs';
import {
  PACKEF_CHAPTER_SPECS,
  buildPackEFCatalog,
  countEnglishWords,
  estimatePackEFCostUsd,
  validatePackEFDraft,
} from '../scripts/lib/packEF-guides-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const poisDocument = JSON.parse(readFileSync(path.join(ROOT, 'data', 'pois.json'), 'utf8'));
const narrativesDocument = JSON.parse(readFileSync(path.join(ROOT, 'data', 'poi-narratives.json'), 'utf8'));
const records = poisDocument.records;
const packA = buildPackACatalog({ poisRecords: records, narrativesDocument });
const catalog = buildPackEFCatalog({ poisRecords: records, narrativesDocument });

function validChineseDraft(chapter) {
  const transcripts = {
    night: '暮色沿着树梢慢慢落下来，白日的轮廓却没有立刻消失。屋檐、墙面与小路还留着一层柔和的天光，偶尔有风穿过枝叶，把近处的影子轻轻摇动。等到四周的声音渐渐稀疏，远处灯影才一盏盏清楚起来。此时站在公共步道上，不必忙着辨认每一处细节，只看明暗怎样交替，听脚步与虫声怎样接续，便能感到这处地方在日夜之间换了一种安静的呼吸。',
    deep: '读一处长沙风物，不能只看眼前的屋檐和树影，还要留意它与周围街巷、山水和日常生活的关系。人们在这里走过的路、停留过的目光，以及代代相传的地名，都让空间有了超出外观的分量。湖湘文化常在经世致用的务实与山水书卷的清气之间展开，落到眼前，则可能是一堵旧墙的质感、一段小径的转折，或居民口中熟悉的称呼。把这些细节放在一起，地标便不再只是孤立的符号，而成为理解城市性情的一页。',
  };
  return {
    transcript: transcripts[chapter],
    ttsInstructions: '以温润克制、贴近同行者交谈的中文普通话讲述，语速自然平稳，句间留出舒展呼吸，避免景区广播腔。',
  };
}

function validEnglishDraft() {
  return {
    transcript: 'At Yuelu Academy, the first impression is often a conversation between roofs, trees, and the slope beneath them. Grey tiles gather the buildings into a quiet sequence, while the surrounding foliage softens every edge. Rather than treating the academy as a static monument, notice how its courtyards and paths frame movement, pause, and reflection. The name carries a long association with learning in Hunan, yet the experience is not confined to famous figures or grand declarations. It can also be found in the scale of a doorway, the shade across a wall, and the calm rhythm of people passing through. These details suggest a culture in which scholarship belongs to everyday landscapes as much as to books. Look again at the tiled lines against the greenery: their restraint offers a revealing introduction to the character of Changsha.',
    ttsInstructions: 'Use a warm, measured voice with thoughtful pauses and understated curiosity; keep the delivery conversational rather than ceremonial.',
  };
}

test('包 E 精确 282 处 × 2 章 = 564 条，与包 A 核心 120 处零重叠', () => {
  assert.equal(catalog.counts.remainingLocatedPois, 282);
  assert.equal(catalog.counts.night, 282);
  assert.equal(catalog.counts.deep, 282);
  assert.equal(catalog.counts.packE, 564);
  assert.equal(catalog.byPack.E.length, 564);

  const coreIds = new Set(packA.byChapter.night.map((item) => item.sourceId));
  assert.equal(coreIds.size, 120);
  const remainingIds = new Set(catalog.remainingPrimaryIds);
  assert.equal(remainingIds.size, 282);
  for (const id of remainingIds) assert.equal(coreIds.has(id), false, `包 E 与核心地标重叠：${id}`);

  const packAKeys = new Set(packA.items.map((item) => item.key));
  for (const item of catalog.byPack.E) assert.equal(packAKeys.has(item.key), false, `重复 key：${item.key}`);
});

test('包 E 补齐后 402 处定位地标 100% 拥有 primary/night/deep 三章', () => {
  const chaptersById = new Map();
  for (const item of [...packA.items, ...catalog.byPack.E]) {
    if (item.chapter === 'stop') continue;
    chaptersById.set(item.sourceId, new Set([...(chaptersById.get(item.sourceId) ?? []), item.chapter]));
  }
  assert.equal(chaptersById.size, 402);
  for (const [id, chapters] of chaptersById) {
    assert.deepEqual([...chapters].sort(), ['deep', 'night', 'primary'], `${id} 三章未满配`);
  }
  assert.equal(catalog.counts.threeChapterPoisAfterMerge, 402);
  assert.equal(catalog.counts.mergedManifestCatalogTotal, 1252);
});

test('包 F 精确 120 条 en + 46 条 en-stop，合计包 E/F 730 条且 key/audioPath 无重复', () => {
  assert.equal(catalog.counts.en, 120);
  assert.equal(catalog.counts.enStop, 46);
  assert.equal(catalog.counts.packF, 166);
  assert.equal(catalog.counts.total, 730);
  assert.equal(catalog.items.length, 730);
  assert.equal(new Set(catalog.items.map((item) => item.key)).size, 730);
  assert.equal(new Set(catalog.items.map((item) => item.audioPath)).size, 730);

  assert.deepEqual(
    new Set(catalog.byChapter.en.map((item) => item.sourceId)),
    new Set(packA.byChapter.night.map((item) => item.sourceId)),
  );
  assert.deepEqual(
    new Set(catalog.byChapter['en-stop'].map((item) => item.sourceId)),
    new Set(packA.byChapter.stop.map((item) => item.sourceId)),
  );
  for (const item of catalog.items) {
    assert.ok(PACKEF_CHAPTER_SPECS[item.chapter].voices.includes(item.voice), `${item.key} 声线不合规`);
    if (item.chapter === 'en-stop') assert.match(item.audioPath, /^assets\/audio\/guides-en\/stop-.+\.ogg$/);
    if (item.chapter === 'en') assert.match(item.audioPath, /^assets\/audio\/guides-en\/(?!stop-).+\.ogg$/);
  }
});

test('清册确定生成，sourceHash 与 ID 均来自包 A 已核验数据源', () => {
  const repeated = buildPackEFCatalog({ poisRecords: records, narrativesDocument });
  assert.deepEqual(
    repeated.items.map((item) => `${item.key}|${item.voice}|${item.sourceHash}`),
    catalog.items.map((item) => `${item.key}|${item.voice}|${item.sourceHash}`),
  );
  const realSourceKeys = new Set(packA.items.map((item) => `${item.sourceKind}:${item.sourceId}`));
  for (const item of catalog.items) {
    assert.ok(realSourceKeys.has(`${item.sourceKind}:${item.sourceId}`), `未知来源：${item.key}`);
  }
});

test('中文校验器复用包 A 规则：放行合规样本并拦截套话、票价、开放时间、尺寸和坐标', () => {
  const nightItem = catalog.byChapter.night[0];
  const deepItem = catalog.byChapter.deep[0];
  assert.deepEqual(validatePackEFDraft(nightItem, validChineseDraft('night')).errors, []);
  assert.deepEqual(validatePackEFDraft(deepItem, validChineseDraft('deep')).errors, []);

  const cases = [
    ['欢迎来到', 'R14'],
    ['这里门票50元', 'R4'],
    ['开放时间09:00', 'R5'],
    ['海拔300米', 'R7'],
    ['经纬度坐标为28.1234', 'R2'],
  ];
  for (const [phrase, code] of cases) {
    const draft = validChineseDraft('night');
    draft.transcript = `${phrase}，${draft.transcript}`;
    const result = validatePackEFDraft(nightItem, draft);
    assert.equal(result.ok, false, `未拦截：${phrase}`);
    assert.ok(result.errors.some((error) => error.code === code), `${phrase} 应返回 ${code}`);
  }
});

test('英文校验器执行 90–200 词硬边界，并放行自然合规样本', () => {
  const item = catalog.byChapter.en[0];
  const draft = validEnglishDraft();
  assert.ok(countEnglishWords(draft.transcript) >= 120 && countEnglishWords(draft.transcript) <= 170);
  assert.deepEqual(validatePackEFDraft(item, draft).errors, []);
  assert.equal(validatePackEFDraft(item, { ...draft, transcript: 'Too short.' }).ok, false);
  assert.equal(validatePackEFDraft(item, { ...draft, transcript: `${draft.transcript} ${'Another reflective sentence follows here. '.repeat(35)}` }).ok, false);
});

test('英文校验器拦截模板腔、票价、开放时间、具体米数、海拔与 GPS', () => {
  const item = catalog.byChapter.en[0];
  const cases = [
    ['Welcome to', 'R14'],
    ['step back in time', 'R14'],
    ['hidden gem', 'R14'],
    ['Tickets cost 50 RMB.', 'R4'],
    ['Opening hours are 09:00.', 'R5'],
    ['The hill rises 300 meters.', 'R7'],
    ['The elevation is remarkable.', 'R7'],
    ['GPS coordinates are available.', 'R2'],
  ];
  for (const [phrase, code] of cases) {
    const draft = validEnglishDraft();
    draft.transcript = `${phrase} ${draft.transcript}`;
    const result = validatePackEFDraft(item, draft);
    assert.equal(result.ok, false, `未拦截：${phrase}`);
    assert.ok(result.errors.some((error) => error.code === code), `${phrase} 应返回 ${code}：${JSON.stringify(result.errors)}`);
  }
});

test('离线费用估算与 CLI --estimate 退出码为 0，并输出精确数量', () => {
  const estimate = estimatePackEFCostUsd(catalog);
  assert.equal(estimate.total.count, 730);
  assert.ok(estimate.total.textUsd > 0 && estimate.total.ttsUsd > 0);

  const run = spawnSync(process.execPath, ['scripts/generate-packEF-guides.mjs', '--estimate'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, OPENAI_API_KEY: '', OPENAI_BASE_URL: '' },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /564/);
  assert.match(run.stdout, /166/);
  assert.match(run.stdout, /730/);
  assert.match(run.stdout, /282/);
  assert.match(run.stdout, /402/);
  assert.match(run.stdout, /1,?252/);
  assert.match(run.stdout, /gpt-6\.2-astra/);
  assert.match(run.stdout, /gpt-4o-mini-tts-2025-12-15/);
});
