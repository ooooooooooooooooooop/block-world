import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUDIO_GUIDE_EN_SCHEMA_VERSION,
  guideDurationSeconds,
  pickDefaultGuideChapter,
  resolvePoiGuideChapters,
  resolvePoiGuideEn,
  resolveScenicStopGuideEn,
  validAudioGuidesEn,
} from '../src/audio-guide-v2.mjs';
import { createDialoguePicker } from '../src/npc-dialogue.mjs';
import { validNpcDialoguesV2 } from '../src/city-stories.mjs';
import { createGameHud } from '../src/game-hud.mjs';
import {
  AUDIO_DIRECTORIES,
  AUDIO_MANIFESTS,
  runCompression,
} from '../scripts/compress-audio-opus.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const mockDocV1 = {
  schemaVersion: 1,
  contentScope: 'expressive-audio-guide-only',
  byId: {
    'legacy-poi': {
      id: 'legacy-poi',
      name: '旧版地标',
      transcript: '旧版导览词内容。',
      audioPath: 'assets/audio/guides/legacy-poi.mp3',
      durationSeconds: 32,
    },
  },
};

const mockDocV2 = {
  schemaVersion: 2,
  contentScope: 'expressive-audio-guide-only',
  audioFormat: 'ogg-opus',
  aliases: { 'alias-tianxin': 'cs-a-2025-0022' },
  byId: {
    'cs-a-2025-0022': {
      id: 'cs-a-2025-0022',
      name: '长沙天心阁',
      chapters: {
        primary: {
          key: 'primary:cs-a-2025-0022',
          chapter: 'primary',
          audioPath: 'assets/audio/guides-v2/primary/cs-a-2025-0022.ogg',
          transcript: '天心阁主章导览词。',
          estimatedDurationSeconds: 38,
        },
        night: {
          key: 'night:cs-a-2025-0022',
          chapter: 'night',
          audioPath: 'assets/audio/guides-v2/night/cs-a-2025-0022.ogg',
          transcript: '天心阁夜游导览词。',
          estimatedDurationSeconds: 41,
        },
        deep: {
          key: 'deep:cs-a-2025-0022',
          chapter: 'deep',
          audioPath: 'assets/audio/guides-v2/deep/cs-a-2025-0022.ogg',
          transcript: '天心阁深读导览词。',
          estimatedDurationSeconds: 50,
        },
      },
    },
  },
  stopsById: {
    'yuelu-mountain:aiwan': {
      id: 'yuelu-mountain:aiwan',
      areaId: 'yuelu-mountain',
      areaName: '岳麓山',
      stopId: 'aiwan',
      name: '爱晚亭',
      key: 'stop:yuelu-mountain:aiwan',
      chapter: 'stop',
      audioPath: 'assets/audio/guides-v2/stop/yuelu-mountain-aiwan.ogg',
      transcript: '爱晚亭中文子站导览词。',
      estimatedDurationSeconds: 36,
    },
  },
};

const mockDocEn = {
  schemaVersion: AUDIO_GUIDE_EN_SCHEMA_VERSION,
  contentScope: 'expressive-audio-guide-only',
  factualSource: 'real-changsha-pois-and-scenic-routes-only',
  promptVersion: 'v1-packEF',
  lang: 'en',
  audioFormat: 'ogg-opus',
  ttsModel: 'gpt-4o-mini-tts-2025-12-15',
  updatedAt: '2026-11-25T09:00:00.000Z',
  counts: {
    catalogTotal: 166,
    readyAudioTotal: 2,
    poisWithAudio: 1,
    stopsWithAudio: 1,
  },
  aliases: { 'alias-tianxin': 'cs-a-2025-0022' },
  byId: {
    'cs-a-2025-0022': {
      id: 'cs-a-2025-0022',
      name: '长沙天心阁',
      category: 'A级景区',
      grade: '4A',
      districts: ['天心区'],
      sourceKind: 'poi',
      language: 'en',
      chapters: {
        en: {
          key: 'en:cs-a-2025-0022',
          chapter: 'en',
          audioPath: 'assets/audio/guides-en/cs-a-2025-0022.ogg',
          voice: 'cedar',
          transcript: 'Along the southern rise of old Changsha, Tianxin Pavilion gathers timber eaves and city wall stones into a calm horizon above the rooftops.',
          estimatedDurationSeconds: 52.4,
        },
      },
    },
  },
  stopsById: {
    'yuelu-mountain:aiwan': {
      id: 'yuelu-mountain:aiwan',
      areaId: 'yuelu-mountain',
      areaName: '岳麓山',
      areaPoiId: 'cs-a-2025-0001',
      stopId: 'aiwan',
      name: '爱晚亭',
      poiId: 'cs-prd-aiwan',
      language: 'en',
      key: 'en-stop:yuelu-mountain:aiwan',
      chapter: 'en-stop',
      audioPath: 'assets/audio/guides-en/stop-yuelu-mountain-aiwan.ogg',
      voice: 'cedar',
      transcript: 'Beneath the wooded slope of Yuelu Mountain, Aiwan Pavilion sits in a fold of maples and stone paths where footsteps slow down naturally.',
      estimatedDurationSeconds: 47.8,
    },
  },
};

