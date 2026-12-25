import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Group } from 'three';
import {
  collectStreetInteractionCandidates,
  selectPrimaryStreetCandidate,
  streetSpotApproachPoint,
} from '../src/nearby-interaction.mjs';
import {
  reverifyUnifiedCandidate,
  resolveUnifiedInteractionFrame,
} from '../src/actor-interaction.mjs';
import { resolvePrimary } from '../src/r17-primary-action.mjs';
import { createStreetLife } from '../src/street-life.mjs';
import { evaluateThresholdExit } from '../src/walk-safety.mjs';
import { VENUES } from '../src/venue-registry.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';

const CATALOG = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));

const yawToward = (from, to) => Math.atan2(to.x - from.x, -(to.z - from.z));

function unitSpot(id, dx, dz, extra = {}) {
  return {
    id,
    kind: 'tofu',
    interactionKind: 'food-stinky-tofu',
    label: id,
    x: dx,
    y: 10,
    z: dz,
    width: 2.4,
    depth: 1.4,
    yaw: 0,
    ...extra,
  };
}

test('R20-G 近距候选返回原始 spot.id / 可选 serviceId / 精确平面距离，默认排除共享车桩并去重', () => {
  const from = { x: 0, y: 10, z: 0 };
  const spots = [
    unitSpot('stall-b', 1, -3.4, { kind: 'tea', interactionKind: undefined, serviceId: 'youlan' }),
    unitSpot('stall-a', -1, -3.0, { serviceId: 'stinky-tofu' }),
    unitSpot('stall-a', -1, -3.0, { serviceId: 'duplicate-copy' }),
    unitSpot('dock-1', 0.8, -2, { kind: 'bike-dock', interactionKind: 'bike-dock' }),
    unitSpot('neon-1', 0.5, -2.5, { kind: 'neon', interactionKind: null }),
    unitSpot('hidden-1', 0.2, -2.2, { decorative: true }),
  ];
  const list = collectStreetInteractionCandidates({ from, streetSpots: spots, yaw: 0 });
  assert.deepEqual(list.map(c => c.id), ['stall-a', 'stall-b']);
  assert.ok(list[0].score <= list[1].score);
  for (const c of list) {
    assert.equal(c.spotId, c.id);
    assert.equal(c.distance, Math.hypot(c.dx, c.dz));
    assert.equal(c.distanceMeters, c.distance);
    assert.equal(c.approach.x !== undefined && c.approach.z !== undefined, true);
  }
  const byId = Object.fromEntries(list.map(c => [c.id, c]));
  assert.equal(byId['stall-a'].serviceId, 'stinky-tofu');
  assert.equal(byId['stall-b'].interactionKind, 'tea-kiosk');
  assert.equal(byId['stall-b'].serviceId, 'youlan');

  const withDocks = collectStreetInteractionCandidates({ from, streetSpots: spots, yaw: 0, includeDocks: true });
  assert.ok(withDocks.some(c => c.id === 'dock-1' && c.interactionKind === 'bike-dock'));
});

