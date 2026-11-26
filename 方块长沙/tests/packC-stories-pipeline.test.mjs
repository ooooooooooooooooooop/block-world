import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHOTO_LOOKOUTS } from '../src/city-experience.mjs';
import { SCENIC_DATA } from '../src/scenic-routes.mjs';
import {
  PACKC_DEFAULT_TTS_MODEL,
  PACKC_EPISODES_PER_ROUTE,
  PACKC_EXPECTED_CHRONICLE_COUNT,
  PACKC_EXPECTED_EPISODE_COUNT,
  PACKC_HOSTS,
  PACKC_PILOT_KEYS,
  PACKC_PROMPT_VERSION,
  PACKC_RADIO_ROUTES,
  PACKC_ROUTE_COUNT,
  PACKC_SECONDS_PER_CHAR,
  buildPackCCatalog,
  estimatePackCCostUsd,
  sha256Hex,
  validatePackCChronicle,
  validatePackCEpisode,
} from '../scripts/lib/packC-stories-catalog.mjs';
import {
  rebuildWalkStories,
  synthesizeEpisodeClips,
  verifyCachedClipFile,
} from '../scripts/generate-packC-stories.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const poisDocument = JSON.parse(readFileSync(path.join(ROOT, 'data', 'pois.json'), 'utf8'));
const narrativesDocument = JSON.parse(readFileSync(path.join(ROOT, 'data', 'poi-narratives.json'), 'utf8'));
const records = poisDocument.records;
const catalog = buildPackCCatalog({ poisRecords: records, narrativesDocument });

function makeValidEpisodeDraft() {
  return {
    title: '五一街口的早高峰与慢步调',
    summary: '在芙蓉区与天心区交界的街口听城市苏醒，看老街肌理如何与现代街景并行展开。',
    ttsInstructions: '双主播以松弛自然的同行聊天口吻展开，林溪声线轻快明亮，周南声线沉稳温和，句间保留轻盈停顿。',
    turns: [
      {
        speaker: PACKC_HOSTS.marin.speaker,
        voice: 'marin',
        text: '清晨站在五一广场街口，风里还带着点微凉的雾气，四面涌来的脚步声把老城一下子唤醒了。抬头看玻璃幕墙映着云影，低头又是热气腾腾的街巷烟火。',
        ttsInstructions: '语速轻快自然，带着初晨散步的新鲜观察感。',
      },
      {
        speaker: PACKC_HOSTS.cedar.speaker,
        voice: 'cedar',
        text: '老长沙人常说这里是城的中心，往西转两步就是青石板铺就的太平街与坡子街，新楼和旧巷只隔一条马路，城市的层次全藏在这一步一换的街景里。',
        ttsInstructions: '沉稳温和，像熟悉老城的朋友娓娓道来。',
      },
      {
        speaker: PACKC_HOSTS.marin.speaker,
        voice: 'marin',
        text: '难怪刚走过路口，耳边的喧闹就软了下来。日光顺着骑楼檐角斜斜切下来，把行人的影子拉得细长，连空气里都多了几分从容自在的味道。',
        ttsInstructions: '尾音轻柔带笑意，突出光影与街景变化。',
      },
      {
        speaker: PACKC_HOSTS.cedar.speaker,
        voice: 'cedar',
        text: '接着往老街深处走吧，待会儿就能顺着中山亭和老城旧脉，把这片街区百来年的市井气息一点点串起来听。',
        ttsInstructions: '自然收束，带出下一段漫步的期待感。',
      },
    ],
  };
}

