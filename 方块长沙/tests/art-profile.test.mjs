import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
  ART_PROFILES,
  DEFAULT_ART_PROFILE_ID,
  NEXT_GEN4_PROFILE_ID,
  QUALITY_TIERS,
  ROUTE_B_PROFILE_ID,
  VOXEL_EDGE_MODES,
  diffArtProfiles,
  getArtProfile,
  hasArtProfile,
  listArtProfiles,
  resolveArtProfileConfig,
} from '../src/art-profile.mjs';
import {
  NOOP_RAYCAST,
  createArtLayerHost,
  enforceDecorativeContract,
} from '../src/art-layers.mjs';
import { CITY_LIGHTING } from '../src/city-lighting.mjs';
import { BLOOM_KNEE, BLOOM_MIPS, BLOOM_THRESHOLD } from '../src/render-pipeline.mjs';
import { getQualityTierBudget } from '../src/quality-governor.mjs';

function hexToHsl(hex) {
  const c = new THREE.Color().setHex(hex, THREE.NoColorSpace);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return hsl;
}

function countPointLights(root) {
  let count = 0;
  root.traverse((obj) => {
    if (obj.isPointLight || obj.type === 'PointLight') count++;
  });
  return count;
}

test('art profile registry exposes three frozen generations with safe fallback and strict lookup', () => {
  const listed = listArtProfiles();
  assert.equal(DEFAULT_ART_PROFILE_ID, NEXT_GEN4_PROFILE_ID);
  assert.deepEqual(
    listed.map((p) => p.id),
    ['legacy-gen1', ROUTE_B_PROFILE_ID, NEXT_GEN4_PROFILE_ID],
  );
  assert.ok(Object.isFrozen(ART_PROFILES));
  assert.ok(Object.isFrozen(listed));

  for (const profile of listed) {
    assert.equal(hasArtProfile(profile.id), true);
    assert.strictEqual(getArtProfile(profile.id), profile);
    assert.ok(Object.isFrozen(profile));
    assert.ok(Object.isFrozen(profile.daylight.albedo));
    assert.ok(Object.isFrozen(profile.rainNight.bloom));
    assert.ok(Object.isFrozen(profile.nextGenSlots));
  }

  // Fallback vs strict mode
  assert.equal(hasArtProfile('unknown-gen99'), false);
  assert.strictEqual(getArtProfile('unknown-gen99'), ART_PROFILES[DEFAULT_ART_PROFILE_ID]);
  assert.equal(getArtProfile('unknown-gen99', { fallback: false }), null);
  assert.strictEqual(getArtProfile(undefined), ART_PROFILES[DEFAULT_ART_PROFILE_ID]);
});

test('legacy-gen1 preserves frozen rollback lighting values and bloom baseline', () => {
  const legacy = getArtProfile('legacy-gen1');
  assert.ok(legacy.daylight.lighting.hemi > 0 && CITY_LIGHTING.day.hemi > 0);
  assert.ok(legacy.daylight.lighting.key > 0 && CITY_LIGHTING.day.key > 0);
  assert.ok(legacy.daylight.lighting.exposure > 0 && CITY_LIGHTING.day.exposure > 0);
  assert.equal(typeof legacy.daylight.lighting.skyLight, 'number');
  assert.ok(legacy.rainNight.lighting.hemi > 0 && CITY_LIGHTING.night.hemi > 0);
  assert.ok(legacy.rainNight.lighting.key > 0 && CITY_LIGHTING.night.key > 0);
  assert.equal(legacy.rainNight.bloom.mips, BLOOM_MIPS);
  assert.equal(legacy.rainNight.bloom.threshold, BLOOM_THRESHOLD);
  assert.equal(legacy.rainNight.bloom.knee, BLOOM_KNEE);
});

