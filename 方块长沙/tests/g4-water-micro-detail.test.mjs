import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createG4WaterMicroDetail,
  G4_WATER_MICRO_VERSION,
  MAX_SRGB_SATURATION,
  NEON_REFLECTION_PALETTE,
  RIPPLE_PALETTE,
  G4_WATER_MICRO_QUALITY_TIERS,
  G4_WATER_RIPPLE_WAKE_VERTEX_SHADER,
  G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER,
  G4_WATER_NEON_STREAK_VERTEX_SHADER,
  G4_WATER_NEON_STREAK_FRAGMENT_SHADER,
  computeSrgbSaturation,
  clampSrgbSaturation,
  G4_WATER_DAY_PARAMS,
  computeDayWindLayer,
} from '../src/g4-water-micro-detail.mjs';

const SAMPLE_BOUNDS = Object.freeze({
  minX: -4300,
  maxX: -3640,
  minZ: -240,
  maxZ: 240,
});

function countPointLights(object3d) {
  let count = 0;
  object3d.traverse((node) => {
    if (node && (node.isPointLight || node.type === 'PointLight')) {
      count += 1;
    }
  });
  return count;
}

function trackInstancedMeshDisposals(root) {
  const meshes = root.children.filter((child) => child && child.isInstancedMesh);
  let methodCalls = 0;
  let disposeEvents = 0;
  for (const mesh of meshes) {
    mesh.addEventListener('dispose', () => {
      disposeEvents += 1;
    });
    const origDispose = mesh.dispose.bind(mesh);
    mesh.dispose = () => {
      methodCalls += 1;
      return origDispose();
    };
  }
  return {
    meshCount: meshes.length,
    get methodCalls() {
      return methodCalls;
    },
    get disposeEvents() {
      return disposeEvents;
    },
  };
}

test('G4 water micro detail shaders encode voxel rain ripples, Kelvin V-wakes, and wind-sheared neon streaks', () => {
  assert.equal(G4_WATER_MICRO_VERSION, 1);
  assert.match(G4_WATER_RIPPLE_WAKE_VERTEX_SHADER, /attribute vec4 aState/);
  assert.match(G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER, /uVoxelRes/);
  assert.match(G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER, /ring1/);
  assert.match(G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER, /outerArm/);
  assert.match(G4_WATER_NEON_STREAK_VERTEX_SHADER, /attribute vec4 aStreakParams/);
  assert.match(G4_WATER_NEON_STREAK_FRAGMENT_SHADER, /uWindSpeed/);
  assert.match(G4_WATER_NEON_STREAK_FRAGMENT_SHADER, /uShimmerOctaves/);
  assert.match(G4_WATER_NEON_STREAK_FRAGMENT_SHADER, /uNightOpacity/);
});

test('all neon reflection & ripple palettes stay strictly within MAX_SRGB_SATURATION and clampSrgbSaturation tames neon colors', () => {
  const paletteColors = [
    ...NEON_REFLECTION_PALETTE.warmGold,
    ...NEON_REFLECTION_PALETTE.softMagenta,
    ...NEON_REFLECTION_PALETTE.coolCyan,
    RIPPLE_PALETTE.riverRain,
    RIPPLE_PALETTE.puddleRain,
    RIPPLE_PALETTE.boatWake,
  ];
  for (const hex of paletteColors) {
    const sat = computeSrgbSaturation(hex);
    assert.ok(
      sat <= MAX_SRGB_SATURATION,
      `color 0x${hex.toString(16)} saturation ${sat.toFixed(4)} exceeded MAX_SRGB_SATURATION (${MAX_SRGB_SATURATION})`
    );
  }

  for (const fluorescent of [0xff00ff, 0x00ff00, 0x00ffff, 0xff2200]) {
    const clamped = clampSrgbSaturation(fluorescent);
    const sat = computeSrgbSaturation(clamped);
    assert.ok(
      sat <= MAX_SRGB_SATURATION,
      `clamped color for 0x${fluorescent.toString(16)} still had saturation ${sat.toFixed(4)}`
    );
  }
});