function makeValidChronicleDraft() {
  return {
    dayVignette: '晴日里站在天心区街角仰望长沙天心阁，青砖城垣与高挑飞檐在澄澈蓝天下勾出利落轮廓，树影拂过墙面，老城地势起伏一目了然。',
    sunsetVignette: '日影西斜时，暖金色余晖斜切过长沙天心阁翘角与石砖肌理，古阁剪影沉入柔和暮色，四周街巷的市声随之慢了下来。',
    nightVignette: '入夜后暖灯沿檐角次第点亮，长沙天心阁在深蓝夜空下浮出温润古意，微风掠过城墙树梢，让天心区这一隅显得格外静谧安稳。',
    deepEssay: '长沙天心阁矗立于天心区老城高岗之上，是星城历史格局里极富辨识度的文化坐标。厚重城砖承托起舒展的歇山飞檐，顺着城垣外侧缓步经过，能清楚读出古潭州城依势而筑的防御智慧与审美节律。历经岁月风雨，这里的每一处翘角、石阶与古木都在无声诉说湖湘士民的坚韧与守望。站在阁外绿荫间静望片刻，老城的文脉气韵与当代街巷的温热日常彼此交融，既不显疏离，又自有沉静端庄的份量，成为长沙最耐细读的城市剪影之一。',
    albumCaptions: {
      firstVisit: '初见天心阁，青砖飞檐把老城轮廓定格在晴空之下。',
      goldenHour: '暮色漫上古城墙，暖金光线轻轻勾出飞檐层影。',
      nightShot: '灯火勾勒古阁夜韵，老城高岗在晚风里静静守望。',
    },
  };
}

test('包 C 清册严格满足 12 条路线 × 9 集 = 108 集电台与 551 处风物长卷，无重复 key', () => {
  assert.equal(PACKC_RADIO_ROUTES.length, PACKC_ROUTE_COUNT);
  assert.equal(catalog.counts.routes, 12);
  assert.equal(catalog.counts.episodesPerRoute, PACKC_EPISODES_PER_ROUTE);
  assert.equal(catalog.counts.episodes, PACKC_EXPECTED_EPISODE_COUNT);
  assert.equal(catalog.episodes.length, 108);

  assert.equal(catalog.counts.chroniclePois, 503);
  assert.equal(catalog.counts.chronicleScenicStops, 46);
  assert.equal(catalog.counts.chroniclePhotoLookouts, 2);
  assert.equal(catalog.counts.chronicles, PACKC_EXPECTED_CHRONICLE_COUNT);
  assert.equal(catalog.chronicles.length, 551);
  assert.equal(catalog.counts.total, 659);
  assert.equal(catalog.items.length, 659);

  assert.equal(new Set(catalog.items.map((item) => item.key)).size, 659);
  assert.equal(new Set(catalog.routes.map((route) => route.routeId)).size, 12);

  // 确定性重复构建一致
  const repeated = buildPackCCatalog({ poisRecords: records, narrativesDocument });
  assert.deepEqual(
    catalog.items.map((item) => `${item.key}|${item.sourceHash}`),
    repeated.items.map((item) => `${item.key}|${item.sourceHash}`),
  );
});

test('12 条路线全部 poiIds 均真实存在于 pois.json 且具备有效坐标，试跑样本结构完整', () => {
  const poiById = new Map(records.map((poi) => [poi.id, poi]));
  const realStopIds = new Set(SCENIC_DATA.areas.flatMap((area) => area.stops.map((stop) => `${area.id}:${stop.id}`)));
  const realPhotoIds = new Set(PHOTO_LOOKOUTS.map((p) => p.id));

  for (const route of catalog.routes) {
    assert.ok(route.poiIds.length >= 9, `路线 ${route.routeId} 站点数量不足`);
    for (const poiId of route.poiIds) {
      const poi = poiById.get(poiId);
      assert.ok(poi, `路线 ${route.routeId} 含不存在 POI：${poiId}`);
      assert.ok(
        poi.world && Number.isFinite(poi.world.x) && Number.isFinite(poi.world.z),
        `路线 ${route.routeId} 含无坐标 POI：${poiId}`,
      );
    }
  }

  for (const ep of catalog.episodes) {
    assert.ok(poiById.has(ep.focusPoiId));
    if (ep.scenicStopId) {
      assert.ok(realStopIds.has(ep.scenicStopId), `无效景区站点：${ep.scenicStopId}`);
    }
  }

  for (const ch of catalog.chronicles) {
    if (ch.sourceKind === 'poi') assert.ok(poiById.has(ch.sourceId));
    else if (ch.sourceKind === 'scenic-stop') assert.ok(realStopIds.has(ch.sourceId));
    else if (ch.sourceKind === 'photo-lookout') assert.ok(realPhotoIds.has(ch.sourceId));
    else assert.fail(`未知 sourceKind：${ch.sourceKind}`);
  }

  assert.equal(PACKC_PILOT_KEYS.length, 3);
  const pilotItems = PACKC_PILOT_KEYS.map((key) => catalog.byKey.get(key));
  assert.ok(pilotItems.every(Boolean));
  assert.deepEqual(pilotItems.map((i) => i.kind), ['radio', 'radio', 'chronicles']);
});

