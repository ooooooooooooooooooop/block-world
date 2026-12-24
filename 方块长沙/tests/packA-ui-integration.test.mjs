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
import { canQuickTravel, playerDistrict } from '../src/city-experience.mjs';
import {
  MAP_MAX_SCALE,
  MAP_MIN_SCALE,
  computeMinimapScale,
  computeMinimapView,
  computeUndergroundMapView,
  createGameHud,
  createUndergroundMapFocusState,
  drawUndergroundMapBadge,
  drawUndergroundMapLayer,
  formatMapScaleText,
  isUndergroundMapActive,
  layoutUndergroundExitLabels,
  measureUndergroundMapBadge,
  renderPassport,
} from '../src/game-hud.mjs';

test('quick travel requires a located public target and exposes player-friendly district labels',()=>{
  const place={world:{x:0,z:42}};
  assert.equal(canQuickTravel(place,{public:true,role:'entrance'}),true);
  assert.equal(canQuickTravel(place,{public:true,role:'observation'}),true);
  assert.equal(canQuickTravel(place,{public:true,role:'representative'}),false);
  assert.equal(canQuickTravel(place,{public:null,role:'entrance'}),false);
  assert.equal(canQuickTravel({world:null},{public:true,role:'observation'}),false);
  assert.equal(playerDistrict('归属待核'),'其他地点');
});
import { mapProjection } from '../src/map-navigation.mjs';
import { COURT_PORTALS } from '../src/wuyi-place.mjs';
import { COURT_TRANSIT } from '../src/wuyi-transit.mjs';
import { focusModal, restoreModalFocus, trapModalTab } from '../src/game-input.mjs';
import { DEFAULT_LOCALE, setLocale } from '../src/i18n.mjs';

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
  const app = (await Promise.all(['app-guide','app'].map(name=>readFile(path.join(ROOT,'src/'+name+'.mjs'),'utf8')))).join('\n');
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
    setTransform: noop, clearRect: noop, fillRect: noop, arc: noop, beginPath: noop,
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
          distanceRidden: 1450,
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
    const stats=fakeDocument.getElementById('journey-stats').innerHTML;
    assert.match(stats,/120 米<\/strong><span>步行里程/);
    assert.match(stats,/1\.4 公里<\/strong><span>骑行里程/);
    renderPassport({ledger:{total:42,rows:[{name:'归属待核',visited:0,total:2,pending:2,open:true}],alongWay:[]},
      progress:{active:null,completed:{}},milestones:[]});
    assert.equal(fakeDocument.getElementById('passport-summary').textContent,'出行地图收录 42 处地点');
    assert.match(fakeDocument.getElementById('passport-districts').innerHTML,/>其他地点<\/button>/);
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
 const [html,main,album]=await Promise.all(['index.html','src/app.mjs','src/app-album.mjs'].map(file=>readFile(path.join(ROOT,file),'utf8')));
 const app=main+'\n'+album;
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

test('drawMinimap renders underground 6C-hall-6D layer and badge only when active and stays backward compatible', () => {
  const texts = [];
  let undergroundDashCalls = 0;
  let strokeCalls = 0;
  const noop = () => {};
  const fakeCtx = {
    setTransform: noop, clearRect: noop, fillRect: noop, arc: noop, beginPath: noop,
    moveTo: noop, lineTo: noop, closePath: noop, fill: noop,
    stroke() { strokeCalls += 1; },
    strokeRect: noop, save: noop, translate: noop, rotate: noop, restore: noop,
    rect: noop, clip: noop, drawImage: noop,
    measureText: text => ({ width: String(text).length * 7 }),
    setLineDash(pattern) { if (Array.isArray(pattern) && pattern[0] === 4 && pattern[1] === 3) undergroundDashCalls += 1; },
    fillText(text) { texts.push(String(text)); },
  };
  const elements = new Map();
  const makeEl = (id) => ({
    id, innerHTML: '', textContent: '', className: '', hidden: false,
    width: 0, height: 0, clientWidth: 196,
    listeners: new Map(),
    addEventListener(type, fn) { this.listeners.set(type, fn); },
    getContext() { return fakeCtx; },
  });
  const fakeDocument = {
    hidden: false,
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
    let undergroundState = {
      level: 'underground',
      spaceId: 'wuyi-station-ne',
      estimated: true,
      passages: [
        { id: 'wuyi-portal-6C', sourceFloor: 'G2', points: [{ x: -10, y: -5, z: 0 }, { x: 0, y: -5, z: 0 }], polygon: [[-12, -2], [2, -2], [2, 2], [-12, 2]] },
        { id: 'wuyi-station-ne', sourceFloor: 'B1', points: [{ x: 0, y: -5, z: 0 }, { x: 12, y: -5, z: 10 }], polygon: [[-2, -2], [14, -2], [14, 12], [-2, 12]] },
        { id: 'wuyi-portal-6D', sourceFloor: 'G2', points: [{ x: 12, y: -5, z: 10 }, { x: 24, y: -5, z: 10 }], polygon: [[10, 8], [26, 8], [26, 12], [10, 12]] },
      ],
      exits: [
        { id: '6C', destination: '下沉庭院', point: { x: -10, y: -5, z: 0 } },
        { id: '6D', destination: '商业 G2', point: { x: 24, y: -5, z: 10 } },
      ],
    };
    const state = {
      x: 4, y: -5, z: 4, yaw: 0, time: 'day', distanceWalked: 50,
      place: null, arrivals: [], nearestPoi: null,
    };
    const hud = createGameHud({
      world: {
        getState: () => state,
        getLocalMap: () => ({ water: [], areas: [], roads: [], buildings: [] }),
        getNpcMapPositions: () => [],
        getLocalMapRevision: () => 0,
        getWuyiUndergroundMap: () => undergroundState,
      },
      pois: [],
      getJourney: () => ({
        observeDistance: noop,
        snapshot: () => ({ distance: 50, photos: {}, discoveries: {}, encounters: {}, subjects: {}, trackedTarget: null }),
      }),
      experience: { nearby: () => [], tracked: () => null },
      onTrack: noop,
      onPhoto: noop,
    });

    // 1) Underground active in zh-CN: draws 6C, 6D, dashed corridor and B1 badge
    hud.update(state);
    assert.ok(texts.includes('6C'));
    assert.ok(texts.includes('6D'));
    assert.ok(texts.includes('地下 · B1'));
    assert.equal(undergroundDashCalls, 3);
    assert.ok(strokeCalls >= 6);

    // 2) Switch to English: badge translates cleanly
    texts.length = 0;
    setLocale('en');
    hud.resetLocale();
    hud.update(state);
    assert.ok(texts.includes('6C'));
    assert.ok(texts.includes('6D'));
    assert.ok(texts.includes('Underground · B1'));

    // 3) Return to surface (level: null): underground layer and badge disappear
    texts.length = 0;
    undergroundDashCalls = 0;
    undergroundState = { ...undergroundState, level: null, spaceId: null };
    hud.update(state);
    assert.equal(texts.includes('6C'), false);
    assert.equal(texts.includes('6D'), false);
    assert.equal(texts.includes('Underground · B1'), false);
    assert.equal(texts.includes('地下 · B1'), false);
    assert.equal(undergroundDashCalls, 0);
  } finally {
    setLocale(DEFAULT_LOCALE);
    globalThis.document = prevDocument;
    globalThis.devicePixelRatio = prevDpr;
  }
});

