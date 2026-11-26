import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PACKB_CATALOG,
  PACKB_DEFAULT_TEXT_MODEL,
  PACKB_DEFAULT_TTS_MODEL,
  PACKB_EXCLUDED_BUCKET_KEYS,
  PACKB_EXPECTED_ALL_TURN_ADDITIONAL_AUDIO_COUNT,
  PACKB_EXPECTED_ALL_TURN_AUDIO_COUNT,
  PACKB_EXPECTED_AUDIO_COUNT,
  PACKB_EXPECTED_BUCKET_COUNT,
  PACKB_EXPECTED_DIALOGUE_COUNT,
  PACKB_PILOT_KEYS,
  PACKB_ROLES,
  PACKB_ZONES,
  buildPackBAllTurnVoiceTargets,
  buildPackBAllTurnVoiceTargetsForBucket,
  buildPackBAudioTargets,
  buildPackBAudioTargetsForBucket,
  estimatePackBCostUsd,
  sha256Hex,
  validatePackBNpcBucket,
} from '../scripts/lib/packB-npc-catalog.mjs';
import { MODEL_PRICING } from '../scripts/lib/poi-narratives-validator.mjs';
import {
  buildCachedScriptRecord,
  isRepairCacheReusable,
  rebuildManifestV2,
  resolvePricingModel,
  synthesizePendingWithCache,
} from '../scripts/generate-packB-npc.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeValidDraft(bucket) {
  const greetings = [
    '你也出来散步啊？刚才一阵风把袖口吹得鼓起来，站这儿听街坊讲家常，还蛮有味。',
    '刚下课出来透口气，看你在这儿拍照，我也不急着走，聊两句再回去。',
    '这会儿风蛮舒服，我把袖口卷起来歇一脚，你要是也想拍照就一起。',
    '我拎着菜路过这边，碰上熟人就想多讲两句，你也别嫌我啰嗦。',
  ];
  return {
    entries: Array.from({ length: 4 }, (_, index) => ({
      id: `${bucket.bucketKey}:${String(index + 1).padStart(2, '0')}`,
      greeting: greetings[index],
      followUp: '我原想随便走走，碰上老邻居就多讲了几句，连手里的菜都忘记先送回去。',
      storyTurn: '前头修伞的师傅收摊前，总把碎布扫干净，再帮街坊扶正伞骨，大家路过都习惯同他打个招呼。',
      photoLine: '来，肩膀松一点，把后头这片灯影也照进去。',
      ttsInstructions: '用熟人聊天的口气，语速自然，句尾轻轻收住，停顿别太整齐。',
    })),
  };
}

test('包 B 清册精确为 165 桶、660 组对白，桶 key 无重复', () => {
  assert.equal(PACKB_ZONES.length, 10);
  assert.equal(PACKB_ROLES.length, 7);
  assert.equal(PACKB_EXCLUDED_BUCKET_KEYS.length, 45);
  assert.equal(new Set(PACKB_EXCLUDED_BUCKET_KEYS).size, 45);
  assert.equal(PACKB_CATALOG.items.length, PACKB_EXPECTED_BUCKET_COUNT);
  assert.equal(PACKB_CATALOG.items.length, 165);
  assert.equal(PACKB_CATALOG.counts.dialogues, PACKB_EXPECTED_DIALOGUE_COUNT);
  assert.equal(PACKB_CATALOG.counts.dialogues, 660);
  assert.equal(new Set(PACKB_CATALOG.items.map((item) => item.key)).size, 165);
  assert.equal(PACKB_CATALOG.byKey.size, 165);
  assert.ok(PACKB_CATALOG.items.every((item) => item.count === 4));

  const expectedZoneCounts = {
    wuyi: 18,
    'yuelu-academy': 16,
    juzizhou: 18,
    'old-street': 18,
    riverfront: 18,
    campus: 14,
    'martyrs-park': 15,
    museums: 12,
    'old-neighborhood': 18,
    urban: 18,
  };
  for (const [zoneId, count] of Object.entries(expectedZoneCounts)) {
    assert.equal(PACKB_CATALOG.items.filter((item) => item.zoneId === zoneId).length, count, zoneId);
  }
  for (const key of PACKB_PILOT_KEYS) assert.ok(PACKB_CATALOG.byKey.has(key), `试跑桶不存在：${key}`);
});