test('validatePackCEpisode 放行合规双主播样本，拦截编造票价、套话、缺主播与字数超限', () => {
  const epItem = catalog.byKey.get('radio:wuyi-old-street:ep01');
  const validDraft = makeValidEpisodeDraft();
  assert.deepEqual(validatePackCEpisode(epItem, validDraft).errors, []);

  // 编造票价拦截
  const ticketDraft = structuredClone(validDraft);
  ticketDraft.turns[0].text = ticketDraft.turns[0].text.replace('街头烟火', '门票30元免预约').replace('街巷烟火', '门票30元免预约');
  const ticketRes = validatePackCEpisode(epItem, ticketDraft);
  assert.equal(ticketRes.ok, false);
  assert.ok(ticketRes.errors.some((e) => e.code === 'R4'));

  // 套话拦截
  const clicheDraft = structuredClone(validDraft);
  clicheDraft.turns[2].text = clicheDraft.turns[2].text.replace('从容自在的味道', '令人流连忘返');
  const clicheRes = validatePackCEpisode(epItem, clicheDraft);
  assert.equal(clicheRes.ok, false);
  assert.ok(clicheRes.errors.some((e) => e.code === 'R14'));

  // 单主播（缺少 cedar）拦截
  const singleHostDraft = structuredClone(validDraft);
  for (const t of singleHostDraft.turns) {
    t.voice = 'marin';
    t.speaker = PACKC_HOSTS.marin.speaker;
  }
  const singleRes = validatePackCEpisode(epItem, singleHostDraft);
  assert.equal(singleRes.ok, false);
  assert.ok(singleRes.errors.some((e) => e.code === 'R1' && /cedar/.test(e.message)));

  // 字数不足 220 字拦截
  const shortDraft = structuredClone(validDraft);
  shortDraft.turns = shortDraft.turns.slice(0, 2);
  const shortRes = validatePackCEpisode(epItem, shortDraft);
  assert.equal(shortRes.ok, false);
  assert.ok(shortRes.errors.some((e) => e.code === 'R1' && e.field === 'turns'));
});

test('validatePackCChronicle 放行合规风物长卷，拦截编造票价、开放时间、套话与深读字数不合规', () => {
  const chItem = catalog.byKey.get('chronicle:poi:cs-a-2025-0022');
  const validDraft = makeValidChronicleDraft();
  assert.deepEqual(validatePackCChronicle(chItem, validDraft).errors, []);

  const ticketDraft = structuredClone(validDraft);
  ticketDraft.dayVignette = ticketDraft.dayVignette.replace('老城地势起伏一目了然', '门票40元全天免预约入园');
  const ticketRes = validatePackCChronicle(chItem, ticketDraft);
  assert.equal(ticketRes.ok, false);
  assert.ok(ticketRes.errors.some((e) => e.code === 'R4'));

  const hoursDraft = structuredClone(validDraft);
  hoursDraft.nightVignette = hoursDraft.nightVignette.replace('显得格外静谧安稳', '营业时间至21:30闭馆');
  const hoursRes = validatePackCChronicle(chItem, hoursDraft);
  assert.equal(hoursRes.ok, false);
  assert.ok(hoursRes.errors.some((e) => e.code === 'R5'));

  const clicheDraft = structuredClone(validDraft);
  clicheDraft.deepEssay = clicheDraft.deepEssay.replace('静望片刻', '不妨把脚步放慢些');
  const clicheRes = validatePackCChronicle(chItem, clicheDraft);
  assert.equal(clicheRes.ok, false);
  assert.ok(clicheRes.errors.some((e) => e.code === 'R14'));

  const shortEssayDraft = structuredClone(validDraft);
  shortEssayDraft.deepEssay = '太短了不足一百六十字。';
  const shortRes = validatePackCChronicle(chItem, shortEssayDraft);
  assert.equal(shortRes.ok, false);
  assert.ok(shortRes.errors.some((e) => e.code === 'R1' && e.field === 'deepEssay'));
});

