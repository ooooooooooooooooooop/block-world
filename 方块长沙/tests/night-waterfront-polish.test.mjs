import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { sampleTimeOfDay } from '../src/time-of-day.mjs';
import { resolveCityLighting } from '../src/city-lighting.mjs';
import {
  createRiverBoatSystem,
  evaluateRiverBoatLightingCurve,
} from '../src/river-boats.mjs';
import {
  CHANGSHA_NEON_PALETTE,
  createNeonTrim,
  evaluateNeonRhythm,
} from '../src/neon-trim.mjs';

function makeBoatTestHarness() {
  const worldRoot = new THREE.Group();
  const routePlan = {
    chunkSize: 32,
    waterSource: 'xiangjiang-test',
    routes: [
      {
        id: 'east-test',
        boats: 2,
        length: 24,
        speed: 1.2,
        arc: [[4, 4, 0], [10, 4, 6], [10, 10, 12], [4, 10, 18], [4, 4, 24]],
      },
    ],
  };
  const water = {
    sourceKey: routePlan.waterSource,
    polygon: [[0, 0], [16, 0], [16, 16], [0, 16]],
    surface: { mode: 'level', level: 0 },
  };
  const frame = {
    cameraWorld: { x: 6, z: 6 },
    renderOriginX: 0,
    renderOriginZ: 0,
    loadedEntries: new Map([['0_0', { water: [water] }]]),
  };
  const system = createRiverBoatSystem({ worldRoot, routePlan, quality: 'high' });
  const boatRoot = worldRoot.children[0];
  return { worldRoot, boatRoot, system, frame };
}

test('river boats illuminate warmly at 19.05h blue hour, ramp smoothly into night, and turn off at 12.0h noon', (t) => {
  const sNoon = sampleTimeOfDay(12.0, 'clear', resolveCityLighting);
  const sSunset = sampleTimeOfDay(17.5, 'clear', resolveCityLighting);
  const sBlueStart = sampleTimeOfDay(18.5, 'clear', resolveCityLighting);
  const sBlueHero = sampleTimeOfDay(19.05, 'clear', resolveCityLighting);
  const sNight = sampleTimeOfDay(21.5, 'clear', resolveCityLighting);

  const cNoon = evaluateRiverBoatLightingCurve(sNoon);
  const cSunset = evaluateRiverBoatLightingCurve(sSunset);
  const cBlueStart = evaluateRiverBoatLightingCurve(sBlueStart);
  const cBlueHero = evaluateRiverBoatLightingCurve(sBlueHero);
  const cNight = evaluateRiverBoatLightingCurve(sNight);

  // Daytime (12.0h) completely off.
  assert.equal(cNoon.active, false);
  assert.equal(cNoon.deckGlow, 0);
  assert.equal(cNoon.navGlow, 0);
  assert.equal(cNoon.cabinWindowGlow, 0);

  // Monotonic progression from sunset -> 18.5h -> 19.05h blue hour -> 21.5h night.
  assert.ok(cSunset.active && cSunset.deckGlow > 0.4);
  assert.ok(cBlueStart.deckGlow > cSunset.deckGlow);
  assert.ok(cBlueHero.deckGlow > cBlueStart.deckGlow && cBlueHero.deckGlow >= 1.8);
  assert.ok(cBlueHero.navGlow > cBlueStart.navGlow && cBlueHero.navGlow >= 2.1);
  assert.ok(cBlueHero.cabinWindowGlow > cBlueStart.cabinWindowGlow && cBlueHero.cabinWindowGlow >= 1.3);
  assert.ok(cNight.deckGlow >= cBlueHero.deckGlow);
  assert.ok(cNight.navGlow >= cBlueHero.navGlow);
  assert.ok(cNight.cabinWindowGlow >= cBlueHero.cabinWindowGlow);

  // Null / NaN defense.
  assert.deepEqual(evaluateRiverBoatLightingCurve(null).active, false);
  assert.deepEqual(evaluateRiverBoatLightingCurve({ hour: NaN, glow: { boat: NaN } }).active, false);

  // Live InstancedMesh system integration.
  const { boatRoot, system, frame } = makeBoatTestHarness();
  t.after(() => system.dispose());

  const cabins = boatRoot.getObjectByName('cabins');
  const deckLights = boatRoot.getObjectByName('deck lights');
  const navLights = boatRoot.getObjectByName('navigation lights');

  // Verify cabin shader hook injects masked window emission uniform.
  const mockShader = {
    uniforms: {},
    vertexShader: '#include <common>\n#include <begin_vertex>',
    fragmentShader: '#include <common>\n#include <color_fragment>\n#include <emissivemap_fragment>',
  };
  cabins.material.onBeforeCompile(mockShader);
  assert.ok(mockShader.uniforms.uCabinWindowGlow);
  assert.ok(mockShader.fragmentShader.includes('uCabinWindowGlow'));
  assert.ok(mockShader.fragmentShader.includes('boatWindowMask'));

  // 19.05h blue hour: deck lights, nav lights, and cabin windows are all clearly lit.
  system.setLightingSample(sBlueHero);
  system.sync(frame);
  assert.equal(deckLights.visible, true);
  assert.ok(deckLights.count > 0);
  assert.equal(navLights.visible, true);
  assert.ok(navLights.count > 0);
  assert.ok(deckLights.material.color.r >= 1.8);
  assert.ok(navLights.material.color.r >= 2.1);
  assert.equal(cabins.material.emissiveIntensity, cBlueHero.cabinWindowGlow);
  assert.equal(cabins.material.userData.cabinWindowUniform.value, cBlueHero.cabinWindowGlow);

  // 12.0h noon: lights automatically switch off and cabin window glow drops to 0.
  system.setLightingSample(sNoon);
  system.sync(frame);
  assert.equal(deckLights.visible, false);
  assert.equal(deckLights.count, 0);
  assert.equal(navLights.visible, false);
  assert.equal(navLights.count, 0);
  assert.equal(cabins.material.emissiveIntensity, 0);
  assert.equal(cabins.material.userData.cabinWindowUniform.value, 0);

  // Zero light objects in the scene graph.
  boatRoot.traverse((node) => {
    assert.equal(Boolean(node.isLight), false, 'river boat graph must not contain any Light');
  });
});