test('route-b-2024 encodes C1 daylight and C2 rain-night aesthetic targets with AgX Punchy preserved', () => {
  const legacy = getArtProfile('legacy-gen1');
  const routeB = getArtProfile('route-b-2024');

  // AgX Punchy immutable; desaturation handled upstream
  assert.equal(routeB.toneMapping.curve, 'agx');
  assert.equal(routeB.toneMapping.preset, 'agx-punchy');
  assert.equal(routeB.toneMapping.immutable, true);
  assert.equal(routeB.toneMapping.desaturationStage, 'upstream-albedo-and-lut');

  // C1 daylight saturation & albedo checks
  assert.deepEqual(routeB.daylight.targets.avgSaturationRange, [0.28, 0.45]);
  assert.ok(routeB.daylight.targets.fluorescentGreenMaxRatio <= 0.005);
  assert.ok(routeB.daylight.albedo.saturationScale < legacy.daylight.albedo.saturationScale);
  assert.ok(routeB.daylight.lut.saturation < legacy.daylight.lut.saturation);

  const grassHsl = hexToHsl(routeB.daylight.albedo.grassHex);
  const legacyGrassHsl = hexToHsl(legacy.daylight.albedo.grassHex);
  assert.ok(grassHsl.s < legacyGrassHsl.s, 'route-b grass should be warmer and less fluorescent than legacy');
  assert.ok(grassHsl.s <= 0.35, 'grass saturation should stay below fluorescent range');

  const facadeHsl = hexToHsl(routeB.daylight.albedo.facadeBaseHex);
  const legacyFacadeHsl = hexToHsl(legacy.daylight.albedo.facadeBaseHex);
  assert.ok(facadeHsl.l > legacyFacadeHsl.l, 'modern facade base should be brighter warm-white/silver');
  assert.ok(routeB.daylight.albedo.shadowBounceStrength > 0.2);

  // C2 rain-night ambient lift, neon spill, and wide soft bloom
  assert.ok(routeB.rainNight.targets.darkPixelMaxRatio <= 0.4);
  assert.ok(routeB.rainNight.targets.midtoneMinRatio >= 0.45);
  assert.ok(routeB.rainNight.lighting.hemi > legacy.rainNight.lighting.hemi * 2);
  assert.ok(routeB.rainNight.lighting.fill > legacy.rainNight.lighting.fill * 5);
  assert.ok(routeB.rainNight.lighting.streetScatterFloor > 0.1);
  assert.ok(routeB.rainNight.lut.lift[2] > legacy.rainNight.lut.lift[2] * 5);
  assert.ok(routeB.rainNight.neonSpill.intensity > legacy.rainNight.neonSpill.intensity);
  assert.ok(routeB.rainNight.bloom.softShoulderWeight > legacy.rainNight.bloom.softShoulderWeight);
  assert.ok(routeB.rainNight.bloom.threshold >= 0.9, 'night bloom threshold should stay high enough to prevent close-up whiteout');
  assert.ok(routeB.rainNight.bloom.strength <= 1.5 && routeB.rainNight.bloom.strength >= 1.0, 'night bloom strength should stay controlled');
  assert.ok(routeB.rainNight.bloom.coarseWeights[0] < legacy.rainNight.bloom.coarseWeights[0], 'coarse bloom weights should be tightened to prevent glare washout');
});

test('resolveArtProfileConfig resolves quality tiers, multi-scale AO, voxel edge A/B, and Gen4 slots', () => {
  // Quality tier ordering for budgets and multi-scale AO
  const resolvedTiers = QUALITY_TIERS.map((tier) => resolveArtProfileConfig('route-b-2024', tier));
  for (let i = 0; i < resolvedTiers.length - 1; i++) {
    const higher = resolvedTiers[i];
    const lower = resolvedTiers[i + 1];
    assert.ok(higher.layerBudget.maxDrawCalls > lower.layerBudget.maxDrawCalls);
    assert.ok(higher.layerBudget.cullMeters > lower.layerBudget.cullMeters);
  }

  const ultra = resolveArtProfileConfig('route-b-2024', 'ultra');
  const low = resolveArtProfileConfig('route-b-2024', 'low');
  assert.equal(ultra.ao.mode, 'multi-scale');
  assert.ok(ultra.ao.farRadius > ultra.ao.nearRadius);
  assert.equal(low.ao.enabled, false);

  // Voxel edge subtle / crisp A/B switch
  assert.deepEqual(VOXEL_EDGE_MODES, ['subtle', 'crisp']);
  const subtle = resolveArtProfileConfig('route-b-2024', 'high', { edgeMode: 'subtle' });
  const crisp = resolveArtProfileConfig('route-b-2024', 'high', { edgeMode: 'crisp' });
  assert.equal(subtle.voxelEdges.mode, 'subtle');
  assert.equal(crisp.voxelEdges.mode, 'crisp');
  assert.ok(crisp.voxelEdges.strength > subtle.voxelEdges.strength);
  assert.ok(crisp.voxelEdges.widthPx > subtle.voxelEdges.widthPx);

  // Unknown profile and unknown tier fallback safely
  const fallbackCfg = resolveArtProfileConfig('does-not-exist', 'potato');
  assert.equal(fallbackCfg.profileId, DEFAULT_ART_PROFILE_ID);
  assert.equal(fallbackCfg.didFallback, true);
  assert.equal(fallbackCfg.qualityTier, 'high');

  // Gen4 preview slots G4-a / G4-b / G4-c
  const gen4Ultra = resolveArtProfileConfig('next-gen4-preview', 'ultra');
  const gen4Medium = resolveArtProfileConfig('next-gen4-preview', 'medium');
  const gen4Low = resolveArtProfileConfig('next-gen4-preview', 'low');

  assert.equal(gen4Ultra.nextGenSlots.g4a_simplifiedGI.active, true);
  assert.equal(gen4Ultra.nextGenSlots.g4b_volumetricAtmosphere.active, true);
  assert.equal(gen4Ultra.nextGenSlots.g4c_taaTiltShift.active, true);

  assert.equal(gen4Medium.nextGenSlots.g4a_simplifiedGI.active, true);
  assert.equal(gen4Medium.nextGenSlots.g4b_volumetricAtmosphere.active, false);
  assert.equal(gen4Medium.nextGenSlots.g4c_taaTiltShift.active, true);

  assert.equal(gen4Low.nextGenSlots.g4a_simplifiedGI.active, false);
  assert.equal(gen4Low.nextGenSlots.g4b_volumetricAtmosphere.active, false);
  assert.equal(gen4Low.nextGenSlots.g4c_taaTiltShift.active, false);
});