test('费用估算与 CLI --estimate 离线退出码为 0', () => {
  const est = estimatePackCCostUsd(catalog);
  assert.equal(est.radio.count, 108);
  assert.equal(est.chronicles.count, 551);
  assert.equal(est.total.count, 659);
  assert.ok(est.radio.textUsd > 0 && est.radio.ttsUsd > 0 && est.chronicles.textUsd > 0);

  const run = spawnSync(process.execPath, ['scripts/generate-packC-stories.mjs', '--estimate'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, OPENAI_API_KEY: '' },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /108/);
  assert.match(run.stdout, /551/);
  assert.match(run.stdout, /659/);
  assert.match(run.stdout, /gpt-6\.2-astra/);
  assert.match(run.stdout, /gpt-4o-mini-tts-2025-12-15/);
});

function makeScriptRecord(item, draft) {
  return {
    key: item.key,
    kind: item.kind,
    safeId: item.safeId,
    name: item.name,
    draft,
    draftHash: sha256Hex(JSON.stringify(draft)),
    meta: {
      promptVersion: PACKC_PROMPT_VERSION,
      sourceHash: item.sourceHash,
      model: 'gpt-6.2-astra',
      mode: 'test',
      batchId: null,
      generatedAt: '2026-01-01T00:00:00.000Z',
    },
  };
}

function makeMockSynthesizeTurn({ onTurn, failOnTurn = null } = {}) {
  return async ({ item, turn, turnIndex, episodeInstructions, ttsModel, outputFile, rootDir }) => {
    onTurn?.(turnIndex);
    if (failOnTurn === turnIndex) {
      throw new Error(`mock tts failure at turn ${turnIndex}`);
    }
    const payload = Buffer.from(`OggS-mock:${item.key}:${turnIndex}:${turn.voice}:${turn.text}`, 'utf8');
    mkdirSync(path.dirname(outputFile), { recursive: true });
    writeFileSync(outputFile, payload);
    const chars = [...turn.text].length;
    return {
      turnIndex,
      speaker: turn.speaker,
      voice: turn.voice,
      text: turn.text,
      ttsInstructions: turn.ttsInstructions || episodeInstructions,
      audioPath: path.relative(rootDir, outputFile).split(path.sep).join('/'),
      byteLength: payload.length,
      sha256: sha256Hex(payload),
      textHash: sha256Hex(turn.text),
      estimatedDurationSeconds: Number((chars * PACKC_SECONDS_PER_CHAR).toFixed(2)),
      estimatedUsd: 0.001,
      ttsModel,
      generatedAt: '2026-01-01T00:00:00.000Z',
    };
  };
}

