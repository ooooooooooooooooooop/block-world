import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  STALL_KINDS,
  STALL_PREFABS,
  STALL_LIMITS,
  createOldStreetStalls,
} from '../src/old-street-stalls.mjs';
import { getHeatSourceOffset } from '../src/old-street-vignettes.mjs';

const SAMPLE_SITES = [
  { id: 'pozi-noodle', kind: 'noodle-steam', position: [-3096, 52.0, 718], facing: 0.4, seed: 2801, estimated: true },
  { id: 'pozi-tofu', kind: 'stinky-tofu-smoke', position: [-3090, 52.0, 725], facing: -1.1, seed: 2802, estimated: true },
  { id: 'pozi-bbq', kind: 'bbq-charcoal', position: [-3085, 52.0, 734], facing: 2.1, seed: 2803, estimated: true },
  { id: 'pozi-perf', kind: 'street-performer', style: 'changsha-tanci', position: [-3101, 52.0, 728], facing: 1.2, seed: 2804, estimated: true },
  { id: 'taiping-baba', kind: 'sugar-oil-baba', position: [-3093, 52.0, 720], facing: -0.6, seed: 2805, estimated: true },
  { id: 'taiping-tea', kind: 'teahouse-zipai', activity: 'zipai', position: [-3099, 52.0, 722], facing: -1.5, seed: 2807, estimated: true },
  { id: 'taiping-erhu', kind: 'street-performer', style: 'erhu', position: [-3103, 52.0, 730], facing: 0.3, seed: 2808, estimated: true },
  { id: 'taiping-guitar', kind: 'street-performer', style: 'guitar', position: [-3105, 52.0, 732], facing: 0.0, seed: 2809, estimated: true },
];