test('Wave 7A K1 slots (g4d..g4h) resolve on all four next-gen4 tiers', () => {
  const nextGen4Profile = getArtProfile('next-gen4-preview');
  const expected = {
    ultra: { g4cSharpen: 0.35, g4dTierEnabled: true, g4dAmplitude: 0.55, g4eTierEnabled: true, g4gTierEnabled: true, g4gSteps: 12 },
    high: { g4cSharpen: 0.35, g4dTierEnabled: true, g4dAmplitude: 0.55, g4eTierEnabled: true, g4gTierEnabled: true, g4gSteps: 8 },
    medium: { g4cSharpen: 0.2, g4dTierEnabled: true, g4dAmplitude: 0.35, g4eTierEnabled: false, g4gTierEnabled: false, g4gSteps: 0 },
    low: { g4cSharpen: 0.0, g4dTierEnabled: false, g4dAmplitude: 0, g4eTierEnabled: false, g4gTierEnabled: false, g4gSteps: 0 },
  };
  for (const tier of QUALITY_TIERS) {
    const { nextGenSlots: slots, daylight } = resolveArtProfileConfig('next-gen4-preview', tier);
    const exp = expected[tier];

    // g4c: photo-only tilt-shift plus sharpen handle tuned per tier
    assert.equal(slots.g4c_taaTiltShift.tiltShiftMode, 'photo-only');
    assert.deepEqual(slots.g4c_taaTiltShift.sharpen, { enabled: true, strength: 0.35 });
    assert.equal(slots.g4c_taaTiltShift.sharpenStrength, exp.g4cSharpen);

    // g4b: aerial perspective starts 250 m out
    assert.equal(slots.g4b_volumetricAtmosphere.aerialStartMeters, 250);

    // g4d material grain: enabled on next-gen4-preview, gated by tier
    assert.equal(nextGen4Profile.nextGenSlots.g4d_materialGrain.enabled, true);
    assert.equal(slots.g4d_materialGrain.active, exp.g4dTierEnabled);
    assert.equal(slots.g4d_materialGrain.byTier[tier].enabled, exp.g4dTierEnabled);
    assert.equal(slots.g4d_materialGrain.amplitude, exp.g4dAmplitude);

    // g4e water glint: enabled on next-gen4-preview, active on ultra/high
    assert.equal(nextGen4Profile.nextGenSlots.g4e_waterGlint.enabled, true);
    assert.equal(slots.g4e_waterGlint.active, exp.g4eTierEnabled);
    assert.equal(slots.g4e_waterGlint.byTier[tier].enabled, exp.g4eTierEnabled);

    // g4f cinematic day grade: enabled on next-gen4-preview
    assert.equal(slots.g4f_cinematicDayGrade.enabled, true);
    assert.equal(slots.g4f_cinematicDayGrade.active, true);

    // g4g contact shadows: enabled on ultra/high, inactive steps forced to 0, scale stays 0.5
    assert.equal(nextGen4Profile.nextGenSlots.g4g_contactShadows.enabled, true);
    assert.equal(slots.g4g_contactShadows.active, exp.g4gTierEnabled);
    assert.equal(slots.g4g_contactShadows.byTier[tier].enabled, exp.g4gTierEnabled);
    assert.equal(slots.g4g_contactShadows.byTier[tier].steps, exp.g4gSteps);
    assert.equal(slots.g4g_contactShadows.steps, exp.g4gSteps);
    assert.equal(slots.g4g_contactShadows.scale, 0.5);

    // g4h voxel edge range: crisp-far mode with 600 m fade end on next-gen4-preview
    assert.deepEqual(slots.g4h_voxelEdgeRange, { mode: 'crisp-far', fadeEndMeters: 600, active: true });

    // A1 light ratio handles: default picture unchanged, documented key:hemi target
    assert.equal(daylight.lighting.hemi, 0.72);
    assert.equal(daylight.lighting.hemiClear, 0.72);
    assert.equal(daylight.lighting.sunToSkyRatioTarget, 4.5);
    assert.ok(Number.isFinite(daylight.lighting.sunToSkyRatioTarget) && daylight.lighting.sunToSkyRatioTarget > 0);
    assert.ok(Object.isFrozen(daylight.lighting));
  }
});

