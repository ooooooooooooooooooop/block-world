import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createStreetSemanticsLayer } from '../src/street-semantics.mjs';

function createChangshaSampleNetwork() {
  // Realistic urban Changsha intersection grid:
  // - Wuyi Avenue (primary, 4-lane two-way, East-West along z = 0)
  // - Huangxing Road (primary, 4-lane two-way, North-South along x = 0)
  // - Cai'e Road (secondary, 2-lane two-way, North-South along x = 90)
  // - Jiefang West Road (secondary, 2-lane two-way, East-West along z = 75)
  // - Side Street (tertiary, 2-lane two-way, connecting x = 0..90 at z = -65)
  // - Alley (residential, 6m wide, x = -70..0 at z = 75)
  // - Non-motor pedestrian footway & underground tunnel (must be ignored)
  const roads = [
    {
      id: '184960601',
      sourceKey: 'way/184960601',
      name: '五一大道',
      kind: 'primary',
      width: 14,
      sourceTags: { highway: 'primary', lanes: '4' },
      nativeNodeIds: ['n_w1', 'n_ix_center', 'n_ix_east', 'n_e2'],
      points: [
        { x: -80, y: 42, z: 0 },
        { x: 0, y: 42, z: 0 },
        { x: 90, y: 42.5, z: 0 },
        { x: 160, y: 43, z: 0 },
      ],
    },
    {
      id: '184960602',
      sourceKey: 'way/184960602',
      name: '黄兴路',
      kind: 'primary',
      width: 12,
      sourceTags: { highway: 'primary', lanes: '4' },
      nativeNodeIds: ['n_n1', 'n_ix_north', 'n_ix_center', 'n_ix_south', 'n_s2'],
      points: [
        { x: 0, y: 42, z: -120 },
        { x: 0, y: 42, z: -65 },
        { x: 0, y: 42, z: 0 },
        { x: 0, y: 42, z: 75 },
        { x: 0, y: 42, z: 140 },
      ],
    },
    {
      id: '184960603',
      sourceKey: 'way/184960603',
      name: '蔡锷路',
      kind: 'secondary',
      width: 10,
      sourceTags: { highway: 'secondary', lanes: '4' },
      nativeNodeIds: ['n_cn', 'n_ix_east', 'n_ix_se', 'n_cs'],
      points: [
        { x: 90, y: 42.5, z: -65 },
        { x: 90, y: 42.5, z: 0 },
        { x: 90, y: 42.5, z: 75 },
        { x: 90, y: 42.5, z: 130 },
      ],
    },
    {
      id: '184960604',
      sourceKey: 'way/184960604',
      name: '解放西路',
      kind: 'secondary',
      width: 9.5,
      sourceTags: { highway: 'secondary', lanes: '2' },
      points: [
        [-75, 42, 75],
        [0, 42, 75],
        [90, 42.5, 75],
        [150, 42.5, 75],
      ],
    },
    {
      id: '184960605',
      sourceKey: 'way/184960605',
      name: '支路北段',
      kind: 'tertiary',
      width: 7.5,
      sourceTags: { highway: 'tertiary', lanes: '2' },
      points: [
        { x: 0, y: 42, z: -65 },
        { x: 90, y: 42.5, z: -65 },
      ],
    },
    {
      id: '184960606',
      sourceKey: 'way/184960606',
      name: '支路单行道',
      kind: 'unclassified',
      width: 6.8,
      sourceTags: { highway: 'unclassified', oneway: 'yes', lanes: '2' },
      points: [
        { x: -80, y: 42, z: 0 },
        { x: -80, y: 42, z: 75 },
      ],
    },
    // Non-motor footway (must NOT receive motor markings or crosswalks)
    {
      id: 'foot-901',
      sourceKey: 'way/foot-901',
      kind: 'footway',
      width: 3,
      points: [
        { x: -200, y: 42, z: -200 },
        { x: -120, y: 42, z: -200 },
      ],
    },
    // Underground tunnel (must NOT receive surface markings)
    {
      id: 'tunnel-902',
      sourceKey: 'way/tunnel-902',
      kind: 'primary',
      width: 12,
      tunnel: true,
      elevationMode: 'tunnel',
      points: [
        { x: -200, y: 30, z: -150 },
        { x: -100, y: 30, z: -150 },
      ],
    },
  ];

  const crossings = [
    // Legitimate mid-block OSM crossing on Wuyi Avenue
    { id: 'osm-crossing-1', x: 45, z: 0, sourceRoadIds: ['way/184960601'] },
    // Fabricated off-road crossing far from any road (MUST be rejected)
    { id: 'fake-crossing-offroad', x: 520, z: -480, sourceRoadIds: ['way/nonexistent'] },
  ];

  const sampleGroundY = (x, z) => 42 + x * 0.004 + z * 0.001;
  return { roads, crossings, sampleGroundY };
}

