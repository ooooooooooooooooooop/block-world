import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGameHud } from '../src/game-hud.mjs';
import {
  PHOTO_LOOKOUTS,
  bearingTo,
  completedLookout,
  createCityExperience,
} from '../src/city-experience.mjs';
import { poiObjectId } from '../src/place-bindings.mjs';
import { DEFAULT_LOCALE, setLocale } from '../src/i18n.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeMockHudDoc() {
  const counts = { innerHTML: Object.create(null), textContent: Object.create(null) };
  const elements = new Map();
  const noop = () => {};
  const makeEl = (id) => {
    let _innerHTML = '';
    let _textContent = '';
    const listeners = new Map();
    return {
      id,
      className: '',
      hidden: true,
      dataset: {},
      style: { display: '', setProperty: noop, getPropertyValue: () => '' },
      width: 0,
      height: 0,
      clientWidth: 196,
      listeners,
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener: noop,
      setAttribute: noop,
      getAttribute: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      getContext: () => ({}),
      get innerHTML() { return _innerHTML; },
      set innerHTML(v) {
        counts.innerHTML[id] = (counts.innerHTML[id] || 0) + 1;
        _innerHTML = String(v);
      },
      get textContent() { return _textContent; },
      set textContent(v) {
        counts.textContent[id] = (counts.textContent[id] || 0) + 1;
        _textContent = String(v);
      },
    };
  };
  const doc = {
    hidden: true,
    body: { dataset: {} },
    documentElement: { style: { setProperty: noop } },
    createElement: (tag) => makeEl(`created:${tag}`),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    },
  };
  const snapCounts = () => ({
    innerHTML: { ...counts.innerHTML },
    textContent: { ...counts.textContent },
  });
  const delta = (after, before, kind, id) => (after[kind][id] || 0) - (before[kind][id] || 0);
  return { doc, counts, elements, snapCounts, delta };
}