test('语音目标精确为 990 条：660 条 greeting 加每桶前 2 组 photoLine，路径唯一', () => {
  const targets = buildPackBAudioTargets(PACKB_CATALOG);
  assert.equal(targets.length, PACKB_EXPECTED_AUDIO_COUNT);
  assert.equal(targets.length, 990);
  assert.equal(targets.filter((target) => target.field === 'greeting').length, 660);
  assert.equal(targets.filter((target) => target.field === 'photoLine').length, 330);
  assert.equal(new Set(targets.map((target) => target.key)).size, 990);
  assert.equal(new Set(targets.map((target) => target.audioPath)).size, 990);

  for (const bucket of PACKB_CATALOG.items) {
    const selected = buildPackBAudioTargetsForBucket(bucket);
    assert.equal(selected.length, 6);
    assert.deepEqual(selected.filter((target) => target.field === 'photoLine').map((target) => target.entryIndex), [0, 1]);
    assert.ok(selected.every((target) => target.voice === bucket.voice));
  }
});

test('全四轮语音目标精确为 2640 条，默认 990 条为逐项一致的路径前缀', () => {
  const defaults = buildPackBAudioTargets(PACKB_CATALOG);
  const targets = buildPackBAllTurnVoiceTargets(PACKB_CATALOG);
  assert.equal(PACKB_EXPECTED_ALL_TURN_AUDIO_COUNT, 2640);
  assert.equal(PACKB_EXPECTED_ALL_TURN_ADDITIONAL_AUDIO_COUNT, 1650);
  assert.equal(targets.length, PACKB_EXPECTED_ALL_TURN_AUDIO_COUNT);
  assert.equal(new Set(targets.map((target) => target.key)).size, 2640);
  assert.equal(new Set(targets.map((target) => target.audioPath)).size, 2640);
  assert.deepEqual(targets.slice(0, defaults.length), defaults);
  for (const field of ['greeting', 'followUp', 'storyTurn', 'photoLine']) {
    assert.equal(targets.filter((target) => target.field === field).length, 660);
  }
  const additional = targets.slice(defaults.length);
  assert.equal(additional.length, 1650);
  assert.equal(additional.filter((target) => target.field === 'followUp').length, 660);
  assert.equal(additional.filter((target) => target.field === 'storyTurn').length, 660);
  assert.equal(additional.filter((target) => target.field === 'photoLine').length, 330);
  for (const bucket of PACKB_CATALOG.items) {
    const selected = buildPackBAllTurnVoiceTargetsForBucket(bucket);
    assert.equal(selected.length, 16);
    assert.deepEqual(selected.slice(0, 6), buildPackBAudioTargetsForBucket(bucket));
    assert.ok(selected.every((target) => target.voice === bucket.voice));
    for (let entryIndex = 0; entryIndex < 4; entryIndex += 1) {
      assert.deepEqual(
        selected.filter((target) => target.entryIndex === entryIndex).map((target) => target.field).sort(),
        ['followUp', 'greeting', 'photoLine', 'storyTurn'],
      );
    }
  }
});

test('validatePackBNpcBucket 放行四组完整合规对白', () => {
  const bucket = PACKB_CATALOG.byKey.get(PACKB_PILOT_KEYS[0]);
  const draft = makeValidDraft(bucket);
  const result = validatePackBNpcBucket(bucket, draft);
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
});