test('neon-trim provides Changsha skyline color layers, bounded night breathing rhythm, and reduced-motion stability', () => {
  assert.ok(CHANGSHA_NEON_PALETTE.warmAmberGold);
  assert.ok(CHANGSHA_NEON_PALETTE.xiangjiangCyan);
  assert.ok(CHANGSHA_NEON_PALETTE.ifsViolet);
  assert.ok(CHANGSHA_NEON_PALETTE.ifsMagenta);

  // Pulse & flow bounds across time, phase, and segment indices.
  let minPulse = Infinity;
  let maxPulse = -Infinity;
  for (let t = 0; t <= 30; t += 0.35) {
    for (const isCrown of [true, false]) {
      const r = evaluateNeonRhythm({ timeSeconds: t, hour: 19.05, phase: 1.2, segmentIndex: 3, isCrown });
      assert.ok(r.pulse >= 0.86 && r.pulse <= 1.14, `pulse out of bounds: ${r.pulse}`);
      assert.ok(r.flowMix >= 0 && r.flowMix <= 0.35, `flowMix out of bounds: ${r.flowMix}`);
      assert.ok(r.blueHourWarmth > 0.85, `expected strong blue-hour warmth at 19.05h, got ${r.blueHourWarmth}`);
      minPulse = Math.min(minPulse, r.pulse);
      maxPulse = Math.max(maxPulse, r.pulse);
    }
  }
  assert.ok(maxPulse - minPulse > 0.08, 'breathing rhythm should visibly oscillate within gentle bounds');

  // Deep night has 0 blue-hour warmth lift; reducedMotion locks pulse=1 and flowMix=0.
  const deepNight = evaluateNeonRhythm({ timeSeconds: 5, hour: 22.5, isCrown: true });
  assert.equal(deepNight.blueHourWarmth, 0);
  const reduced = evaluateNeonRhythm({ timeSeconds: 5, hour: 19.05, isCrown: true, reducedMotion: true });
  assert.equal(reduced.pulse, 1);
  assert.equal(reduced.flowMix, 0);

  // Layered instanced colors & updateRhythm retain HDR peak bounds [3.5, 7.5] and single-batch geometry.
  const span = (x, y) => ({ start: [x, y, 200], end: [x + 20, y, 200] });
  const root = new THREE.Group();
  root.userData.facadeReliefEdges = [
    {
      buildingId: 'wuyi-ifs-tower',
      family: 'commercial',
      edges: { crown: [span(100, 56)], bands: [span(100, 12), span(100, 44)], corners: [[100, 56, 200]] },
    },
    {
      buildingId: 'binjiang-finance-tower',
      family: 'office',
      edges: { crown: [span(126, 48)], bands: [span(126, 10), span(126, 36)], corners: [[126, 48, 200]] },
    },
  ];
  const trim = createNeonTrim(root, { originX: 100, originZ: 200 });
  assert.ok(trim);
  trim.sync(100, 200, 'high', 0.92, { hour: 19.05, timeSeconds: 0 });
  assert.equal(trim.mesh.visible, true);
  assert.equal(trim.mesh.count, 8);

  const readColors = () => {
    const out = [];
    const c = new THREE.Color();
    for (let i = 0; i < trim.mesh.count; i++) {
      trim.mesh.getColorAt(i, c);
      const peak = Math.max(c.r, c.g, c.b);
      assert.ok(peak >= 3.5 && peak <= 7.5, `instance ${i} peak ${peak} outside [3.5, 7.5]`);
      out.push([c.r, c.g, c.b]);
    }
    return out;
  };

  const t0Colors = readColors();
  // Distinct color layers between crown (index 0) and upper-band accent (index 1).
  const hueDiff = Math.hypot(
    t0Colors[0][0] - t0Colors[1][0],
    t0Colors[0][1] - t0Colors[1][1],
    t0Colors[0][2] - t0Colors[1][2],
  );
  assert.ok(hueDiff > 0.5, 'crown and upper band should have distinct skyline color layers');

  trim.updateRhythm(4.2, { hour: 19.05 });
  const t1Colors = readColors();
  const delta = Math.hypot(
    t1Colors[0][0] - t0Colors[0][0],
    t1Colors[0][1] - t0Colors[0][1],
    t1Colors[0][2] - t0Colors[0][2],
  );
  assert.ok(delta > 0.05, 'updateRhythm should gently animate skyline neon colors over time');

  root.traverse((node) => {
    assert.equal(Boolean(node.isLight), false, 'neon-trim graph must not contain any Light');
  });
  trim.mesh.geometry.dispose();
  trim.mesh.material.dispose();
});

test('strict zero PointLight and zero requestAnimationFrame redline in river-boats and neon-trim', async () => {
  for (const rel of ['../src/river-boats.mjs', '../src/neon-trim.mjs']) {
    const src = await readFile(new URL(rel, import.meta.url), 'utf8');
    assert.equal(/\bPointLight\b/.test(src), false, `${rel} must contain 0 PointLight`);
    assert.equal(/THREE\.\w*Light\b/.test(src), false, `${rel} must contain 0 THREE.*Light`);
    assert.equal(/\brequestAnimationFrame\b/.test(src), false, `${rel} must contain 0 requestAnimationFrame`);
  }
});