test('daylight to rain-night switching activates ripples & neon streaks within <= 2 draw calls and 0 PointLights', () => {
  const scene = new THREE.Scene();
  const waterDetail = createG4WaterMicroDetail({
    qualityTier: 'high',
    riverBounds: SAMPLE_BOUNDS,
    enableDefaultBoatWakes: false,
  });

  waterDetail.attach(scene);
  assert.ok(scene.children.includes(waterDetail.root));
  assert.equal(countPointLights(scene), 0);

  // Daylight clear state without boats => 0 draw calls
  waterDetail.update(0.016, {
    time: 1.0,
    isRainNight: false,
    qualityTier: 'high',
    cameraPos: { x: -3950, y: 24, z: 0 },
    riverBounds: SAMPLE_BOUNDS,
  });
  let ev = waterDetail.evidence();
  assert.equal(ev.isRainNight, false);
  assert.equal(ev.activeRipples, 0);
  assert.equal(ev.activeNeonStreaks, 0);
  assert.equal(ev.drawCalls, 0);
  assert.equal(ev.pointLights, 0);
  assert.ok(ev.allocatedBytes > 0);
  assert.ok(ev.maxSrgbSaturation <= MAX_SRGB_SATURATION);

  // Switch to rain night => ripples & shoreline neon streaks spawn, drawCalls <= 2
  for (let i = 0; i < 12; i += 1) {
    waterDetail.update(0.05, {
      time: 2.0 + i * 0.05,
      isRainNight: true,
      qualityTier: 'high',
      cameraPos: { x: -3700, y: 18, z: 20 },
      riverBounds: SAMPLE_BOUNDS,
      windSpeed: 1.6,
    });
  }
  ev = waterDetail.evidence();
  assert.equal(ev.isRainNight, true);
  assert.ok(ev.activeRipples > 0, 'rain night should spawn active ripples');
  assert.ok(ev.activeNeonStreaks > 0, 'rain night should activate shoreline neon streaks');
  assert.ok(ev.drawCalls >= 1 && ev.drawCalls <= 2, `expected 1..2 drawCalls, got ${ev.drawCalls}`);
  assert.equal(ev.pointLights, 0);
  assert.equal(countPointLights(scene), 0);

  // Switch back to daylight => neon streaks turn off immediately and ripples fade out to 0
  for (let i = 0; i < 10; i += 1) {
    waterDetail.update(0.1, {
      time: 4.0 + i * 0.1,
      isRainNight: false,
      qualityTier: 'high',
      cameraPos: { x: -3700, y: 18, z: 20 },
      riverBounds: SAMPLE_BOUNDS,
    });
  }
  ev = waterDetail.evidence();
  assert.equal(ev.isRainNight, false);
  assert.equal(ev.activeNeonStreaks, 0);
  assert.equal(ev.activeRipples, 0);
  assert.equal(ev.drawCalls, 0);
  assert.equal(ev.pointLights, 0);

  waterDetail.dispose();
});

test('updateBoatWakes renders V-shaped wakes and shares the ripple draw call budget (<= 2 total)', () => {
  const scene = new THREE.Scene();
  const waterDetail = createG4WaterMicroDetail({
    qualityTier: 'high',
    riverBounds: SAMPLE_BOUNDS,
  });
  waterDetail.attach(scene);

  // Default channel cruisers produce wakes even during daylight (1 draw call)
  waterDetail.update(0.016, {
    time: 3.0,
    isRainNight: false,
    cameraPos: { x: -3950, y: 20, z: 0 },
    riverBounds: SAMPLE_BOUNDS,
  });
  let ev = waterDetail.evidence();
  assert.equal(ev.activeWakes, 2);
  assert.equal(ev.drawCalls, 1);

  // Explicit external boats take over wake tracking
  const wakeCount = waterDetail.updateBoatWakes(
    [
      { x: -3960, z: -40, dirX: 0, dirZ: 1, speed: 6.2, width: 9, length: 28 },
      { position: { x: -4020, z: 90 }, heading: Math.PI, speed: 4.8 },
      { x: -3900, z: 10, dirX: 0, dirZ: 1, speed: 0 }, // stationary boat produces no wake
    ],
    0.05
  );
  assert.equal(wakeCount, 2);
  ev = waterDetail.evidence();
  assert.equal(ev.activeWakes, 2);
  assert.equal(ev.drawCalls, 1);

  // Combine with rain night: ripples + wakes + neon streaks still <= 2 draw calls
  waterDetail.update(0.05, {
    time: 5.0,
    isRainNight: true,
    cameraPos: { x: -3950, y: 20, z: 0 },
    riverBounds: SAMPLE_BOUNDS,
  });
  ev = waterDetail.evidence();
  assert.ok(ev.activeRipples > 0);
  assert.equal(ev.activeWakes, 2);
  assert.ok(ev.activeNeonStreaks > 0);
  assert.equal(ev.drawCalls, 2);

  // Empty array clears wakes
  assert.equal(waterDetail.updateBoatWakes([], 0.016), 0);
  assert.equal(waterDetail.evidence().activeWakes, 0);

  waterDetail.dispose();
});