test('包 D：真实 data/npc-dialogues-v2.json 全部 2,640 条四轮音频字段与磁盘资产可完整解析', async () => {
  const npcV2 = JSON.parse(await readFile(path.join(ROOT, 'data/npc-dialogues-v2.json'), 'utf8'));
  assert.equal(validNpcDialoguesV2(npcV2), true);
  assert.equal(npcV2.counts.catalogDialogues, 660);
  assert.equal(npcV2.counts.readyDialogues, 660);
  assert.equal(npcV2.counts.catalogAudio, 2640);
  assert.equal(npcV2.counts.readyAudio, 2640);

  let totalDialogues = 0;
  let totalClips = 0;
  const picker = createDialoguePicker(npcV2);

  for (const [bucketKey, bucket] of Object.entries(npcV2.byBucket)) {
    for (const entry of bucket.entries) {
      totalDialogues += 1;
      for (const [turn, topField] of [
        ['greeting', 'audioPath'],
        ['followUp', 'followUpAudioPath'],
        ['storyTurn', 'storyTurnAudioPath'],
        ['photoLine', 'photoLineAudioPath'],
      ]) {
        const nestedPath = entry.audio?.[turn]?.audioPath;
        const topPath = entry[topField];
        assert.ok(nestedPath, `${bucketKey}:${entry.id} 缺少 audio.${turn}.audioPath`);
        assert.equal(topPath, nestedPath, `${bucketKey}:${entry.id} 顶层 ${topField} 与 audio.${turn}.audioPath 不一致`);
        assert.match(nestedPath, /^assets\/audio\/npc\/[^/\\]+\/[^/\\]+\.ogg$/);
        assert.equal(
          fs.existsSync(path.join(ROOT, ...nestedPath.split('/'))),
          true,
          `缺少 NPC 音频文件：${nestedPath}`,
        );
        totalClips += 1;
      }
    }

    const picked = picker.pick({ zoneId: bucket.zoneId, role: bucket.roleKey, time: bucket.time });
    assert.ok(picked, `未能从桶 ${bucketKey} 抽出对白`);
    assert.equal(picked.audioPath, picked.greetingAudioPath);
    assert.match(picked.greetingAudioPath, /-greeting\.ogg$/);
    assert.match(picked.followUpAudioPath, /-followUp\.ogg$/);
    assert.match(picked.storyTurnAudioPath, /-storyTurn\.ogg$/);
    assert.match(picked.photoLineAudioPath, /-photoLine\.ogg$/);
  }

  assert.equal(totalDialogues, 660);
  assert.equal(totalClips, 2640);

  // validNpcDialoguesV2 拦截非法的 followUp / storyTurn 路径
  const invalidNpc = structuredClone(npcV2);
  const firstBucket = Object.values(invalidNpc.byBucket)[0];
  firstBucket.entries[0].audio.followUp.audioPath = 'assets/audio/other/bad.mp3';
  assert.equal(validNpcDialoguesV2(invalidNpc), false);
});

