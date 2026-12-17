import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { resolveSkyPalette } from '../src/sky-sunset-palette.mjs';
import { NEXT_GEN5_DUSK_PROFILE_ID, DEFAULT_ART_PROFILE_ID, getArtProfile, resolveArtProfileConfig } from '../src/art-profile.mjs';
import { createCityLighting } from '../src/city-lighting.mjs';
import { cityFogDensity, gen5FogDensity } from '../src/height-river-fog.mjs';

function hexChannels(hex) {
  return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
}

function maxChannelDelta(hexA, hexB) {
  const a = hexChannels(hexA);
  const b = hexChannels(hexB);
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

test('resolveSkyPalette returns complete atmospheric structure for golden hour, fire clouds, blue hour, night, and morning river mist', () => {
  const golden = resolveSkyPalette({ hour: 17.5, weather: 'clear', profileId: NEXT_GEN5_DUSK_PROFILE_ID });
  const firePeak = resolveSkyPalette({ hour: 18.0, weather: 'clear', profileId: NEXT_GEN5_DUSK_PROFILE_ID });
  const blueHour = resolveSkyPalette({ hour: 18.5, weather: 'clear', profileId: NEXT_GEN5_DUSK_PROFILE_ID });
  const night = resolveSkyPalette({ hour: 22.0, weather: 'clear', profileId: NEXT_GEN5_DUSK_PROFILE_ID });
  const morningMist = resolveSkyPalette({ hour: 6.5, weather: 'mist', profileId: NEXT_GEN5_DUSK_PROFILE_ID });

  for (const sample of [golden, firePeak, blueHour, night, morningMist]) {
    assert.equal(typeof sample.top, 'number');
    assert.equal(typeof sample.horizon, 'number');
    assert.equal(typeof sample.bottom, 'number');
    assert.equal(typeof sample.halo, 'number');
    assert.equal(typeof sample.sunsetBand, 'number');
    assert.equal(typeof sample.cloudUnderTint, 'number');
    assert.equal(typeof sample.starVisibility, 'number');
    assert.equal(typeof sample.cityDome, 'object');
    assert.equal(typeof sample.cityDome.color, 'number');
    assert.equal(typeof sample.cityDome.intensity, 'number');
    assert.equal(typeof sample.cityDome.elevation, 'number');
  }

  // Fire-cloud peak has strong sunsetBand and warm red/orange cloud under-tint (R > B)
  assert.ok(firePeak.sunsetBand >= 0.85);
  const [cr, , cb] = hexChannels(firePeak.cloudUnderTint);
  assert.ok(cr > cb + 80, `expected warm fire-cloud under-tint, got R=${cr} B=${cb}`);

  // Blue hour bridges sunset and night with rising city light dome and stars
  assert.ok(blueHour.sunsetBand > 0.1 && blueHour.sunsetBand < firePeak.sunsetBand);
  assert.ok(blueHour.starVisibility > 0.1 && blueHour.starVisibility < night.starVisibility);
  assert.ok(blueHour.cityDome.intensity > 0.15);

  // Clear night has strong stars, moon glow, and warm city dome
  assert.ok(night.starVisibility >= 0.85);
  assert.ok(night.moonGlow >= 0.7);
  assert.ok(night.cityDome.intensity >= 0.3);

  // Rain suppresses stars & moon completely
  const rainNight = resolveSkyPalette({ hour: 22.0, weather: 'rain', profileId: NEXT_GEN5_DUSK_PROFILE_ID });
  assert.equal(rainNight.starVisibility, 0);
  assert.equal(rainNight.moonGlow, 0);

  // Morning river mist boosts riverMist and fog density only under next-gen5-dusk-preview
  assert.ok(morningMist.riverMist > 0.7);
  assert.equal(cityFogDensity.length, 1);
  const baseFog = cityFogDensity({ time: 'morning', weather: 'mist', hour: 6.5 });
  const gen5Fog = gen5FogDensity({ time: 'morning', weather: 'mist', hour: 6.5, profileId: NEXT_GEN5_DUSK_PROFILE_ID });
  assert.ok(gen5Fog > baseFog);
  assert.doesNotThrow(() => gen5FogDensity(null));
});

test('resolveSkyPalette is continuous across 0.25h sampling over full 24h cycle and defends null/NaN inputs', () => {
  const samples = [];
  for (let i = 0; i < 96; i++) {
    samples.push(resolveSkyPalette({ hour: i * 0.25, weather: 'clear', profileId: NEXT_GEN5_DUSK_PROFILE_ID }));
  }

  for (let i = 0; i < 96; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % 96];
    assert.ok(maxChannelDelta(a.top, b.top) <= 45, `top jump at step ${i}`);
    assert.ok(maxChannelDelta(a.horizon, b.horizon) <= 65, `horizon jump at step ${i}`);
    assert.ok(Math.abs(a.sunsetBand - b.sunsetBand) <= 0.22, `sunsetBand jump at step ${i}`);
    assert.ok(Math.abs(a.starVisibility - b.starVisibility) <= 0.22, `starVisibility jump at step ${i}`);
    assert.ok(Math.abs(a.cityDome.intensity - b.cityDome.intensity) <= 0.08, `cityDome jump at step ${i}`);
  }

  const nanSample = resolveSkyPalette({ hour: Number.NaN, weather: null, profileId: NEXT_GEN5_DUSK_PROFILE_ID });
  const noonSample = resolveSkyPalette({ hour: 12, weather: 'clear', profileId: NEXT_GEN5_DUSK_PROFILE_ID });
  assert.deepEqual(nanSample, noonSample);

  const negSample = resolveSkyPalette({ hour: -6, weather: undefined, profileId: NEXT_GEN5_DUSK_PROFILE_ID });
  const wrapSample = resolveSkyPalette({ hour: 18, weather: 'clear', profileId: NEXT_GEN5_DUSK_PROFILE_ID });
  assert.deepEqual(negSample, wrapSample);

  assert.doesNotThrow(() => resolveSkyPalette(null));
  assert.deepEqual(resolveSkyPalette(null), resolveSkyPalette());

  // Rain 96-point continuity across 24h cycle (including 05:00 -> 05:30)
  const rainSamples = [];
  for (let i = 0; i < 96; i++) {
    rainSamples.push(resolveSkyPalette({ hour: i * 0.25, weather: 'rain', profileId: NEXT_GEN5_DUSK_PROFILE_ID }));
  }
  for (let i = 0; i < 96; i++) {
    const a = rainSamples[i];
    const b = rainSamples[(i + 1) % 96];
    assert.ok(maxChannelDelta(a.top, b.top) <= 45, `rain top jump at step ${i}`);
    assert.ok(maxChannelDelta(a.horizon, b.horizon) <= 65, `rain horizon jump at step ${i}`);
    assert.ok(Math.abs(a.cityDome.intensity - b.cityDome.intensity) <= 0.18, `rain cityDome jump at step ${i}`);
  }
});