test('validatePackBNpcBucket 拦截缺轮、字数越界与无效语气指令', () => {
  const bucket = PACKB_CATALOG.byKey.get(PACKB_PILOT_KEYS[0]);
  const missingTurn = makeValidDraft(bucket);
  delete missingTurn.entries[0].storyTurn;
  assert.ok(validatePackBNpcBucket(bucket, missingTurn).errors.some((error) => error.code === 'R1' && error.field.endsWith('.storyTurn')));

  const shortPhoto = makeValidDraft(bucket);
  shortPhoto.entries[1].photoLine = '看镜头。';
  assert.ok(validatePackBNpcBucket(bucket, shortPhoto).errors.some((error) => error.code === 'R1' && error.field.endsWith('.photoLine')));

  const threeEntries = makeValidDraft(bucket);
  threeEntries.entries.pop();
  assert.ok(validatePackBNpcBucket(bucket, threeEntries).errors.some((error) => error.field === 'entries'));

  const missingInstructions = makeValidDraft(bucket);
  missingInstructions.entries[2].ttsInstructions = '';
  assert.ok(validatePackBNpcBucket(bucket, missingInstructions).errors.some((error) => error.field.endsWith('.ttsInstructions')));
});

test('validatePackBNpcBucket 拦截套话、票价、坐标、营业时间与品牌', () => {
  const bucket = PACKB_CATALOG.byKey.get(PACKB_PILOT_KEYS[0]);
  const cases = [
    ['greeting', '欢迎来到五一广场，今天这块蛮热闹，我陪你慢慢看一路的街景和灯火。', 'R14'],
    ['followUp', '这里票价50元，买了票再逛也可以，我可以陪你一起看看四周的街景。', 'R4'],
    ['storyTurn', '刚才有人说北纬28.2，我一听就晓得是在讲地图，我们还是聊点街坊日常和晚饭。', 'R2'],
    ['storyTurn', '这家店营业时间09:00，刚才听人讲的，你若要问别的事我还可以再帮忙想想。', 'R5'],
    ['followUp', '我刚从茶颜悦色旁边走过来，手里东西有点多，歇一下再陪你聊家常。', 'R11'],
  ];
  for (const [field, text, code] of cases) {
    const draft = makeValidDraft(bucket);
    draft.entries[0][field] = text;
    const result = validatePackBNpcBucket(bucket, draft);
    assert.equal(result.ok, false, `${code} 应拦截：${text}`);
    assert.ok(result.errors.some((error) => error.code === code), `${code} 未命中：${JSON.stringify(result.errors)}`);
  }
});

test('validatePackBNpcBucket 拦截同桶雷同开场与具体方位入口指路', () => {
  const bucket = PACKB_CATALOG.byKey.get(PACKB_PILOT_KEYS[0]);
  const duplicate = makeValidDraft(bucket);
  duplicate.entries[1].greeting = duplicate.entries[0].greeting.replace('，', ' , ');
  const duplicateResult = validatePackBNpcBucket(bucket, duplicate);
  assert.equal(duplicateResult.ok, false);
  assert.ok(duplicateResult.errors.some((error) => error.code === 'R15' && error.field === 'entries[1].greeting'));

  for (const text of [
    '你从东门进来啦？这边风小一些，我刚放下手里的菜，正想找人讲几句话。',
    '从北门右转就到，前面树荫能歇脚，我也不赶时间，可以陪你慢慢看看。',
  ]) {
    const draft = makeValidDraft(bucket);
    draft.entries[0].greeting = text;
    const result = validatePackBNpcBucket(bucket, draft);
    assert.equal(result.ok, false, `应拦截入口指路：${text}`);
    assert.ok(result.errors.some((error) => error.code === 'R13'), JSON.stringify(result.errors));
  }
});

test('定价模型解析完整复用 MODEL_PRICING，并优先匹配长模型名', () => {
  for (const model of Object.keys(MODEL_PRICING)) {
    assert.equal(resolvePricingModel(model), model);
    assert.equal(resolvePricingModel(`${model}-2026-11-25`), model);
  }
  assert.equal(resolvePricingModel('not-configured'), null);
});