test('street semantics achieves >=90% coverage, 100% crosswalk provenance, <=4 draw calls, 0 raycast hits, 0 PointLights', () => {
  const { roads, crossings, sampleGroundY } = createChangshaSampleNetwork();
  const validRoadIds = new Set(roads.map((r) => r.sourceKey));

  const layer = createStreetSemanticsLayer({
    roads,
    crossings,
    sampleGroundY,
    qualityTier: 'high',
  });

  try {
    const { stats, group, crosswalks, intersections } = layer;

    // 1. Coverage >= 90% on eligible & major roads
    assert.ok(stats.eligibleRoadCount >= 6, 'should include all 6 surface motor roads');
    assert.ok(stats.markingCoverage >= 0.9, `expected >= 90% coverage, got ${(stats.markingCoverage * 100).toFixed(1)}%`);
    assert.ok(stats.majorMarkingCoverage >= 0.9, `expected >= 90% major coverage, got ${(stats.majorMarkingCoverage * 100).toFixed(1)}%`);

    // 2. Real intersections detected & crosswalks 100% traceable to sourceRoadIds
    assert.ok(intersections.length >= 4, `expected >= 4 real intersections, got ${intersections.length}`);
    assert.ok(crosswalks.length >= 8, `expected >= 8 crosswalks, got ${crosswalks.length}`);
    for (const cw of crosswalks) {
      assert.ok(Array.isArray(cw.sourceRoadIds) && cw.sourceRoadIds.length > 0, `crosswalk ${cw.id} missing sourceRoadIds`);
      for (const rid of cw.sourceRoadIds) {
        assert.ok(validRoadIds.has(rid), `crosswalk ${cw.id} references unknown road ${rid}`);
      }
    }

    // Legitimate mid-block crossing included; fabricated off-road crossing rejected
    assert.ok(crosswalks.some((cw) => cw.id === 'osm-crossing-1'), 'valid mid-block crossing should be generated');
    assert.ok(!crosswalks.some((cw) => cw.id === 'fake-crossing-offroad'), 'off-road crossing must be rejected');

    // 3. Draw calls <= 4 (<= 2 markings + <= 2 furniture/signals)
    assert.ok(stats.drawCalls > 0 && stats.drawCalls <= 4, `expected 1..4 draw calls, got ${stats.drawCalls}`);
    assert.equal(group.children.length, stats.drawCalls);
    assert.ok(stats.markingsCount > 0, 'should generate road markings');
    assert.ok(stats.arrowCount > 0, 'should generate directional lane arrows');
    assert.ok(stats.treePitCount > 0, 'should generate stone tree pits');
    assert.ok(stats.curbCount > 0, 'should generate low curb dividers');
    assert.ok(stats.signalPoleCount > 0, 'should generate cantilever traffic signal poles');
    assert.ok(stats.signalHeadCount > 0, 'should generate HDR signal light heads');

    // 4. Decorative userData, zero PointLights, zero raycast hits on all nodes
    let pointLights = 0;
    let meshCount = 0;
    const assertDecorative = (obj) => {
      assert.equal(obj.userData.decorative, true, `${obj.name} missing userData.decorative`);
      assert.equal(obj.userData.decorativeVisual, true, `${obj.name} missing userData.decorativeVisual`);
      assert.equal(obj.userData.derivedFrom, 'road-network', `${obj.name} missing derivedFrom`);
    };
    assertDecorative(group);
    group.traverse((obj) => {
      assertDecorative(obj);
      if (obj.isPointLight) pointLights += 1;
      if (obj.isMesh) {
        meshCount += 1;
        assert.equal(obj.isInstancedMesh, true, `${obj.name} must be InstancedMesh`);
      }
    });
    assert.equal(pointLights, 0, 'must create 0 PointLights');
    assert.equal(stats.pointLightCount, 0);
    assert.ok(meshCount <= 4);

    // Raycast test directly over crosswalks, arrows, and signal poles -> must hit 0
    group.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster();
    const probePoints = [
      [0, 0],
      [45, 0],
      [crosswalks[0].x, crosswalks[0].z],
      [90, 0],
    ];
    for (const [px, pz] of probePoints) {
      raycaster.set(new THREE.Vector3(px, 80, pz), new THREE.Vector3(0, -1, 0));
      const hits = raycaster.intersectObject(group, true);
      assert.equal(hits.length, 0, `raycast at (${px}, ${pz}) must return 0 hits`);
    }

    // 5. PolygonOffset on markings material to prevent Z-fighting
    const markingsMesh = group.children.find((m) => m.name === 'street-semantics-markings');
    assert.ok(markingsMesh, 'markings mesh must exist');
    assert.equal(markingsMesh.material.polygonOffset, true);
  } finally {
    layer.dispose();
  }
});