test('R20-G 距离、高差、朝向与墙体可达性边界严格生效（不穿墙、不隔层）', () => {
  const from = { x: 0, y: 20, z: 0 };
  const teaAtMax = unitSpot('tea-at-max', 0, -5.0, { y: 20, kind: 'tea', interactionKind: 'tea-kiosk' });
  const teaBeyondMax = unitSpot('tea-beyond-max', 0, -5.000001, { y: 20, kind: 'tea', interactionKind: 'tea-kiosk' });
  const foodAtCap = unitSpot('food-at-cap', 0, -4.5, { y: 20 });
  const foodBeyondCap = unitSpot('food-beyond-cap', 0, -4.500001, { y: 20 });
  const teaBeyondFoodCap = unitSpot('tea-beyond-food-cap', 0, -4.6, { y: 20, kind: 'tea', interactionKind: 'tea-kiosk' });
  const levelAtCap = unitSpot('level-at-cap', 1, -2, { y: 21.25 });
  const levelBeyond = unitSpot('level-beyond', -1, -2, { y: 21.26 });
  const behind = unitSpot('behind-camera', 0, 3, { y: 20 });

  const list = collectStreetInteractionCandidates({
    from,
    streetSpots: [teaAtMax, teaBeyondMax, foodAtCap, foodBeyondCap, teaBeyondFoodCap, levelAtCap, levelBeyond, behind],
    yaw: 0,
    maxLevelDifference: 1.25,
  });
  const ids = list.map(c => c.id);
  assert.ok(ids.includes('tea-at-max'));
  assert.ok(!ids.includes('tea-beyond-max'));
  assert.ok(ids.includes('food-at-cap'));
  assert.ok(ids.includes('tea-beyond-food-cap'));
  assert.ok(ids.includes('level-at-cap'));
  assert.ok(!ids.includes('food-beyond-cap'));
  assert.ok(!ids.includes('level-beyond'));
  assert.ok(!ids.includes('behind-camera'));

  // Wall between player and stall: canReach rejects unreachable approach point.
  const wallList = collectStreetInteractionCandidates({
    from,
    streetSpots: [unitSpot('walled-stall', 0, -3, { y: 20 }), unitSpot('open-stall', 1.5, -3, { y: 20 })],
    yaw: 0,
    canReach: spot => spot.id !== 'walled-stall',
  });
  assert.deepEqual(wallList.map(c => c.id), ['open-stall']);

  // Approach point stays outside the expanded footprint rectangle.
  const spot = unitSpot('rect-stall', 0, -4, { yaw: 0.37 });
  const approach = streetSpotApproachPoint(spot, { x: 3, z: -1 }, 0.7);
  const dx = approach.x - spot.x, dz = approach.z - spot.z;
  const u = dx * Math.cos(spot.yaw) - dz * Math.sin(spot.yaw);
  const v = dx * Math.sin(spot.yaw) + dz * Math.cos(spot.yaw);
  assert.ok(Math.abs(u) <= spot.width / 2 + 0.7 + 1e-9);
  assert.ok(Math.abs(v) <= spot.depth / 2 + 0.7 + 1e-9);
  assert.ok(Math.abs(u) >= spot.width / 2 + 0.7 - 1e-6 || Math.abs(v) >= spot.depth / 2 + 0.7 - 1e-6);
});