test('repair 不会把 polish 失败桶的旧 draft 缓存误判为已修复', () => {
  const bucket = PACKB_CATALOG.byKey.get(PACKB_PILOT_KEYS[0]);
  const draft = buildCachedScriptRecord(bucket, makeValidDraft(bucket), {
    model: PACKB_DEFAULT_TEXT_MODEL, phase: 'draft', mode: 'batch',
  });
  const polished = { ...draft, meta: { ...draft.meta, phase: 'polish' } };
  const rejection = { batchId: 'batch-polish' };
  const batchState = { batches: { 'batch-polish': { phase: 'polish' } } };
  assert.equal(isRepairCacheReusable(draft, bucket, rejection, batchState), false);
  assert.equal(isRepairCacheReusable(polished, bucket, rejection, batchState), true);
  assert.equal(isRepairCacheReusable(draft, bucket, { phase: 'draft' }), true);
});

test('TTS 每合成一条立即持久化，桶内后续失败不丢已完成缓存', async () => {
  const bucket = PACKB_CATALOG.byKey.get(PACKB_PILOT_KEYS[0]);
  const pending = buildPackBAudioTargetsForBucket(bucket).slice(0, 3);
  const script = makeValidDraft(bucket);
  const persistedClipCounts = [];
  let synthesisCount = 0;
  await assert.rejects(synthesizePendingWithCache({
    script,
    pending,
    synthesize: async (target) => {
      synthesisCount += 1;
      if (synthesisCount === 2) throw new Error('模拟第二条合成失败');
      return { clip: target.clip, scriptHash: sha256Hex(script.entries[target.entryIndex][target.field]) };
    },
    persist: async (record) => {
      persistedClipCounts.push(Object.keys(record.audio).length);
    },
  }), /模拟第二条合成失败/);
  assert.deepEqual(persistedClipCounts, [1]);
  assert.deepEqual(Object.keys(script.audio), ['01-greeting']);
});