test('walking 100 steps (1m each) updates task-list every 1m while triggering 0 rebuilds on static sections and task-summary', () => {
  const { doc, elements, snapCounts, delta } = makeMockHudDoc();
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    const pois = [
      { id: 'place-a', name: '甲地', district: '芙蓉区', world: { x: 250, z: 0 } },
      { id: 'place-b', name: '乙地', district: '天心区', world: { x: 350, z: 0 } },
      { id: 'place-c', name: '丙地', district: '岳麓区', world: { x: 450, z: 0 } },
      { id: 'place-d', name: '丁地', district: '开福区', world: { x: 550, z: 0 } },
    ];
    const experience = createCityExperience(pois);
    const visitTargets = Object.fromEntries(pois.map(p => [
      p.id,
      { poiId: p.id, name: p.name, world: { ...p.world }, pointRole: 'entrance' },
    ]));
    const snapshot = {
      distance: 100,
      distanceRidden: 0,
      photos: { 'p-1': { id: 'p-1', subjectKeys: ['osm:way/52072595'] } },
      subjects: {
        'osm:way/52072595': { key: 'osm:way/52072595', objectId: 'osm:way/52072595', name: '平和堂', firstPhotoId: 'p-1' },
      },
      photoStamps: [],
      discoveries: { 'place-a': { id: 'place-a', name: '甲地' } },
      encounters: { 'npc-1': { id: 'npc-1', name: '王师傅', place: '五一广场', message: '欢迎来长沙。' } },
      trackedTarget: 'visit:place-b',
    };
    const state = {
      x: 0,
      z: 0,
      yaw: 0,
      time: 'day',
      weather: 'clear',
      clock: { hour: 10, weather: 'clear' },
      distanceWalked: 100,
      visitTargets,
      arrivals: [],
      place: null,
      nearestPoi: null,
    };

    const hud = createGameHud({
      world: { getState: () => state, getLocalMapRevision: () => 0 },
      pois,
      getJourney: () => ({ observeDistance() {}, snapshot: () => snapshot }),
      experience,
      onTrack() {},
      onPhoto() {},
    });
    hud.setPoiVisuals({
      schemaVersion: 1,
      contentScope: 'expressive-visual-only',
      aliases: {},
      stamps: [{ id: 'place-a', name: '甲地', path: 'assets/ui/stamps/place-a.webp', width: 128, height: 128 }],
      postcards: [{ id: 'place-a', name: '甲地', path: 'assets/ui/postcards/place-a.webp', width: 640, height: 426 }],
      silhouettes: [],
    });

    // Initial render must populate sections even when mock elements have hidden: true
    hud.update({ ...state });
    assert.match(elements.get('task-list').innerHTML, /250 米/);
    assert.match(elements.get('travel-stamps').innerHTML, /甲地/);
    assert.match(elements.get('guide-postcards').innerHTML, /甲地/);
    assert.match(elements.get('task-summary').textContent, /乙地/);

    const beforeWalk = snapCounts();
    for (let step = 1; step <= 100; step++) {
      snapshot.distance = 100 + step;
      hud.update({ ...state, x: step, distanceWalked: 100 + step });
    }
    const afterWalk = snapCounts();

    assert.equal(delta(afterWalk, beforeWalk, 'innerHTML', 'task-list'), 100);
    assert.match(elements.get('task-list').innerHTML, /150 米/);
    for (const staticId of ['travel-stamps', 'encounter-list', 'guide-subjects', 'guide-postcards', 'guide-places']) {
      assert.equal(
        delta(afterWalk, beforeWalk, 'innerHTML', staticId),
        0,
        `expected 0 innerHTML rebuilds on ${staticId} while walking`,
      );
    }
    assert.equal(delta(afterWalk, beforeWalk, 'textContent', 'task-summary'), 0);
    assert.equal(delta(afterWalk, beforeWalk, 'textContent', 'guide-summary'), 0);

    // Sub-meter movement that leaves rounded distance unchanged must not rebuild task-list either
    const beforeMicro = snapCounts();
    hud.update({ ...state, x: 100.2, distanceWalked: 200.2 });
    const afterMicro = snapCounts();
    assert.equal(delta(afterMicro, beforeMicro, 'innerHTML', 'task-list'), 0);

    hud.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('discoveries, stamps, encounters, subjects, chapter tabs, locale, setPoiVisuals, setPack6Art, and setGuideContent update their sections immediately', () => {
  const { doc, elements, snapCounts, delta } = makeMockHudDoc();
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    const pois = [
      { id: 'place-a', name: '甲地', district: '芙蓉区', world: { x: 120, z: 0 } },
      { id: 'place-b', name: '乙地', district: '天心区', world: { x: 220, z: 0 } },
      { id: 'place-c', name: '丙地', district: '岳麓区', world: { x: 320, z: 0 } },
    ];
    const experience = createCityExperience(pois);
    const visitTargets = {
      'place-a': { poiId: 'place-a', name: '甲地', world: { x: 120, z: 0 }, pointRole: 'entrance' },
      'place-b': { poiId: 'place-b', name: '乙地', world: { x: 220, z: 0 }, pointRole: 'entrance' },
      'place-c': { poiId: 'place-c', name: '丙地', world: { x: 320, z: 0 }, pointRole: 'entrance' },
    };
    let snapshot = {
      distance: 50,
      distanceRidden: 0,
      photos: {},
      subjects: {},
      photoStamps: [],
      discoveries: { 'place-a': { id: 'place-a', name: '甲地' } },
      encounters: { 'npc-1': { id: 'npc-1', name: '王师傅', roleKey: 'shop-assistant', place: '五一广场', message: '欢迎。' } },
      trackedTarget: null,
    };
    const state = {
      x: 0,
      z: 0,
      yaw: 0,
      time: 'day',
      weather: 'clear',
      clock: { hour: 10, weather: 'clear' },
      distanceWalked: 50,
      visitTargets,
      arrivals: [],
      place: null,
      nearestPoi: null,
    };
    let guideState = { status: 'idle', id: null };
    const audioGuidesV2Initial = {
      schemaVersion: 2,
      contentScope: 'expressive-audio-guide-only',
      audioFormat: 'ogg-opus',
      aliases: {},
      byId: {
        'place-a': {
          id: 'place-a',
          name: '甲地',
          chapters: {
            primary: { key: 'primary:place-a', chapter: 'primary', audioPath: 'assets/audio/guides-v2/primary/place-a.ogg', transcript: '主章导览词。', estimatedDurationSeconds: 30 },
            deep: { key: 'deep:place-a', chapter: 'deep', audioPath: 'assets/audio/guides-v2/deep/place-a.ogg', transcript: '深读导览词。', estimatedDurationSeconds: 45 },
          },
        },
      },
      stopsById: {},
    };
    const hud = createGameHud({
      world: { getState: () => state, getLocalMapRevision: () => 0 },
      pois,
      getJourney: () => ({ observeDistance() {}, snapshot: () => snapshot }),
      experience,
      audioGuidesV2: audioGuidesV2Initial,
      getGuideState: () => guideState,
      onGuide(entry) { guideState = { status: 'playing', id: entry.id }; },
      onTrack() {},
      onPhoto() {},
    });
    hud.update(state);

    // 1) Updating discoveries updates stamps, subjects summary, postcards, and places (not encounter-list)
    let before = snapCounts();
    snapshot = {
      ...snapshot,
      discoveries: {
        ...snapshot.discoveries,
        'place-b': { id: 'place-b', name: '乙地' },
      },
    };
    hud.update(state);
    let after = snapCounts();
    assert.equal(delta(after, before, 'innerHTML', 'travel-stamps'), 1);
    assert.equal(delta(after, before, 'textContent', 'guide-summary'), 1);
    assert.equal(delta(after, before, 'innerHTML', 'guide-postcards'), 1);
    assert.equal(delta(after, before, 'innerHTML', 'guide-places'), 1);
    assert.equal(delta(after, before, 'innerHTML', 'encounter-list'), 0);
    assert.match(elements.get('guide-places').innerHTML, /乙地/);

    // 2) Updating photoStamps updates travel-stamps and guide-postcards
    before = snapCounts();
    snapshot = { ...snapshot, photoStamps: [PHOTO_LOOKOUTS[0].id] };
    hud.update(state);
    after = snapCounts();
    assert.equal(delta(after, before, 'innerHTML', 'travel-stamps'), 1);
    assert.equal(delta(after, before, 'innerHTML', 'guide-postcards'), 1);
    assert.equal(delta(after, before, 'innerHTML', 'encounter-list'), 0);
    assert.equal(delta(after, before, 'innerHTML', 'guide-places'), 0);

    // 3) Updating encounters updates encounter-list only
    before = snapCounts();
    snapshot = {
      ...snapshot,
      encounters: {
        ...snapshot.encounters,
        'npc-2': { id: 'npc-2', name: '李姐', place: '太平街', message: '这边请。' },
      },
    };
    hud.update(state);
    after = snapCounts();
    assert.equal(delta(after, before, 'innerHTML', 'encounter-list'), 1);
    assert.match(elements.get('encounter-list').innerHTML, /李姐/);
    assert.equal(delta(after, before, 'innerHTML', 'travel-stamps'), 0);
    assert.equal(delta(after, before, 'innerHTML', 'guide-postcards'), 0);

    // 4) Updating data.subjects alone (without changing data.photos) updates guide-summary and guide-subjects
    before = snapCounts();
    snapshot = {
      ...snapshot,
      subjects: {
        'osm:way/527545453': {
          key: 'osm:way/527545453',
          objectId: 'osm:way/527545453',
          name: '国金 T1',
          firstPhotoId: 'photo-9',
        },
      },
    };
    hud.update(state);
    after = snapCounts();
    assert.equal(delta(after, before, 'innerHTML', 'guide-subjects'), 1);
    assert.equal(delta(after, before, 'textContent', 'guide-summary'), 1);
    assert.match(elements.get('guide-subjects').innerHTML, /data-photo-id="photo-9"/);
    assert.equal(delta(after, before, 'innerHTML', 'travel-stamps'), 0);
    assert.equal(delta(after, before, 'innerHTML', 'guide-places'), 0);

    // 5) Clicking a chapter tab updates guide-places immediately without rebuilding unrelated sections
    before = snapCounts();
    const onGuidePlacesClick = elements.get('guide-places').listeners.get('click');
    onGuidePlacesClick({
      target: {
        closest: (sel) => (sel === '[data-guide-chapter]'
          ? { dataset: { guidePoi: 'place-a', guideChapter: 'deep' } }
          : null),
      },
    });
    after = snapCounts();
    assert.equal(delta(after, before, 'innerHTML', 'guide-places'), 1);
    assert.match(elements.get('guide-places').innerHTML, /class="guide-chapter-tab active" data-guide-poi="place-a" data-guide-chapter="deep"/);
    assert.equal(delta(after, before, 'innerHTML', 'travel-stamps'), 0);
    assert.equal(delta(after, before, 'innerHTML', 'encounter-list'), 0);

    // 6) setPoiVisuals updates stamps, postcards, and places immediately — even when replacing with same postcard count
    const visualsV1 = {
      schemaVersion: 1,
      contentScope: 'expressive-visual-only',
      aliases: {},
      stamps: [{ id: 'place-a', name: '甲地', path: 'assets/ui/stamps/place-a.webp', width: 128, height: 128 }],
      postcards: [{ id: 'place-a', name: '甲地旧卡', path: 'assets/ui/postcards/place-a-v1.webp', width: 640, height: 426 }],
      silhouettes: [],
    };
    const visualsV2SameCount = {
      schemaVersion: 1,
      contentScope: 'expressive-visual-only',
      aliases: {},
      stamps: [{ id: 'place-a', name: '甲地新印', path: 'assets/ui/stamps/place-a-v2.webp', width: 128, height: 128 }],
      postcards: [{ id: 'place-a', name: '甲地新卡', path: 'assets/ui/postcards/place-a-v2.webp', width: 640, height: 426 }],
      silhouettes: [],
    };
    hud.setPoiVisuals(visualsV1);
    assert.match(elements.get('guide-postcards').innerHTML, /place-a-v1\.webp/);
    before = snapCounts();
    hud.setPoiVisuals(visualsV2SameCount);
    after = snapCounts();
    assert.equal(delta(after, before, 'innerHTML', 'travel-stamps'), 1);
    assert.equal(delta(after, before, 'innerHTML', 'guide-postcards'), 1);
    assert.equal(delta(after, before, 'innerHTML', 'guide-places'), 1);
    assert.match(elements.get('travel-stamps').innerHTML, /place-a-v2\.webp/);
    assert.match(elements.get('guide-postcards').innerHTML, /place-a-v2\.webp/);
    assert.match(elements.get('guide-places').innerHTML, /place-a-v2\.webp/);

    // 7) setPack6Art updates encounter-list immediately
    before = snapCounts();
    hud.setPack6Art({
      schemaVersion: 1,
      contentScope: 'expressive-visual-only',
      portraitsByRole: {
        'shop-assistant': [
          { id: 'shop-a', role: 'shop-assistant', variant: 'a', name: '店员立绘', path: 'assets/ui/portraits/shop-assistant-a.webp' },
        ],
      },
    });
    after = snapCounts();
    assert.equal(delta(after, before, 'innerHTML', 'encounter-list'), 1);
    assert.match(elements.get('encounter-list').innerHTML, /assets\/ui\/portraits\/shop-assistant-a\.webp/);

    // 8) resetLocale + setLocale('en') updates all 7 sections
    before = snapCounts();
    setLocale('en');
    hud.resetLocale();
    hud.update(state);
    after = snapCounts();
    for (const id of ['task-list', 'travel-stamps', 'encounter-list', 'guide-subjects', 'guide-postcards', 'guide-places']) {
      assert.equal(delta(after, before, 'innerHTML', id), 1, `expected ${id} rebuild after locale switch`);
    }
    assert.equal(delta(after, before, 'textContent', 'task-summary'), 1);

    // 9) setGuideContent updates task-list (narrativesEn), stamps, postcards, and places on next update
    before = snapCounts();
    hud.setGuideContent({
      narratives: { byId: { 'place-a': { culturalIntro: '新版介绍', stamp: '新足迹', stampNote: '备注' } } },
      narrativesEn: { byId: { 'place-c': { detail: 'Walk up to the fresh Place C entrance.' } } },
      audioGuidesV2: audioGuidesV2Initial,
      audioGuidesEn: null,
      poiVisuals: {
        schemaVersion: 1,
        contentScope: 'expressive-visual-only',
        aliases: {},
        stamps: [],
        postcards: [{ id: 'place-a', name: '甲地终版', path: 'assets/ui/postcards/place-a-v3.webp', width: 640, height: 426 }],
        silhouettes: [],
      },
    });
    hud.update(state);
    after = snapCounts();
    assert.equal(delta(after, before, 'innerHTML', 'task-list'), 1);
    assert.match(elements.get('task-list').innerHTML, /Walk up to the fresh Place C entrance\./);
    assert.equal(delta(after, before, 'innerHTML', 'travel-stamps'), 1);
    assert.equal(delta(after, before, 'innerHTML', 'guide-postcards'), 1);
    assert.match(elements.get('guide-postcards').innerHTML, /place-a-v3\.webp/);
    assert.equal(delta(after, before, 'innerHTML', 'guide-places'), 1);

    // 10) Tracking a target updates task-summary and task-list
    before = snapCounts();
    snapshot = { ...snapshot, trackedTarget: 'visit:place-a' };
    hud.update(state);
    after = snapCounts();
    assert.equal(delta(after, before, 'textContent', 'task-summary'), 1);
    assert.equal(delta(after, before, 'innerHTML', 'task-list'), 1);
    assert.match(elements.get('task-list').innerHTML, /selected/);

    hud.dispose();
  } finally {
    setLocale(DEFAULT_LOCALE);
    globalThis.document = prevDoc;
  }
});

function createBaselineExperience(pois = [], narratives = null) {
  const narrativeById = narratives?.byId ?? narratives;
  const located = p => p.id && Number.isFinite(p.world?.x) && Number.isFinite(p.world?.z);
  const visitGoal = p => {
    const poiId = p.visitPoiId ?? p.id;
    const n = narrativeById?.[poiId];
    return {
      id: 'visit:' + poiId,
      poiId,
      objectId: poiObjectId(p),
      pointRole: p.pointRole ?? 'representative',
      title: '走近' + p.name,
      short: p.name,
      type: 'visit',
      world: p.world,
      district: p.district,
      detail: n?.detail ?? '沿可通行的道路走近并停留，留下到访记录；入口以现场通行条件为准。',
      stamp: n?.stamp ?? p.name + '足迹',
      stampNote: n?.stampNote ?? '',
      hasNarrative: Boolean(n?.detail),
    };
  };
  const visits = pois.filter(located).map(visitGoal);
  const resolved = (goal, state) => {
    if (goal.type !== 'visit') return goal;
    const target = state?.visitTargets?.[goal.poiId]
      ?? state?.arrivals?.find(a => a.poiId === goal.poiId && Number.isFinite(a.world?.x) && Number.isFinite(a.world?.z));
    if (!target) return goal;
    const accessHint = target.pointRole === 'entrance' ? '沿开放步道至入口停留' : '至公共观景点停留';
    return goal.hasNarrative
      ? { ...goal, ...target, accessHint, detail: `${goal.detail}（${accessHint}）` }
      : { ...goal, ...target, detail: target.pointRole === 'entrance' ? '沿开放步道到达入口，停留片刻留下足迹。' : '走到公共观景点，停留片刻留下足迹。' };
  };
  return {
    nearby(state, saved) {
      const annotated = visits.map(g => {
        const goal = resolved(g, state);
        return { ...goal, ...bearingTo(state, goal.world), done: completedLookout(goal, saved) };
      });
      return annotated
        .filter(g => (state.visitTargets?.[g.poiId] || state.arrivals?.some(a => a.poiId === g.poiId)) && g.distance < 5000)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 4);
    },
  };
}