test('createCityLighting keeps Gen5 uniforms disabled on default profile and activates them on next-gen5-dusk-preview with 0 PointLight', (t) => {
  t.mock.method(THREE.PMREMGenerator.prototype, 'fromScene', function mockFromScene() {
    const tex = new THREE.Texture();
    tex.mapping = THREE.CubeUVReflectionMapping;
    return { texture: tex, dispose() {} };
  });
  t.mock.method(THREE.PMREMGenerator.prototype, 'dispose', () => {});

  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  const sun = new THREE.DirectionalLight();
  const renderer = { toneMappingExposure: 1 };
  const materials = { setEnvironment() {}, setEnvironmentBlend() {} };

  const lighting = createCityLighting(scene, sun, { renderer, materials });
  const skyMesh = scene.getObjectByName('city-sky');
  assert.equal(skyMesh.material.uniforms.uGen5Enabled.value, 0);

  const gen5Config = resolveArtProfileConfig(NEXT_GEN5_DUSK_PROFILE_ID, 'high');
  assert.equal(gen5Config.profileId, NEXT_GEN5_DUSK_PROFILE_ID);
  assert.equal(resolveArtProfileConfig().profileId, DEFAULT_ART_PROFILE_ID);

  lighting.setArtProfile(gen5Config);
  lighting.setTimeOfDay(18.5, 'clear');
  assert.equal(skyMesh.material.uniforms.uGen5Enabled.value, 1);
  assert.ok(skyMesh.material.uniforms.uCityDomeIntensity.value > 0.15);
  assert.ok(skyMesh.material.uniforms.uStarVisibility.value > 0.1);

  // Moon direction continuity across midnight: 23:45 -> 00:00 -> 00:15 angular delta < 5 deg
  const moonDirs = [];
  for (const h of [23.75, 0.0, 0.25]) {
    lighting.setTimeOfDay(h, 'clear');
    moonDirs.push(skyMesh.material.uniforms.uMoonDir.value.clone().normalize());
  }
  for (let i = 0; i < moonDirs.length - 1; i++) {
    const deg = THREE.MathUtils.radToDeg(moonDirs[i].angleTo(moonDirs[i + 1]));
    assert.ok(deg < 5, `moon direction jump across midnight step ${i}: ${deg} deg`);
  }

  let pointLights = 0;
  scene.traverse((obj) => {
    if (obj.isPointLight || obj.type === 'PointLight') pointLights++;
  });
  assert.equal(pointLights, 0);
  lighting.dispose();
});