test('Wave 7A K1 changes leave legacy-gen1 and route-b-2024 profiles untouched', () => {
  const legacy = getArtProfile('legacy-gen1');
  const routeB = getArtProfile('route-b-2024');
  assert.equal(legacy.daylight.lighting.hemi, 0.66);
  assert.equal(routeB.daylight.lighting.hemi, 0.74);
  for (const profile of [legacy, routeB]) {
    assert.equal(profile.daylight.lighting.hemiClear, undefined);
    assert.equal(profile.daylight.lighting.sunToSkyRatioTarget, undefined);
    assert.equal(profile.nextGenSlots.g4b_volumetricAtmosphere.aerialStartMeters, undefined);
    assert.equal(profile.nextGenSlots.g4c_taaTiltShift.tiltShiftMode, 'photo-only');
    assert.deepEqual(profile.nextGenSlots.g4c_taaTiltShift.sharpen, { enabled: true, strength: 0.0 });
    assert.equal(profile.nextGenSlots.g4g_contactShadows.scale, undefined);
    assert.equal(profile.nextGenSlots.g4h_voxelEdgeRange.mode, 'subtle');
  }
  // Reserved slots stay deepEqual between legacy and route-b
  assert.deepEqual(legacy.nextGenSlots, routeB.nextGenSlots);
  // All reserved K1 slots resolve inactive for route-b-2024 at every tier
  for (const tier of QUALITY_TIERS) {
    const slots = resolveArtProfileConfig('route-b-2024', tier).nextGenSlots;
    for (const name of ['g4d_materialGrain', 'g4e_waterGlint', 'g4f_cinematicDayGrade', 'g4g_contactShadows']) {
      assert.equal(slots[name].active, false, `route-b ${tier} ${name} must stay inactive`);
      assert.equal(routeB.nextGenSlots[name].enabled, false);
    }
    assert.equal(slots.g4g_contactShadows.steps, 0);
    assert.equal(slots.g4d_materialGrain.amplitude, 0);
    assert.equal(slots.g4h_voxelEdgeRange.active, true);
    assert.deepEqual(slots.g4h_voxelEdgeRange, { mode: 'subtle', fadeEndMeters: null, active: true });
    assert.equal(slots.g4c_taaTiltShift.sharpenStrength, 0.0);
  }
  // Explicit legacy-gen1 keeps the legacy reserved slots unchanged
  assert.deepEqual(
    resolveArtProfileConfig('legacy-gen1', 'potato').nextGenSlots.g4h_voxelEdgeRange,
    { mode: 'subtle', fadeEndMeters: null, active: true },
  );
  // Unknown profiles fall back to the default profile (next-gen4-preview) without throwing
  assert.deepEqual(
    resolveArtProfileConfig('unknown-profile', 'potato').nextGenSlots.g4h_voxelEdgeRange,
    resolveArtProfileConfig(DEFAULT_ART_PROFILE_ID, 'potato').nextGenSlots.g4h_voxelEdgeRange,
  );
});

test('diffArtProfiles produces deterministic structural diffs across generations', () => {
  const same = diffArtProfiles('route-b-2024', 'route-b-2024');
  assert.equal(same.equal, true);
  assert.equal(same.changeCount, 0);
  assert.deepEqual(same.changes, []);

  const diff12 = diffArtProfiles('legacy-gen1', 'route-b-2024');
  assert.equal(diff12.equal, false);
  assert.equal(diff12.fromId, 'legacy-gen1');
  assert.equal(diff12.toId, 'route-b-2024');
  assert.ok(diff12.changes.some((c) => c.path === 'daylight.albedo.grassHex'));
  assert.ok(diff12.changes.some((c) => c.path === 'rainNight.lighting.streetScatterFloor'));

  const diff24 = diffArtProfiles('route-b-2024', 'next-gen4-preview');
  assert.ok(diff24.changes.some((c) => c.path === 'nextGenSlots.g4a_simplifiedGI.enabled'));
  assert.ok(diff24.changes.some((c) => c.path === 'nextGenSlots.g4b_volumetricAtmosphere.enabled'));
  assert.ok(diff24.changes.some((c) => c.path === 'nextGenSlots.g4c_taaTiltShift.enabled'));

  assert.throws(() => diffArtProfiles('unknown-id', 'route-b-2024'), RangeError);
});

test('createArtLayerHost enforces decorative contract, disables raycast, and blocks PointLight injection', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  const host = createArtLayerHost({ scene, camera, profile: 'route-b-2024', qualityTier: 'high' });

  // Valid decorative layer with nested mesh
  const nestedGroup = new THREE.Group();
  nestedGroup.name = 'embankment-group';
  nestedGroup.userData.decorative = true;
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.MeshBasicMaterial({ color: 0x8ea96b }),
  );
  mesh.position.set(0, 0, -5);
  nestedGroup.add(mesh);

  host.registerLayer({
    id: 'voxel-embankment',
    mount: () => nestedGroup,
  });

  // Recursive raycast disabled and userData.decorative normalized
  assert.strictEqual(nestedGroup.raycast, NOOP_RAYCAST);
  assert.strictEqual(mesh.raycast, NOOP_RAYCAST);
  assert.equal(mesh.userData.decorative, true);

  scene.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, -1),
  );
  assert.deepEqual(raycaster.intersectObject(scene, true), []);

  // Reject layer missing userData.decorative === true
  assert.throws(() => {
    host.registerLayer({
      id: 'missing-decorative-flag',
      mount: () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()),
    });
  }, /userData\.decorative must be true/);
  assert.equal(host.listLayers().length, 1);

  // Reject layer with explicit userData.decorative === false on descendant
  assert.throws(() => {
    const g = new THREE.Group();
    g.userData.decorative = true;
    const badChild = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    badChild.userData.decorative = false;
    g.add(badChild);
    host.registerLayer({ id: 'explicit-false-child', mount: () => g });
  }, /userData\.decorative must be true/);

  // Reject PointLight injection on mount (zero PointLights left in scene)
  assert.throws(() => {
    const g = new THREE.Group();
    g.userData.decorative = true;
    const illegalLight = new THREE.PointLight(0xffffff, 1, 10);
    illegalLight.userData.decorative = true;
    g.add(illegalLight);
    host.registerLayer({ id: 'illegal-light-layer', mount: () => g });
  }, /forbidden PointLight/);
  assert.equal(countPointLights(scene), 0);

  // Reject PointLight injected dynamically during onChunkLoaded
  host.registerLayer({
    id: 'street-semantics',
    onChunkLoaded(chunkMeta, ctx) {
      if (chunkMeta.key === 'bad-chunk') {
        const light = new THREE.PointLight(0xff00ff, 2, 12);
        light.userData.decorative = true;
        ctx.root.add(light);
      }
    },
  });

  assert.throws(() => {
    host.onChunkLoaded({ key: 'bad-chunk' });
  }, /forbidden PointLight/);
  assert.equal(countPointLights(scene), 0);

  // Standalone contract helper sanity check
  const standalone = new THREE.Group();
  standalone.userData.decorative = true;
  standalone.add(new THREE.Object3D());
  assert.equal(enforceDecorativeContract(standalone, { layerId: 'standalone' }), 2);

  host.dispose();
  assert.equal(scene.children.length, 0);
});

