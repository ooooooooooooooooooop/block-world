import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  isHistoricAlley,
  intersectionSignalAxis,
  intersectionSignalPhase,
  computeHistoricBollardSites,
  computeDrainageGrateSites,
  computeBusBayCurbMarks,
  addEyeLevelStreetscape,
} from '../src/eye-level-streetscape.mjs';
import {
  MICRO_DETAIL_SPECS,
  describeTreePitDetailBoxes,
  describeDrainGrateBoxes,
  describeBollardCapBoxes,
  describeAwningRibBoxes,
  describeMicroDetailBatches,
  createStreetscapeKit,
} from '../src/streetscape-details.mjs';
import { createStreetSemanticsLayer } from '../src/street-semantics.mjs';

function countPointLights(root) {
  let count = 0;
  if (!root || typeof root.traverse !== 'function') return 0;
  root.traverse((obj) => {
    if (obj.isPointLight) count += 1;
  });
  return count;
}

function makeMicroEntry() {
  return {
    key: 'wave3_test',
    originX: 0,
    originZ: 0,
    terrain: { size: 256 },
    group: new THREE.Group(),
    roads: [
      {
        id: 'alley-1',
        sourceKey: 'way/alley-1',
        name: '太平街',
        kind: 'pedestrian',
        width: 6,
        points: [
          { x: 20, y: 10, z: 30 },
          { x: 90, y: 10, z: 30 },
        ],
      },
      {
        id: 'arterial-1',
        sourceKey: 'way/arterial-1',
        name: '五一大道',
        kind: 'primary',
        width: 12,
        crossSection: {
          bands: [
            { role: 'carriageway', min: -6, max: 6, y: 0 },
            { role: 'sidewalk', side: 'right', min: 6, max: 9.2, y: 0.15, guideStrip: { min: 7.4, max: 7.8 } },
            { role: 'sidewalk', side: 'left', min: -9.2, max: -6, y: 0.15, guideStrip: { min: -7.8, max: -7.4 } },
          ],
        },
        points: [
          { x: 16, y: 10, z: 120 },
          { x: 220, y: 10, z: 120 },
        ],
      },
    ],
    buildings: [
      {
        id: 'shop-1',
        minY: 10,
        maxY: 22,
        height: 12,
        polygon: [
          [40, 140],
          [72, 140],
          [72, 160],
          [40, 160],
        ],
      },
    ],
  };
}

test('eye-level-streetscape: null/NaN defense and unchanged signal phase API', () => {
  assert.equal(isHistoricAlley(null), false);
  assert.equal(isHistoricAlley({ name: '太平街', width: NaN }), false);
  assert.equal(isHistoricAlley({ name: '太平街', width: 6 }), true);

  assert.deepEqual(computeHistoricBollardSites(null), []);
  assert.deepEqual(computeHistoricBollardSites({ roads: [{ width: NaN, points: [{ x: NaN, z: 0 }, { x: 10, z: 0 }] }] }), []);
  assert.deepEqual(computeDrainageGrateSites(undefined), []);
  assert.deepEqual(computeDrainageGrateSites({ roads: null }), []);
  assert.deepEqual(computeBusBayCurbMarks(null), []);
  assert.deepEqual(computeBusBayCurbMarks({ roads: [] }, { shelters: [{ x: NaN, z: 10 }] }), []);

  // Guard unchanged intersectionSignalAxis & intersectionSignalPhase contracts
  assert.equal(intersectionSignalAxis(1, 0), 'x');
  assert.equal(intersectionSignalAxis(0, 1), 'z');
  assert.equal(intersectionSignalPhase(0, 'x'), 'green');
  assert.equal(intersectionSignalPhase(17, 'x'), 'amber');
  assert.equal(intersectionSignalPhase(25, 'x'), 'red');
  assert.equal(intersectionSignalPhase(0, 'z'), 'red');
  assert.equal(intersectionSignalPhase(20, 'z'), 'green');
});