test('R20-G 近距双摊候选竞争与滞回切换：显式选择精确命中，过期/失效绝不串摊或串店', () => {
  const from = { x: 0, y: 10, z: 0 };
  const a = unitSpot('stall-a', -0.6, -3.0, { serviceId: 'svc-a' });
  const b = unitSpot('stall-b', 0.6, -3.1, { serviceId: 'svc-b' });
  const listA = collectStreetInteractionCandidates({ from, streetSpots: [a, b], yaw: 0 });
  const aFirst = listA[0].id;
  const bId = aFirst === 'stall-a' ? 'stall-b' : 'stall-a';
  const other = listA.find(c => c.id !== aFirst);

  // Hysteresis: tiny score lead by challenger does not displace held candidate.
  const held = listA.find(c => c.id === aFirst);
  assert.equal(selectPrimaryStreetCandidate(listA, { previousId: held.id }).id, held.id);
  const closeRace = [
    { ...other, score: held.score - 0.2 },
    { ...held, score: held.score },
  ];
  assert.equal(selectPrimaryStreetCandidate(closeRace, { previousId: held.id }).id, held.id);
  const clearLead = [
    { ...other, score: held.score - 1.0 },
    { ...held, score: held.score },
  ];
  assert.equal(selectPrimaryStreetCandidate(clearLead, { previousId: held.id }).id, other.id);

  // Unified frame dedups overlapping pool + legacy primary entry and carries WP-H fields.
  const door = { x: 0.2, y: 10, z: -2.8 };
  const venue = { venue: { id: 'unit-shop', portalId: 'venue:unit-shop', door } };
  const yawA = yawToward(from, { x: listA.find(c => c.id === aFirst).x, z: listA.find(c => c.id === aFirst).z });
  const frame = resolveUnifiedInteractionFrame({
    from,
    yaw: yawA,
    nowSec: 10,
    ttlSec: 0.6,
    venue,
    streetCandidate: listA[0],
    streetCandidates: [...listA, listA[0]],
  });
  const streetCands = frame.candidates.filter(c => c.action === 'street-interact');
  assert.equal(streetCands.length, 2);
  assert.equal(new Set(streetCands.map(c => c.targetId)).size, 2);
  for (const c of streetCands) {
    assert.equal(c.spotId, c.value);
    assert.equal(typeof c.distance, 'number');
    assert.ok(c.serviceId === 'svc-a' || c.serviceId === 'svc-b');
  }
  for (const item of frame.switchableActions.filter(c => c.action === 'street-interact')) {
    assert.equal(typeof item.spotId, 'string');
    assert.ok(item.serviceId === 'svc-a' || item.serviceId === 'svc-b');
    assert.equal(item.selected, item.targetId === frame.primary.targetId);
  }

  // Explicit switch by spotId and by targetId both win over proximity/facing order.
  const switchedBySpotId = resolveUnifiedInteractionFrame({
    from, yaw: yawA, nowSec: 10, ttlSec: 0.6, venue,
    streetCandidate: listA[0], streetCandidates: listA,
    explicitSelection: { spotId: bId, action: 'street-interact', expiresAtSec: 10.6 },
  });
  assert.equal(switchedBySpotId.primary.spotId, bId);
  assert.equal(switchedBySpotId.primary.targetId, `street:${bId}`);

  const switchedByTarget = resolveUnifiedInteractionFrame({
    from, yaw: yawA, nowSec: 10, ttlSec: 0.6, venue,
    streetCandidate: listA[0], streetCandidates: listA,
    explicitSelection: { targetId: `street:${aFirst}`, action: 'street-interact', expiresAtSec: 10.6 },
  });
  assert.equal(switchedByTarget.primary.targetId, `street:${aFirst}`);

  // Expired explicit selection -> null primary, never silently another stall.
  const expiredExplicit = resolveUnifiedInteractionFrame({
    from, yaw: yawA, nowSec: 11.2, ttlSec: 0.6, venue,
    streetCandidate: listA[0], streetCandidates: listA,
    explicitSelection: { spotId: bId, action: 'street-interact', expiresAtSec: 10.6 },
  });
  assert.equal(expiredExplicit.primary, null);

  // Stale / expired street candidate never falls back to another stall or venue door.
  const doorOnlyFrame = resolveUnifiedInteractionFrame({ from, yaw: yawToward(from, door), nowSec: 12, ttlSec: 0.6, venue, streetCandidates: [] });
  const reverifyDoor = reverifyUnifiedCandidate(streetCands[0], doorOnlyFrame, { nowSec: 12 });
  assert.equal(reverifyDoor.ok, false);
  assert.equal(reverifyDoor.stale, true);
  assert.equal(reverifyDoor.refreshedCandidate, null);

  const otherOnlyFrame = resolveUnifiedInteractionFrame({ from, yaw: yawA, nowSec: 12, ttlSec: 0.6, streetCandidates: listA.filter(c => c.id === bId) });
  const reverifyOther = reverifyUnifiedCandidate({ ...streetCands.find(c => c.spotId === aFirst), expiresAtSec: 10.6 }, otherOnlyFrame, { nowSec: 11 });
  assert.equal(reverifyOther.reason, 'candidate-expired-refreshed');
  assert.equal(reverifyOther.refreshedCandidate, null);

  // Non-street non-NPC fallback behavior is unchanged and still skips street stalls.
  const placeOnly = { targetId: 'place:bench-8', action: 'place-interact', kind: 'place-object', expiresAtSec: 12.6 };
  const mixedFresh = resolveUnifiedInteractionFrame({
    from, yaw: yawA, nowSec: 12,
    placeCandidate: { place: { id: 'bench-9', x: 0, z: -2, name: '长椅' } },
    streetCandidates: listA,
  });
  const placeReverify = reverifyUnifiedCandidate(placeOnly, mixedFresh, { nowSec: 13 });
  assert.equal(placeReverify.ok, false);
  assert.equal(placeReverify.refreshedCandidate?.targetId, 'place:bench-9');
});

