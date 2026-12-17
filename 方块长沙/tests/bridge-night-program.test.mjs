import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { ARCH_BRIDGES } from '../src/arch-bridge-data.mjs';
import { resolveArchBridgeNightProgram } from '../src/arch-bridges.mjs';
import { createBridgeVoxelDetailLayer } from '../src/bridge-voxel-detail.mjs';
import {
  BRIDGE_ERA_PRESETS,
  BRIDGE_NIGHT_PROVENANCE,
  buildBridgeNightPulseGLSL,
  createBridgeUnderGlowPatches,
  resolveBridgeNightProgram,
  sampleBridgeNightState,
} from '../src/bridge-night-program.mjs';
import { findReservedGLSLWords } from '../src/night-city-atmosphere.mjs';

test('ARCH_BRIDGES preserves exact geometry fields and appends historic nightProgram metadata', () => {
  assert.equal(ARCH_BRIDGES.length, 2);
  const [main, east] = ARCH_BRIDGES;
  assert.equal(main.id, 'orange-main-r168');
  assert.equal(main.spans.length, 17);
  assert.equal(main.coefficient, 2.24);
  assert.equal(east.id, 'orange-east-r170');
  assert.deepEqual(east.spans, [18, 20, 23, 27]);
  assert.equal(east.coefficient, 3.5);

  for (const cfg of ARCH_BRIDGES) {
    assert.ok(cfg.nightProgram && typeof cfg.nightProgram === 'object');
    assert.equal(cfg.nightProgram.era, 'historic');
    assert.equal(cfg.nightProgram.provenance, BRIDGE_NIGHT_PROVENANCE);
    const resolved = resolveArchBridgeNightProgram(cfg);
    assert.equal(resolved.era, 'historic');
    assert.ok(resolved.kelvin < 3500);
  }
});

test('differentiated cross-river bridge night rhythms: historic warm vs modern cool', () => {
  const historic = resolveBridgeNightProgram(ARCH_BRIDGES[0]);
  const modern = resolveBridgeNightProgram({ id: 'yinpenling-bridge', era: 'modern' });

  assert.equal(historic.era, 'historic');
  assert.equal(modern.era, 'modern');
  assert.ok(historic.kelvin < 3500, `historic kelvin should be warm (<3500), got ${historic.kelvin}`);
  assert.ok(modern.kelvin >= 5000, `modern kelvin should be cool (>=5000), got ${modern.kelvin}`);
  assert.notEqual(historic.rhythm, modern.rhythm);

  // Warm arch wash has stronger red than blue; cool arch wash has stronger blue than red.
  const historicWash = new THREE.Color(historic.archWashHex);
  const modernWash = new THREE.Color(modern.archWashHex);
  assert.ok(historicWash.r > historicWash.b, 'historic bridge wash must be warm');
  assert.ok(modernWash.b > modernWash.r, 'modern bridge wash must be cool');

  const dayState = sampleBridgeNightState(modern, { nightFactor: 0, timeSec: 4.0 });
  assert.equal(dayState.lampEmissiveIntensity, 0);
  assert.equal(dayState.archWashIntensity, 0);
  assert.equal(dayState.waterGlowIntensity, 0);

  const nightState = sampleBridgeNightState(modern, { nightFactor: 1, timeSec: 4.0, weather: 'rain' });
  assert.ok(nightState.lampEmissiveIntensity > 0);
  assert.ok(nightState.archWashIntensity > 0);
  assert.ok(nightState.waterGlowIntensity > 0);
  assert.ok(BRIDGE_ERA_PRESETS.historic && BRIDGE_ERA_PRESETS.modern);
});

test('under-bridge emissive patch floodlight simulation uses pure emissive + bloom with 0 PointLight', () => {
  const spans = [
    { start: { x: 0, y: 18, z: 0 }, end: { x: 76, y: 18, z: 0 }, width: 18, rise: 7.5 },
    { start: { x: 76, y: 18, z: 0 }, end: { x: 152, y: 18, z: 0 }, width: 18, rise: 7.5 },
  ];

  const patches = createBridgeUnderGlowPatches({
    bridgeSpans: spans,
    bridgeId: 'orange-main-r168',
    era: 'historic',
    qualityTier: 'high',
    nightFactor: 0,
  });

  try {
    let lightCount = 0;
    patches.group.traverse((node) => {
      if (node.isLight || node.isPointLight) lightCount++;
      assert.equal(node.userData.decorative, true);
    });
    assert.equal(lightCount, 0, 'under-bridge floodlight simulation must use 0 lights');

    const dayStats = patches.getStats();
    assert.equal(dayStats.drawCalls, 1);
    assert.equal(dayStats.patchCount, 12); // 2 spans * 3 patches * 2 (soffit + water)
    assert.equal(dayStats.opacity, 0);
    assert.equal(patches.group.visible, false);

    patches.update({ nightFactor: 1, timeSec: 2.5, weather: 'clear' });
    const nightStats = patches.getStats();
    assert.equal(patches.group.visible, true);
    assert.ok(nightStats.opacity > 0);

    // Bridge voxel detail layer accepts modern/historic era cleanly within <= 3 draw calls.
    const modernDetail = createBridgeVoxelDetailLayer({
      bridgeSpans: spans,
      bridgeId: 'fuyuanlu-bridge',
      era: 'modern',
      qualityTier: 'medium',
      nightFactor: 1,
    });
    try {
      const stats = modernDetail.getStats();
      assert.ok(stats.drawCalls <= 3);
      assert.equal(stats.nightProgram.era, 'modern');
      assert.equal(modernDetail.materials.lampHeads.emissive.getHex(), BRIDGE_ERA_PRESETS.modern.lampHex);
    } finally {
      modernDetail.dispose();
    }
  } finally {
    patches.dispose();
  }
  assert.equal(patches.getStats().disposed, true);
});

test('GLSL bridge pulse helpers, null/NaN defense, and 0 PointLight / 0 rAF redlines', async () => {
  const glsl = buildBridgeNightPulseGLSL();
  assert.ok(glsl.code.includes('bnEvalBridgeRhythm'));
  assert.ok(glsl.code.includes('bnEvalBridgeUnderGlow'));
  assert.deepEqual(findReservedGLSLWords(glsl.code), []);

  assert.doesNotThrow(() => resolveBridgeNightProgram(null));
  assert.doesNotThrow(() => resolveBridgeNightProgram(undefined));
  assert.doesNotThrow(() => sampleBridgeNightState(null, { nightFactor: NaN, timeSec: NaN }));
  const emptyPatches = createBridgeUnderGlowPatches(null);
  assert.equal(emptyPatches.getStats().patchCount, 0);
  emptyPatches.dispose();

  for (const rel of ['../src/bridge-night-program.mjs', '../src/bridge-voxel-detail.mjs', '../src/arch-bridges.mjs']) {
    const raw = await readFile(new URL(rel, import.meta.url), 'utf8');
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
    assert.equal([...src.matchAll(/\bPointLight\b/g)].length, 0, `${rel} must have 0 PointLight`);
    assert.equal([...src.matchAll(/\brequestAnimationFrame\b/g)].length, 0, `${rel} must have 0 requestAnimationFrame`);
  }
});