test('street semantics update responds to rain/night glow and qualityTier, and dispose releases all GPU resources', () => {
  const { roads, crossings, sampleGroundY } = createChangshaSampleNetwork();
  const layer = createStreetSemanticsLayer({
    roads,
    crossings,
    sampleGroundY,
    qualityTier: 'high',
  });

  const trackedGeometries = new Set();
  const trackedMaterials = new Set();
  let disposedGeoCount = 0;
  let disposedMatCount = 0;

  for (const child of layer.group.children) {
    if (child.geometry && !trackedGeometries.has(child.geometry)) {
      trackedGeometries.add(child.geometry);
      const orig = child.geometry.dispose.bind(child.geometry);
      child.geometry.dispose = () => {
        disposedGeoCount += 1;
        orig();
      };
    }
    if (child.material && !trackedMaterials.has(child.material)) {
      trackedMaterials.add(child.material);
      const orig = child.material.dispose.bind(child.material);
      child.material.dispose = () => {
        disposedMatCount += 1;
        orig();
      };
    }
  }

  // Dry day baseline
  layer.update({ glow: 0, weather: 'clear', qualityTier: 'high' });
  const dayState = layer.state;
  const highTotalInstances = layer.group.children.reduce((acc, m) => acc + m.count, 0);

  // Wet night boost (SSR wet paint + HDR signal heads)
  layer.update({ glow: 1.0, weather: 'rain', qualityTier: 'high' });
  const rainNightState = layer.state;
  assert.ok(rainNightState.markingRoughness < dayState.markingRoughness, 'rain should lower marking roughness for wet reflections');
  assert.ok(rainNightState.markingEmissiveIntensity > dayState.markingEmissiveIntensity, 'night rain should gently boost marking readability');
  assert.ok(rainNightState.signalGain > dayState.signalGain, 'night rain should boost HDR signal emissive gain');

  // Quality tier scaling reduces instance count without exceeding 4 draw calls
  layer.update({ qualityTier: 'low' });
  const lowTotalInstances = layer.group.children.reduce((acc, m) => acc + m.count, 0);
  assert.ok(lowTotalInstances > 0 && lowTotalInstances < highTotalInstances, 'low tier should reduce non-essential instances');

  // Dispose releases every geometry and material cleanly and is idempotent
  layer.dispose();
  assert.equal(layer.disposed, true);
  assert.equal(layer.group.children.length, 0);
  assert.equal(disposedGeoCount, trackedGeometries.size, 'all geometries must be disposed');
  assert.equal(disposedMatCount, trackedMaterials.size, 'all materials must be disposed');

  // Repeated dispose & update after dispose are safe no-ops
  layer.dispose();
  layer.update({ glow: 0.5, weather: 'rain', qualityTier: 'medium' });
  assert.equal(disposedGeoCount, trackedGeometries.size);
});