test('包 F：validAudioGuidesEn、resolvePoiGuideEn、resolveScenicStopGuideEn 及缺失降级', () => {
  assert.equal(validAudioGuidesEn(mockDocEn), true);

  // 负向校验
  assert.equal(validAudioGuidesEn(null), false);
  assert.equal(validAudioGuidesEn({ ...mockDocEn, schemaVersion: 2 }), false);
  assert.equal(validAudioGuidesEn({ ...mockDocEn, contentScope: 'wrong' }), false);
  assert.equal(validAudioGuidesEn({ ...mockDocEn, lang: 'zh-CN' }), false);
  assert.equal(validAudioGuidesEn({ ...mockDocEn, stopsById: [] }), false);
  assert.equal(validAudioGuidesEn({ ...mockDocEn, byId: { bad: { chapters: {} } } }), false);
  assert.equal(
    validAudioGuidesEn({ ...mockDocEn, byId: { bad: { chapters: { en: { audioPath: '', transcript: 'x' } } } } }),
    false,
  );

  // resolvePoiGuideEn 直接命中与 aliases 命中
  const directEn = resolvePoiGuideEn(mockDocEn, 'cs-a-2025-0022');
  assert.ok(directEn);
  assert.equal(directEn.id, 'en:cs-a-2025-0022');
  assert.equal(directEn.poiId, 'cs-a-2025-0022');
  assert.equal(directEn.chapter, 'en');
  assert.equal(directEn.label, 'EN');
  assert.equal(directEn.language, 'en');
  assert.equal(directEn.title, '长沙天心阁 · EN');
  assert.equal(directEn.audioPath, 'assets/audio/guides-en/cs-a-2025-0022.ogg');
  assert.equal(guideDurationSeconds(directEn), 52);

  const aliasEn = resolvePoiGuideEn(mockDocEn, 'alias-tianxin');
  assert.ok(aliasEn);
  assert.equal(aliasEn.poiId, 'cs-a-2025-0022');
  assert.equal(aliasEn.id, 'en:cs-a-2025-0022');

  // 英文词数回退估算
  assert.equal(
    guideDurationSeconds({ language: 'en', chapter: 'en', transcript: 'word '.repeat(50).trim() }),
    20,
  );

  // 未命中与缺失静默降级
  assert.equal(resolvePoiGuideEn(mockDocEn, 'missing-poi'), null);
  assert.equal(resolvePoiGuideEn(null, 'cs-a-2025-0022'), null);
  assert.equal(resolvePoiGuideEn(undefined, 'cs-a-2025-0022'), null);

  // resolvePoiGuideChapters 拼接 EN 章节且不影响中文默认章节选择
  const chaptersWithEn = resolvePoiGuideChapters(mockDocV2, mockDocV1, 'cs-a-2025-0022', mockDocEn);
  assert.deepEqual(chaptersWithEn.map((c) => c.chapter), ['primary', 'night', 'deep', 'en']);
  assert.deepEqual(chaptersWithEn.map((c) => c.label), ['主章', '夜游', '深读', 'EN']);
  assert.equal(pickDefaultGuideChapter(chaptersWithEn, 'day')?.chapter, 'primary');
  assert.equal(pickDefaultGuideChapter(chaptersWithEn, 'night')?.chapter, 'night');

  // docEn 缺失时完全不出现 EN 章节
  const chaptersWithoutEn = resolvePoiGuideChapters(mockDocV2, mockDocV1, 'cs-a-2025-0022', null);
  assert.deepEqual(chaptersWithoutEn.map((c) => c.chapter), ['primary', 'night', 'deep']);

  // resolveScenicStopGuideEn 拆分键、合并键与缺失降级
  const stopEn = resolveScenicStopGuideEn(mockDocEn, 'yuelu-mountain', 'aiwan');
  assert.ok(stopEn);
  assert.equal(stopEn.id, 'en-stop:yuelu-mountain:aiwan');
  assert.equal(stopEn.stopKey, 'yuelu-mountain:aiwan');
  assert.equal(stopEn.chapter, 'en-stop');
  assert.equal(stopEn.label, 'EN');
  assert.equal(stopEn.language, 'en');
  assert.equal(stopEn.title, '岳麓山 · 爱晚亭 · EN');
  assert.equal(stopEn.audioPath, 'assets/audio/guides-en/stop-yuelu-mountain-aiwan.ogg');

  assert.equal(resolveScenicStopGuideEn(mockDocEn, 'yuelu-mountain:aiwan')?.id, 'en-stop:yuelu-mountain:aiwan');
  assert.equal(resolveScenicStopGuideEn(mockDocEn, 'yuelu-mountain', 'missing'), null);
  assert.equal(resolveScenicStopGuideEn(null, 'yuelu-mountain', 'aiwan'), null);
});