test('createArtLayerHost orchestrates layer order, chunk lifecycle, profile hot-swap, evidence, and dispose', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  const host = createArtLayerHost({ scene, camera, profile: 'legacy-gen1', qualityTier: 'high' });

  const events = [];
  const chunkMeshes = new Map();

  host.registerLayer({
    id: 'building-crown-podium',
    order: 20,
    onChunkLoaded(chunkMeta, ctx) {
      events.push(`crown:load:${chunkMeta.key}`);
      const geo = new THREE.BoxGeometry(1, 1, 1);
      const mat = new THREE.MeshBasicMaterial();
      const inst = new THREE.InstancedMesh(geo, mat, 10);
      inst.userData.decorative = true;
      ctx.root.add(inst);
      chunkMeshes.set(chunkMeta.key, inst);
    },
    onChunkDisposed(chunkKey, ctx) {
      events.push(`crown:dispose:${chunkKey}`);
      const inst = chunkMeshes.get(chunkKey);
      if (inst) {
        ctx.root.remove(inst);
        inst.geometry.dispose();
        inst.material.dispose();
        chunkMeshes.delete(chunkKey);
      }
    },
    onProfileChange(cfg) {
      events.push(`crown:profile:${cfg.profileId}:${cfg.qualityTier}:${cfg.voxelEdges.mode}`);
    },
    update(frame) {
      events.push(`crown:update:${frame.time}:${frame.weather}:${frame.activeChunks.length}`);
    },
    getEvidence() {
      return { managedChunks: chunkMeshes.size };
    },
    dispose() {
      events.push('crown:layer-dispose');
    },
  });

  host.registerLayer({
    id: 'ambient-city-life',
    order: 10,
    mount() {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial());
      m.userData.decorative = true;
      return m;
    },
    update(frame) {
      events.push(`ambient:update:${frame.time}:${frame.weather}`);
    },
    dispose() {
      events.push('ambient:layer-dispose');
    },
  });

  // Duplicate id throws
  assert.throws(() => host.registerLayer({ id: 'ambient-city-life' }), /already registered/);

  // Chunk load + frame update respects order (10 before 20)
  host.onChunkLoaded({ key: 'chunk-0-0', center: [0, 0] });
  host.update({ time: 'night', weather: 'rain', delta: 0.016 });

  assert.deepEqual(events.slice(0, 3), [
    'crown:load:chunk-0-0',
    'ambient:update:night:rain',
    'crown:update:night:rain:1',
  ]);

  // Evidence accurately reports draw calls, triangles, instances, memory, and budget
  const evidence = host.getEvidence();
  assert.equal(evidence.profileId, 'legacy-gen1');
  assert.equal(evidence.activeChunkCount, 1);
  assert.equal(evidence.layerCount, 2);
  // PlaneGeometry = 2 tris (1 drawCall, 1 instance), BoxGeometry = 12 tris * 10 instances = 120 tris (1 drawCall, 10 instances)
  assert.equal(evidence.layers['ambient-city-life'].drawCalls, 1);
  assert.equal(evidence.layers['ambient-city-life'].triangles, 2);
  assert.equal(evidence.layers['building-crown-podium'].drawCalls, 1);
  assert.equal(evidence.layers['building-crown-podium'].instances, 10);
  assert.equal(evidence.layers['building-crown-podium'].triangles, 120);
  assert.equal(evidence.layers['building-crown-podium'].extra.managedChunks, 1);
  assert.equal(evidence.totals.drawCalls, 2);
  assert.equal(evidence.totals.triangles, 122);
  assert.equal(evidence.totals.instances, 11);
  assert.ok(evidence.totals.memoryBytes > 0);
  assert.equal(evidence.withinBudget, true);

  // Hot-swap profile + edge mode
  const nextCfg = host.setProfile('route-b-2024', { qualityTier: 'ultra', edgeMode: 'crisp' });
  assert.equal(nextCfg.profileId, 'route-b-2024');
  assert.equal(nextCfg.qualityTier, 'ultra');
  assert.equal(nextCfg.voxelEdges.mode, 'crisp');
  assert.ok(events.includes('crown:profile:route-b-2024:ultra:crisp'));

  // Chunk disposal updates active chunks and evidence
  assert.equal(host.onChunkDisposed('chunk-0-0'), true);
  assert.equal(host.onChunkDisposed('chunk-0-0'), false);
  const afterUnload = host.getEvidence();
  assert.equal(afterUnload.activeChunkCount, 0);
  assert.equal(afterUnload.layers['building-crown-podium'].drawCalls, 0);
  assert.equal(afterUnload.layers['building-crown-podium'].triangles, 0);

  // Dispose cleans up in reverse order and is idempotent
  host.dispose();
  host.dispose();
  assert.equal(scene.children.length, 0);
  assert.deepEqual(events.slice(-2), ['crown:layer-dispose', 'ambient:layer-dispose']);
  assert.throws(() => host.update({}), /disposed/);
});

