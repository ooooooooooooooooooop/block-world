import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  guideDurationSeconds,
  pickDefaultGuideChapter,
  resolvePoiGuideChapters,
  resolveScenicStopGuide,
  validAudioGuidesV2,
} from '../src/audio-guide-v2.mjs';
import {
  OPUS_UNSUPPORTED_MESSAGE,
  createCityAudio,
} from '../src/city-audio.mjs';
import { SCENIC_DATA } from '../src/scenic-routes.mjs';
import { createGameHud } from '../src/game-hud.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const mockDocV1 = {
  schemaVersion: 1,
  contentScope: 'expressive-audio-guide-only',
  aliases: { 'legacy-alias': 'legacy-poi' },
  byId: {
    'legacy-poi': {
      id: 'legacy-poi',
      name: '旧版地标',
      transcript: '旧版导览词内容。',
      audioPath: 'assets/audio/guides/legacy-poi.mp3',
      durationSeconds: 32,
    },
    'shared-poi': {
      id: 'shared-poi',
      name: '共享地标旧版',
      transcript: '旧版共享导览词。',
      audioPath: 'assets/audio/guides/shared-poi.mp3',
      durationSeconds: 30,
    },
  },
};

const mockDocV2 = {
  schemaVersion: 2,
  contentScope: 'expressive-audio-guide-only',
  audioFormat: 'ogg-opus',
  aliases: { 'alias-shared': 'shared-poi' },
  byId: {
    'shared-poi': {
      id: 'shared-poi',
      name: '天心阁',
      chapters: {
        deep: {
          key: 'deep:shared-poi',
          chapter: 'deep',
          audioPath: 'assets/audio/guides-v2/deep/shared-poi.ogg',
          transcript: '深读导览词。',
          estimatedDurationSeconds: 51.2,
        },
        primary: {
          key: 'primary:shared-poi',
          chapter: 'primary',
          audioPath: 'assets/audio/guides-v2/primary/shared-poi.ogg',
          transcript: '主章导览词。',
          estimatedDurationSeconds: 37.5,
        },
        night: {
          key: 'night:shared-poi',
          chapter: 'night',
          audioPath: 'assets/audio/guides-v2/night/shared-poi.ogg',
          transcript: '夜游导览词。',
          estimatedDurationSeconds: 41.0,
        },
      },
    },
    'primary-only-poi': {
      id: 'primary-only-poi',
      name: '远郊小站',
      chapters: {
        primary: {
          key: 'primary:primary-only-poi',
          chapter: 'primary',
          audioPath: 'assets/audio/guides-v2/primary/primary-only-poi.ogg',
          transcript: '单章主章导览词。',
          estimatedDurationSeconds: 35,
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
      transcript: '爱晚亭子站导览词。',
      estimatedDurationSeconds: 36.5,
    },
  },
};

test('真实落盘 data/audio-guides-v2.json 通过 validAudioGuidesV2 且数量完整', async () => {
  const realV2 = JSON.parse(await readFile(path.join(ROOT, 'data/audio-guides-v2.json'), 'utf8'));
  assert.equal(validAudioGuidesV2(realV2), true);
  assert.equal(realV2.counts.catalogTotal, 1245);
  assert.equal(realV2.counts.readyAudioTotal, 1245);
  assert.equal(Object.keys(realV2.byId).length, 401);
  assert.equal(Object.keys(realV2.stopsById).length, 46);

  // 负向校验
  assert.equal(validAudioGuidesV2(null), false);
  assert.equal(validAudioGuidesV2({ ...realV2, schemaVersion: 1 }), false);
  assert.equal(validAudioGuidesV2({ ...realV2, contentScope: 'wrong' }), false);
  assert.equal(validAudioGuidesV2({ ...realV2, stopsById: [] }), false);
  assert.equal(validAudioGuidesV2({ ...mockDocV2, byId: { bad: { chapters: { primary: { audioPath: '' } } } } }), false);
});

test('resolvePoiGuideChapters 优先按固定顺序解析 v2（含 aliases），未命中或缺失时回退 v1', () => {
  const chapters = resolvePoiGuideChapters(mockDocV2, mockDocV1, 'shared-poi');
  assert.deepEqual(chapters.map(c => c.chapter), ['primary', 'night', 'deep']);
  assert.deepEqual(chapters.map(c => c.label), ['主章', '夜游', '深读']);
  assert.equal(chapters[0].entry.id, 'primary:shared-poi');
  assert.equal(chapters[1].entry.id, 'night:shared-poi');
  assert.equal(chapters[2].entry.id, 'deep:shared-poi');
  assert.equal(chapters[1].entry.title, '天心阁 · 夜游');
  assert.equal(guideDurationSeconds(chapters[0].entry), 38);

  // alias 解析
  const aliased = resolvePoiGuideChapters(mockDocV2, mockDocV1, 'alias-shared');
  assert.equal(aliased.length, 3);
  assert.equal(aliased[0].entry.poiId, 'shared-poi');

  // v2 无命中时回退 v1（含 v1 alias）
  const fallbackDirect = resolvePoiGuideChapters(mockDocV2, mockDocV1, 'legacy-poi');
  assert.equal(fallbackDirect.length, 1);
  assert.equal(fallbackDirect[0].chapter, 'primary');
  assert.equal(fallbackDirect[0].entry.audioPath, 'assets/audio/guides/legacy-poi.mp3');
  assert.equal(fallbackDirect[0].entry.version, 1);

  const fallbackAlias = resolvePoiGuideChapters(null, mockDocV1, 'legacy-alias');
  assert.equal(fallbackAlias.length, 1);
  assert.equal(fallbackAlias[0].entry.id, 'legacy-poi');

  // 均无命中
  assert.deepEqual(resolvePoiGuideChapters(mockDocV2, mockDocV1, 'not-found'), []);
  assert.deepEqual(resolvePoiGuideChapters(null, null, 'shared-poi'), []);
});

test('pickDefaultGuideChapter 白天选 primary、黄昏/夜晚优先选 night 并支持单章回退', () => {
  const threeChapters = resolvePoiGuideChapters(mockDocV2, mockDocV1, 'shared-poi');
  assert.equal(pickDefaultGuideChapter(threeChapters, 'day')?.chapter, 'primary');
  assert.equal(pickDefaultGuideChapter(threeChapters, 'sunset')?.chapter, 'night');
  assert.equal(pickDefaultGuideChapter(threeChapters, 'night')?.chapter, 'night');
  assert.equal(pickDefaultGuideChapter(threeChapters)?.chapter, 'primary');

  const singleChapter = resolvePoiGuideChapters(mockDocV2, mockDocV1, 'primary-only-poi');
  assert.equal(pickDefaultGuideChapter(singleChapter, 'night')?.chapter, 'primary');
  assert.equal(pickDefaultGuideChapter(singleChapter, 'sunset')?.chapter, 'primary');
  assert.equal(pickDefaultGuideChapter([], 'night'), null);
});

test('resolveScenicStopGuide 覆盖 SCENIC_DATA 全部 46 个实测景区游线子站', async () => {
  const realV2 = JSON.parse(await readFile(path.join(ROOT, 'data/audio-guides-v2.json'), 'utf8'));
  let count = 0;
  for (const area of SCENIC_DATA.areas) {
    for (const stop of area.stops) {
      const resolved = resolveScenicStopGuide(realV2, area.id, stop.id);
      assert.ok(resolved, `缺少游线子站导览：${area.id}:${stop.id}`);
      assert.match(resolved.audioPath, /^assets\/audio\/guides-v2\/stop\/[^/]+\.ogg$/);
      assert.ok(resolved.transcript.length > 0);
      assert.equal(resolved.stopKey, `${area.id}:${stop.id}`);
      assert.equal(resolved.title, `${area.name} · ${stop.name}`);
      count += 1;
    }
  }
  assert.equal(count, 46);

  // 也支持合并键名与未命中
  assert.equal(resolveScenicStopGuide(mockDocV2, 'yuelu-mountain:aiwan')?.name, '爱晚亭');
  assert.equal(resolveScenicStopGuide(mockDocV2, 'yuelu-mountain', 'missing'), null);
  assert.equal(resolveScenicStopGuide(null, 'yuelu-mountain', 'aiwan'), null);
});

test('city-audio 支持 .ogg 播放并在浏览器不支持 Opus 时优雅展开导览词而不抛异常', async () => {
  function makeFakeAudio(canPlayResult) {
    const listeners = new Map();
    return {
      paused: true,
      playCalls: 0,
      volume: 1,
      src: '',
      canPlayType(type) { return type.includes('ogg') ? canPlayResult : 'probably'; },
      addEventListener(name, fn) {
        const set = listeners.get(name) ?? new Set();
        set.add(fn);
        listeners.set(name, set);
      },
      play() {
        this.playCalls += 1;
        this.paused = false;
        for (const fn of listeners.get('playing') ?? []) fn();
        return Promise.resolve();
      },
      pause() { this.paused = true; },
    };
  }

  // 1) 支持 Opus 时正常播放 .ogg
  let createdSupported = null;
  const supportedAudio = createCityAudio({
    audioFactory: () => { createdSupported = makeFakeAudio('probably'); return createdSupported; },
  });
  const played = await supportedAudio.playGuide({
    id: 'primary:cs-a-2025-0022',
    url: '/assets/audio/guides-v2/primary/cs-a-2025-0022.ogg',
    title: '长沙天心阁 · 主章',
    transcript: '天心阁导览词。',
  });
  assert.equal(played, true);
  assert.equal(createdSupported.playCalls, 1);
  assert.equal(supportedAudio.guideState().status, 'playing');
  await supportedAudio.dispose();

  // 2) 不支持 Opus（canPlayType 返回空串）时优雅跳过并通知，不抛异常
  const notices = [];
  let createdLegacy = null;
  const legacyAudio = createCityAudio({
    audioFactory: () => { createdLegacy = makeFakeAudio(''); return createdLegacy; },
    onGuideUnsupported: (msg, state) => notices.push({ msg, state }),
  });
  let perCallNotice = null;
  const result = await legacyAudio.playGuide({
    id: 'night:cs-a-2025-0022',
    url: '/assets/audio/guides-v2/night/cs-a-2025-0022.ogg',
    title: '长沙天心阁 · 夜游',
    transcript: '夜游导览词正文。',
    onUnsupported: (msg) => { perCallNotice = msg; },
  });
  assert.equal(result, false);
  assert.equal(createdLegacy.playCalls, 0);
  assert.equal(perCallNotice, OPUS_UNSUPPORTED_MESSAGE);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].msg, OPUS_UNSUPPORTED_MESSAGE);
  assert.equal(legacyAudio.guideState().status, 'unsupported');
  assert.equal(legacyAudio.guideState().transcript, '夜游导览词正文。');

  // 3) 同一旧浏览器播放 .mp3 仍正常工作
  const mp3Ok = await legacyAudio.playGuide({
    id: 'legacy-poi',
    url: '/assets/audio/guides/legacy-poi.mp3',
    title: '旧版地标',
    transcript: '旧版导览词。',
  });
  assert.equal(mp3Ok, true);
  assert.equal(legacyAudio.guideState().status, 'playing');
  await legacyAudio.dispose();
});