test('Wave 7A A1 leaves next-gen5-dusk-preview profile, sky palette flags, and fog density untouched', () => {
  const profile = getArtProfile(NEXT_GEN5_DUSK_PROFILE_ID);
  assert.equal(profile.skyAtmosphere.morningRiverMist, true);
  assert.equal(profile.cinematicGrade.enabled, true);
  // K1 defaults are inherited from next-gen4-preview without changing gen5's look
  assert.equal(profile.daylight.lighting.hemi, 0.72);
  assert.equal(profile.daylight.lighting.hemiClear, 0.72);
  assert.equal(profile.daylight.lighting.sunToSkyRatioTarget, 4.5);
  for (const tier of ['ultra', 'high', 'medium', 'low']) {
    const cfg = resolveArtProfileConfig(NEXT_GEN5_DUSK_PROFILE_ID, tier);
    const slots = cfg.nextGenSlots;
    assert.equal(slots.g4d_materialGrain.active, false);
    assert.equal(slots.g4e_waterGlint.active, false);
    assert.equal(slots.g4f_cinematicDayGrade.active, false);
    assert.equal(slots.g4g_contactShadows.active, false);
    assert.equal(slots.g4g_contactShadows.steps, 0);
    assert.equal(slots.g4c_taaTiltShift.sharpenStrength, 0.0);
  }
  // gen5 fog density keeps the pre-A1 formula (full-height morning boost + 0.28 river-mist factor)
  const { lerp, smoothstep } = THREE.MathUtils;
  const MORNING = -Math.log(0.65) / 1500;
  for (const hour of [6.5, 8.5, 13, 22]) {
    for (const weather of ['clear', 'mist', 'rain']) {
      const s = ((hour % 24) + 24) % 24;
      const morning = smoothstep(s, 6.5, 8.5) * (1 - smoothstep(s, 8.5, 12));
      const daytime = hour >= 6 && hour < 18;
      const timeDensity = daytime ? lerp(0.72, 1, morning) : 0.70;
      const riverMist = smoothstep(s, 5.25, 6.75) * (1 - smoothstep(s, 8.25, 10.0));
      const expected = MORNING * timeDensity * { clear: 1, mist: 2.25, rain: 3 }[weather] * (1 + 0.28 * riverMist);
      const actual = gen5FogDensity({ time: hour >= 6 && hour < 18 ? 'day' : 'night', weather, hour, profileId: NEXT_GEN5_DUSK_PROFILE_ID });
      assert.ok(Math.abs(actual - expected) < 1e-12, `gen5 fog ${weather} ${hour}h drifted: ${actual} vs ${expected}`);
    }
  }
  // The shared base cityFogDensity keeps its legacy full-height morning behaviour (profileId-less)
  assert.equal(cityFogDensity({ time: 'day', weather: 'clear', hour: 8.5 }), MORNING * lerp(0.72, 1, 1));
  assert.equal(cityFogDensity({ time: 'day', weather: 'clear', hour: 13 }), MORNING * lerp(0.72, 1, 0));
});