test('createArtLayerHost enforces decorative contract and blocks PointLight injection during onChunkDisposed', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  const host = createArtLayerHost({ scene, camera, profile: 'route-b-2024', qualityTier: 'high' });

  let persistedGroup = null;
  let replacementMesh = null;

  host.registerLayer({
    id: 'chunk-dispose-guard',
    mount() {
      persistedGroup = new THREE.Group();
      persistedGroup.name = 'persisted-group';
      persistedGroup.userData.decorative = true;
      return persistedGroup;
    },
    onChunkDisposed(chunkKey, ctx) {
      if (chunkKey === 'inject-direct-light') {
        const light = new THREE.PointLight(0xffaa00, 1.5, 10);
        light.userData.decorative = true;
        ctx.root.add(light);
      } else if (chunkKey === 'inject-nested-light') {
        const light = new THREE.PointLight(0x00ffff, 1.2, 8);
        light.userData.decorative = true;
        persistedGroup.add(light);
      } else if (chunkKey === 'add-valid-replacement') {
        const wrapper = new THREE.Group();
        wrapper.userData.decorative = true;
        replacementMesh = new THREE.Mesh(
          new THREE.BoxGeometry(1, 1, 1),
          new THREE.MeshBasicMaterial({ color: 0xcccccc }),
        );
        replacementMesh.position.set(0, 0, -4);
        wrapper.add(replacementMesh);
        ctx.root.add(wrapper);
      }
    },
  });

  host.onChunkLoaded({ key: 'inject-direct-light' });
  assert.throws(() => {
    host.onChunkDisposed('inject-direct-light');
  }, /forbidden PointLight/);
  assert.equal(countPointLights(scene), 0);

  host.onChunkLoaded({ key: 'inject-nested-light' });
  assert.throws(() => {
    host.onChunkDisposed('inject-nested-light');
  }, /forbidden PointLight/);
  assert.equal(countPointLights(scene), 0);

  host.onChunkLoaded({ key: 'add-valid-replacement' });
  assert.equal(host.onChunkDisposed('add-valid-replacement'), true);
  assert.ok(replacementMesh);
  assert.strictEqual(replacementMesh.raycast, NOOP_RAYCAST);
  assert.equal(replacementMesh.userData.decorative, true);

  scene.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, -1),
  );
  assert.deepEqual(raycaster.intersectObject(scene, true), []);

  host.dispose();
  assert.equal(scene.children.length, 0);
});

test('createArtLayerHost dispose isolates plugin errors, cleans up all layers and scene root, and stays retry-safe', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  const host = createArtLayerHost({ scene, camera, profile: 'route-b-2024', qualityTier: 'high' });

  const disposeCalls = [];

  host.registerLayer({
    id: 'layer-a',
    order: 10,
    mount() {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
      mesh.userData.decorative = true;
      return mesh;
    },
    dispose() {
      disposeCalls.push('layer-a');
    },
  });

  host.registerLayer({
    id: 'layer-b-throws',
    order: 20,
    mount() {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
      mesh.userData.decorative = true;
      return mesh;
    },
    dispose() {
      disposeCalls.push('layer-b-throws');
      throw new Error('layer-b dispose boom');
    },
  });

  host.registerLayer({
    id: 'layer-c-throws',
    order: 30,
    mount() {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
      mesh.userData.decorative = true;
      return mesh;
    },
    dispose() {
      disposeCalls.push('layer-c-throws');
      throw new Error('layer-c dispose boom');
    },
  });

  host.onChunkLoaded({ key: 'chunk-keep-clean' });
  assert.equal(scene.children.length, 1);
  assert.equal(host.root.children.length, 3);

  assert.throws(
    () => host.dispose(),
    (err) => {
      assert.ok(err instanceof AggregateError);
      assert.equal(err.errors.length, 2);
      assert.match(err.errors[0].message, /layer-c dispose boom/);
      assert.match(err.errors[1].message, /layer-b dispose boom/);
      return true;
    },
  );

  // All layers were attempted in reverse order despite earlier throws
  assert.deepEqual(disposeCalls, ['layer-c-throws', 'layer-b-throws', 'layer-a']);
  // Host root is detached from scene and all internal state is cleared
  assert.equal(scene.children.length, 0);
  assert.equal(host.root.children.length, 0);
  assert.deepEqual(host.listLayers(), []);
  assert.equal(host.getEvidence().layerCount, 0);
  assert.equal(host.getEvidence().activeChunkCount, 0);
  assert.throws(() => host.update({}), /disposed/);

  // Retrying dispose() is a clean no-op and does not re-run plugin dispose hooks
  assert.doesNotThrow(() => host.dispose());
  assert.deepEqual(disposeCalls, ['layer-c-throws', 'layer-b-throws', 'layer-a']);
  assert.equal(scene.children.length, 0);
});