test('构建脚本校验 audio-guides-v2.json 且静态服务支持 .ogg MIME', async () => {
  const build = await readFile(path.join(ROOT, 'scripts/build.mjs'), 'utf8');
  const serve = await readFile(path.join(ROOT, 'scripts/serve.mjs'), 'utf8');
  assert.match(build, /readOptionalPack2\('audio-guides-v2\.json'\)/);
  assert.match(build, /validAudioGuidesV2/);
  assert.match(build, /Declared v2 audio file is missing/);
  assert.match(serve, /'\.ogg':'audio\/ogg'/);
});

test('styles.css 将 #guide-player 置于面板之上且低于明信片灯箱，并为游线子站导览词提供布局样式', async () => {
  const css = await readFile(path.join(ROOT, 'styles.css'), 'utf8');
  const panelZ = Number(css.match(/\.panel\{[^}]*z-index:(\d+)/)?.[1]);
  const guidePlayerZ = Number(css.match(/#guide-player\{[^}]*z-index:(\d+)/)?.[1]);
  const lightboxZ = Number(css.match(/#postcard-lightbox\{[^}]*z-index:(\d+)/)?.[1]);
  assert.equal(panelZ, 15);
  assert.equal(guidePlayerZ, 22);
  assert.equal(lightboxZ, 40);
  assert.ok(guidePlayerZ > panelZ && guidePlayerZ < lightboxZ);
  assert.match(css, /\.scenic-stop-item\{[^}]*flex-wrap:wrap/);
  assert.match(css, /#poi-detail \.scenic-stop-item \.guide-transcript\{/);
});

test('app.mjs 为命中 stopsById 的游线子站渲染 textContent 防 XSS 的可折叠内联导览词', async () => {
  const app = await readFile(path.join(ROOT, 'src/app.mjs'), 'utf8');
  const stopBlock = app.match(/if\(stopGuide\)\{[\s\S]*?list\.append\(row\);/)?.[0] ?? '';
  assert.ok(stopBlock, '应存在 stopGuide 子站渲染分支');
  assert.match(stopBlock, /document\.createElement\('details'\);details\.className='guide-transcript'/);
  assert.match(stopBlock, /summary\.textContent=t\('查看导览词'\)/);
  assert.match(stopBlock, /transcript\.textContent=stopGuide\.transcript/);
  assert.doesNotMatch(stopBlock, /innerHTML/);
  assert.match(app, /stopBtn\.closest\('\.scenic-stop-item'\)\?\.querySelector\('details\.guide-transcript'\)/);
});

test('game-hud.mjs 图鉴卡片在播放/加载指定章节时自动同步并高亮对应章节按钮', () => {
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
    let guideState = { status: 'idle', id: null };
    const played = [];
    const hud = createGameHud({
      world: {
        getState: () => state,
        getLocalMap: () => ({ water: [], areas: [], roads: [], buildings: [] }),
        getNpcMapPositions: () => [],
        getLocalMapRevision: () => 0,
      },
      pois: [{ id: 'shared-poi', name: '天心阁', district: '天心区', world: { x: 10, z: 10 } }],
      getJourney: () => ({
        observeDistance: noop,
        snapshot: () => ({
          distance: 120,
          photos: {},
          discoveries: { 'shared-poi': { id: 'shared-poi', name: '天心阁' } },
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
      onGuide: (entry) => {
        played.push(entry.id);
        guideState = { status: 'playing', id: entry.id };
      },
      getGuideState: () => guideState,
    });

    const guidePlaces = fakeDocument.getElementById('guide-places');

    // 1) 白天默认高亮主章
    hud.update(state);
    assert.match(guidePlaces.innerHTML, /class="guide-chapter-tab active" data-guide-poi="shared-poi" data-guide-chapter="primary" aria-pressed="true"/);
    assert.match(guidePlaces.innerHTML, /data-guide-id="primary:shared-poi">收听主章语音导览/);

    // 2) 白天正在播放 deep 章节时，图鉴同步高亮深读并展示深读按钮与导览词
    guideState = { status: 'playing', id: 'deep:shared-poi' };
    hud.update(state);
    assert.match(guidePlaces.innerHTML, /class="guide-chapter-tab active" data-guide-poi="shared-poi" data-guide-chapter="deep" aria-pressed="true"/);
    assert.match(guidePlaces.innerHTML, /class="guide-chapter-tab" data-guide-poi="shared-poi" data-guide-chapter="primary" aria-pressed="false"/);
    assert.match(guidePlaces.innerHTML, /data-guide-id="deep:shared-poi">停止深读语音导览/);
    assert.match(guidePlaces.innerHTML, /<p>深读导览词。<\/p>/);

    // 3) 加载 night 章节时，同样同步高亮夜游
    guideState = { status: 'loading', id: 'night:shared-poi' };
    hud.update(state);
    assert.match(guidePlaces.innerHTML, /class="guide-chapter-tab active" data-guide-poi="shared-poi" data-guide-chapter="night" aria-pressed="true"/);
    assert.match(guidePlaces.innerHTML, /data-guide-id="night:shared-poi">停止夜游语音导览/);
    assert.match(guidePlaces.innerHTML, /<p>夜游导览词。<\/p>/);

    // 4) 播放 night 时点击音频按钮作用于正在播放的 night，点击 deep 章节按钮则切换到 deep
    const onClick = guidePlaces.listeners.get('click');
    onClick({
      target: {
        closest: (sel) => (sel === '[data-guide-poi],[data-guide-id]' ? { dataset: { guidePoi: 'shared-poi', guideId: 'night:shared-poi' } } : null),
      },
    });
    assert.equal(played.at(-1), 'night:shared-poi');

    onClick({
      target: {
        closest: (sel) => (sel === '[data-guide-chapter]' ? { dataset: { guidePoi: 'shared-poi', guideChapter: 'deep' } } : null),
      },
    });
    assert.equal(played.at(-1), 'deep:shared-poi');
    assert.match(guidePlaces.innerHTML, /class="guide-chapter-tab active" data-guide-poi="shared-poi" data-guide-chapter="deep" aria-pressed="true"/);
  } finally {
    globalThis.document = prevDocument;
    globalThis.devicePixelRatio = prevDpr;
  }
});

test('weather selectors dispatch together and photo mode restores the previous weather',async()=>{
 const [html,app]=await Promise.all(['index.html','src/app.mjs'].map(file=>readFile(path.join(ROOT,file),'utf8')));
 for(const id of ['weather-setting','photo-weather']){
  const select=html.match(new RegExp(`<select id="${id}">([^]*?)</select>`));
  assert.deepEqual([...select[1].matchAll(/value="([^"]+)"/g)].map(match=>match[1]),['clear','mist','rain']);
 }
 assert.match(app,/world\.setPhotoMode\(true,\{view,companionId/);
 assert.match(app,/world\.getClockState\(\{roaming:true\}\)/);
 assert.match(app,/world\.setPhotoMode\(false\)[^]*?syncWeatherControls\(world\.getClockState\(\)\.weather\)/);
 assert.match(app,/select\.onchange=e=>setWeather\(e\.target\.value\)/);
 assert.match(app,/select\.onfocus=\(\)=>\{input\.clear\(\);world\.stopMovement\(\);\}/);
 assert.match(app,/if\(e\.code!=='Escape'&&e\.code!=='Tab'\)e\.stopPropagation\(\)/);
 assert.match(app,/weather:captured\.weather/);
});