test('app.mjs openPlace and paintMap wire underground return-to-surface navigation and preserve modal focus trap', async () => {
  const app = (await Promise.all(['app-map','app'].map(name=>readFile(path.join(ROOT, 'src/'+name+'.mjs'), 'utf8')))).join('\n');
  assert.match(app, /drawUndergroundMapLayer\(c,underground,\{[^}]*exits:false\}/);
  assert.match(app, /drawUndergroundMapLayer\(c,underground,\{[^}]*passages:false,[\s\S]*?fillText\(playerLabel,px\+12,py\+4\);[\s\S]*?drawUndergroundMapBadge\(c,underground,/);
  const openPlaceBlock = app.match(/function openPlace\(\{place\}\)\{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.ok(openPlaceBlock, 'openPlace should exist');
  assert.match(openPlaceBlock, /const places=foyer\?\[\]:world\.getMapPlaces\(\)/);
  assert.match(openPlaceBlock, /world\.planWuyiReturnToSurface\(\)/);
  assert.match(openPlaceBlock, /panelRevision!==openRevision\|\|session\.panel!=='place-panel'/);
  assert.match(openPlaceBlock, /button\.textContent=t\('返回地面'\)/);
  assert.match(openPlaceBlock, /startWuyiReturnToSurfaceRoute\(surfaceRoute\)/);
  const returnBlock = app.match(/function startWuyiReturnToSurfaceRoute\(surfaceRoute\)\{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.ok(returnBlock, 'startWuyiReturnToSurfaceRoute should exist');
  assert.match(returnBlock, /world\.setRoute\(route\)/);
  assert.match(returnBlock, /closePanels\(\)/);
  assert.doesNotMatch(returnBlock, /world\.restore\(/);

  // Verify Tab/Shift+Tab focus cycle & focus restore on place-panel with return-to-surface button visible
  let active = null;
  const doc = {
    body: {},
    documentElement: {},
    defaultView: { getComputedStyle: () => ({ visibility: 'visible' }) },
    get activeElement() { return active; },
  };
  const makeFocusable = (id, matchesFn = () => false) => ({
    id,
    isConnected: true,
    tabIndex: 0,
    hidden: false,
    ownerDocument: doc,
    closest: () => null,
    matches: matchesFn,
    getClientRects: () => [{ width: 80, height: 32 }],
    focus() { active = this; },
  });
  const worldCanvas = makeFocusable('world');
  const closeBtn = makeFocusable('place-close', sel => sel === '[data-close], #postcard-lightbox-close');
  const returnBtn = makeFocusable('place-route');
  const panel = {
    ownerDocument: doc,
    contains: el => el === closeBtn || el === returnBtn,
    querySelector: sel => (sel.includes('[data-close]') ? closeBtn : null),
    querySelectorAll: () => [closeBtn, returnBtn],
    focus() { active = this; },
  };
  active = worldCanvas;
  focusModal(panel, worldCanvas);
  assert.equal(active, closeBtn);

  // Shift+Tab from first stop wraps to return-to-surface button
  let prevented = false;
  trapModalTab({ shiftKey: true, preventDefault() { prevented = true; } }, panel);
  assert.equal(prevented, true);
  assert.equal(active, returnBtn);

  // Tab from last stop wraps back to close button
  prevented = false;
  trapModalTab({ shiftKey: false, preventDefault() { prevented = true; } }, panel);
  assert.equal(prevented, true);
  assert.equal(active, closeBtn);

  // Closing restores focus to original trigger
  restoreModalFocus(worldCanvas, worldCanvas);
  assert.equal(active, worldCanvas);
});

test('drawUndergroundMapLayer keeps real 6C/6D exit labels separated, in-bounds, with true dots and leader lines on 196x196 minimap', () => {
  const rectIntersectionArea = (a, b) => {
    const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
    const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    return ox * oy;
  };
  const makeRecorder = () => {
    const arcs = [], lines = [], boxes = [], texts = [];
    let curPath = [];
    const ctx = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
      save() {}, restore() {}, rect() {}, clip() {}, setLineDash() {}, closePath() {},
      beginPath() { curPath = []; },
      moveTo(x, y) { curPath.push(['M', x, y]); },
      lineTo(x, y) { curPath.push(['L', x, y]); },
      arc(x, y, r) { arcs.push({ x, y, r }); },
      fill() {},
      stroke() {
        if (curPath.length === 2 && curPath[0][0] === 'M' && curPath[1][0] === 'L') {
          lines.push({ x1: curPath[0][1], y1: curPath[0][2], x2: curPath[1][1], y2: curPath[1][2] });
        }
      },
      fillRect(x, y, width, height) {
        if (this.fillStyle === '#184e5e') boxes.push({ x, y, width, height });
      },
      strokeRect() {},
      fillText(text, x, y) { texts.push({ text: String(text), x, y }); },
    };
    return { ctx, arcs, lines, boxes, texts };
  };

  const size = 196, scale = size / 440;
  const portal6C = COURT_PORTALS.find(p => p.id === '6C');
  const portal6D = COURT_PORTALS.find(p => p.id === '6D');
  const transit6DEnd = COURT_TRANSIT.paths.find(p => p.spaceId === 'wuyi-portal-6D').points.at(-1);

  const scenarios = [
    {
      name: 'COURT_PORTALS real coordinates',
      exits: [
        { id: '6C', destination: '下沉庭院', point: { x: portal6C.x, y: -5, z: portal6C.z } },
        { id: '6D', destination: '商业 G2', point: { x: portal6D.x, y: -5, z: portal6D.z } },
      ],
      center: [(portal6C.x + portal6D.x) / 2, (portal6C.z + portal6D.z) / 2],
    },
    {
      name: 'COURT_TRANSIT close-pair endpoints',
      exits: [
        { id: '6C', destination: '下沉庭院', point: { x: portal6C.connectorEndX, y: -5, z: portal6C.joinZ } },
        { id: '6D', destination: '商业 G2', point: { x: transit6DEnd[0], y: -5, z: transit6DEnd[1] } },
      ],
      center: [(portal6C.connectorEndX + transit6DEnd[0]) / 2, (portal6C.joinZ + transit6DEnd[1]) / 2],
    },
  ];

  for (const scenario of scenarios) {
    const project = mapProjection(scenario.center[0], scenario.center[1], scale, size, size);
    const underground = {
      level: 'underground',
      spaceId: 'wuyi-station-ne',
      passages: [{ id: 'wuyi-station-ne', sourceFloor: 'B1', polygon: [[scenario.center[0] - 8, scenario.center[1] - 4], [scenario.center[0] + 8, scenario.center[1] - 4], [scenario.center[0] + 8, scenario.center[1] + 4], [scenario.center[0] - 8, scenario.center[1] + 4]] }],
      exits: scenario.exits,
    };
    const rec = makeRecorder();
    assert.equal(drawUndergroundMapLayer(rec.ctx, underground, { project, width: size, height: size }), true, scenario.name);

    assert.equal(rec.boxes.length, 2, `${scenario.name}: should draw 2 exit label boxes`);
    assert.deepEqual(rec.texts.map(t => t.text), ['6C', '6D']);
    const [box6C, box6D] = rec.boxes;
    for (const box of [box6C, box6D]) {
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size && box.y + box.height <= size, `${scenario.name}: label box out of bounds`);
    }
    assert.equal(rectIntersectionArea(box6C, box6D), 0, `${scenario.name}: 6C and 6D labels must not overlap`);

    // True projected dots drawn at each exit's exact anchor
    assert.equal(rec.arcs.length, 2, `${scenario.name}: should draw 2 true anchor dots`);
    scenario.exits.forEach((exit, idx) => {
      const [ex, ey] = project(exit.point.x, exit.point.z);
      assert.ok(Math.hypot(rec.arcs[idx].x - ex, rec.arcs[idx].y - ey) < 1e-6, `${scenario.name}: dot ${exit.id} should match projected point`);
      assert.ok(rec.lines.some(l => Math.hypot(l.x2 - ex, l.y2 - ey) < 1e-6), `${scenario.name}: leader line should terminate at ${exit.id} dot`);
    });
  }

  // Verify badge-area avoidance when exits project near top-right corner
  const nearCornerProject = mapProjection(portal6C.x - 160, portal6C.z + 190, scale, size, size);
  const badgeRect = { x: size - 80, y: 4, width: 74, height: 18 };
  const cornerLayouts = layoutUndergroundExitLabels(
    [
      { id: '6C', point: { x: portal6C.x, z: portal6C.z } },
      { id: '6D', point: { x: portal6D.x, z: portal6D.z } },
    ],
    { project: nearCornerProject, width: size, height: size, protectedRects: [badgeRect] }
  );
  assert.equal(cornerLayouts.length, 2);
  assert.equal(rectIntersectionArea(cornerLayouts[0].rect, cornerLayouts[1].rect), 0);
  for (const item of cornerLayouts) {
    assert.equal(rectIntersectionArea(item.rect, badgeRect), 0);
    assert.ok(item.rect.x >= 0 && item.rect.y >= 0 && item.rect.x + item.rect.width <= size && item.rect.y + item.rect.height <= size);
  }
});

test('drawMinimap full-frame z-order draws 6C/6D exit dots and labels after player arrow when standing on real 6C', () => {
  const rectIntersectionArea = (a, b) => {
    const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
    const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    return ox * oy;
  };
  const noop = () => {};
  const baseCtx = {
    setTransform: noop, clearRect: noop, fillRect: noop, beginPath: noop,
    moveTo: noop, lineTo: noop, closePath: noop, fill: noop, stroke: noop,
    strokeRect: noop, save: noop, translate: noop, rotate: noop, restore: noop,
    rect: noop, clip: noop, drawImage: noop, setLineDash: noop, fillText: noop,
    measureText: text => ({ width: String(text).length * 7 }),
  };

  let seq = 0;
  const events = [];
  let lastArc = null;
  const miniCtx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
    setTransform: noop, clearRect: noop, save: noop, translate: noop, rotate: noop, restore: noop,
    rect: noop, clip: noop, drawImage: noop, setLineDash: noop, closePath: noop, strokeRect: noop,
    moveTo: noop, lineTo: noop,
    measureText: text => ({ width: String(text).length * 7 }),
    beginPath() { lastArc = null; },
    arc(x, y, r) { lastArc = { x, y, r }; },
    fill() {
      seq += 1;
      if (this.fillStyle === '#fff9e6') events.push({ seq, kind: 'player-arrow-fill' });
      else if (this.fillStyle === '#a8f0f6' && lastArc) events.push({ seq, kind: 'exit-dot', ...lastArc });
      else if (String(this.fillStyle).startsWith('rgba(')) events.push({ seq, kind: 'underground-passage' });
    },
    stroke() {
      seq += 1;
      if (this.strokeStyle === '#283a38') events.push({ seq, kind: 'player-arrow-stroke' });
    },
    fillRect(x, y, width, height) {
      seq += 1;
      if (this.fillStyle === '#184e5e') events.push({ seq, kind: 'exit-label-box', x, y, width, height });
    },
    fillText(text, x, y) {
      seq += 1;
      events.push({ seq, kind: 'text', text: String(text), x, y });
    },
  };

  const elements = new Map();
  const makeEl = (id) => ({
    id, innerHTML: '', textContent: '', className: '', hidden: false,
    width: 0, height: 0, clientWidth: 196,
    listeners: new Map(),
    addEventListener(type, fn) { this.listeners.set(type, fn); },
    getContext() { return id === 'mini-map' ? miniCtx : baseCtx; },
  });
  const fakeDocument = {
    hidden: false,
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
    const portal6C = COURT_PORTALS.find(p => p.id === '6C');
    const portal6D = COURT_PORTALS.find(p => p.id === '6D');
    const size = 196;
    const undergroundState = {
      level: 'underground',
      spaceId: 'wuyi-portal-6C',
      estimated: true,
      passages: [
        {
          id: 'wuyi-portal-6C',
          sourceFloor: 'G2',
          points: [{ x: portal6C.x, y: -5, z: portal6C.z }, { x: portal6D.x, y: -5, z: portal6D.z }],
          polygon: [
            [portal6C.x - 4, portal6C.z - 4],
            [portal6D.x + 4, portal6C.z - 4],
            [portal6D.x + 4, portal6D.z + 4],
            [portal6C.x - 4, portal6D.z + 4],
          ],
        },
      ],
      exits: [
        { id: '6C', destination: '下沉庭院', point: { x: portal6C.x, y: -5, z: portal6C.z } },
        { id: '6D', destination: '商业 G2', point: { x: portal6D.x, y: -5, z: portal6D.z } },
      ],
    };
    const state = {
      x: portal6C.x, y: -5, z: portal6C.z, yaw: 0, time: 'day', distanceWalked: 50,
      place: null, arrivals: [], nearestPoi: null,
    };
    const scale = computeMinimapScale(size, undergroundState);
    assert.ok(scale > size / 440, 'underground minimap should use indoor scale larger than surface scale');
    const view = computeMinimapView(size, state, undergroundState);
    const project = mapProjection(view.cx, view.cz, view.scale, size, size);
    const hud = createGameHud({
      world: {
        getState: () => state,
        getLocalMap: () => ({ water: [], areas: [], roads: [], buildings: [] }),
        getNpcMapPositions: () => [],
        getLocalMapRevision: () => 0,
        getWuyiUndergroundMap: () => undergroundState,
      },
      pois: [],
      getJourney: () => ({
        observeDistance: noop,
        snapshot: () => ({ distance: 50, photos: {}, discoveries: {}, encounters: {}, subjects: {}, trackedTarget: null }),
      }),
      experience: { nearby: () => [], tracked: () => null },
      onTrack: noop,
      onPhoto: noop,
    });

    hud.update(state);

    const passageEvents = events.filter(e => e.kind === 'underground-passage');
    const arrowFill = events.find(e => e.kind === 'player-arrow-fill');
    const arrowStroke = events.find(e => e.kind === 'player-arrow-stroke');
    const exitDots = events.filter(e => e.kind === 'exit-dot');
    const exitBoxes = events.filter(e => e.kind === 'exit-label-box');
    const text6C = events.find(e => e.kind === 'text' && e.text === '6C');
    const text6D = events.find(e => e.kind === 'text' && e.text === '6D');
    const badgeText = events.find(e => e.kind === 'text' && e.text === '地下 · G2');

    assert.ok(passageEvents.length >= 1, 'should draw underground passage geometry');
    assert.ok(arrowFill && arrowStroke, 'should draw player arrow fill and stroke');
    const arrowStartSeq = Math.min(arrowFill.seq, arrowStroke.seq);
    const arrowEndSeq = Math.max(arrowFill.seq, arrowStroke.seq);
    assert.ok(passageEvents.every(e => e.seq < arrowStartSeq), 'passages must draw before player arrow');

    assert.equal(exitDots.length, 2, 'should draw both 6C and 6D true exit anchor dots');
    for (const [idx, portal] of [portal6C, portal6D].entries()) {
      const [ex, ey] = project(portal.x, portal.z);
      assert.ok(Math.hypot(exitDots[idx].x - ex, exitDots[idx].y - ey) < 1e-6, `exit dot ${portal.id} matches projected anchor`);
      assert.ok(exitDots[idx].seq > arrowEndSeq, `exit dot ${portal.id} must draw after player arrow`);
    }

    assert.equal(exitBoxes.length, 2, 'should draw both 6C and 6D exit label boxes');
    assert.ok(exitBoxes.every(b => b.seq > arrowEndSeq), 'exit label boxes must draw after player arrow');
    assert.equal(rectIntersectionArea(exitBoxes[0], exitBoxes[1]), 0, '6C and 6D labels must not overlap');
    const [playerPx, playerPy] = project(state.x, state.z);
    const playerProtected = { x: playerPx - 12, y: playerPy - 12, width: 24, height: 24 };
    for (const box of exitBoxes) {
      assert.equal(rectIntersectionArea(box, playerProtected), 0, 'exit label box must avoid player center');
    }

    assert.ok(text6C && text6D, 'should draw 6C and 6D label texts');
    assert.ok(text6C.seq > arrowEndSeq && text6D.seq > arrowEndSeq, '6C/6D label texts must draw after player arrow');
    assert.ok(badgeText && badgeText.seq > Math.max(text6C.seq, text6D.seq), 'top underground badge stays above exit labels');
  } finally {
    setLocale(DEFAULT_LOCALE);
    globalThis.document = prevDocument;
    globalThis.devicePixelRatio = prevDpr;
  }
});

test('computeUndergroundMapView focuses 800x500 full map on real COURT_TRANSIT/COURT_PORTALS with readable 6C/6D spacing and badge below legend', async () => {
  const rectIntersectionArea = (a, b) => {
    const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
    const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    return ox * oy;
  };
  const width = 800, height = 500;
  const portal6C = COURT_PORTALS.find(p => p.id === '6C');
  const portal6D = COURT_PORTALS.find(p => p.id === '6D');
  const transit6DEnd = COURT_TRANSIT.paths.find(p => p.spaceId === 'wuyi-portal-6D').points.at(-1);
  const passages = COURT_TRANSIT.rooms.map(room => {
    const pathRecord = COURT_TRANSIT.paths.find(p => p.spaceId === room.id);
    return {
      id: room.id,
      sourceFloor: room.sourceFloor,
      polygon: room.polygon,
      points: pathRecord ? pathRecord.points : [[portal6C.connectorEndX + 0.4, portal6C.joinZ], [portal6C.x + 1.4, portal6C.joinZ], [portal6C.x + 1.4, portal6C.z]],
    };
  });
  const undergroundPortals = {
    level: 'underground',
    spaceId: 'wuyi-station-ne',
    passages,
    exits: [
      { id: '6C', destination: '下沉庭院', point: { x: portal6C.x, y: -5, z: portal6C.z } },
      { id: '6D', destination: '商业 G2', point: { x: portal6D.x, y: -5, z: portal6D.z } },
    ],
  };
  const undergroundTransit = {
    ...undergroundPortals,
    exits: [
      { id: '6C', destination: '下沉庭院', point: { x: portal6C.connectorEndX + 0.4, y: -5, z: portal6C.joinZ } },
      { id: '6D', destination: '商业 G2', point: { x: transit6DEnd[0], y: -5, z: transit6DEnd[1] } },
    ],
  };

  // Inactive underground returns null
  assert.equal(computeUndergroundMapView({ ...undergroundPortals, level: null }, width, height), null);
  assert.equal(computeUndergroundMapView({ level: 'underground', passages: [] }, width, height), null);

  // Real COURT_PORTALS coordinates on 800x500
  const view = computeUndergroundMapView(undergroundPortals, width, height);
  assert.ok(view, 'should compute focused underground view');
  assert.ok(view.scale >= MAP_MIN_SCALE && view.scale <= MAP_MAX_SCALE, 'scale must respect full-map bounds');
  const project = mapProjection(view.cx, view.cz, view.scale, width, height);
  const [x6C, y6C] = project(portal6C.x, portal6C.z);
  const [x6D, y6D] = project(portal6D.x, portal6D.z);
  const portalDistPx = Math.hypot(x6D - x6C, y6D - y6C);
  assert.ok(portalDistPx >= 30, `6C/6D portal distance should be >= 30px on 800x500, got ${portalDistPx.toFixed(2)}px`);

  // Real COURT_TRANSIT close-pair endpoints are also clearly separated (far above 0.054px)
  const [tx6C, ty6C] = project(undergroundTransit.exits[0].point.x, undergroundTransit.exits[0].point.z);
  const [tx6D, ty6D] = project(undergroundTransit.exits[1].point.x, undergroundTransit.exits[1].point.z);
  const transitDistPx = Math.hypot(tx6D - tx6C, ty6D - ty6C);
  assert.ok(transitDistPx >= 10, `6C/6D transit endpoint distance should be >= 10px, got ${transitDistPx.toFixed(2)}px`);

  // Every passage polygon vertex and path point stays strictly inside the 800x500 viewport
  for (const passage of passages) {
    for (const pt of [...(passage.polygon ?? []), ...(passage.points ?? [])]) {
      const [px, py] = Array.isArray(pt) ? project(pt[0], pt[1]) : project(pt.x, pt.z);
      assert.ok(px >= 0 && px <= width && py >= 0 && py <= height, `passage point (${px.toFixed(1)}, ${py.toFixed(1)}) out of 800x500 bounds`);
    }
  }

  // Full-map badge placed below .map-navigation-legend (y >= 48) and strictly avoided by exit labels
  const legendBottom = 40;
  const badgeY = Math.max(48, Math.ceil(legendBottom + 8));
  assert.ok(badgeY >= 48);
  const fakeMeasureCtx = {
    font: '',
    save() {},
    restore() {},
    measureText: text => ({ width: String(text).length * 8 }),
    fillRect() {},
    strokeRect() {},
    fillText() {},
  };
  const badgeRect = measureUndergroundMapBadge(fakeMeasureCtx, undergroundPortals, { x: 12, y: badgeY, width });
  assert.ok(badgeRect && badgeRect.x === 12 && badgeRect.y >= 48);
  const drawnBadge = drawUndergroundMapBadge(fakeMeasureCtx, undergroundPortals, { x: 12, y: badgeY, width });
  assert.deepEqual(drawnBadge, badgeRect);

  // Force 6C/6D to project directly onto the full-map badge rect and verify 0 overlap
  const badgeCenterX = badgeRect.x + badgeRect.width / 2;
  const badgeCenterY = badgeRect.y + badgeRect.height / 2;
  const badgeHitProject = (wx, wz) => [
    badgeCenterX + (wx - portal6C.x) * view.scale * 0.2,
    badgeCenterY + (wz - portal6C.z) * view.scale * 0.2,
  ];
  const exitBoxes = [];
  const recCtx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
    save() {}, restore() {}, rect() {}, clip() {}, setLineDash() {}, beginPath() {},
    moveTo() {}, lineTo() {}, closePath() {}, arc() {}, fill() {}, stroke() {}, strokeRect() {}, fillText() {},
    measureText: text => ({ width: String(text).length * 8 }),
    fillRect(x, y, w, h) { if (this.fillStyle === '#184e5e') exitBoxes.push({ x, y, width: w, height: h }); },
  };
  assert.equal(
    drawUndergroundMapLayer(recCtx, undergroundPortals, {
      project: badgeHitProject,
      width,
      height,
      protectedRects: [badgeRect],
      passages: false,
    }),
    true
  );
  assert.equal(exitBoxes.length, 2);
  assert.equal(rectIntersectionArea(exitBoxes[0], exitBoxes[1]), 0, '6C and 6D labels must not overlap each other');
  for (const box of exitBoxes) {
    assert.equal(rectIntersectionArea(box, badgeRect), 0, 'exit label must not overlap full-map underground badge');
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height);
  }

  // Verify app.mjs wires legend-bottom badge placement, badge avoidance, and first-open underground focus
  const app = (await Promise.all(['app-map','app'].map(name=>readFile(path.join(ROOT, 'src/'+name+'.mjs'), 'utf8')))).join('\n');
  assert.match(app, /if\(id==='map-navigation-legend'&&box\.height>0\)legendBottom=Math\.max\(legendBottom,local\.y\+local\.height\)/);
  assert.match(app, /const undergroundBadgeY=Math\.max\(48,Math\.ceil\(legendBottom\+8\)\)/);
  assert.match(app, /measureUndergroundMapBadge\(c,underground,\{x:12,y:undergroundBadgeY,width:w/);
  assert.match(app, /if\(undergroundBadgeRect\)\{\s*protectedRects\.push\(undergroundBadgeRect\)/);
  assert.match(app, /drawUndergroundMapBadge\(c,underground,\{x:12,y:undergroundBadgeY,width:w/);
  assert.match(app, /focusUndergroundMap\(underground\)/);
});

test('underground map auto-focus ignores surface selectedPoi, resets on surface return without opening map, and preserves manual zoom within same underground visit', async () => {
  const portal6C = COURT_PORTALS.find(p => p.id === '6C');
  const portal6D = COURT_PORTALS.find(p => p.id === '6D');
  const activeUnderground = {
    level: 'underground',
    spaceId: 'wuyi-station-ne',
    passages: COURT_TRANSIT.rooms.map(room => ({
      id: room.id,
      sourceFloor: room.sourceFloor,
      polygon: room.polygon,
      points: COURT_TRANSIT.paths.find(p => p.spaceId === room.id)?.points ?? [],
    })),
    exits: [
      { id: '6C', destination: '下沉庭院', point: { x: portal6C.x, y: -5, z: portal6C.z } },
      { id: '6D', destination: '商业 G2', point: { x: portal6D.x, y: -5, z: portal6D.z } },
    ],
  };
  const surfaceUnderground = { ...activeUnderground, level: null, spaceId: null };

  // 1) 地面已有 selectedPoi 时，首次下地开全图仍聚焦（次数 = 1）
  const focusStateWithPoi = createUndergroundMapFocusState();
  let focusCalls = 0;
  let mapView = { cx: 0, cz: 0, scale: 0.05 };
  const simulateOpenMap = (state, underground, { district = null, selectedPoi = null } = {}) => {
    void selectedPoi; // 确认地面遗留的 selectedPoi 不再阻断地下首次聚焦
    if (state.shouldAutoFocus(underground, { district })) {
      const view = computeUndergroundMapView(underground, 800, 500);
      assert.ok(view);
      mapView = { ...view };
      state.markFocused();
      focusCalls += 1;
    }
  };

  // 先在地面选中 POI 并开过图，再进入地下首次开全图
  const surfaceSelectedPoi = { id: 'cs-a-2025-0022', name: '天心阁' };
  simulateOpenMap(focusStateWithPoi, surfaceUnderground, { selectedPoi: surfaceSelectedPoi });
  assert.equal(focusCalls, 0);
  simulateOpenMap(focusStateWithPoi, activeUnderground, { selectedPoi: surfaceSelectedPoi });
  assert.equal(focusCalls, 1, '地面已有 selectedPoi 时首次下地开全图仍应自动聚焦（次数 = 1）');
  assert.equal(focusStateWithPoi.isAutoFocused(), true);

  // 1b) 经区县入口（district 为字符串）首次地下打开仍触发自动聚焦，且同次停留再次经区县入口打开不重置手动缩放
  const focusStateDistrict = createUndergroundMapFocusState();
  let districtFocusCalls = 0;
  let districtResetCalls = 0;
  let districtMapView = { cx: 0, cz: 0, scale: 0.05 };
  const simulateDistrictOpenMap = (state, underground, { district = null, mapDataReady = true } = {}) => {
    if (typeof district === 'string' && mapDataReady && !isUndergroundMapActive(underground)) {
      districtMapView = { cx: 0, cz: 0, scale: 0.05 };
      districtResetCalls += 1;
    }
    if (state.shouldAutoFocus(underground)) {
      const view = computeUndergroundMapView(underground, 800, 500);
      assert.ok(view);
      districtMapView = { ...view };
      state.markFocused();
      districtFocusCalls += 1;
    }
  };
  simulateDistrictOpenMap(focusStateDistrict, activeUnderground, { district: '芙蓉区' });
  assert.equal(districtFocusCalls, 1, '经区县入口首次地下打开仍应触发自动聚焦');
  assert.equal(districtResetCalls, 0, '地下经区县入口打开不应触发 resetMap');
  assert.equal(focusStateDistrict.isAutoFocused(), true);

  const districtManualView = { cx: districtMapView.cx + 22, cz: districtMapView.cz - 14, scale: 1.6 };
  districtMapView = { ...districtManualView };
  simulateDistrictOpenMap(focusStateDistrict, activeUnderground, { district: '天心区' });
  assert.equal(districtFocusCalls, 1, '同次地下停留再次经区县入口打开不应重新聚焦');
  assert.equal(districtResetCalls, 0, '同次地下停留再次经区县入口打开不应调用 resetMap');
  assert.deepEqual(districtMapView, districtManualView, '同次地下停留再次经区县入口打开不应覆盖手动缩放与平移');

  // 地面经区县入口打开仍正常调用 resetMap
  simulateDistrictOpenMap(focusStateDistrict, surfaceUnderground, { district: '岳麓区' });
  assert.equal(districtResetCalls, 1, '地面经区县入口打开应保留 resetMap 行为');

  // 1c) openMap 在 ensureMap() 挂起期间关闭面板后 resolve，不消费 autoFocused（仍为 false）也不绘制
  const focusStatePending = createUndergroundMapFocusState();
  let pendingPanelRevision = 0;
  let pendingMapVisible = false;
  let pendingDrawCalls = 0;
  let pendingFocusCalls = 0;
  let resolveEnsureMap;
  const ensureMapPending = () => new Promise(resolve => { resolveEnsureMap = resolve; });
  const runAsyncOpenMap = async (underground) => {
    pendingPanelRevision += 1;
    pendingMapVisible = true;
    const openRevision = pendingPanelRevision;
    await ensureMapPending();
    if (pendingPanelRevision !== openRevision || !pendingMapVisible) return;
    if (focusStatePending.shouldAutoFocus(underground)) {
      focusStatePending.markFocused();
      pendingFocusCalls += 1;
    }
    pendingDrawCalls += 1;
  };
  const pendingOpenPromise = runAsyncOpenMap(activeUnderground);
  // ensureMap() 尚未 resolve 时关闭面板
  pendingPanelRevision += 1;
  pendingMapVisible = false;
  resolveEnsureMap({ bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 } });
  await pendingOpenPromise;
  assert.equal(focusStatePending.isAutoFocused(), false, 'ensureMap() 挂起期间关闭面板后 resolve 不应消费 autoFocused');
  assert.equal(pendingFocusCalls, 0);
  assert.equal(pendingDrawCalls, 0);

  // 2) 下地开图 → 同次地下停留内手动缩放并重复开图（不覆盖） → 回地面（不开图，仅 tick 同步） → 再下地开图（聚焦次数 = 2）
  const focusStateReenter = createUndergroundMapFocusState();
  focusCalls = 0;
  mapView = { cx: 0, cz: 0, scale: 0.05 };

  // 第一次下地开全图：聚焦（次数 = 1）
  simulateOpenMap(focusStateReenter, activeUnderground);
  assert.equal(focusCalls, 1);

  // 同次地下停留期间手动缩放和拖拽，随后再次打开全图：不覆盖手动视图
  const manualView = { cx: mapView.cx + 18, cz: mapView.cz - 12, scale: 1.75 };
  mapView = { ...manualView };
  simulateOpenMap(focusStateReenter, activeUnderground);
  assert.equal(focusCalls, 1, '同次地下停留内重复开图不应重新聚焦');
  assert.deepEqual(mapView, manualView, '同次地下停留内重复开图不应覆盖手动缩放与拖拽');

  // 玩家回到地面，期间未打开全图，仅由 tick 状态同步检测到 !undergroundActive
  focusStateReenter.sync(surfaceUnderground);
  assert.equal(focusStateReenter.isAutoFocused(), false, '返回地面后应立即重置自动聚焦标志');

  // 再次进入地下并首次打开全图：重新聚焦（次数 = 2）
  simulateOpenMap(focusStateReenter, activeUnderground);
  assert.equal(focusCalls, 2, '下地开图→回地面（不开图）→再下地开图应聚焦 2 次');
  assert.notDeepEqual(mapView, manualView);

  // 校验 app.mjs 接线：openMap 无 !selectedPoi / district 过滤限制、地下不 resetMap、await ensureMap() 后校验面板版本与可见性，且 tick() 在回到地面时同步重置
  const app = (await Promise.all(['app-map','app'].map(name=>readFile(path.join(ROOT, 'src/'+name+'.mjs'), 'utf8')))).join('\n');
  const openMapBlock = app.match(/async function openMap\([^]*?\n\}/)?.[0] ?? '';
  assert.ok(openMapBlock, 'openMap should exist');
  assert.match(openMapBlock, /const openRevision=panelRevision;/);
  assert.match(openMapBlock, /if\(typeof district==='string'&&mapData&&!isUndergroundMapActive\(undergroundNow\)\)resetMap\(\);/);
  assert.match(openMapBlock, /await ensureMap\(\);\s*if\(panelRevision!==openRevision\|\|!visible\('map-panel'\)\)return;/);
  assert.match(openMapBlock, /undergroundMapFocus\.shouldAutoFocus\(underground\)/);
  assert.doesNotMatch(openMapBlock, /!selectedPoi\s*&&\s*!undergroundMapAutoFocused/);
  assert.match(app, /if\(undergroundMapFocus\.isAutoFocused\(\)\)syncUndergroundMapFocus\(\);/);
});

test('80px touch minimap compacts English underground badge to keep floor label in-bounds and clear of compass and 6C/6D exits', () => {
  const rectIntersectionArea = (a, b) => {
    const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
    const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    return ox * oy;
  };
  const portal6C = COURT_PORTALS.find(p => p.id === '6C');
  const portal6D = COURT_PORTALS.find(p => p.id === '6D');
  const size = 80;
  const g2Room = COURT_TRANSIT.rooms.find(r => r.sourceFloor === 'G2') ?? COURT_TRANSIT.rooms[0];
  const passages = COURT_TRANSIT.rooms.map(room => ({
    id: room.id,
    sourceFloor: room.sourceFloor,
    polygon: room.polygon,
    points: COURT_TRANSIT.paths.find(p => p.spaceId === room.id)?.points ?? [],
  }));
  const undergroundG2 = {
    level: 'underground',
    spaceId: g2Room.id,
    passages: passages.map(p => (p.id === g2Room.id ? { ...p, sourceFloor: 'G2' } : p)),
    exits: [
      { id: '6C', destination: '下沉庭院', point: { x: portal6C.x, y: -5, z: portal6C.z } },
      { id: '6D', destination: '商业 G2', point: { x: portal6D.x, y: -5, z: portal6D.z } },
    ],
  };
  const undergroundMixed = {
    ...undergroundG2,
    spaceId: 'unmatched-hall',
  };

  setLocale('en');
  try {
    const drawnTexts = [];
    const exitBoxes = [];
    const fakeCtx = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
      save() {}, restore() {}, rect() {}, clip() {}, setLineDash() {}, beginPath() {},
      moveTo() {}, lineTo() {}, closePath() {}, arc() {}, fill() {}, stroke() {}, strokeRect() {},
      measureText: text => ({
        width: String(text).startsWith('Underground') ? 84 : String(text).length * 6.5,
      }),
      fillRect(x, y, w, h) {
        if (this.fillStyle === '#184e5e') exitBoxes.push({ x, y, width: w, height: h });
      },
      fillText(text, x, y) {
        drawnTexts.push({ text: String(text), x, y });
      },
    };

    const badgeRect = measureUndergroundMapBadge(fakeCtx, undergroundG2, { width: size, y: 5 });
    assert.ok(badgeRect, 'should measure compact badge on 80px minimap');
    assert.match(badgeRect.label, /G2/, `expected floor label G2, got "${badgeRect.label}"`);
    assert.ok(badgeRect.x >= 20, `badge must clear compass (x >= 20), got x=${badgeRect.x}`);
    assert.ok(badgeRect.x + badgeRect.width <= size, `badge must stay within 80px width, got right=${badgeRect.x + badgeRect.width}`);

    const drawnRect = drawUndergroundMapBadge(fakeCtx, undergroundG2, { width: size, y: 5 });
    assert.deepEqual(drawnRect, badgeRect);
    assert.equal(drawnTexts.at(-1)?.text, badgeRect.label);

    // Project 6C/6D right onto the measured badge rect and verify 0 overlap with actual badge rect
    const cx = badgeRect.x + badgeRect.width / 2;
    const cy = badgeRect.y + badgeRect.height / 2;
    const project = (wx, wz) => [
      cx + (wx - portal6C.x) * 0.25,
      cy + (wz - portal6C.z) * 0.25,
    ];
    assert.equal(
      drawUndergroundMapLayer(fakeCtx, undergroundG2, {
        project,
        width: size,
        height: size,
        protectedRects: [badgeRect],
        passages: false,
      }),
      true
    );
    assert.equal(exitBoxes.length, 2);
    assert.equal(rectIntersectionArea(exitBoxes[0], exitBoxes[1]), 0, '6C and 6D labels must not overlap on 80px minimap');
    for (const box of exitBoxes) {
      assert.equal(rectIntersectionArea(box, badgeRect), 0, '6C/6D exit label must not overlap actual 80px badge rect');
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size && box.y + box.height <= size);
    }

    // Default B1/G2 label also compacts cleanly within 80px while preserving floor token
    const mixedRect = measureUndergroundMapBadge(fakeCtx, undergroundMixed, { width: size, y: 5 });
    assert.ok(mixedRect);
    assert.match(mixedRect.label, /B1|G2/, `expected floor token in "${mixedRect.label}"`);
    assert.ok(mixedRect.x >= 20 && mixedRect.x + mixedRect.width <= size);
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test('computeMinimapScale and drawMinimap separate real COURT_TRANSIT 6C/6D dots (>5px) on 80px and 196px underground minimaps with honest scale bar and cache refresh', () => {
  const rectIntersectionArea = (a, b) => {
    const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
    const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    return ox * oy;
  };
  const portal6C = COURT_PORTALS.find(p => p.id === '6C');
  const transit6C = { x: portal6C.connectorEndX + 0.4, y: -5, z: portal6C.joinZ };
  const transit6DArr = COURT_TRANSIT.paths.find(p => p.spaceId === 'wuyi-portal-6D').points.at(-1);
  const transit6D = { x: transit6DArr[0], y: -5, z: transit6DArr[1] };
  const realDistMeters = Math.hypot(transit6D.x - transit6C.x, transit6D.z - transit6C.z);
  assert.ok(realDistMeters > 4.5 && realDistMeters < 5.0, `expected real 6C/6D transit spacing ~4.71m, got ${realDistMeters.toFixed(3)}m`);

  const passages = COURT_TRANSIT.rooms.map(room => ({
    id: room.id,
    sourceFloor: room.sourceFloor,
    polygon: room.polygon,
    points: COURT_TRANSIT.paths.find(p => p.spaceId === room.id)?.points ?? [
      [portal6C.connectorEndX + 0.4, portal6C.joinZ],
      [portal6C.x + 1.4, portal6C.joinZ],
      [portal6C.x + 1.4, portal6C.z],
    ],
  }));
  const undergroundTransit = {
    level: 'underground',
    spaceId: 'wuyi-portal-6C',
    estimated: true,
    passages,
    exits: [
      { id: '6C', destination: '下沉庭院', point: transit6C },
      { id: '6D', destination: '商业 G2', point: transit6D },
    ],
  };

  // Surface keeps exact size / 440
  assert.equal(computeMinimapScale(80, null), 80 / 440);
  assert.equal(computeMinimapScale(196, null), 196 / 440);
  assert.equal(computeMinimapScale(80, { ...undergroundTransit, level: null }), 80 / 440);
  assert.equal(computeMinimapScale(196, { level: 'underground', passages: [] }), 196 / 440);

  const prevDocument = globalThis.document;
  const prevDpr = globalThis.devicePixelRatio;
  globalThis.devicePixelRatio = 1;

  try {
    for (const size of [80, 196]) {
      const scale = computeMinimapScale(size, undergroundTransit);
      assert.ok(scale > size / 440, `${size}px underground scale should zoom in relative to surface`);
      if (size === 80) {
        assert.ok(scale >= 1.7 && scale <= 2.2, `80px underground scale should be ~1.7-2.2 px/m, got ${scale.toFixed(3)}`);
      } else {
        assert.ok(scale >= 2.5 && scale <= 3.2, `196px underground scale should be ~2.5-3.2 px/m, got ${scale.toFixed(3)}`);
      }

      const noop = () => {};
      let baseRedraws = 0;
      const baseCtx = {
        setTransform: noop, clearRect: noop, beginPath: noop,
        moveTo: noop, lineTo: noop, closePath: noop, fill: noop, stroke: noop,
        strokeRect: noop, save: noop, translate: noop, rotate: noop, restore: noop,
        rect: noop, clip: noop, drawImage: noop, setLineDash: noop, fillText: noop,
        measureText: text => ({ width: String(text).length * 6.5 }),
        fillRect() { baseRedraws += 1; },
      };

      const exitDots = [];
      const leaderLines = [];
      const exitBoxes = [];
      const badgeBoxes = [];
      const scaleBars = [];
      const drawnTexts = [];
      let curPath = [];
      let lastArc = null;
      const miniCtx = {
        fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
        setTransform: noop, clearRect: noop, save: noop, translate: noop, rotate: noop, restore: noop,
        rect: noop, clip: noop, drawImage: noop, setLineDash: noop, closePath: noop, strokeRect: noop,
        measureText: text => ({
          width: String(text).startsWith('Underground') ? 84 : String(text).length * 6.5,
        }),
        beginPath() { curPath = []; lastArc = null; },
        moveTo(x, y) { curPath.push(['M', x, y]); },
        lineTo(x, y) { curPath.push(['L', x, y]); },
        arc(x, y, r) { lastArc = { x, y, r }; },
        fill() {
          if (this.fillStyle === '#a8f0f6' && lastArc) exitDots.push({ ...lastArc });
        },
        stroke() {
          if (this.strokeStyle === '#a8f0f6' && curPath.length === 2 && curPath[0][0] === 'M' && curPath[1][0] === 'L') {
            leaderLines.push({ x1: curPath[0][1], y1: curPath[0][2], x2: curPath[1][1], y2: curPath[1][2] });
          }
        },
        fillRect(x, y, width, height) {
          if (this.fillStyle === '#184e5e') exitBoxes.push({ x, y, width, height });
          else if (this.fillStyle === '#163d4a') badgeBoxes.push({ x, y, width, height });
          else if (this.fillStyle === '#f5eccc') scaleBars.push({ x, y, width, height });
        },
        fillText(text, x, y) { drawnTexts.push({ text: String(text), x, y }); },
      };

      const elements = new Map();
      const makeEl = (id) => ({
        id, innerHTML: '', textContent: '', className: '', hidden: false,
        width: 0, height: 0, clientWidth: size,
        listeners: new Map(),
        addEventListener(type, fn) { this.listeners.set(type, fn); },
        getContext() { return id === 'mini-map' ? miniCtx : baseCtx; },
      });
      globalThis.document = {
        hidden: false,
        createElement: makeEl,
        getElementById(id) {
          if (!elements.has(id)) elements.set(id, makeEl(id));
          return elements.get(id);
        },
      };

      let currentUnderground = undergroundTransit;
      const centerX = (transit6C.x + transit6D.x) / 2;
      const centerZ = (transit6C.z + transit6D.z) / 2;
      const state = {
        x: centerX, y: -5, z: centerZ, yaw: 0, time: 'day', distanceWalked: 50,
        place: null, arrivals: [], nearestPoi: null,
      };
      const routePoints = [[transit6C.x, transit6C.z], [transit6D.x, transit6D.z]];
      const hud = createGameHud({
        world: {
          getState: () => state,
          getLocalMap: () => ({ water: [], areas: [], roads: [], buildings: [] }),
          getNpcMapPositions: () => [],
          getLocalMapRevision: () => 0,
          getWuyiUndergroundMap: () => currentUnderground,
        },
        pois: [],
        getJourney: () => ({
          observeDistance: noop,
          snapshot: () => ({ distance: 50, photos: {}, discoveries: {}, encounters: {}, subjects: {}, trackedTarget: null }),
        }),
        experience: { nearby: () => [], tracked: () => null },
        onTrack: noop,
        onPhoto: noop,
        getRoute: () => ({ reachable: true, points: routePoints }),
      });

      const resetCapture = () => {
        exitDots.length = 0;
        leaderLines.length = 0;
        exitBoxes.length = 0;
        badgeBoxes.length = 0;
        scaleBars.length = 0;
        drawnTexts.length = 0;
      };

      // 1) zh-CN underground render
      setLocale(DEFAULT_LOCALE);
      hud.update(state);

      const view = computeMinimapView(size, state, undergroundTransit);
      const project = mapProjection(view.cx, view.cz, view.scale, size, size);
      assert.equal(exitDots.length, 2, `${size}px should draw both 6C and 6D dots`);
      for (const [idx, pt] of [transit6C, transit6D].entries()) {
        const [ex, ey] = project(pt.x, pt.z);
        assert.ok(Math.hypot(exitDots[idx].x - ex, exitDots[idx].y - ey) < 1e-6, `${size}px exit dot ${idx} matches true projection`);
        assert.ok(leaderLines.some(l => Math.hypot(l.x2 - ex, l.y2 - ey) < 1e-6), `${size}px leader line terminates at true dot ${idx}`);
      }
      const dotDistPx = Math.hypot(exitDots[1].x - exitDots[0].x, exitDots[1].y - exitDots[0].y);
      assert.ok(dotDistPx > 5 && dotDistPx >= 7, `${size}px 6C/6D dot center distance must be >5px (>=7px), got ${dotDistPx.toFixed(2)}px`);

      assert.equal(exitBoxes.length, 2, `${size}px should draw both 6C and 6D label boxes`);
      assert.equal(rectIntersectionArea(exitBoxes[0], exitBoxes[1]), 0, `${size}px 6C/6D labels must not overlap`);
      for (const box of exitBoxes) {
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size && box.y + box.height <= size, `${size}px exit label in bounds`);
      }

      assert.equal(badgeBoxes.length, 1, `${size}px should draw underground badge`);
      assert.ok(badgeBoxes[0].x >= 0 && badgeBoxes[0].y >= 0 && badgeBoxes[0].x + badgeBoxes[0].width <= size, `${size}px zh badge in bounds`);

      assert.equal(scaleBars.length, 1, `${size}px should draw honest underground scale bar`);
      assert.ok(scaleBars[0].x >= 0 && scaleBars[0].x + scaleBars[0].width <= size, `${size}px scale bar stays inside canvas`);
      const zhScaleText = drawnTexts.find(item => /^\d+\s*米$/.test(item.text));
      assert.ok(zhScaleText, `${size}px zh underground scale bar should render honest meter label`);
      assert.equal(drawnTexts.some(item => item.text === '100米'), false, `${size}px underground should not show surface 100米 scale`);

      // 2) en underground render: badge and scale bar stay in bounds
      resetCapture();
      setLocale('en');
      hud.resetLocale();
      hud.update(state);
      assert.equal(badgeBoxes.length, 1);
      assert.ok(badgeBoxes[0].x >= 20 && badgeBoxes[0].x + badgeBoxes[0].width <= size, `${size}px en badge clears compass and stays in bounds`);
      assert.equal(scaleBars.length, 1);
      assert.ok(scaleBars[0].x >= 0 && scaleBars[0].x + scaleBars[0].width <= size, `${size}px en scale bar stays in bounds`);
      const enScaleText = drawnTexts.find(item => /^\d+\s*m$/.test(item.text));
      assert.ok(enScaleText, `${size}px en underground scale bar should render honest English meter label`);

      // 3) Return to surface refreshes base cache (scaleKey changed) and restores 100 m
      const redrawsBeforeSurface = baseRedraws;
      resetCapture();
      currentUnderground = { ...undergroundTransit, level: null, spaceId: null };
      hud.update(state);
      assert.ok(baseRedraws > redrawsBeforeSurface, `${size}px switching underground->surface must refresh base cache`);
      assert.ok(drawnTexts.some(item => item.text === '100 m'), `${size}px surface restores 100 m scale bar in English`);
    }
  } finally {
    setLocale(DEFAULT_LOCALE);
    globalThis.document = prevDocument;
    globalThis.devicePixelRatio = prevDpr;
  }
});

test('sunken corridor z = -48 keeps underground minimap 6C/6D exits in bounds (>5px apart) and clamps projected player arrow inside canvas', () => {
  const portal6C = COURT_PORTALS.find(p => p.id === '6C');
  const transit6C = { x: portal6C.connectorEndX + 0.4, y: -5, z: portal6C.joinZ };
  const transit6DArr = COURT_TRANSIT.paths.find(p => p.spaceId === 'wuyi-portal-6D').points.at(-1);
  const transit6D = { x: transit6DArr[0], y: -5, z: transit6DArr[1] };
  const passages = COURT_TRANSIT.rooms.map(room => ({
    id: room.id,
    sourceFloor: room.sourceFloor,
    polygon: room.polygon,
    points: COURT_TRANSIT.paths.find(p => p.spaceId === room.id)?.points ?? [
      [portal6C.connectorEndX + 0.4, portal6C.joinZ],
      [portal6C.x + 1.4, portal6C.joinZ],
      [portal6C.x + 1.4, portal6C.z],
    ],
  }));
  const undergroundSunken = {
    level: 'sunken',
    spaceId: 'wuyi-sunken-corridor',
    passages,
    exits: [
      { id: '6C', destination: '下沉庭院', point: transit6C },
      { id: '6D', destination: '商业 G2', point: transit6D },
    ],
  };

  const prevDocument = globalThis.document;
  const prevDpr = globalThis.devicePixelRatio;
  globalThis.devicePixelRatio = 1;

  try {
    for (const size of [80, 196]) {
      const noop = () => {};
      const baseCtx = {
        setTransform: noop, clearRect: noop, fillRect: noop, beginPath: noop,
        moveTo: noop, lineTo: noop, closePath: noop, fill: noop, stroke: noop,
        strokeRect: noop, save: noop, translate: noop, rotate: noop, restore: noop,
        rect: noop, clip: noop, drawImage: noop, setLineDash: noop, fillText: noop,
        measureText: text => ({ width: String(text).length * 6.5 }),
      };

      const exitDots = [];
      const playerArrows = [];
      let lastTranslate = null;
      let lastArc = null;
      const miniCtx = {
        fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
        setTransform: noop, clearRect: noop, save: noop, rotate: noop, restore: noop,
        rect: noop, clip: noop, drawImage: noop, setLineDash: noop, closePath: noop, strokeRect: noop,
        fillRect: noop, fillText: noop, stroke: noop,
        measureText: text => ({ width: String(text).length * 6.5 }),
        translate(x, y) { lastTranslate = { x, y }; },
        beginPath() { lastArc = null; },
        moveTo: noop,
        lineTo: noop,
        arc(x, y, r) { lastArc = { x, y, r }; },
        fill() {
          if (this.fillStyle === '#a8f0f6' && lastArc) exitDots.push({ ...lastArc });
          if (this.fillStyle === '#fff9e6' && lastTranslate) playerArrows.push({ ...lastTranslate });
        },
      };

      const elements = new Map();
      const makeEl = (id) => ({
        id, innerHTML: '', textContent: '', className: '', hidden: false,
        width: 0, height: 0, clientWidth: size,
        listeners: new Map(),
        addEventListener(type, fn) { this.listeners.set(type, fn); },
        getContext() { return id === 'mini-map' ? miniCtx : baseCtx; },
      });
      globalThis.document = {
        hidden: false,
        createElement: makeEl,
        getElementById(id) {
          if (!elements.has(id)) elements.set(id, makeEl(id));
          return elements.get(id);
        },
      };

      const state = {
        x: (transit6C.x + transit6D.x) / 2,
        y: -5,
        z: -48,
        yaw: 0.4,
        time: 'day',
        distanceWalked: 80,
        place: null,
        arrivals: [],
        nearestPoi: null,
      };
      const hud = createGameHud({
        world: {
          getState: () => state,
          getLocalMap: () => ({ water: [], areas: [], roads: [], buildings: [] }),
          getNpcMapPositions: () => [],
          getLocalMapRevision: () => 0,
          getWuyiUndergroundMap: () => undergroundSunken,
        },
        pois: [],
        getJourney: () => ({
          observeDistance: noop,
          snapshot: () => ({ distance: 80, photos: {}, discoveries: {}, encounters: {}, subjects: {}, trackedTarget: null }),
        }),
        experience: { nearby: () => [], tracked: () => null },
        onTrack: noop,
        onPhoto: noop,
      });

      hud.update(state);

      assert.equal(exitDots.length, 2, `${size}px sunken z=-48 should keep both 6C and 6D exits visible`);
      for (const dot of exitDots) {
        assert.ok(dot.x >= 4 && dot.x <= size - 4 && dot.y >= 4 && dot.y <= size - 4, `${size}px exit dot (${dot.x.toFixed(1)}, ${dot.y.toFixed(1)}) must stay in bounds`);
      }
      const dotDistPx = Math.hypot(exitDots[1].x - exitDots[0].x, exitDots[1].y - exitDots[0].y);
      assert.ok(dotDistPx > 5, `${size}px sunken z=-48 6C/6D center distance must be >5px, got ${dotDistPx.toFixed(2)}px`);

      assert.equal(playerArrows.length, 1, `${size}px should draw projected player arrow`);
      const arrow = playerArrows[0];
      assert.ok(arrow.x >= 12 && arrow.x <= size - 12 && arrow.y >= 12 && arrow.y <= size - 12, `${size}px player arrow (${arrow.x.toFixed(1)}, ${arrow.y.toFixed(1)}) must preserve rotated stroke margin inside [12, ${size - 12}]`);
      assert.equal(arrow.y, 12, `${size}px z=-48 player arrow should clamp cleanly to north inner edge y=12 without clipping rotated tip/stroke`);

      // Surface view still centers on (state.x, state.z) with size / 440
      const surfaceView = computeMinimapView(size, state, null);
      assert.deepEqual(surfaceView, { cx: state.x, cz: state.z, scale: size / 440 });
    }
  } finally {
    globalThis.document = prevDocument;
    globalThis.devicePixelRatio = prevDpr;
  }
});

test('formatMapScaleText renders meters for underground full-map scale and km for wide surface scale', async () => {
  assert.equal(formatMapScaleText(3, 80, { underground: true }), '27 m');
  assert.notEqual(formatMapScaleText(3, 80, { underground: true }), '0.0 km');
  assert.equal(formatMapScaleText(1.6, 80, { underground: true }), '50 m');
  assert.equal(formatMapScaleText(3 * Math.pow(0.75, 9), 80, { underground: true }), '355 m');
  assert.equal(formatMapScaleText(0.08, 80, { underground: true }), '1000 m');
  assert.equal(formatMapScaleText(0.05, 80, { underground: true }), '1600 m');
  assert.equal(formatMapScaleText(0.1), '0.8 km');
  assert.equal(formatMapScaleText(0.08), '1.0 km');
  assert.equal(formatMapScaleText(0.05), '1.6 km');
  assert.equal(formatMapScaleText(0.02), '4.0 km');

  const app = (await Promise.all(['app-map','app'].map(name=>readFile(path.join(ROOT, 'src/'+name+'.mjs'), 'utf8')))).join('\n');
  assert.match(app, /\$\('map-scale'\)\.textContent=formatMapScaleText\(mapView\.scale,80,\{underground:undergroundActive\}\);/);
});

test('underground map focus saves surface mapView before focusing and restores it upon returning to surface', async () => {
  const portal6C = COURT_PORTALS.find(p => p.id === '6C');
  const portal6D = COURT_PORTALS.find(p => p.id === '6D');
  const activeUnderground = {
    level: 'underground',
    spaceId: 'wuyi-station-ne',
    passages: COURT_TRANSIT.rooms.map(room => ({
      id: room.id,
      sourceFloor: room.sourceFloor,
      polygon: room.polygon,
      points: COURT_TRANSIT.paths.find(p => p.spaceId === room.id)?.points ?? [],
    })),
    exits: [
      { id: '6C', destination: '下沉庭院', point: { x: portal6C.x, y: -5, z: portal6C.z } },
      { id: '6D', destination: '商业 G2', point: { x: portal6D.x, y: -5, z: portal6D.z } },
    ],
  };
  const surfaceUnderground = { ...activeUnderground, level: null, spaceId: null };

  const focusState = createUndergroundMapFocusState();
  const initialSurfaceView = { cx: -1240, cz: 580, scale: 0.042 };
  const mapView = { ...initialSurfaceView };

  // Enter underground and auto-focus: saves surface snapshot before overwriting mapView
  assert.equal(focusState.shouldAutoFocus(activeUnderground), true);
  const ugView = computeUndergroundMapView(activeUnderground, 800, 500);
  assert.ok(ugView);
  const snapshot = { cx: mapView.cx, cz: mapView.cz, scale: mapView.scale };
  mapView.cx = ugView.cx;
  mapView.cz = ugView.cz;
  mapView.scale = ugView.scale;
  focusState.markFocused(snapshot);
  assert.equal(focusState.isAutoFocused(), true);
  assert.equal(focusState.hasSavedSurfaceView(), true);
  assert.notEqual(mapView.scale, initialSurfaceView.scale);

  // Leave underground back to surface: sync restores saved surface mapView and clears snapshot
  const restored = focusState.sync(surfaceUnderground, mapView);
  assert.deepEqual(restored, initialSurfaceView);
  assert.deepEqual(mapView, initialSurfaceView);
  assert.equal(focusState.isAutoFocused(), false);
  assert.equal(focusState.hasSavedSurfaceView(), false);

  // Subsequent sync on surface does not overwrite user's later surface pan/zoom
  const laterSurfaceView = { cx: -500, cz: 200, scale: 0.08 };
  Object.assign(mapView, laterSurfaceView);
  assert.equal(focusState.sync(surfaceUnderground, mapView), null);
  assert.deepEqual(mapView, laterSurfaceView);

  const app = (await Promise.all(['app-map','app'].map(name=>readFile(path.join(ROOT, 'src/'+name+'.mjs'), 'utf8')))).join('\n');
  assert.match(app, /const surfaceSnapshot=\{cx:mapView\.cx,cz:mapView\.cz,scale:mapView\.scale\};/);
  assert.match(app, /undergroundMapFocus\.markFocused\(surfaceSnapshot\);/);
  assert.match(app, /const restored=undergroundMapFocus\.sync\(underground,mapView\);/);
  assert.match(app, /if\(restored&&visible\('map-panel'\)\)drawMap\(\);/);
});

test('boot shows #welcome immediately, preloads environment data and defers fonts, and lazy-loads graph.json on demand', async () => {
  const app = (await Promise.all(['app-map','app'].map(name=>readFile(path.join(ROOT, 'src/'+name+'.mjs'), 'utf8')))).join('\n');
  const bootStart = app.indexOf('async function boot()');
  assert.ok(bootStart > 0);
  const bootBody = app.slice(bootStart);
  assert.ok(
    bootBody.indexOf("$('welcome').hidden=false;") < bootBody.indexOf('await Promise.all('),
    '#welcome should be shown before awaiting heavy JSON payloads',
  );
  assert.match(bootBody, /const environmentObjectsPromise=fetch\('\.\/data\/environment-objects\.json'\)[\s\S]*?Promise\.all\(\[manifestPromise,environmentObjectsPromise\]\)[\s\S]*?loadEnvironmentObjects\(worldManifest,environmentObjectsPreload\)/);
  assert.match(bootBody, /void loadCityFonts\(\)\.catch/);
  assert.doesNotMatch(bootBody, /ensureGraph\(/, 'boot() must not eagerly prefetch 13MB graph.json');
  const openMapMatch = app.match(/async function openMap\([^)]*\)\{[\s\S]*?\n\}/);
  assert.ok(openMapMatch, 'openMap should exist');
  assert.doesNotMatch(openMapMatch[0], /ensureGraph\(\)/, 'opening a map without navigation must leave the graph unloaded');
});

test('styles.css positions #guide-player on the left map canvas safe area on desktop and keeps narrow screens within bounds', async () => {
  const css = await readFile(path.join(ROOT, 'styles.css'), 'utf8');
  const desktopRule = css.match(/body\[data-panel="map-panel"\] #guide-player\s*\{([^}]*)\}/);
  assert.ok(desktopRule, 'desktop map-panel #guide-player rule should exist');
  assert.match(desktopRule[1], /left:\s*calc\(5vw \+ 14px\)/);
  assert.match(desktopRule[1], /right:\s*auto/);
  assert.match(desktopRule[1], /max-width:\s*min\(360px,\s*44vw\)/);

  const mobileBlocks = css.matchAll(/@media\s*\(max-width:\s*700px\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g);
  const mobileRule = Array.from(mobileBlocks, block =>
    block[1].match(/body\[data-panel="map-panel"\] #guide-player\s*\{([^}]*)\}/)).filter(Boolean).at(-1);
  assert.ok(mobileRule, 'mobile map-panel #guide-player rule should exist');
  assert.match(mobileRule[1], /max-width:\s*min\(320px,\s*calc\(100vw - 44px\)\)/);
  assert.match(mobileRule[1], /transform:\s*none/);
});