test('source redlines: zero Lights, zero forbidden APIs, zero tourism terms', () => {
  const source = readFileSync(new URL('../src/old-street-stalls.mjs', import.meta.url), 'utf8');
  const forbiddenTokens = [
    ['Point', 'Light'].join(''),
    ['Spot', 'Light'].join(''),
    ['Directional', 'Light'].join(''),
    ['Ambient', 'Light'].join(''),
    ['Hemisphere', 'Light'].join(''),
    ['request', 'Animation', 'Frame'].join(''),
    ['set', 'Interval'].join(''),
    ['set', 'Timeout'].join(''),
  ];
  for (const tok of forbiddenTokens) {
    assert.equal(source.includes(tok), false, `Forbidden token found: ${tok}`);
  }
  assert.doesNotMatch(source, /\b(?:window|document)\b/);
  const imports = [...source.matchAll(/^\s*import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ['./old-street-vignettes.mjs', './quality-governor.mjs', 'three']);
});

test('DrawCall <= 3, zero Lights, and every stall kind has >= 25 open parts and distinct closed form', () => {
  assert.equal(STALL_LIMITS.instances, 1200);
  assert.equal(STALL_KINDS.length, 6);

  for (const kind of STALL_KINDS) {
    const prefab = STALL_PREFABS[kind];
    assert.ok(prefab, `Missing prefab for ${kind}`);
    const openNonRain = prefab.open.filter((p) => !p.rainOnly);
    assert.ok(openNonRain.length >= 25, `${kind} open parts (${openNonRain.length}) must be >= 25`);
    assert.notEqual(prefab.open.length, prefab.closed.length, `${kind} closed form should differ from open`);
    assert.equal(prefab.closed.some((p) => p.shape === 'glow'), false, `${kind} closed form must turn off glow`);
  }

  const stalls = createOldStreetStalls({ sites: SAMPLE_SITES, quality: 'high' });
  let lightCount = 0;
  let meshCount = 0;
  stalls.root.traverse((obj) => {
    if (obj.isLight) lightCount++;
    if (obj.isMesh) {
      meshCount++;
      assert.equal(obj.isInstancedMesh, true, 'all stall meshes must be InstancedMesh');
    }
  });
  assert.equal(lightCount, 0);
  assert.ok(meshCount <= 3 && meshCount >= 1, `DrawCall mesh count must be <= 3, got ${meshCount}`);

  stalls.update(0.016, { hour: 19.5, weather: 'clear', cameraPosition: { x: -3096, y: 53.7, z: 725 } });
  const state = stalls.getState();
  assert.ok(state.counts.total > 0 && state.counts.total <= STALL_LIMITS.instances);
  stalls.dispose();
});

test('instanceMatrix is untouched when state does not change, and updates on open/closed, rain, and LOD transitions', () => {
  const sites = [
    { id: 's-tofu', kind: 'stinky-tofu-smoke', position: [0, 0, 0], facing: 0, seed: 1 },
    { id: 's-bbq', kind: 'bbq-charcoal', position: [6, 0, 0], facing: 0, seed: 2 },
  ];
  const stalls = createOldStreetStalls({ sites, quality: 'high' });
  const body = stalls.root.getObjectByName('stall-body');
  const round = stalls.root.getObjectByName('stall-round');
  const glow = stalls.root.getObjectByName('stall-glow');

  // First update at 19:30 (both open, near)
  stalls.update(0.016, { hour: 19.5, weather: 'clear', cameraPosition: { x: 0, y: 1.7, z: 8 } });
  const vBody1 = body.instanceMatrix.version;
  const vRound1 = round.instanceMatrix.version;
  const vGlow1 = glow.instanceMatrix.version;
  const openCount = stalls.getState().counts.total;
  assert.ok(glow.count >= 2, 'glow should be active when open');

  // Repeated updates with unchanged state must NOT write instanceMatrix
  for (let i = 0; i < 10; i++) {
    stalls.update(0.016, { hour: 19.5, weather: 'clear', cameraPosition: { x: 0.5, y: 1.7, z: 8.5 } });
  }
  assert.equal(body.instanceMatrix.version, vBody1, 'body instanceMatrix must not update when state is unchanged');
  assert.equal(round.instanceMatrix.version, vRound1, 'round instanceMatrix must not update when state is unchanged');
  assert.equal(glow.instanceMatrix.version, vGlow1, 'glow instanceMatrix must not update when state is unchanged');

  // Rain toggle should update instanceMatrix (adds rain tarp)
  stalls.update(0.016, { hour: 19.5, weather: 'rain', cameraPosition: { x: 0, y: 1.7, z: 8 } });
  assert.ok(body.instanceMatrix.version > vBody1, 'rain change must update body instanceMatrix');
  assert.ok(stalls.getState().counts.total > openCount, 'rain weather should add rain tarp instances');

  // Closed hour (05:00): both closed, glow count becomes 0, stall remains visible
  stalls.update(0.016, { hour: 5.0, weather: 'clear', cameraPosition: { x: 0, y: 1.7, z: 8 } });
  assert.equal(glow.count, 0, 'closed stalls must turn off glow');
  assert.ok(body.count > 0, 'closed stalls must remain visible');

  stalls.dispose();
});

test('LOD radius (near < 60m, mid 60..160m, culled > 160m) and low-tier contour-only near LOD', () => {
  const sites = [{ id: 's-noodle', kind: 'noodle-steam', position: [0, 0, 0], facing: 0, seed: 10 }];
  const stalls = createOldStreetStalls({ sites, quality: 'high' });

  stalls.update(0.016, { hour: 8.0, weather: 'clear', cameraPosition: { x: 0, y: 1.7, z: 20 } });
  const nearCount = stalls.getState().counts.total;
  assert.equal(stalls.getState().sites[0].lod, 'near');
  assert.ok(nearCount >= 25);

  stalls.update(0.016, { hour: 8.0, weather: 'clear', cameraPosition: { x: 0, y: 1.7, z: 100 } });
  const midCount = stalls.getState().counts.total;
  assert.equal(stalls.getState().sites[0].lod, 'mid');
  assert.ok(midCount > 0 && midCount < nearCount, `mid LOD (${midCount}) should be contour-only (< ${nearCount})`);

  stalls.update(0.016, { hour: 8.0, weather: 'clear', cameraPosition: { x: 0, y: 1.7, z: 200 } });
  assert.equal(stalls.getState().sites[0].lod, 'culled');
  assert.equal(stalls.getState().counts.total, 0);

  // Low quality: near uses contour-only ('mid'), >= 60m culled
  stalls.setQuality('low');
  stalls.update(0.016, { hour: 8.0, weather: 'clear', cameraPosition: { x: 0, y: 1.7, z: 20 } });
  assert.equal(stalls.getState().sites[0].lod, 'mid');
  assert.equal(stalls.getState().counts.total, midCount);

  stalls.update(0.016, { hour: 8.0, weather: 'clear', cameraPosition: { x: 0, y: 1.7, z: 75 } });
  assert.equal(stalls.getState().sites[0].lod, 'culled');
  assert.equal(stalls.getState().counts.total, 0);

  stalls.dispose();
});

test('groundAt snapping within +-1.5m and rejecting out-of-range deltas, footprints count, determinism, no NaN, idempotent dispose', () => {
  const sites = [
    { id: 'snap-ok', kind: 'sugar-oil-baba', position: [10, 50.0, 20], facing: 0.7, seed: 100 },
    { id: 'snap-far', kind: 'teahouse-zipai', position: [30, 50.0, 20], facing: -0.5, seed: 101 },
  ];
  const groundAt = (x) => (x < 20 ? 50.85 : 53.2);

  const a = createOldStreetStalls({ sites, quality: 'high', groundAt });
  const b = createOldStreetStalls({ sites, quality: 'high', groundAt });

  a.update(0.016, { hour: 15.5, weather: 'clear', cameraPosition: { x: 15, y: 52, z: 25 } });
  b.update(0.016, { hour: 15.5, weather: 'clear', cameraPosition: { x: 15, y: 52, z: 25 } });

  const stateA = a.getState();
  assert.equal(stateA.sites[0].snapped, true);
  assert.equal(stateA.sites[0].baseY, 50.85);
  assert.equal(stateA.sites[1].snapped, false);
  assert.equal(stateA.sites[1].baseY, 50.0);

  const fpA = a.getFootprints();
  const fpB = b.getFootprints();
  assert.equal(fpA.length, sites.length);
  assert.deepEqual(fpA, fpB);
  for (const fp of fpA) {
    assert.ok(Number.isFinite(fp.x) && Number.isFinite(fp.z));
    assert.ok(fp.halfAlong > 0 && fp.halfAcross > 0);
    assert.ok(fp.maxY > fp.minY);
  }

  // Determinism and zero NaN in instanceMatrix
  const bodyA = a.root.getObjectByName('stall-body');
  const bodyB = b.root.getObjectByName('stall-body');
  assert.equal(bodyA.count, bodyB.count);
  const mA = new THREE.Matrix4();
  const mB = new THREE.Matrix4();
  for (let i = 0; i < bodyA.count; i++) {
    bodyA.getMatrixAt(i, mA);
    bodyB.getMatrixAt(i, mB);
    for (let j = 0; j < 16; j++) {
      assert.ok(Number.isFinite(mA.elements[j]), 'matrix element must be finite');
      assert.equal(mA.elements[j], mB.elements[j], 'deterministic output must match');
    }
  }

  // Idempotent dispose
  a.dispose();
  a.dispose();
  a.update(0.016, { hour: 15.5, weather: 'clear', cameraPosition: { x: 15, y: 52, z: 25 } });
  assert.equal(a.getState().disposed, true);
  assert.deepEqual(a.getFootprints(), []);
  b.dispose();
});

test('heat source top center aligns with getHeatSourceOffset within < 0.05m for all thermal stalls', () => {
  const thermalKinds = [
    'noodle-steam',
    'stinky-tofu-smoke',
    'sugar-oil-baba',
    'bbq-charcoal',
    'teahouse-zipai',
  ];
  for (const kind of thermalKinds) {
    const heatPart = STALL_PREFABS[kind].open.find((p) => p.heatSource);
    assert.ok(heatPart, `Missing heatSource part in ${kind}`);
    const topCenter = [
      heatPart.pos[0],
      heatPart.pos[1] + heatPart.size[1] * 0.5,
      heatPart.pos[2],
    ];
    const [ox, oy, oz] = getHeatSourceOffset(kind);
    const dist = Math.hypot(topCenter[0] - ox, topCenter[1] - oy, topCenter[2] - oz);
    assert.ok(dist < 0.05, `${kind} heatSource top center (${topCenter}) deviates from getHeatSourceOffset (${[ox, oy, oz]}) by ${dist}m`);
  }
});