test('包 F：game-hud.mjs 图鉴卡片支持 EN 一键切换并在 audioGuidesEn 缺失时静默隐藏', () => {
  const noop = () => {};
  const fakeCtx = {
    setTransform: noop, clearRect: noop, fillRect: noop, beginPath: noop,
    moveTo: noop, lineTo: noop, closePath: noop, fill: noop, stroke: noop,
    strokeRect: noop, save: noop, translate: noop, rotate: noop, restore: noop,
    fillText: noop, drawImage: noop, setLineDash: noop,
  };
  const elements = new Map();
  const makeEl = (id) => ({
    id,
    innerHTML: '',
    textContent: '',
    className: '',
    hidden: false,
    width: 0,
    height: 0,
    listeners: new Map(),
    addEventListener(type, fn) { this.listeners.set(type, fn); },
    getContext() { return fakeCtx; },
  });
  const fakeDocument = {
    createElement: makeEl,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    },
  };

  const prevDocument = globalThis.document;
  const prevDpr = globalThis.devicePixelRatio;
  globalThis.document = fakeDocument;
  globalThis.devicePixelRatio = 1;

  try {
    const state = {
      x: 0, y: 0, z: 0, yaw: 0, time: 'day', distanceWalked: 120,
      place: null, arrivals: [], nearestPoi: null,
    };
    const makeHud = (audioGuidesEn) => {
      let guideState = { status: 'idle', id: null };
      const played = [];
      const hud = createGameHud({
        world: {
          getState: () => state,
          getLocalMap: () => ({ water: [], areas: [], roads: [], buildings: [] }),
          getNpcMapPositions: () => [],
          getLocalMapRevision: () => 0,
        },
        pois: [{ id: 'cs-a-2025-0022', name: '长沙天心阁', district: '天心区', world: { x: 10, z: 10 } }],
        getJourney: () => ({
          observeDistance: noop,
          snapshot: () => ({
            distance: 120,
            photos: {},
            discoveries: { 'cs-a-2025-0022': { id: 'cs-a-2025-0022', name: '长沙天心阁' } },
            encounters: {},
            subjects: {},
            trackedTarget: null,
          }),
        }),
        experience: { nearby: () => [], tracked: () => null },
        onTrack: noop,
        onPhoto: noop,
        audioGuides: mockDocV1,
        audioGuidesV2: mockDocV2,
        audioGuidesEn,
        onGuide: (entry) => {
          played.push(entry.id);
          guideState = { status: 'playing', id: entry.id };
        },
        getGuideState: () => guideState,
      });
      return { hud, played };
    };

    // 1) 存在 audioGuidesEn 时显示 EN 章节按钮，点击一键播放英文导览并展开英文导览词
    const { hud: hudWithEn, played } = makeHud(mockDocEn);
    const guidePlaces = fakeDocument.getElementById('guide-places');
    hudWithEn.update(state);
    assert.match(guidePlaces.innerHTML, /data-guide-chapter="en"[^>]*>EN<\/button>/);

    const onClick = guidePlaces.listeners.get('click');
    onClick({
      target: {
        closest: (sel) => (sel === '[data-guide-chapter]'
          ? { dataset: { guidePoi: 'cs-a-2025-0022', guideChapter: 'en' } }
          : null),
      },
    });
    assert.equal(played.at(-1), 'en:cs-a-2025-0022');
    assert.match(guidePlaces.innerHTML, /class="guide-chapter-tab active" data-guide-poi="cs-a-2025-0022" data-guide-chapter="en" aria-pressed="true"/);
    assert.match(guidePlaces.innerHTML, /<details class="guide-transcript" open><summary>查看英文导览词<\/summary><p lang="en">Along the southern rise/);

    // 2) 缺失 audioGuidesEn 时完全不渲染 EN 按钮且不报错
    elements.clear();
    const { hud: hudNoEn } = makeHud(null);
    hudNoEn.update(state);
    const noEnHtml = fakeDocument.getElementById('guide-places').innerHTML;
    assert.doesNotMatch(noEnHtml, /data-guide-chapter="en"/);
    assert.match(noEnHtml, /data-guide-chapter="primary"/);
  } finally {
    globalThis.document = prevDocument;
    globalThis.devicePixelRatio = prevDpr;
  }
});