test('createArtLayerHost enforces NOOP_RAYCAST and decorative contract on remaining subtree after mixed Mesh + PointLight injection across lifecycle hooks', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  const host = createArtLayerHost({ scene, camera, profile: 'route-b-2024', qualityTier: 'high' });

  const persistedGroup = new THREE.Group();
  persistedGroup.name = 'persisted-decorative-group';
  persistedGroup.userData.decorative = true;

  const injectedMeshes = [];
  let triggerProfileMixed = false;
  let triggerUpdateMixed = false;
  let triggerUpdateThrow = false;
  let triggerEvidenceMixedThrow = false;

  const injectMixedIntoExistingGroup = (label) => {
    const holder = new THREE.Group();
    holder.name = `holder-${label}`;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(2, 2, 2),
      new THREE.MeshBasicMaterial({ color: 0xdddddd }),
    );
    mesh.name = `mesh-${label}`;
    mesh.position.set(0, 0, -4);
    const light = new THREE.PointLight(0xff8800, 1.5, 12);
    light.name = `light-${label}`;
    light.userData.decorative = true;
    holder.add(mesh, light);
    persistedGroup.add(holder);
    injectedMeshes.push(mesh);
    return mesh;
  };

  host.registerLayer({
    id: 'mixed-injection-guard',
    mount: () => persistedGroup,
    onChunkLoaded(chunkMeta) {
      if (chunkMeta.key === 'chunk-load-mixed') {
        injectMixedIntoExistingGroup('chunk-load');
      }
    },
    onChunkDisposed(chunkKey) {
      if (chunkKey === 'chunk-dispose-mixed') {
        injectMixedIntoExistingGroup('chunk-dispose');
      }
    },
    onProfileChange() {
      if (triggerProfileMixed) {
        triggerProfileMixed = false;
        injectMixedIntoExistingGroup('profile-change');
      }
    },
    update() {
      if (triggerUpdateMixed) {
        triggerUpdateMixed = false;
        injectMixedIntoExistingGroup('update-mixed');
      } else if (triggerUpdateThrow) {
        triggerUpdateThrow = false;
        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(2, 2, 2),
          new THREE.MeshBasicMaterial({ color: 0xaaaaaa }),
        );
        mesh.position.set(0, 0, -4);
        persistedGroup.add(mesh);
        injectedMeshes.push(mesh);
        throw new Error('update callback boom after mesh injection');
      }
    },
    getEvidence() {
      if (triggerEvidenceMixedThrow) {
        triggerEvidenceMixedThrow = false;
        injectMixedIntoExistingGroup('get-evidence-mixed-throw');
        throw new Error('getEvidence callback boom after mixed injection');
      }
      return { ok: true };
    },
  });

  const assertHostTreeSanitized = () => {
    assert.equal(countPointLights(scene), 0);
    host.root.traverse((node) => {
      assert.strictEqual(node.raycast, NOOP_RAYCAST, `Expected NOOP_RAYCAST on ${node.type}#${node.name}`);
      assert.equal(node.userData.decorative, true, `Expected decorative=true on ${node.type}#${node.name}`);
    });
    scene.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -1),
    );
    assert.deepEqual(raycaster.intersectObject(scene, true), []);
  };

  // 1. onChunkDisposed: mixed Mesh + PointLight injected into existing decorative group
  host.onChunkLoaded({ key: 'chunk-dispose-mixed' });
  assert.throws(() => {
    host.onChunkDisposed('chunk-dispose-mixed');
  }, /forbidden PointLight/);
  assert.equal(injectedMeshes.length, 1);
  assert.strictEqual(injectedMeshes[0].raycast, NOOP_RAYCAST);
  assert.equal(injectedMeshes[0].userData.decorative, true);
  assertHostTreeSanitized();

  // 2. onChunkLoaded: mixed Mesh + PointLight injected into existing decorative group
  assert.throws(() => {
    host.onChunkLoaded({ key: 'chunk-load-mixed' });
  }, /forbidden PointLight/);
  assert.equal(injectedMeshes.length, 2);
  assert.strictEqual(injectedMeshes[1].raycast, NOOP_RAYCAST);
  assert.equal(injectedMeshes[1].userData.decorative, true);
  assertHostTreeSanitized();

  // 3. setProfile (onProfileChange): mixed Mesh + PointLight injected into existing decorative group
  triggerProfileMixed = true;
  assert.throws(() => {
    host.setProfile('next-gen4-preview', { qualityTier: 'high' });
  }, /forbidden PointLight/);
  assert.equal(injectedMeshes.length, 3);
  assert.strictEqual(injectedMeshes[2].raycast, NOOP_RAYCAST);
  assert.equal(injectedMeshes[2].userData.decorative, true);
  assertHostTreeSanitized();

  // 4. update: mixed Mesh + PointLight injected into existing decorative group
  triggerUpdateMixed = true;
  assert.throws(() => {
    host.update({ delta: 0.016 });
  }, /forbidden PointLight/);
  assert.equal(injectedMeshes.length, 4);
  assert.strictEqual(injectedMeshes[3].raycast, NOOP_RAYCAST);
  assert.equal(injectedMeshes[3].userData.decorative, true);
  assertHostTreeSanitized();

  // 5. update: callback throws after injecting a plain Mesh into existing decorative group
  triggerUpdateThrow = true;
  assert.throws(() => {
    host.update({ delta: 0.016 });
  }, /update callback boom/);
  assert.equal(injectedMeshes.length, 5);
  assert.strictEqual(injectedMeshes[4].raycast, NOOP_RAYCAST);
  assert.equal(injectedMeshes[4].userData.decorative, true);
  assertHostTreeSanitized();

  // 6. getEvidence: callback injects mixed Mesh + PointLight into existing decorative group and throws
  triggerEvidenceMixedThrow = true;
  assert.throws(() => {
    host.getEvidence();
  }, /forbidden PointLight/);
  assert.equal(injectedMeshes.length, 6);
  assert.strictEqual(injectedMeshes[5].raycast, NOOP_RAYCAST);
  assert.equal(injectedMeshes[5].userData.decorative, true);
  assertHostTreeSanitized();

  // Normal getEvidence still returns custom extra payload through runLayerCallbackWithValidation
  const cleanEvidence = host.getEvidence();
  assert.deepEqual(cleanEvidence.layers['mixed-injection-guard'].extra, { ok: true });

  host.dispose();
  assert.equal(scene.children.length, 0);
});