test('quality downgrade to low releases GPU buffers with 0 draw calls, and upgrading restores detail', () => {
  const scene = new THREE.Scene();
  const waterDetail = createG4WaterMicroDetail({
    qualityTier: 'ultra',
    riverBounds: SAMPLE_BOUNDS,
  });
  waterDetail.attach(scene);

  waterDetail.update(0.05, {
    time: 1.0,
    isRainNight: true,
    qualityTier: 'ultra',
    cameraPos: { x: -3800, y: 20, z: 0 },
    riverBounds: SAMPLE_BOUNDS,
  });
  const ultraEv = waterDetail.evidence();
  assert.equal(ultraEv.qualityTier, 'ultra');
  assert.equal(ultraEv.drawCalls, 2);
  assert.ok(ultraEv.allocatedBytes > 0);
  assert.equal(ultraEv.activeNeonStreaks, G4_WATER_MICRO_QUALITY_TIERS.ultra.maxNeonStreaks);

  // Downgrade to medium -> smaller allocation and streak budget
  waterDetail.setQuality('medium');
  waterDetail.update(0.05, {
    time: 1.1,
    isRainNight: true,
    qualityTier: 'medium',
    cameraPos: { x: -3800, y: 20, z: 0 },
    riverBounds: SAMPLE_BOUNDS,
  });
  const mediumEv = waterDetail.evidence();
  assert.equal(mediumEv.qualityTier, 'medium');
  assert.ok(mediumEv.allocatedBytes < ultraEv.allocatedBytes);
  assert.equal(mediumEv.activeNeonStreaks, G4_WATER_MICRO_QUALITY_TIERS.medium.maxNeonStreaks);

  // Downgrade to low -> 0 drawCalls, 0 allocatedBytes, hidden & released
  const lowDisposeTracker = trackInstancedMeshDisposals(waterDetail.root);
  assert.equal(lowDisposeTracker.meshCount, 2);
  waterDetail.setQuality('low');
  assert.equal(lowDisposeTracker.methodCalls, 2);
  assert.equal(lowDisposeTracker.disposeEvents, 2);
  waterDetail.update(0.05, {
    time: 1.2,
    isRainNight: true,
    qualityTier: 'low',
    cameraPos: { x: -3800, y: 20, z: 0 },
    riverBounds: SAMPLE_BOUNDS,
  });
  const lowEv = waterDetail.evidence();
  assert.equal(lowEv.qualityTier, 'low');
  assert.equal(lowEv.drawCalls, 0);
  assert.equal(lowEv.allocatedBytes, 0);
  assert.equal(lowEv.activeRipples, 0);
  assert.equal(lowEv.activeWakes, 0);
  assert.equal(lowEv.activeNeonStreaks, 0);
  assert.equal(lowEv.pointLights, 0);
  assert.equal(waterDetail.root.visible, false);
  assert.equal(waterDetail.root.children.length, 0);

  // Upgrade back to high -> resources re-allocated and rain night resumes
  waterDetail.update(0.05, {
    time: 1.5,
    isRainNight: true,
    qualityTier: 'high',
    cameraPos: { x: -3800, y: 20, z: 0 },
    riverBounds: SAMPLE_BOUNDS,
  });
  const highEv = waterDetail.evidence();
  assert.equal(highEv.qualityTier, 'high');
  assert.equal(highEv.drawCalls, 2);
  assert.ok(highEv.allocatedBytes > 0);
  assert.ok(highEv.activeRipples > 0);
  assert.equal(waterDetail.root.visible, true);

  waterDetail.dispose();
});