test('street semantics never fabricates crosswalks when given empty or non-motor roads', () => {
  const layer = createStreetSemanticsLayer({
    roads: [
      { id: 'p1', kind: 'footway', points: [{ x: 0, y: 0, z: 0 }, { x: 40, y: 0, z: 0 }] },
      { id: 'p2', kind: 'pedestrian', points: [{ x: 20, y: 0, z: -20 }, { x: 20, y: 0, z: 20 }] },
    ],
    crossings: [{ id: 'orphan', x: 20, z: 0, sourceRoadIds: ['p1'] }],
    sampleGroundY: () => 0,
  });

  try {
    assert.equal(layer.stats.eligibleRoadCount, 0);
    assert.equal(layer.crosswalks.length, 0);
    assert.equal(layer.intersections.length, 0);
    assert.equal(layer.stats.drawCalls, 0);
    assert.equal(layer.group.children.length, 0);
  } finally {
    layer.dispose();
  }
});

test('street semantics validates every declared sourceRoadId for existence and spatial proximity', () => {
  const baseRoads = [
    {
      id: 'a',
      kind: 'primary',
      width: 12,
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 100, y: 0, z: 0 },
      ],
    },
    {
      id: 'b',
      kind: 'primary',
      width: 12,
      points: [
        { x: 0, y: 0, z: 100 },
        { x: 100, y: 0, z: 100 },
      ],
    },
    {
      id: 'c',
      kind: 'secondary',
      width: 8,
      points: [
        { x: 0, y: 0, z: 3 },
        { x: 100, y: 0, z: 3 },
      ],
    },
  ];

  // All invalid / mixed-bogus / distant-road declarations must produce 0 crosswalks
  const invalidCases = [
    { id: 'bogus-only', x: 50, z: 0, sourceRoadIds: ['bogus'] },
    { id: 'empty-declared', x: 55, z: 0, sourceRoadIds: [] },
    { id: 'mixed-bogus', x: 60, z: 0, sourceRoadIds: ['a', 'bogus'] },
    { id: 'mixed-empty-string', x: 65, z: 0, sourceRoadIds: ['a', ''] },
    { id: 'mixed-non-string', x: 70, z: 0, sourceRoadIds: ['a', null] },
    { id: 'mixed-distant-road', x: 75, z: 0, sourceRoadIds: ['a', 'b'] },
    { id: 'alias-bogus', x: 80, z: 0, roadId: 'bogus' },
  ];

  const rejectedLayer = createStreetSemanticsLayer({
    roads: baseRoads,
    crossings: invalidCases,
    sampleGroundY: () => 0,
  });

  try {
    assert.equal(rejectedLayer.intersections.length, 0);
    assert.equal(
      rejectedLayer.crosswalks.length,
      0,
      'crossings with bogus, empty, mixed-bogus, or distant sourceRoadIds must all be rejected'
    );
  } finally {
    rejectedLayer.dispose();
  }

  // Valid crossings where EVERY declared sourceRoadId exists and is spatially within tolerance
  const validLayer = createStreetSemanticsLayer({
    roads: baseRoads,
    crossings: [
      { id: 'valid-single', x: 30, z: 0, sourceRoadIds: ['a'] },
      { id: 'valid-multi-parallel', x: 60, z: 1.5, sourceRoadIds: ['c', 'a'] },
    ],
    sampleGroundY: () => 0,
  });

  try {
    assert.equal(validLayer.intersections.length, 0);
    assert.equal(validLayer.crosswalks.length, 2);

    const single = validLayer.crosswalks.find((cw) => cw.id === 'valid-single');
    assert.ok(single, 'valid single-road crossing should be generated');
    assert.deepEqual(single.sourceRoadIds, ['a']);

    const multi = validLayer.crosswalks.find((cw) => cw.id === 'valid-multi-parallel');
    assert.ok(multi, 'valid multi-road crossing within tolerance of all declared roads should be generated');
    assert.deepEqual(multi.sourceRoadIds, ['a', 'c']);
  } finally {
    validLayer.dispose();
  }
});