test('next-gen4-preview calibrates ultra/high/medium/low nextGenSlots scales and taaReplacesMsaa while keeping legacy/route-b compatible', () => {
  const validScales = new Set([0.25, 0.5, 1.0]);
  const legacy = getArtProfile('legacy-gen1');
  const routeB = getArtProfile('route-b-2024');
  assert.deepEqual(legacy.nextGenSlots, routeB.nextGenSlots);

  const expected = {
    ultra: { g4aActive: true, g4aScale: 1.0, g4bActive: true, g4bScale: 0.5, g4bSteps: 24, g4cActive: true, g4cScale: 1.0, taaReplacesMsaa: true },
    high: { g4aActive: true, g4aScale: 0.5, g4bActive: true, g4bScale: 0.25, g4bSteps: 16, g4cActive: true, g4cScale: 1.0, taaReplacesMsaa: true },
    medium: { g4aActive: true, g4aScale: 0.25, g4bActive: false, g4bScale: 0.25, g4bSteps: 0, g4cActive: true, g4cScale: 1.0, taaReplacesMsaa: true },
    low: { g4aActive: false, g4aScale: 0.25, g4bActive: false, g4bScale: 0.25, g4bSteps: 0, g4cActive: false, g4cScale: 1.0, taaReplacesMsaa: false },
  };

  for (const tier of QUALITY_TIERS) {
    const cfg = resolveArtProfileConfig('next-gen4-preview', tier);
    const budget = getQualityTierBudget(tier);
    const exp = expected[tier];
    assert.equal(cfg.nextGenSlots.g4a_simplifiedGI.active, exp.g4aActive);
    assert.equal(cfg.nextGenSlots.g4a_simplifiedGI.scale, exp.g4aScale);
    assert.ok(validScales.has(cfg.nextGenSlots.g4a_simplifiedGI.scale));

    assert.equal(cfg.nextGenSlots.g4b_volumetricAtmosphere.active, exp.g4bActive);
    assert.equal(cfg.nextGenSlots.g4b_volumetricAtmosphere.scale, exp.g4bScale);
    assert.equal(cfg.nextGenSlots.g4b_volumetricAtmosphere.raymarchSteps, exp.g4bSteps);
    assert.equal(cfg.nextGenSlots.g4b_volumetricAtmosphere.aerialPerspectiveStrength, 0.38);
    assert.ok(
      cfg.nextGenSlots.g4b_volumetricAtmosphere.daytimeMistDensityScale >= 0.5
        && cfg.nextGenSlots.g4b_volumetricAtmosphere.daytimeMistDensityScale <= 0.6,
      'daytime mist density scale should reduce clear-day mist by 40%-50%',
    );
    assert.ok(
      cfg.nextGenSlots.g4b_volumetricAtmosphere.daytimeAerialPerspectiveScale >= 0.5
        && cfg.nextGenSlots.g4b_volumetricAtmosphere.daytimeAerialPerspectiveScale <= 0.6,
      'daytime aerial perspective scale should reduce clear-day haze by 40%-50%',
    );
    assert.ok(validScales.has(cfg.nextGenSlots.g4b_volumetricAtmosphere.scale));

    assert.equal(cfg.nextGenSlots.g4c_taaTiltShift.active, exp.g4cActive);
    assert.equal(cfg.nextGenSlots.g4c_taaTiltShift.scale, exp.g4cScale);
    assert.equal(cfg.nextGenSlots.g4c_taaTiltShift.taaReplacesMsaa, exp.taaReplacesMsaa);
    assert.equal(
      cfg.nextGenSlots.g4c_taaTiltShift.taaReplacesMsaa,
      budget.taaReplacesMsaa,
      `tier ${tier} taaReplacesMsaa must match quality-governor budget`,
    );
    assert.ok(validScales.has(cfg.nextGenSlots.g4c_taaTiltShift.scale));
  }
});