test('R20-G R17-D 门洞竞争不遮蔽、自然物理出门阈值保持 R17 语义', () => {
  const tofu = CATALOG.spots.find(s => s.id === 'pozi-tofu');
  const noodles = VENUES.find(v => v.id === 'pozi-noodles');
  assert.ok(Math.hypot(tofu.x - noodles.door.x, tofu.z - noodles.door.z) < 3.2);

  const from = { x: tofu.x + 1.6, y: 10, z: tofu.z + 1.2 };
  const streetCandidate = { ...tofu, y: 10, distance: Math.hypot(tofu.x - from.x, tofu.z - from.z) };
  const towardTofu = yawToward(from, tofu);
  const towardDoor = yawToward(from, noodles.door);
  const frameTofu = resolveUnifiedInteractionFrame({ from, yaw: towardTofu, venue: { venue: noodles }, streetCandidate, streetCandidates: [streetCandidate] });
  const frameDoor = resolveUnifiedInteractionFrame({ from, yaw: towardDoor, venue: { venue: noodles }, streetCandidate, streetCandidates: [streetCandidate] });
  assert.equal(resolvePrimary(frameTofu).targetId, 'street:pozi-tofu');
  assert.equal(resolvePrimary(frameDoor).targetId, noodles.portalId);
  assert.equal(resolvePrimary(frameDoor).action, 'venue-enter');

  const entrance = { x: 0, z: 0 };
  assert.equal(evaluateThresholdExit({ armed: false }, entrance, { x: 0, z: 0.4 }).reason, 'entry-bounce-guard');
  assert.equal(evaluateThresholdExit({ armed: false }, entrance, { x: 0, z: 2.2 }).armed, true);
  assert.equal(evaluateThresholdExit({ armed: true }, entrance, { x: 0, z: 0.9 }, { x: 0, z: 1 }).shouldExit, false);
  const naturalExit = evaluateThresholdExit({ armed: true }, entrance, { x: 0, z: 0.9 }, { x: 0, z: -1 });
  assert.equal(naturalExit.shouldExit, true);
  assert.equal(naturalExit.reason, 'threshold-walkthrough');
});

test('R20-G createStreetLife 同块重复挂载幂等、释放幂等、重挂不叠加组', () => {
  const drawing = new Proxy({}, { get: (target, key) => target[key] ?? (() => ({ addColorStop() {} })) });
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  try {
    const sl = createStreetLife(CATALOG);
    const entry = { key: '-4_0', ix: -4, iz: 0, originX: -4096, originZ: 0, group: new Group() };
    const chunkSpots = sl.forChunk(entry, 1024);
    assert.ok(chunkSpots.some(s => s.id === 'pozi-tofu'));
    const placements = chunkSpots.map(spot => ({ spot, y: spot.y ?? 10, stools: [] }));
    const root1 = sl.mountChunk(entry, placements);
    const root2 = sl.mountChunk(entry, placements);
    assert.equal(root1, root2);
    assert.equal(entry.group.children.filter(c => c.name === 'street-life').length, 1);
    const expectedIds = chunkSpots.map(s => s.id).sort();
    assert.deepEqual(sl.getStreetLifeSpots().map(s => s.id).sort(), expectedIds);

    assert.equal(sl.releaseChunk(entry.key), true);
    assert.equal(sl.releaseChunk(entry.key), false);
    assert.equal(sl.getStreetLifeSpots().length, 0);

    // World detach disposes group subtree; re-committed entry remounts cleanly once.
    entry.group.remove(root1);
    const root3 = sl.mountChunk(entry, placements);
    assert.notEqual(root3, root1);
    assert.equal(entry.group.children.filter(c => c.name === 'street-life').length, 1);
    assert.equal(sl.getStreetLifeSpots().length, expectedIds.length);
    sl.dispose();
  } finally {
    globalThis.document = oldDocument;
  }
});