test('前端接线、build.mjs 条件校验与 compress-audio-opus.mjs 缺失目录容错', async () => {
  const [appSrc, buildSrc] = await Promise.all([
    Promise.all(['app','app-guide'].map(name=>readFile(path.join(ROOT, 'src/'+name+'.mjs'), 'utf8'))).then(parts=>parts.join('\n')),
    readFile(path.join(ROOT, 'scripts/build.mjs'), 'utf8'),
  ]);

  // app.mjs：NPC 四轮播报与当前轮重听按钮
  assert.match(appSrc, /followUpAudioPath=current\.followUpAudioPath\|\|current\.audio\?\.followUp\?\.audioPath\|\|null/);
  assert.match(appSrc, /storyTurnAudioPath=current\.storyTurnAudioPath\|\|current\.audio\?\.storyTurn\?\.audioPath\|\|null/);
  assert.match(appSrc, /photoLineAudioPath=npcConversation\?\.dialogue\?\.photoLineAudioPath\|\|npcConversation\?\.dialogue\?\.audio\?\.photoLine\?\.audioPath\|\|null/);
  assert.match(appSrc, /syncNpcVoiceButton\(followUpAudioPath\)/);
  assert.match(appSrc, /syncNpcVoiceButton\(storyTurnAudioPath\)/);

  // app.mjs：英文导览启动加载、景点章节与游线子站 EN 按钮
  assert.match(appSrc, /loadOptionalJson\('\.\/data\/audio-guides-en\.json',validAudioGuidesEn\)/);
  assert.match(appSrc, /resolvePoiGuideChapters\(audioGuidesV2,audioGuides,poiId,audioGuidesEn\)/);
  assert.match(appSrc, /resolveScenicStopGuideEn\(audioGuidesEn,tour\.id,stop\.id\)/);
  assert.match(appSrc, /enTranscript\.textContent=stopGuideEn\.transcript/);

  // build.mjs：条件校验 audio-guides-en.json 与 NPC 四轮音频
  assert.match(buildSrc, /readOptionalPack2\('audio-guides-en\.json'\)/);
  assert.match(buildSrc, /validAudioGuidesEn/);
  assert.match(buildSrc, /Declared en audio file is missing/);
  assert.match(buildSrc, /\['greeting','followUp','storyTurn','photoLine'\]/);

  // compress-audio-opus.mjs：包含 guides-en 目录与 manifest，且缺失时安全跳过
  assert.ok(AUDIO_DIRECTORIES.includes('assets/audio/guides-en'));
  assert.ok(AUDIO_MANIFESTS.includes('data/audio-guides-en.json'));

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'block-changsha-opus-'));
  try {
    const summary = await runCompression({ dryRun: true, concurrency: 2 }, tempRoot);
    assert.equal(summary.totalFiles, 0);
    assert.equal(summary.byDir['assets/audio/guides-en']?.count, 0);
    const enManifestSummary = summary.manifests.find((item) => item.manifest === 'data/audio-guides-en.json');
    assert.deepEqual(enManifestSummary, {
      manifest: 'data/audio-guides-en.json',
      exists: false,
      entriesChecked: 0,
      entriesUpdated: 0,
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('包 F+G：真实落盘 data/audio-guides-en.json 通过 validAudioGuidesEn 且 447 条音频与解析全通', async () => {
  const realEn = JSON.parse(await readFile(path.join(ROOT, 'data/audio-guides-en.json'), 'utf8'));
  assert.equal(validAudioGuidesEn(realEn), true);
  assert.equal(realEn.counts.catalogTotal, 447);
  assert.equal(realEn.counts.readyAudioTotal, 447);
  assert.equal(Object.keys(realEn.byId).length, 401);
  assert.equal(Object.keys(realEn.stopsById).length, 46);

  let verified = 0;
  for (const [poiId, rec] of Object.entries(realEn.byId)) {
    const resolved = resolvePoiGuideEn(realEn, poiId);
    assert.ok(resolved, `未能解析英文景点导览：${poiId}`);
    assert.equal(resolved.audioPath, rec.chapters.en.audioPath);
    assert.equal(fs.existsSync(path.join(ROOT, ...resolved.audioPath.split('/'))), true, `缺少英文景点音频：${resolved.audioPath}`);
    verified += 1;
  }
  for (const [stopKey, rec] of Object.entries(realEn.stopsById)) {
    const resolved = resolveScenicStopGuideEn(realEn, stopKey);
    assert.ok(resolved, `未能解析英文子站导览：${stopKey}`);
    assert.equal(resolved.audioPath, rec.audioPath);
    assert.equal(fs.existsSync(path.join(ROOT, ...resolved.audioPath.split('/'))), true, `缺少英文子站音频：${resolved.audioPath}`);
    verified += 1;
  }
  assert.equal(verified, 447);
});