test('experience.nearby() is 100% deep-equal to baseline across real data/pois.json and edge cases', () => {
  const poisDoc = JSON.parse(readFileSync(path.join(ROOT, 'data/pois.json'), 'utf8'));
  const narratives = JSON.parse(readFileSync(path.join(ROOT, 'data/poi-narratives.json'), 'utf8'));
  const pois = poisDoc.records;
  assert.equal(pois.length, 503);

  const located = pois.filter(p => p.id && Number.isFinite(p.world?.x) && Number.isFinite(p.world?.z));
  const optimized = createCityExperience(pois, narratives);
  const baseline = createBaselineExperience(pois, narratives);

  const origin = located[0].world;
  const byDist = located
    .map(p => ({ p, d: Math.hypot(p.world.x - origin.x, p.world.z - origin.z) }))
    .sort((a, b) => a.d - b.d);

  const saved = {
    discoveries: { [byDist[0].p.id]: { id: byDist[0].p.id }, [byDist[2].p.id]: { id: byDist[2].p.id } },
    photos: {},
    photoStamps: [],
  };

  // 1) Typical exploration: mix of visitTargets (near + >5000m far) and arrivals
  const visitTargets = {};
  for (const { p } of [...byDist.slice(0, 12), ...byDist.slice(-4)]) {
    visitTargets[p.id] = { poiId: p.id, name: p.name, world: { ...p.world }, pointRole: 'entrance' };
  }
  const arrivals = [
    { poiId: byDist[12].p.id, name: byDist[12].p.name, world: { ...byDist[12].p.world }, pointRole: 'observation' },
    { poiId: byDist[13].p.id, name: byDist[13].p.name, world: { x: NaN, z: 0 }, pointRole: 'observation' },
  ];
  const typicalState = { x: origin.x, z: origin.z, visitTargets, arrivals };
  assert.deepEqual(optimized.nearby(typicalState, saved), baseline.nearby(typicalState, saved));
  assert.equal(optimized.nearby(typicalState, saved).length, 4);

  // 2) Shifted player positions
  for (const offset of [{ x: 350, z: -200 }, { x: -1200, z: 900 }, { x: 4000, z: 4000 }]) {
    const moved = { ...typicalState, x: origin.x + offset.x, z: origin.z + offset.z };
    assert.deepEqual(optimized.nearby(moved, saved), baseline.nearby(moved, saved));
  }

  // 3) Empty and missing visitTargets / arrivals
  for (const emptyState of [
    { x: origin.x, z: origin.z },
    { x: origin.x, z: origin.z, visitTargets: {}, arrivals: [] },
    { x: origin.x, z: origin.z, visitTargets: { [byDist[0].p.id]: null }, arrivals: [] },
  ]) {
    assert.deepEqual(optimized.nearby(emptyState, saved), baseline.nearby(emptyState, saved));
    assert.deepEqual(optimized.nearby(emptyState, saved), []);
  }

  // 4) Non-finite visitTarget coords + duplicate visits in pois
  const dupPois = [
    { id: 'dup', name: '重名地标A', district: '芙蓉区', world: { x: 50, z: 0 } },
    { id: 'dup', name: '重名地标B', district: '芙蓉区', world: { x: 50, z: 0 } },
    { id: 'bad-target', name: '无效坐标目标', district: '天心区', world: { x: 30, z: 0 } },
    { id: 'nonfinite-arrival', name: '无效到达坐标', district: '岳麓区', world: { x: 40, z: 0 } },
  ];
  const dupOpt = createCityExperience(dupPois);
  const dupBase = createBaselineExperience(dupPois);
  const edgeState = {
    x: 0,
    z: 0,
    visitTargets: {
      dup: { poiId: 'dup', world: { x: 50, z: 0 }, pointRole: 'entrance' },
      'bad-target': { poiId: 'bad-target', world: { x: NaN, z: Infinity }, pointRole: 'entrance' },
    },
    arrivals: [
      { poiId: 'nonfinite-arrival', world: { x: NaN, z: 0 }, pointRole: 'observation' },
    ],
  };
  assert.deepEqual(dupOpt.nearby(edgeState, saved), dupBase.nearby(edgeState, saved));
  assert.deepEqual(dupOpt.nearby(edgeState, saved).map(g => g.short), ['无效到达坐标', '重名地标A', '重名地标B']);
});