test('eye-level-streetscape: narrow 1.6m sidewalk enforces guideStrip and walking clearance for bollards', () => {
  const narrowHistoricEntry = {
    key: 'narrow_sidewalk_test',
    originX: 0,
    originZ: 0,
    terrain: { size: 256 },
    roads: [
      {
        id: 'pozi-narrow',
        sourceKey: 'way/pozi-narrow',
        name: '坡子街',
        kind: 'pedestrian',
        width: 6,
        crossSection: {
          bands: [
            { role: 'carriageway', min: -3, max: 3, y: 0 },
            // 1.6m narrow sidewalk (< 1.8m) with tactile guideStrip near inner/mid band
            { role: 'sidewalk', side: 'right', min: 3, max: 4.6, y: 0.12, guideStrip: { min: 3.15, max: 3.55 } },
            // 1.6m narrow sidewalk (< 1.8m) with tactile guideStrip near outer edge (must block bollard)
            { role: 'sidewalk', side: 'left', min: -4.6, max: -3, y: 0.12, guideStrip: { min: -4.75, max: -4.35 } },
          ],
        },
        points: [
          { x: 20, y: 10, z: 30 },
          { x: 90, y: 10, z: 30 },
        ],
      },
      {
        id: 'local-narrow',
        sourceKey: 'way/local-narrow',
        name: '普通窄巷',
        kind: 'residential',
        width: 6,
        crossSection: {
          bands: [
            { role: 'carriageway', min: -3, max: 3, y: 0 },
            { role: 'sidewalk', side: 'right', min: 3, max: 4.6, y: 0.12, guideStrip: { min: 3.4, max: 3.8 } },
            { role: 'sidewalk', side: 'left', min: -4.6, max: -3, y: 0.12, guideStrip: { min: -3.8, max: -3.4 } },
          ],
        },
        points: [
          { x: 20, y: 10, z: 100 },
          { x: 90, y: 10, z: 100 },
        ],
      },
    ],
  };

  const bollards = computeHistoricBollardSites(narrowHistoricEntry, { heightAt: () => 10, clear: () => true });
  const poziBollards = bollards.filter((b) => b.road === 'way/pozi-narrow');
  assert.ok(poziBollards.length > 0, 'right side with outer clearance should still place historic stone bollards');
  for (const b of poziBollards) {
    const lateral = b.z - 30;
    assert.ok(lateral > 4.6, `stone bollard must stay outside 1.6m sidewalk, got lateral=${lateral}`);
    assert.ok(
      lateral - b.depth / 2 - 0.12 > 3.55,
      `stone bollard must stay clear of right guideStrip [3.15, 3.55], got lateral=${lateral}`
    );
    assert.notEqual(b.side, -1, 'left side with outer-edge guideStrip must be blocked');
  }
  assert.equal(
    bollards.some((b) => b.road === 'way/local-narrow'),
    false,
    'non-historic < 1.8m narrow sidewalk must not place iron bollards'
  );
});

test('eye-level-streetscape: deterministic bollards, drainage grates, bus-bay curb marks and clearance checks', () => {
  const entry = makeMicroEntry();
  const opts = { heightAt: () => 10, clear: () => true };

  const bollardsA = computeHistoricBollardSites(entry, opts);
  const bollardsB = computeHistoricBollardSites(entry, opts);
  assert.deepEqual(bollardsA, bollardsB, 'bollard placement must be deterministic');
  assert.ok(bollardsA.some((b) => b.kind === 'stone-bollard' && b.road === 'way/alley-1'), 'historic alley gets stone bollards');
  assert.ok(bollardsA.some((b) => b.kind === 'iron-bollard' && b.road === 'way/arterial-1'), 'wide sidewalk gets iron bollards');
  assert.ok(bollardsA.every((b) => b.estimated === true));

  // Reserved clearance blocks conflicting spots
  const blockedBollards = computeHistoricBollardSites(entry, {
    ...opts,
    reserved: (x, z) => Math.hypot(x - bollardsA[0].x, z - bollardsA[0].z) < 1.5,
  });
  assert.equal(
    blockedBollards.some((b) => Math.hypot(b.x - bollardsA[0].x, b.z - bollardsA[0].z) < 0.5),
    false,
    'reserved clearance must reject conflicting bollard'
  );

  // Drainage grates & inspection manhole covers
  const gratesA = computeDrainageGrateSites(entry, opts);
  const gratesB = computeDrainageGrateSites(entry, opts);
  assert.deepEqual(gratesA, gratesB, 'drainage placement must be deterministic');
  assert.ok(gratesA.some((g) => g.kind === 'drainage-grate'));
  assert.ok(gratesA.some((g) => g.kind === 'manhole-cover'));
  assert.ok(gratesA.every((g) => g.estimated === true && Number.isFinite(g.x) && Number.isFinite(g.y) && Number.isFinite(g.z)));

  // Bus bay curb marks require real shelters/busStops (never fabricated)
  assert.deepEqual(computeBusBayCurbMarks(entry, opts), []);
  const shelter = { id: 'bus-1', road: 'way/arterial-1', x: 110, z: 130 };
  const curbMarksA = computeBusBayCurbMarks(entry, { ...opts, shelters: [shelter] });
  const curbMarksB = computeBusBayCurbMarks(entry, { ...opts, shelters: [shelter] });
  assert.deepEqual(curbMarksA, curbMarksB);
  assert.ok(curbMarksA.length >= 4, 'bus bay should produce yellow/black curb mark segments');
  assert.ok(curbMarksA.every((m) => m.estimated === true && m.shelterId === 'bus-1'));

  // addEyeLevelStreetscape keeps { props, signals } and exposes details without throwing
  const accents = [];
  const res = addEyeLevelStreetscape(entry, {
    accents,
    heightAt: () => 10,
    clear: () => true,
  });
  assert.ok(Array.isArray(res.props) && Array.isArray(res.signals));
  assert.ok(res.details && Array.isArray(res.details.bollards) && Array.isArray(res.details.drainageGrates));
  assert.ok(accents.length > 0);
});