test('dispose() detaches from scene, zeroes all telemetry, and stays idempotent', () => {
  const scene = new THREE.Scene();
  const waterDetail = createG4WaterMicroDetail({
    qualityTier: 'high',
    riverBounds: SAMPLE_BOUNDS,
  });
  waterDetail.attach(scene);

  waterDetail.update(0.05, {
    time: 2.0,
    isRainNight: true,
    cameraPos: { x: -3900, y: 15, z: 0 },
    riverBounds: SAMPLE_BOUNDS,
  });
  assert.ok(waterDetail.evidence().allocatedBytes > 0);
  assert.equal(waterDetail.evidence().attached, true);

  const disposeTracker = trackInstancedMeshDisposals(waterDetail.root);
  assert.equal(disposeTracker.meshCount, 2);

  waterDetail.dispose();
  assert.equal(disposeTracker.methodCalls, 2);
  assert.equal(disposeTracker.disposeEvents, 2);
  assert.equal(scene.children.includes(waterDetail.root), false);

  const afterDispose = waterDetail.evidence();
  assert.equal(afterDispose.disposed, true);
  assert.equal(afterDispose.attached, false);
  assert.equal(afterDispose.drawCalls, 0);
  assert.equal(afterDispose.allocatedBytes, 0);
  assert.equal(afterDispose.activeRipples, 0);
  assert.equal(afterDispose.activeWakes, 0);
  assert.equal(afterDispose.activeNeonStreaks, 0);
  assert.equal(afterDispose.pointLights, 0);

  // Calling update / setQuality / dispose again after disposal is a safe no-op
  waterDetail.update(0.1, { time: 3.0, isRainNight: true, qualityTier: 'ultra' });
  waterDetail.setQuality('ultra');
  waterDetail.dispose();
  assert.equal(waterDetail.evidence().drawCalls, 0);
  assert.equal(waterDetail.evidence().allocatedBytes, 0);
});

