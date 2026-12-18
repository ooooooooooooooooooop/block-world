import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { ARCH_BRIDGES } from '../src/arch-bridge-data.mjs';
import {
  applyArchBridgeNightAccent,
  assembleArchBridges,
  evaluateArchBridgeNightAccent,
} from '../src/arch-bridges.mjs';
import { prepareRoadSection } from '../src/road-sections.mjs';

function assertFiniteAccent(accent) {
  assert.ok(accent && typeof accent === 'object');
  for (const key of ['ribGoldGlow', 'deckRailGlow', 'pierReflectionBias']) {
    assert.ok(
      Number.isFinite(accent[key]) && accent[key] >= 0 && accent[key] <= 1,
      `expected ${key} in [0, 1], got ${accent[key]}`,
    );
  }
  assert.ok(
    Number.isInteger(accent.accentHex) && accent.accentHex >= 0 && accent.accentHex <= 0xffffff,
    `expected 24-bit integer accentHex, got ${accent.accentHex}`,
  );
}

function hexChannels(hex) {
  return {
    r: (hex >> 16) & 0xff,
    g: (hex >> 8) & 0xff,
    b: hex & 0xff,
  };
}

test('daytime hours (8.0h-17.0h including noon 12.0h) zero out arch bridge night accent', () => {
  for (const hour of [8.0, 10.5, 12.0, 14.5, 17.0]) {
    for (const weather of ['clear', 'rain', 'storm', 'fog', 'mist']) {
      const accent = evaluateArchBridgeNightAccent(hour, weather);
      assertFiniteAccent(accent);
      assert.deepEqual(accent, {
        ribGoldGlow: 0,
        deckRailGlow: 0,
        pierReflectionBias: 0,
        accentHex: 0,
      }, `expected zero accent at ${hour}h (${weather})`);
    }
  }
});

test('19.05h blue hour and 20.0h-23.5h night outline warm amber-gold ribs and subtle deck railing glow', () => {
  const blueHour = evaluateArchBridgeNightAccent(19.05, 'clear');
  const earlyDusk = evaluateArchBridgeNightAccent(18.0, 'clear');
  const evening = evaluateArchBridgeNightAccent(20.5, 'clear');
  const lateNight = evaluateArchBridgeNightAccent(23.5, 'clear');

  for (const sample of [blueHour, earlyDusk, evening, lateNight]) {
    assertFiniteAccent(sample);
    assert.ok(sample.ribGoldGlow > 0);
    assert.ok(sample.deckRailGlow > 0);
    assert.ok(sample.pierReflectionBias > 0);
    assert.ok(sample.ribGoldGlow > sample.deckRailGlow, 'arch ribs should lead hierarchy over deck rail micro-glow');

    const { r, g, b } = hexChannels(sample.accentHex);
    assert.ok(r > g && g > b, `expected warm amber-gold hex, got #${sample.accentHex.toString(16)}`);
  }

  assert.ok(blueHour.ribGoldGlow > evening.ribGoldGlow, '19.05h blue hour should peak above steady night');
  assert.ok(blueHour.ribGoldGlow > earlyDusk.ribGoldGlow, '19.05h blue hour should peak above early dusk');
  assert.ok(blueHour.deckRailGlow > evening.deckRailGlow);
  assert.ok(blueHour.pierReflectionBias > evening.pierReflectionBias);
  assert.ok(evening.ribGoldGlow >= 0.5 && evening.ribGoldGlow <= 0.65);
  assert.ok(lateNight.ribGoldGlow > 0.45 && lateNight.ribGoldGlow <= evening.ribGoldGlow);
});

test('rain, storm, fog, and mist softly attenuate arch bridge glow to prevent bloom overexposure', () => {
  for (const hour of [19.05, 22.0]) {
    const clear = evaluateArchBridgeNightAccent(hour, 'clear');
    const mist = evaluateArchBridgeNightAccent(hour, 'mist');
    const fog = evaluateArchBridgeNightAccent(hour, 'fog');
    const rain = evaluateArchBridgeNightAccent(hour, 'rain');
    const storm = evaluateArchBridgeNightAccent(hour, 'storm');

    for (const dampened of [mist, fog, rain, storm]) {
      assertFiniteAccent(dampened);
      assert.ok(dampened.ribGoldGlow > 0 && dampened.ribGoldGlow < clear.ribGoldGlow);
      assert.ok(dampened.deckRailGlow > 0 && dampened.deckRailGlow < clear.deckRailGlow);
      assert.ok(dampened.pierReflectionBias > 0 && dampened.pierReflectionBias < clear.pierReflectionBias);
    }

    assert.ok(storm.ribGoldGlow < rain.ribGoldGlow, 'storm should attenuate more than rain');
    assert.ok(fog.ribGoldGlow < mist.ribGoldGlow, 'fog should attenuate more than mist');
    assert.deepEqual(evaluateArchBridgeNightAccent(hour, { type: 'rain' }), rain);
    assert.deepEqual(evaluateArchBridgeNightAccent(hour, { mode: 'fog' }), fog);
  }
});