test('streetscape-details: micro-detail descriptors, shared worldShared materials and 0 PointLights', () => {
  // Null / NaN defense
  assert.deepEqual(describeTreePitDetailBoxes(null), { curbBoxes: [], grateBoxes: [], estimated: true });
  assert.deepEqual(describeTreePitDetailBoxes({ x: NaN, y: 10, z: 0 }), { curbBoxes: [], grateBoxes: [], estimated: true });
  assert.deepEqual(describeDrainGrateBoxes(undefined), []);
  assert.deepEqual(describeBollardCapBoxes({ x: 1, y: NaN, z: 2 }), []);
  assert.deepEqual(describeAwningRibBoxes(null), []);
  assert.deepEqual(describeMicroDetailBatches(null), []);
  assert.deepEqual(describeMicroDetailBatches({}, null), []);
  assert.deepEqual(describeMicroDetailBatches({}, 123), []);
  assert.ok(
    Array.isArray(describeMicroDetailBatches({ bollards: [{ kind: 'stone-bollard', x: 18, y: 10, z: 24, height: 0.68 }] }, null)),
    'describeMicroDetailBatches(sources, null) must not throw'
  );
  assert.equal(MICRO_DETAIL_SPECS.treePitCurb.estimated, true);

  const sources = {
    treePits: [{ x: 10, y: 10, z: 20, yaw: 0, size: 1.35 }],
    drainGrates: [{ x: 15, y: 10, z: 22, tx: 1, tz: 0, barCount: 4 }],
    bollards: [
      { kind: 'stone-bollard', x: 18, y: 10, z: 24, height: 0.68 },
      { kind: 'iron-bollard', x: 22, y: 10, z: 24, height: 0.86 },
    ],
    awnings: [{ x: 30, y: 13.25, z: 26, ry: 0, sx: 1.15, sz: 4.5 }],
  };

  const dummyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const kit = createStreetscapeKit({
    surfaces: { texture: () => dummyTex },
    createMaterial: (color, opts = {}) => new THREE.MeshLambertMaterial({ color, ...opts }),
  });

  const batchDescA = kit.describeMicroDetailBatches(sources, { originX: 0, originZ: 0 });
  const batchDescB = kit.describeMicroDetailBatches(sources, { originX: 0, originZ: 0 });
  assert.equal(batchDescA.length, 2, 'should batch stone and metal micro-details into 2 shared-material groups');
  assert.equal(batchDescA[0].items.length, batchDescB[0].items.length);
  assert.equal(batchDescA[1].items.length, batchDescB[1].items.length);
  for (const b of batchDescA) {
    assert.equal(b.estimated, true);
    assert.equal(b.pointLightCount, 0);
    assert.equal(b.material.userData.worldShared, true, 'must reuse worldShared material');
  }

  const microMeshes = kit.buildMicroDetailMeshes(sources, { originX: 0, originZ: 0 });
  assert.equal(microMeshes.length, 2);
  for (const mesh of microMeshes) {
    assert.equal(mesh.isInstancedMesh, true);
    assert.equal(mesh.material.userData.worldShared, true);
    assert.equal(mesh.userData.pointLightCount, 0);
    assert.equal(countPointLights(mesh), 0);
    mesh.geometry.dispose();
  }

  // Full buildChunkDetails includes tree pit curbs/grates & awning ribs within draw call budget
  const entry = makeMicroEntry();
  const details = kit.buildChunkDetails(entry, {
    heightAt: () => 10,
    buildingsAt: () => false,
    waterAt: () => false,
  });
  assert.ok(details.counts.drawCalls <= 7, `drawCalls must stay <= 7, got ${details.counts.drawCalls}`);
  assert.ok(details.microDetails.treePitCurbs > 0, 'should emit granite tree pit curb strips');
  assert.ok(details.microDetails.treePitGrates > 0, 'should emit cast-iron tree pit grates');
  assert.equal(details.microDetails.pointLightCount, 0);
  assert.equal(countPointLights(details.group), 0, 'must create 0 PointLights');

  for (const child of details.group.children) child.geometry?.dispose?.();
  kit.dispose();
  dummyTex.dispose();
});