test('manifest 仅关联 scriptHash 与当前台词匹配的已落盘音频', async (t) => {
  const bucket = PACKB_CATALOG.byKey.get(PACKB_PILOT_KEYS[0]);
  const root = await mkdtemp(path.join(os.tmpdir(), 'packB-manifest-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = buildPackBAudioTargetsForBucket(bucket)[0];
  const audioFile = path.join(root, target.audioPath);
  await mkdir(path.dirname(audioFile), { recursive: true });
  await writeFile(audioFile, Buffer.from('fake-opus-bytes'));
  const script = {
    ...makeValidDraft(bucket),
    bucketKey: bucket.bucketKey,
    meta: { generatedAt: '2026-11-25T00:00:00.000Z' },
    audio: { [target.clip]: { scriptHash: 'stale-hash', ttsModel: PACKB_DEFAULT_TTS_MODEL } },
  };
  const options = {
    root,
    outputFile: path.join(root, 'npc-dialogues-v2.json'),
    readScript: async (item) => (item.key === bucket.key ? script : null),
  };
  let manifest = await rebuildManifestV2(PACKB_DEFAULT_TTS_MODEL, options);
  assert.equal(manifest.counts.readyAudio, 0);
  assert.equal(manifest.byBucket[bucket.bucketKey].entries[0].audio, undefined);

  script.audio[target.clip].scriptHash = sha256Hex(script.entries[target.entryIndex].greeting);
  manifest = await rebuildManifestV2(PACKB_DEFAULT_TTS_MODEL, options);
  assert.equal(manifest.counts.readyAudio, 1);
  assert.equal(
    manifest.byBucket[bucket.bucketKey].entries[0].audio.greeting.scriptHash,
    sha256Hex(script.entries[target.entryIndex].greeting),
  );
});

test('全四轮 manifest 写出四轮顶层音频路径并保留嵌套元数据', async (t) => {
  const bucket = PACKB_CATALOG.byKey.get(PACKB_PILOT_KEYS[0]);
  const root = await mkdtemp(path.join(os.tmpdir(), 'packB-all-turns-manifest-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = {
    ...makeValidDraft(bucket),
    bucketKey: bucket.bucketKey,
    meta: { generatedAt: '2026-11-25T00:00:00.000Z' },
    audio: {},
  };
  const targets = buildPackBAllTurnVoiceTargetsForBucket(bucket);
  for (const target of targets) {
    const audioFile = path.join(root, target.audioPath);
    await mkdir(path.dirname(audioFile), { recursive: true });
    await writeFile(audioFile, Buffer.from(`fake-opus:${target.clip}`));
    script.audio[target.clip] = {
      scriptHash: sha256Hex(script.entries[target.entryIndex][target.field]),
      ttsModel: PACKB_DEFAULT_TTS_MODEL,
    };
  }
  const manifest = await rebuildManifestV2(PACKB_DEFAULT_TTS_MODEL, {
    root,
    outputFile: path.join(root, 'npc-dialogues-v2.json'),
    readScript: async (item) => (item.key === bucket.key ? script : null),
    allTurns: true,
  });
  assert.equal(manifest.counts.catalogAudio, 2640);
  assert.equal(manifest.counts.readyAudio, 16);
  for (const entry of manifest.byBucket[bucket.bucketKey].entries) {
    const entryNumber = entry.id.slice(-2);
    assert.equal(entry.audioPath, `assets/audio/npc/${bucket.bucketSafe}/${entryNumber}-greeting.ogg`);
    assert.equal(entry.followUpAudioPath, `assets/audio/npc/${bucket.bucketSafe}/${entryNumber}-followUp.ogg`);
    assert.equal(entry.storyTurnAudioPath, `assets/audio/npc/${bucket.bucketSafe}/${entryNumber}-storyTurn.ogg`);
    assert.equal(entry.photoLineAudioPath, `assets/audio/npc/${bucket.bucketSafe}/${entryNumber}-photoLine.ogg`);
    assert.equal(entry.audio.followUp.audioPath, entry.followUpAudioPath);
    assert.equal(entry.audio.storyTurn.audioPath, entry.storyTurnAudioPath);
    assert.equal(entry.audio.photoLine.audioPath, entry.photoLineAudioPath);
  }
});

test('离线费用估算与 CLI --estimate 退出码为 0', () => {
  const estimate = estimatePackBCostUsd(PACKB_CATALOG);
  assert.equal(estimate.total.bucketCount, 165);
  assert.equal(estimate.total.dialogueCount, 660);
  assert.equal(estimate.total.audioCount, 990);
  assert.ok(estimate.total.draftTextUsd > 0);
  assert.ok(estimate.total.ttsUsd > 0);
  assert.ok(estimate.total.totalUsd > estimate.total.ttsUsd);

  const run = spawnSync(process.execPath, ['scripts/generate-packB-npc.mjs', '--estimate'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, OPENAI_API_KEY: '' },
    timeout: 30_000,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /165 桶/);
  assert.match(run.stdout, /660 组/);
  assert.match(run.stdout, /990 条/);
  assert.match(run.stdout, new RegExp(PACKB_DEFAULT_TEXT_MODEL.replaceAll('.', '\\.')));
  assert.match(run.stdout, new RegExp(PACKB_DEFAULT_TTS_MODEL.replaceAll('.', '\\.')));
});

test('--all-turns 离线估算仅计补齐 1650 条，CLI 无需凭据或网络', () => {
  const defaults = estimatePackBCostUsd(PACKB_CATALOG);
  const estimate = estimatePackBCostUsd(PACKB_CATALOG, { allTurns: true });
  assert.equal(estimate.allTurns, true);
  assert.equal(estimate.total.audioCount, 2640);
  assert.equal(estimate.total.cachedAudioCount, 990);
  assert.equal(estimate.total.additionalAudioCount, 1650);
  assert.equal(estimate.total.characters, 81840);
  assert.equal(estimate.total.additionalCharacters, 55440);
  assert.ok(estimate.total.additionalTtsUsd > 0);
  assert.ok(Math.abs(estimate.total.ttsUsd - defaults.total.ttsUsd - estimate.total.additionalTtsUsd) < 1e-10);

  const run = spawnSync(process.execPath, ['scripts/generate-packB-npc.mjs', '--estimate', '--all-turns'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, OPENAI_API_KEY: '' },
    timeout: 30_000,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /2640 条/);
  assert.match(run.stdout, /1650 条/);
  assert.match(run.stdout, /补齐剩余 1650 条 TTS：\$\d+\.\d{4}/);
  assert.match(run.stdout, /零重复计费/);
});