test('invalid inputs safely zero out and cyclic hours wrap cleanly', () => {
  assert.deepEqual(evaluateArchBridgeNightAccent(), {
    ribGoldGlow: 0,
    deckRailGlow: 0,
    pierReflectionBias: 0,
    accentHex: 0,
  });

  for (const badHour of [NaN, Infinity, -Infinity, null, undefined, '19.05', {}, true, []]) {
    const accent = evaluateArchBridgeNightAccent(badHour, 'clear');
    assertFiniteAccent(accent);
    assert.deepEqual(accent, {
      ribGoldGlow: 0,
      deckRailGlow: 0,
      pierReflectionBias: 0,
      accentHex: 0,
    });
  }

  const ref = evaluateArchBridgeNightAccent(19.05, 'clear');
  assert.deepEqual(evaluateArchBridgeNightAccent(19.05 - 24, 'clear'), ref);
  assert.deepEqual(evaluateArchBridgeNightAccent(19.05 + 48, 'clear'), ref);
  for (const fallbackWeather of [null, undefined, 42, {}, '   ', 'unknown']) {
    assert.deepEqual(evaluateArchBridgeNightAccent(19.05, fallbackWeather), ref);
  }
});

test('applyArchBridgeNightAccent and assembleArchBridges integrate safely with 0 added DrawCalls and 0 PointLights', async () => {
  // Zero-arg safe call
  assert.deepEqual(applyArchBridgeNightAccent(), {
    ribGoldGlow: 0,
    deckRailGlow: 0,
    pierReflectionBias: 0,
    accentHex: 0,
  });

  const structureMat = new THREE.MeshStandardMaterial({ color: 0xa2a398 });
  const ribMat = new THREE.MeshStandardMaterial({ color: 0xa2a398, emissive: 0xffbf75, emissiveIntensity: 0 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x8d9298, emissive: 0xffbf75, emissiveIntensity: 0 });

  const blueAccent = applyArchBridgeNightAccent(
    { archRibMaterial: ribMat, deckRailMaterial: railMat },
    { hour: 19.05, weather: 'clear' },
  );
  assert.equal(ribMat.emissiveIntensity, blueAccent.ribGoldGlow);
  assert.equal(ribMat.emissive.getHex(), blueAccent.accentHex);
  assert.equal(railMat.emissiveIntensity, blueAccent.deckRailGlow);
  assert.equal(railMat.emissive.getHex(), blueAccent.accentHex);

  const rainAccent = applyArchBridgeNightAccent(ribMat, { hour: 19.05, weather: 'rain' });
  assert.ok(ribMat.emissiveIntensity < blueAccent.ribGoldGlow);
  assert.equal(ribMat.emissiveIntensity, rainAccent.ribGoldGlow);

  applyArchBridgeNightAccent({ archRibMaterial: ribMat, deckRailMaterial: railMat }, { hour: 12.0, weather: 'clear' });
  assert.equal(ribMat.emissiveIntensity, 0);
  assert.equal(railMat.emissiveIntensity, 0);

  // Assemble a synthetic arch bridge with and without night hour; verify 0 added DrawCalls and 0 PointLights.
  const spec = {
    ...ARCH_BRIDGES[0],
    id: 'synthetic-night-craft-bridge',
    hostRoad: 'test-night-host',
    spans: [30, 40, 30],
    coefficient: 3.5,
    startInset: 10,
    endInset: 10,
    ribOffsets: [-3, 3],
    ribWidth: 0.8,
    centreOffset: 0,
    pierWidth: 9,
    pierLegOffset: 2,
    stationAdjustments: {},
    supportRiseLimits: {},
    pierLegOffsets: {},
    sectionTaper: undefined,
  };
  const makeEntry = () => {
    const e = { originX: 0, originZ: 0, terrain: { size: 1024 }, group: new THREE.Group(), roads: [] };
    e.roads = [prepareRoadSection({
      id: spec.hostRoad,
      kind: 'primary',
      width: 8,
      bridge: true,
      sourceLength: 120,
      stations: [0, 60, 120],
      points: [{ x: 100, y: 20, z: 100 }, { x: 136, y: 21, z: 148 }, { x: 172, y: 22, z: 196 }],
    }, e)];
    return e;
  };

  const baseline = makeEntry();
  const lit = makeEntry();
  try {
    assembleArchBridges(baseline, [spec], { groundAt: () => 2, material: structureMat, archRibMaterial: ribMat });
    const evidence = assembleArchBridges(lit, [spec], {
      groundAt: () => 2,
      material: structureMat,
      archRibMaterial: ribMat,
      deckRailMaterial: railMat,
      hour: 19.05,
      weather: 'clear',
    });

    assert.equal(lit.group.children.length, baseline.group.children.length, 'must not add DrawCalls');
    assert.equal(structureMat.emissive.getHex(), 0, 'structure material remains unlit');
    assert.equal(ribMat.emissiveIntensity, blueAccent.ribGoldGlow);
    assert.equal(railMat.emissiveIntensity, blueAccent.deckRailGlow);
    assert.deepEqual(evidence[0].nightAccent, blueAccent);
    assert.deepEqual(lit.archBridgeNightAccent, blueAccent);
    assert.equal(lit.archBridgeDeckRailMaterial, railMat);

    // Verify real spandrel-arch meshes from assembleArchBridges bind deckRailMaterial with 0 added DrawCalls
    const actualKinds = new Set(lit.group.children.map((m) => m.userData?.walkSolid?.kind));
    assert.ok(actualKinds.has('spandrel-arch'), 'expected real spandrel-arch parts in assembled bridge');
    assert.equal(actualKinds.has('deck-rail'), false, 'createArchBridgeParts does not emit a fake deck-rail kind');

    const railMeshes = lit.group.children.filter((m) => m.userData?.walkSolid?.kind === 'spandrel-arch');
    assert.ok(railMeshes.length > 0, 'expected real spandrel-arch meshes to exist');
    for (const mesh of railMeshes) {
      assert.equal(mesh.material, railMat, `expected ${mesh.name} to bind deckRailMaterial`);
    }
    const ribMeshes = lit.group.children.filter((m) => m.userData?.walkSolid?.kind === 'arch-rib');
    assert.ok(ribMeshes.length > 0, 'expected arch-rib meshes to exist');
    for (const mesh of ribMeshes) {
      assert.equal(mesh.material, ribMat, `expected ${mesh.name} to bind archRibMaterial`);
    }
    const structureMeshes = lit.group.children.filter((m) => {
      const kind = m.userData?.walkSolid?.kind;
      return kind !== 'arch-rib' && kind !== 'spandrel-arch';
    });
    assert.ok(structureMeshes.length > 0, 'expected structural bridge meshes to remain');
    for (const mesh of structureMeshes) {
      assert.equal(mesh.material, structureMat, `expected ${mesh.name} to keep unlit structure material`);
    }

    // Verify omitted deckRailMaterial safely auto-clones an independent emissive material with 0 added DrawCalls
    const autoLit = makeEntry();
    try {
      assembleArchBridges(autoLit, [spec], {
        groundAt: () => 2,
        material: structureMat,
        archRibMaterial: ribMat,
        hour: 19.05,
        weather: 'clear',
      });
      assert.equal(autoLit.group.children.length, baseline.group.children.length, 'auto-cloned rail must not add DrawCalls');
      const autoRailMat = autoLit.archBridgeDeckRailMaterial;
      assert.ok(autoRailMat && autoRailMat !== structureMat && autoRailMat !== ribMat, 'expected independent auto-cloned rail material');
      assert.equal(autoRailMat.emissiveIntensity, blueAccent.deckRailGlow);
      assert.equal(structureMat.emissive.getHex(), 0, 'structureMat must stay unlit when auto-cloning rail material');
      const autoRailMeshes = autoLit.group.children.filter((m) => m.userData?.walkSolid?.kind === 'spandrel-arch');
      assert.ok(autoRailMeshes.length > 0, 'expected real spandrel-arch meshes in auto-cloned assembly');
      for (const mesh of autoRailMeshes) {
        assert.equal(mesh.material, autoRailMat, `expected ${mesh.name} to bind auto-cloned deckRailMaterial`);
      }
    } finally {
      autoLit.group.traverse((o) => o.geometry?.dispose());
      autoLit.archBridgeDeckRailMaterial?.dispose?.();
    }

    let lightCount = 0;
    lit.group.traverse((obj) => {
      if (obj.isLight || obj.isPointLight) lightCount++;
    });
    assert.equal(lightCount, 0, 'must add 0 PointLights');
  } finally {
    baseline.group.traverse((o) => o.geometry?.dispose());
    lit.group.traverse((o) => o.geometry?.dispose());
    structureMat.dispose();
    ribMat.dispose();
    railMat.dispose();
  }

  const raw = await readFile(new URL('../src/arch-bridges.mjs', import.meta.url), 'utf8');
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  assert.equal([...stripped.matchAll(/\bPointLight\b/g)].length, 0, 'arch-bridges.mjs must contain 0 PointLight');
  assert.equal(
    [...stripped.matchAll(/\brequestAnimationFrame\b/g)].length,
    0,
    'arch-bridges.mjs must contain 0 requestAnimationFrame',
  );

  const worldSource = await readFile(new URL('../src/world.mjs', import.meta.url), 'utf8');
  assert.match(worldSource, /applyArchBridgeNightAccent/, 'world.mjs must wire applyArchBridgeNightAccent');
  assert.match(
    worldSource,
    /assembleArchBridges\([\s\S]*deckRailMaterial\s*:\s*archLighting\.deckRailMaterial[\s\S]*hour\s*:/,
    'world.mjs must pass deckRailMaterial, hour and weather to assembleArchBridges',
  );
  assert.match(worldSource, /syncNightCraftLighting/, 'world.mjs must sync arch bridge night accent on clock/weather updates');
});