test('逐条落盘防重计费：中途失败后已合成 clip 立即原子持久化，重跑不重复合成已落盘片段', async () => {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'packC-per-clip-'));
  try {
    const epItem = catalog.byKey.get('radio:wuyi-old-street:ep01');
    const draft = makeValidEpisodeDraft();
    const initialRecord = makeScriptRecord(epItem, draft);
    const scriptCacheFile = path.join(tempRoot, '.openai-cache', 'packC-stories', 'scripts', 'radio', `${epItem.safeId}.json`);
    const outputDirForTurn = (item, turnIndex) => path.join(
      tempRoot,
      'assets',
      'audio',
      'radio',
      item.routeId,
      `${item.episodeCode}-${String(turnIndex + 1).padStart(2, '0')}.ogg`,
    );

    const firstRunCalls = [];
    await assert.rejects(
      () => synthesizeEpisodeClips({
        config: null,
        item: epItem,
        scriptRecord: initialRecord,
        ttsModel: PACKC_DEFAULT_TTS_MODEL,
        outputDirForTurn,
        cmd: 'tts-run',
        scriptCacheFile,
        rootDir: tempRoot,
        synthesizeTurn: makeMockSynthesizeTurn({
          onTurn: (idx) => firstRunCalls.push(idx),
          failOnTurn: 2,
        }),
      }),
      /mock tts failure at turn 2/,
    );

    assert.deepEqual(firstRunCalls, [0, 1, 2]);
    assert.equal(existsSync(scriptCacheFile), true);
    const persistedAfterCrash = JSON.parse(readFileSync(scriptCacheFile, 'utf8'));
    assert.equal(persistedAfterCrash.tts.clips.length, 2);
    for (const idx of [0, 1]) {
      const clip = persistedAfterCrash.tts.clips[idx];
      const oggFile = outputDirForTurn(epItem, idx);
      assert.equal(existsSync(oggFile), true);
      assert.equal(clip.turnIndex, idx);
      assert.equal(clip.textHash, sha256Hex(draft.turns[idx].text));
      assert.equal(clip.sha256, sha256Hex(readFileSync(oggFile)));
      assert.equal(clip.byteLength, readFileSync(oggFile).length);
      assert.equal(clip.audioPath, path.relative(tempRoot, oggFile).split(path.sep).join('/'));
    }

    const secondRunCalls = [];
    const resumed = await synthesizeEpisodeClips({
      config: null,
      item: epItem,
      scriptRecord: persistedAfterCrash,
      ttsModel: PACKC_DEFAULT_TTS_MODEL,
      outputDirForTurn,
      cmd: 'tts-run',
      scriptCacheFile,
      rootDir: tempRoot,
      synthesizeTurn: makeMockSynthesizeTurn({
        onTurn: (idx) => secondRunCalls.push(idx),
      }),
    });

    assert.deepEqual(secondRunCalls, [2, 3]);
    assert.equal(resumed.synthesizedCount, 2);
    assert.equal(resumed.clips.length, 4);

    const finalPersisted = JSON.parse(readFileSync(scriptCacheFile, 'utf8'));
    assert.equal(finalPersisted.tts.clips.length, 4);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('音文 Hash 与文件 SHA 校验：复用缓存与发布 walk-stories.json 时严格拦截改稿错音、篡改与缺文件', async () => {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'packC-integrity-'));
  try {
    const epItem = catalog.byKey.get('radio:wuyi-old-street:ep01');
    const draft = makeValidEpisodeDraft();
    const scriptCacheFile = path.join(tempRoot, '.openai-cache', 'packC-stories', 'scripts', 'radio', `${epItem.safeId}.json`);
    const outFile = path.join(tempRoot, 'data', 'walk-stories.json');
    const outputDirForTurn = (item, turnIndex) => path.join(
      tempRoot,
      'assets',
      'audio',
      'radio',
      item.routeId,
      `${item.episodeCode}-${String(turnIndex + 1).padStart(2, '0')}.ogg`,
    );
    const readScript = async (item) => (
      item.key === epItem.key && existsSync(scriptCacheFile)
        ? JSON.parse(readFileSync(scriptCacheFile, 'utf8'))
        : null
    );

    await synthesizeEpisodeClips({
      config: null,
      item: epItem,
      scriptRecord: makeScriptRecord(epItem, draft),
      ttsModel: PACKC_DEFAULT_TTS_MODEL,
      outputDirForTurn,
      cmd: 'tts-run',
      scriptCacheFile,
      rootDir: tempRoot,
      synthesizeTurn: makeMockSynthesizeTurn(),
    });

    // 1. 音文一致且磁盘 SHA 匹配 -> 正常发布
    const docOk = await rebuildWalkStories(catalog, PACKC_DEFAULT_TTS_MODEL, {
      rootDir: tempRoot,
      readScript,
      outputDirForTurn,
      outFile,
    });
    assert.equal(docOk.counts.readyEpisodesTotal, 1);
    assert.equal(docOk.counts.readyClipsTotal, 4);

    // 2. 改稿后 textHash 不匹配 -> 禁止发布错音，且重跑只重合成被改段落
    const editedRecord = JSON.parse(readFileSync(scriptCacheFile, 'utf8'));
    editedRecord.draft.turns[1].text = editedRecord.draft.turns[1].text.replace('老长沙人常说', '长沙老街坊常说');
    assert.deepEqual(validatePackCEpisode(epItem, editedRecord.draft).errors, []);
    writeFileSync(scriptCacheFile, `${JSON.stringify(editedRecord, null, 2)}\n`, 'utf8');

    const docAfterTextEdit = await rebuildWalkStories(catalog, PACKC_DEFAULT_TTS_MODEL, {
      rootDir: tempRoot,
      readScript,
      outputDirForTurn,
      outFile,
    });
    assert.equal(docAfterTextEdit.counts.readyEpisodesTotal, 0);
    assert.equal(docAfterTextEdit.counts.readyClipsTotal, 0);

    const resynthOnEdit = [];
    await synthesizeEpisodeClips({
      config: null,
      item: epItem,
      scriptRecord: editedRecord,
      ttsModel: PACKC_DEFAULT_TTS_MODEL,
      outputDirForTurn,
      cmd: 'tts-run',
      scriptCacheFile,
      rootDir: tempRoot,
      synthesizeTurn: makeMockSynthesizeTurn({ onTurn: (idx) => resynthOnEdit.push(idx) }),
    });
    assert.deepEqual(resynthOnEdit, [1]);

    // 3. 磁盘 .ogg 同长度篡改导致 sha256 不匹配 -> verify/rebuild 拦截，重跑仅补录受损片段
    const turn2File = outputDirForTurn(epItem, 2);
    const origBytes = readFileSync(turn2File);
    const tamperedBytes = Buffer.from(origBytes);
    tamperedBytes[0] = tamperedBytes[0] ^ 0xff;
    writeFileSync(turn2File, tamperedBytes);

    const recordBeforeTamperCheck = JSON.parse(readFileSync(scriptCacheFile, 'utf8'));
    const verifyTampered = await verifyCachedClipFile({
      clip: recordBeforeTamperCheck.tts.clips[2],
      turn: recordBeforeTamperCheck.draft.turns[2],
      oggFile: turn2File,
      expectedAudioPath: path.relative(tempRoot, turn2File).split(path.sep).join('/'),
      expectedTtsModel: PACKC_DEFAULT_TTS_MODEL,
    });
    assert.equal(verifyTampered.ok, false);
    assert.equal(verifyTampered.reason, 'sha256-mismatch');

    const docAfterTamper = await rebuildWalkStories(catalog, PACKC_DEFAULT_TTS_MODEL, {
      rootDir: tempRoot,
      readScript,
      outputDirForTurn,
      outFile,
    });
    assert.equal(docAfterTamper.counts.readyEpisodesTotal, 0);

    const resynthOnTamper = [];
    await synthesizeEpisodeClips({
      config: null,
      item: epItem,
      scriptRecord: recordBeforeTamperCheck,
      ttsModel: PACKC_DEFAULT_TTS_MODEL,
      outputDirForTurn,
      cmd: 'tts-run',
      scriptCacheFile,
      rootDir: tempRoot,
      synthesizeTurn: makeMockSynthesizeTurn({ onTurn: (idx) => resynthOnTamper.push(idx) }),
    });
    assert.deepEqual(resynthOnTamper, [2]);

    // 4. 磁盘 .ogg 缺失 -> 禁止发布，重跑仅补录缺失片段
    const turn3File = outputDirForTurn(epItem, 3);
    unlinkSync(turn3File);
    const docAfterDelete = await rebuildWalkStories(catalog, PACKC_DEFAULT_TTS_MODEL, {
      rootDir: tempRoot,
      readScript,
      outputDirForTurn,
      outFile,
    });
    assert.equal(docAfterDelete.counts.readyEpisodesTotal, 0);

    const resynthOnDelete = [];
    const latestRecord = JSON.parse(readFileSync(scriptCacheFile, 'utf8'));
    await synthesizeEpisodeClips({
      config: null,
      item: epItem,
      scriptRecord: latestRecord,
      ttsModel: PACKC_DEFAULT_TTS_MODEL,
      outputDirForTurn,
      cmd: 'tts-run',
      scriptCacheFile,
      rootDir: tempRoot,
      synthesizeTurn: makeMockSynthesizeTurn({ onTurn: (idx) => resynthOnDelete.push(idx) }),
    });
    assert.deepEqual(resynthOnDelete, [3]);

    const docRecovered = await rebuildWalkStories(catalog, PACKC_DEFAULT_TTS_MODEL, {
      rootDir: tempRoot,
      readScript,
      outputDirForTurn,
      outFile,
    });
    assert.equal(docRecovered.counts.readyEpisodesTotal, 1);
    assert.equal(docRecovered.counts.readyClipsTotal, 4);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('未定位 POI 诚实契约校验：106 个 located=false 条目放行纯人文风物，拦截具体定位/街角/步行/门前/立面断言', () => {
  const unlocatedChronicles = catalog.chronicles.filter((item) => item.located === false);
  assert.equal(unlocatedChronicles.length, 106);

  const unlocatedItem = catalog.byKey.get('chronicle:poi:cs-a-2025-0029');
  assert.ok(unlocatedItem);
  assert.equal(unlocatedItem.located, false);

  const validUnlocatedDraft = {
    dayVignette: '晴日里的湘东山色总让人想起长沙市大围山国家森林公园，层峦松涛与溪涧清气交织，林木漫坡舒展，折射出湖湘大地明朗清透的自然气象。',
    sunsetVignette: '暮色渐沉时，晚霞为远山与林海镀上温润暖意，山谷间的微风与草木清香缓缓铺开，留下远离市声喧嚣的松弛余韵与山水想象。',
    nightVignette: '入夜后的山林归于沉静，星月映照起伏岭脊，虫鸣与清风在山气里轻轻回荡，勾勒出长沙郊野清幽安稳的夜色意境与诗意留白。',
    deepEssay: '长沙市大围山国家森林公园承载着湘东山水特有的丰沛草木与四时流韵，是湖湘自然风物谱系里极具舒展气息的一章。春来杜鹃染红山脊，盛夏溪水与密林送出清凉山风，深秋霜叶层叠交错，寒冬雾凇勾勒静穆山骨。它既连着浏阳河源头的地理记忆，也寄托着长沙人亲近山野、寄情林泉的生活心境。不必执着于具体路径或眼前景物，只消顺着这份山林气息细细体味，便能读出星城之外更为辽阔而温润的湖湘自然底色与人文情怀。',
    albumCaptions: {
      firstVisit: '初识大围山风物，满目苍翠与松风意象留在心间。',
      goldenHour: '暮霞轻染湘东岭脊，山林意境在柔光里缓缓舒展。',
      nightShot: '星月低垂映山色，清风虫鸣织就沉静郊野夜韵。',
    },
  };
  assert.deepEqual(validatePackCChronicle(unlocatedItem, validUnlocatedDraft).errors, []);

  const forbiddenCases = [
    { field: 'dayVignette', find: '林木漫坡舒展', replace: '就在路口东侧舒展' },
    { field: 'sunsetVignette', find: '山谷间的微风与草木清香缓缓铺开', replace: '步行三分钟便能感受微风与草木清香' },
    { field: 'nightVignette', find: '星月映照起伏岭脊', replace: '星月映照门前广场' },
    { field: 'deepEssay', find: '春来杜鹃染红山脊', replace: '抬头可见玻璃幕墙' },
    { field: 'albumCaptions.firstVisit', find: '满目苍翠与松风意象', replace: '站在街角看正门口风景' },
  ];

  for (const tc of forbiddenCases) {
    const draft = structuredClone(validUnlocatedDraft);
    if (tc.field.startsWith('albumCaptions.')) {
      const sub = tc.field.slice('albumCaptions.'.length);
      draft.albumCaptions[sub] = draft.albumCaptions[sub].replace(tc.find, tc.replace);
    } else {
      draft[tc.field] = draft[tc.field].replace(tc.find, tc.replace);
    }
    const res = validatePackCChronicle(unlocatedItem, draft);
    assert.equal(res.ok, false, `未拦截未定位 POI 违规描述：${tc.replace}`);
    assert.ok(
      res.errors.some((e) => e.code === 'R15' && e.field === tc.field),
      `期望 R15 命中 ${tc.field}，实际错误：${JSON.stringify(res.errors)}`,
    );
  }
});