test('WP-A7 day wind ripple layer + glint linkage params are frozen, bounded, tier-gated, and leave night neon path intact', () => {
  assert.ok(Object.isFrozen(G4_WATER_DAY_PARAMS));
  assert.ok(Object.isFrozen(G4_WATER_DAY_PARAMS.byTier));
  assert.ok(Object.isFrozen(G4_WATER_DAY_PARAMS.windWavelengths));
  assert.deepEqual([...G4_WATER_DAY_PARAMS.windWavelengths], [2.6, 1.1, 0.42]);
  for (const wl of G4_WATER_DAY_PARAMS.windWavelengths) {
    assert.ok(wl >= G4_WATER_DAY_PARAMS.windWavelengthMin && wl <= G4_WATER_DAY_PARAMS.windWavelengthMax);
    assert.ok(wl >= 0.4 && wl <= 3.0);
  }
  assert.equal(G4_WATER_DAY_PARAMS.glintSunElevationMinDeg, 3.0);
  assert.ok(G4_WATER_DAY_PARAMS.glintSunElevationFullDeg > G4_WATER_DAY_PARAMS.glintSunElevationMinDeg);
  assert.ok(G4_WATER_DAY_PARAMS.sparkleCellMeters > 0);
  assert.ok(G4_WATER_DAY_PARAMS.sparklePixelRange[0] >= 1 && G4_WATER_DAY_PARAMS.sparklePixelRange[1] <= 2);
  assert.ok(G4_WATER_DAY_PARAMS.glintRoughness > 0 && G4_WATER_DAY_PARAMS.glintRoughness < 0.5);

  // Tier ordering: ultra/high 3 layers, medium 2, low hard-off.
  assert.equal(G4_WATER_DAY_PARAMS.byTier.ultra.windLayers, 3);
  assert.equal(G4_WATER_DAY_PARAMS.byTier.high.windLayers, 3);
  assert.equal(G4_WATER_DAY_PARAMS.byTier.medium.windLayers, 2);
  assert.equal(G4_WATER_DAY_PARAMS.byTier.low.windLayers, 0);
  assert.equal(G4_WATER_DAY_PARAMS.byTier.low.glintEnabled, false);
  assert.equal(G4_WATER_DAY_PARAMS.byTier.high.glintEnabled, true);

  // Amplitude scales monotonically with wind speed, independent of garbage input.
  const calm = computeDayWindLayer({ qualityTier: 'high', windSpeed: 0.2 });
  const breeze = computeDayWindLayer({ qualityTier: 'high', windSpeed: 1.5 });
  const gale = computeDayWindLayer({ qualityTier: 'high', windSpeed: 3.5 });
  assert.ok(calm.windAmplitude < breeze.windAmplitude && breeze.windAmplitude < gale.windAmplitude);
  assert.ok(gale.windAmplitude <= G4_WATER_DAY_PARAMS.windAmplitudeMax);
  assert.equal(calm.windLayers, 3);
  assert.equal(calm.wavelengths.length, 3);
  const mediumDay = computeDayWindLayer({ qualityTier: 'medium', windSpeed: 1.5 });
  assert.equal(mediumDay.windLayers, 2);
  assert.equal(mediumDay.wavelengths.length, 2);
  const lowDay = computeDayWindLayer({ qualityTier: 'low', windSpeed: 2.0 });
  assert.equal(lowDay.active, false);
  assert.equal(lowDay.windLayers, 0);
  assert.equal(lowDay.windAmplitude, 0);
  assert.equal(lowDay.glintEnabled, false);
  assert.deepEqual(lowDay.wavelengths, []);
  const garbage = computeDayWindLayer({ qualityTier: 'bogus', windSpeed: NaN });
  assert.equal(garbage.tier, 'high');
  for (const [key, value] of Object.entries(garbage)) {
    if (typeof value === 'number') assert.ok(Number.isFinite(value), `${key} must be finite`);
  }

  // Runtime evidence exposes the linkage and low tier stays zero-cost.
  const detail = createG4WaterMicroDetail({ qualityTier: 'high', riverBounds: SAMPLE_BOUNDS, enableDefaultBoatWakes: false });
  detail.update(0.05, {
    time: 1.0,
    isRainNight: false,
    windSpeed: 2.0,
    cameraPos: { x: -3950, y: 24, z: 0 },
    riverBounds: SAMPLE_BOUNDS,
  });
  let ev = detail.evidence();
  assert.equal(ev.dayWindLayers, 3);
  assert.equal(ev.dayGlintLinked, true);
  assert.equal(ev.dayGlintRoughness, G4_WATER_DAY_PARAMS.glintRoughness);
  assert.equal(ev.daySparkleCellMeters, G4_WATER_DAY_PARAMS.sparkleCellMeters);
  assert.ok(ev.dayWindAmplitude > calm.windAmplitude && ev.dayWindAmplitude <= G4_WATER_DAY_PARAMS.windAmplitudeMax);
  assert.deepEqual(detail.dayParams().wavelengths, [2.6, 1.1, 0.42]);
  assert.equal(ev.drawCalls, 0, 'day wind linkage must not add draw calls to the night neon path');

  detail.setQuality('medium');
  detail.update(0.05, { time: 1.2, isRainNight: false, windSpeed: 1.0, riverBounds: SAMPLE_BOUNDS });
  ev = detail.evidence();
  assert.equal(ev.dayWindLayers, 2);
  assert.equal(detail.dayParams().wavelengths.length, 2);

  detail.setQuality('low');
  ev = detail.evidence();
  assert.equal(ev.dayWindLayers, 0);
  assert.equal(ev.dayWindAmplitude, 0);
  assert.equal(ev.dayGlintLinked, false);
  assert.equal(ev.drawCalls, 0);

  // Night rain path (ripples + neon streaks) still behaves exactly as before.
  detail.setQuality('high');
  detail.update(0.05, {
    time: 2.4,
    isRainNight: true,
    qualityTier: 'high',
    windSpeed: 1.6,
    cameraPos: { x: -3700, y: 18, z: 20 },
    riverBounds: SAMPLE_BOUNDS,
  });
  ev = detail.evidence();
  assert.ok(ev.activeRipples > 0);
  assert.ok(ev.activeNeonStreaks > 0);
  assert.equal(ev.maxDrawCalls, 2);
  detail.dispose();
});