test('R20-G 真实现场：冷加载挂载 WP-A 新增点、跨块卸载与返回重挂、近距竞争与夜间零 PointLight', { timeout: 180000 }, async t => {
  const read = name => JSON.parse(readFileSync(new URL(`../data/${name.endsWith('.json') ? name : `${name}.json`}`, import.meta.url), 'utf8'));
  const { buildingExteriors: _exteriors, ...source } = read('world-manifest.json');
  const spots = CATALOG.spots;
  const headBaselineCount = 20; // WP-A 之前目录 20 个；当前联合测试目录 42 个（22 个新增）
  assert.equal(spots.length - headBaselineCount, 22);
  const addedIds = [
    'wuyi-south-tea', 'wuyi-south-bench', 'huangxing-tofu', 'huangxing-bench',
    'huangxing-dock', 'huangxing-bike-dock', 'pozi-bench', 'pozi-dock', 'pozi-bike-dock',
    'dufu-bike-dock', 'juzizhou-tea', 'juzizhou-bench', 'juzizhou-dock', 'juzizhou-bike-dock',
    'yuelu-tea', 'yuelu-bench', 'yuelu-dock', 'yuelu-bike-dock',
    'jiefang-bike-dock', 'taiping-bike-dock', 'fujia-bike-dock', 'xiangjiang-promenade-bike-dock',
  ];
  assert.equal(addedIds.length, 22);

  const poziNeighborhood = ['-5_-1', '-4_-1', '-3_-1', '-5_0', '-4_0', '-3_0', '-5_1', '-4_1', '-3_1'];
  const yueluNeighborhood = ['-8_0', '-7_0', '-6_0', '-8_1', '-7_1', '-6_1', '-8_2', '-7_2', '-6_2'];
  const wantKeys = [...poziNeighborhood, ...yueluNeighborhood];
  const chunks = Object.fromEntries(wantKeys.map(key => [key, read(source.chunks[key].slice(5))]));
  const areas = read('public-areas.json');
  const areaChunks = Object.fromEntries(wantKeys.filter(key => areas.chunks[key]).map(key => [key, areas.chunks[key]]));
  const publicAreas = {
    ...areas,
    chunks: areaChunks,
    areaIds: [...new Set(Object.values(areaChunks).flat().map(area => area.id))],
  };
  const environmentObjects = read('environment-objects.json');
  environmentObjects.activeChunkKeys = [...wantKeys].sort();
  environmentObjects.objects = environmentObjects.objects.filter(r => wantKeys.includes(r.chunkKey));
  environmentObjects.byChunk = Object.fromEntries(Object.entries(environmentObjects.byChunk).filter(([k]) => wantKeys.includes(k)));
  for (const kind of ['tree', 'bench', 'lamp', 'guidepost']) {
    environmentObjects.counts[kind] = environmentObjects.objects.filter(r => r.kind === kind).length;
  }

  const drawing = new Proxy({}, { get: (target, key) => target[key] ?? (() => ({ addColorStop() {} })) });
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => { globalThis.document = oldDocument; });

  let sceneRef = null;
  const rendererFactory = () => ({
    shadowMap: {}, xr: { enabled: false }, capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } },
    getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    getClearColor: c => c.setHex(0), render(scene) { sceneRef = scene; },
    setRenderTarget() {}, clearDepth() {}, setPixelRatio() {}, setSize() {}, dispose() {},
  });
  const sourceModelFactory = options => createSourceModelKit({
    ...options,
    loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
  });

  const tofu = spots.find(s => s.id === 'pozi-tofu');
  const noodles = VENUES.find(v => v.id === 'pozi-noodles');
  const poziStart = { x: tofu.x + 2, z: tofu.z + 2, yaw: 0 };
  const farPose = { x: -6243, z: 1784, yaw: 0 };

  const world = await createWorld({
    canvas: {
      style: {}, width: 800, height: 600,
      ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600, matchMedia: () => ({ matches: false }), navigator: { userAgent: 'node' } } },
    },
    manifest: { ...source, cacheLimit: 9, chunks, start: { x: poziStart.x, z: poziStart.z } },
    streetLifeCatalog: CATALOG,
    publicAreas,
    environmentObjects,
    buildingSourceSha256: areas.sourceSha256,
    rendererFactory,
    sourceModelFactory,
    visualDetails: { renderPages: true, fastWalkExtraction: true, fastStaticBatching: true },
  });
  t.after(() => world.dispose());

  const tick = (n = 4) => { for (let i = 0; i < n; i++) world.update(0.05, {}, false); };
  const settle = async (rounds = 40, ready = () => world.hasBuiltNeighborhood()) => {
    for (let i = 0; i < rounds; i++) {
      tick(2);
      world.pumpStreaming();
      if (i >= 2 && ready()) { tick(2); world.pumpStreaming(); world.render(); return; }
      await new Promise(resolve => setImmediate(resolve));
    }
    world.render();
  };
  const sceneStreetStats = () => {
    world.render();
    let pointLights = 0, groups = 0, parentsWithDuplicates = 0;
    const parents = new Set();
    sceneRef.traverse(node => {
      if (node.isPointLight) pointLights++;
      if (node.name === 'street-life') { groups++; parents.add(node.parent); }
    });
    for (const p of parents) {
      if (p.children.filter(c => c.name === 'street-life').length > 1) parentsWithDuplicates++;
    }
    return { pointLights, groups, parentsWithDuplicates };
  };
  const assertUniqueMountedIds = () => {
    const ids = world.getStreetLifeSpots().map(s => s.id);
    assert.equal(new Set(ids).size, ids.length, 'getStreetLifeSpots 不得出现重复 id');
    return ids;
  };

  await t.test('冷加载：Pozi 社区 18 个 WP-A 新增点各挂载一次且不串 id', async () => {
    assert.equal(await world.restore(poziStart), true);
    await settle();
    assert.equal(world.hasBuiltNeighborhood(), true);
    const ids = assertUniqueMountedIds();
    const poziRegionAdded = addedIds.filter(id => {
      const s = spots.find(x => x.id === id);
      return poziNeighborhood.includes(`${Math.floor(s.x / 1024)}_${Math.floor(s.z / 1024)}`);
    });
    assert.equal(poziRegionAdded.length, 18);
    for (const id of poziRegionAdded) {
      assert.equal(ids.filter(x => x === id).length, 1, `${id} 应恰好挂载一次`);
    }
    const stats = sceneStreetStats();
    assert.equal(stats.parentsWithDuplicates, 0);
    assert.equal(stats.pointLights, 0);
    assert.equal(world.getRenderStats().pointLights, 0);
  });

  await t.test('近距竞争：返回原始 spot.id/spotId、精确距离，门洞不遮蔽，下单与交互不串单', async () => {
    let pose = null;
    for (const r of [1.8, 2.4, 3.0]) {
      for (let i = 0; i < 24 && !pose; i++) {
        const a = (i * Math.PI) / 12;
        const candidatePose = { x: tofu.x + r * Math.sin(a), z: tofu.z - r * Math.cos(a), yaw: 0 };
        candidatePose.yaw = yawToward(candidatePose, tofu);
        if (await world.restore(candidatePose)) {
          tick(3);
          const st = world.getStreetPlayState();
          if (st.candidates.some(c => c.id === 'pozi-tofu')) pose = candidatePose;
        }
      }
      if (pose) break;
    }
    assert.ok(pose, '应找到可达的 pozi-tofu 近距站位');

    await world.restore(pose);
    tick(3);
    const st = world.getStreetPlayState();
    const entry = st.candidates.find(c => c.id === 'pozi-tofu');
    const from = { x: world.getTravelState().x, y: world.getTravelState().groundY, z: world.getTravelState().z };
    assert.equal(entry.spotId, 'pozi-tofu');
    assert.equal(entry.id, 'pozi-tofu');
    assert.ok(Math.abs(entry.distance - Math.hypot(tofu.x - from.x, tofu.z - from.z)) < 1e-9);
    assert.equal(entry.distanceMeters, entry.distance);
    assert.ok(st.candidate && st.candidate.id === st.candidates[0].id);

    const frame = resolveUnifiedInteractionFrame({
      from,
      yaw: pose.yaw,
      venue: { venue: noodles },
      streetCandidate: st.candidate,
      streetCandidates: st.candidates,
    });
    assert.equal(frame.candidates.filter(c => c.targetId === 'street:pozi-tofu').length, 1);
    assert.equal(resolvePrimary(frame).targetId, 'street:pozi-tofu');
    const doorFrame = resolveUnifiedInteractionFrame({
      from,
      yaw: yawToward(from, noodles.door),
      venue: { venue: noodles },
      streetCandidate: st.candidate,
      streetCandidates: st.candidates,
    });
    assert.equal(resolvePrimary(doorFrame).action, 'venue-enter');
    assert.equal(resolvePrimary(doorFrame).targetId, noodles.portalId);
    // 候选仍在池内时重验通过；移出候选池后（如离开范围）绝不回退到门或其他摊位。
    assert.equal(reverifyUnifiedCandidate(frame.primary, doorFrame, { nowSec: doorFrame.nowSec }).ok, true);
    const tofuGoneFrame = resolveUnifiedInteractionFrame({
      from,
      yaw: yawToward(from, noodles.door),
      venue: { venue: noodles },
      streetCandidate: null,
      streetCandidates: st.candidates.filter(c => c.id !== 'pozi-tofu'),
    });
    assert.equal(reverifyUnifiedCandidate(frame.primary, tofuGoneFrame, { nowSec: tofuGoneFrame.nowSec }).refreshedCandidate, null);

    // 显式 interact 传入原始 spot.id 命中精确摊位；未知 id 不串到邻近摊位。
    assert.equal(world.actStreetPlay('interact', 'no-such-stall'), false);
    assert.equal(world.getStreetPlayState().spot, null);
    assert.equal(world.actStreetPlay('interact', 'pozi-tofu'), true);
    const active = world.getStreetPlayState();
    assert.equal(active.spot?.id, 'pozi-tofu');
    assert.equal(active.food?.stallId, 'pozi-tofu');
    const beforeExit = { x: world.getTravelState().x, z: world.getTravelState().z };
    assert.equal(world.actStreetPlay('exit'), true);
    assert.equal(world.getStreetPlayState().spot, null);
    const afterExit = { x: world.getTravelState().x, z: world.getTravelState().z };
    assert.ok(Math.hypot(afterExit.x - beforeExit.x, afterExit.z - beforeExit.z) < 1e-6, 'exit 本身不应推移玩家');
    for (let i = 0; i < 8; i++) world.update(0.05, { forward: 1 }, false);
    const afterWalk = world.getTravelState();
    assert.ok(Math.hypot(afterWalk.x - afterExit.x, afterWalk.z - afterExit.z) > 0.3, '退出后可自然行走');

    // 回到近距站位后 order-start 精确绑定原始 spot.id。
    await world.restore(pose);
    tick(3);
    assert.equal(world.actStreetPlay('order-start', 'pozi-tofu'), true);
    const orderState = world.getStreetPlayState().order;
    assert.equal(orderState.stallId, 'pozi-tofu');
    assert.equal(orderState.order?.stallId, 'pozi-tofu');
    assert.ok(orderState.order?.id.includes(':pozi-tofu:'));
    world.actStreetPlay('order-cancel');
    assert.equal(world.getStreetPlayState().order.phase, 'idle');
  });

  await t.test('serviceId 透传（youlan / orange-isle）与长椅落座退出', async () => {
    for (const [id, expectedService, pose] of [
      ['wuyi-south-tea', 'youlan', { x: -2785, z: 96.4, yaw: Math.PI }],
      ['juzizhou-tea', 'orange-isle', { x: -4298.7672, z: 1160.0376, yaw: Math.PI }],
    ]) {
      assert.equal(await world.restore(pose), true, `${id} 站位 restore 失败`);
      tick(4);
      const st = world.getStreetPlayState();
      const c = st.candidates.find(x => x.id === id);
      assert.ok(c, `${id} 应在候选列表中`);
      assert.equal(c.spotId, id);
      assert.equal(c.serviceId, expectedService);
      assert.ok(Math.abs(c.distance - Math.hypot(c.x - pose.x, c.z - pose.z)) < 1e-9);
      const frame = resolveUnifiedInteractionFrame({
        from: { x: pose.x, y: world.getTravelState().groundY, z: pose.z },
        yaw: pose.yaw,
        streetCandidate: st.candidate,
        streetCandidates: st.candidates,
      });
      const uc = frame.candidates.find(x => x.targetId === `street:${id}`);
      assert.ok(uc, `统一帧应包含 street:${id}`);
      assert.equal(uc.spotId, id);
      assert.equal(uc.serviceId, expectedService);
      assert.equal(uc.distance, c.distance);
    }

    const benchPose = { x: -3104.4816, z: 718.0144, yaw: Math.PI };
    assert.equal(await world.restore(benchPose), true);
    tick(4);
    assert.equal(world.actStreetPlay('interact', 'pozi-bench'), true);
    assert.equal(world.getStreetPlayState().river.phase, 'seated');
    assert.equal(world.actStreetPlay('exit'), true);
    assert.equal(world.getStreetPlayState().spot, null);
    assert.notEqual(world.getStreetPlayState().river.phase, 'seated');
  });

  await t.test('跨块卸载与返回重挂：远块卸载后 Pozi 点释放，返回后每个点恰好重挂一次', async () => {
    assert.equal(await world.restore(poziStart), true);
    await settle();
    assertUniqueMountedIds();
    assert.ok(world.getStreetLifeSpots().some(s => s.id === 'pozi-tofu'));
    const groupsBefore = sceneStreetStats().groups;

    assert.equal(await world.restore(farPose), true);
    await settle(50, () => world.hasBuiltNeighborhood() && world.getStreetLifeSpots().some(s => s.id === 'yuelu-tea'));
    assert.equal(world.hasBuiltNeighborhood(), true);
    const farIds = assertUniqueMountedIds();
    assert.equal(farIds.includes('pozi-tofu'), false, '跨块卸载后 pozi-tofu 应随块释放');
    assert.equal(farIds.includes('wuyi-south-tea'), false);
    assert.equal(farIds.includes('huangxing-tofu'), false);
    for (const id of ['yuelu-tea', 'yuelu-bench', 'yuelu-dock', 'yuelu-bike-dock']) {
      assert.equal(farIds.filter(x => x === id).length, 1, `${id} 在 Yuelu 块应恰好挂载一次`);
    }
    assert.equal(world.findNearbyStreetLife(tofu.x, tofu.z, 20).length, 0);
    assert.equal(sceneStreetStats().parentsWithDuplicates, 0);

    assert.equal(await world.restore(poziStart), true);
    await settle(50, () => world.hasBuiltNeighborhood() && world.getStreetLifeSpots().some(s => s.id === 'pozi-tofu'));
    assert.equal(world.hasBuiltNeighborhood(), true);
    const backIds = assertUniqueMountedIds();
    for (const id of addedIds.filter(id => !id.startsWith('yuelu-'))) {
      assert.equal(backIds.filter(x => x === id).length, 1, `返回重挂后 ${id} 应恰好一次`);
    }
    const afterStats = sceneStreetStats();
    assert.equal(afterStats.groups, groupsBefore, '返回后场景 street-life 组数量应恢复且不叠加');
    assert.equal(afterStats.parentsWithDuplicates, 0);
  });

  await t.test('夜间招牌自发光 uniform 增强且昼夜 PointLight 均为 0', async () => {
    await world.restore(poziStart);
    tick(4);
    world.render();
    let streetMaterial = null;
    sceneRef.traverse(node => {
      if (node.name === 'street-life') {
        const mesh = node.children.find(c => c.isMesh);
        if (mesh && !streetMaterial) streetMaterial = mesh.material;
      }
    });
    assert.ok(streetMaterial, '现场应挂载 street-life 材质');
    const shader = {
      uniforms: {},
      vertexShader: '#include <begin_vertex>',
      fragmentShader: '#include <roughnessmap_fragment>\n#include <emissivemap_fragment>',
    };
    streetMaterial.onBeforeCompile(shader);
    assert.ok(shader.fragmentShader.includes('streetSignGlow'));
    assert.ok(shader.uniforms.streetSignGlow);

    world.setTimeMode('day');
    tick(6);
    const dayGlow = shader.uniforms.streetSignGlow.value;
    assert.equal(sceneStreetStats().pointLights, 0);
    assert.equal(world.getRenderStats().pointLights, 0);

    world.setTimeMode('night');
    tick(10);
    const nightGlow = shader.uniforms.streetSignGlow.value;
    assert.ok(nightGlow > dayGlow, `夜间自发光系数 (${nightGlow}) 应高于白天 (${dayGlow})`);
    assert.equal(sceneStreetStats().pointLights, 0);
    assert.equal(world.getRenderStats().pointLights, 0);
    world.setTimeMode('day');
  });
});