test('street-semantics: advance warning diamonds, bike-lane dashes, school/hospital slow zones & backward compat', () => {
  const roads = [
    {
      id: 'wuyi-main',
      sourceKey: 'way/wuyi-main',
      name: '五一大道',
      kind: 'primary',
      width: 14,
      sourceTags: { highway: 'primary', lanes: '4', cycleway: 'lane' },
      nativeNodeIds: ['n1', 'n_ix', 'n2'],
      points: [
        { x: -100, y: 40, z: 0 },
        { x: 0, y: 40, z: 0 },
        { x: 100, y: 40, z: 0 },
      ],
    },
    {
      id: 'xiangya-rd',
      sourceKey: 'way/xiangya-rd',
      name: '湘雅医院门前路',
      kind: 'secondary',
      width: 10,
      sourceTags: { highway: 'secondary', lanes: '2' },
      nativeNodeIds: ['n3', 'n_ix', 'n4'],
      points: [
        { x: 0, y: 40, z: -90 },
        { x: 0, y: 40, z: 0 },
        { x: 0, y: 40, z: 90 },
      ],
    },
  ];

  const slowZones = [
    { id: 'school-1', kind: 'school', x: -55, z: 0, roadId: 'way/wuyi-main' },
    { id: 'fake-far-hospital', kind: 'hospital', x: 999, z: 999 },
    { id: 'bad-nan', kind: 'school', x: NaN, z: 0 },
    null,
  ];

  const layer = createStreetSemanticsLayer({
    roads,
    crossings: [{ id: 'mid-1', x: 55, z: 0, sourceRoadIds: ['way/wuyi-main'] }],
    slowZones,
    sampleGroundY: () => 40,
    qualityTier: 'high',
    originX: NaN,
    originZ: undefined,
  });

  try {
    assert.equal(layer.group.name, 'street-semantics-layer');
    const childNames = new Set(layer.group.children.map((c) => c.name));
    assert.ok(childNames.has('street-semantics-markings'));
    assert.ok(childNames.has('street-semantics-arrows'));
    assert.ok(layer.stats.drawCalls <= 4, `drawCalls must stay <= 4, got ${layer.stats.drawCalls}`);
    assert.equal(layer.stats.pointLightCount, 0);
    assert.equal(countPointLights(layer.group), 0);

    assert.ok(layer.stats.pedestrianDiamondCount >= 4, 'should emit GB 5768.3 pedestrian warning diamonds');
    assert.ok(layer.stats.bikeLaneDashCount > 0, 'should emit non-motorized bike-lane dashed dividers');
    assert.ok(layer.stats.slowZoneCount >= 2, 'should emit authored-local school zone & inferred hospital zone');

    const authoredSchool = layer.slowZones.find((z) => z.id === 'school-1');
    assert.ok(authoredSchool && authoredSchool.provenance === 'authored-local' && authoredSchool.estimated === true);
    assert.equal(layer.slowZones.some((z) => z.id === 'fake-far-hospital'), false, 'off-road slow zone must be rejected');
    assert.ok(layer.slowZones.some((z) => z.kind === 'hospital' && z.provenance === 'estimated-road-tag'));
  } finally {
    layer.dispose();
  }
});
