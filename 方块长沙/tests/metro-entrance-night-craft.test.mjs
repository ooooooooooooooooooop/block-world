import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';
import {
  applyMetroEntranceNightGlow,
  decorateMetroEntrances,
  evaluateMetroEntranceNightGlow
} from '../src/metro-entrance-render.mjs';
import { SURFACE_METRO_EXITS } from '../src/wuyi-metro-exits.mjs';
import { decorateSurfaceMetroExits } from '../src/wuyi-metro-render.mjs';

test('daytime (8.0h–17.0h including 12.0h noon) strictly zeroes metro entrance glow', () => {
  for (const hour of [8.0, 9.5, 12.0, 14.25, 17.0]) {
    for (const weather of ['clear', 'rain', 'fog', 'storm']) {
      const glow = evaluateMetroEntranceNightGlow(hour, weather);
      assert.equal(glow.totemGlow, 0, `totemGlow must be 0 at ${hour}h (${weather})`);
      assert.equal(glow.canopyGlow, 0, `canopyGlow must be 0 at ${hour}h (${weather})`);
      assert.equal(glow.trimGlow, 0, `trimGlow must be 0 at ${hour}h (${weather})`);
      assert.equal(glow.warmBias, 0, `warmBias must be 0 at ${hour}h (${weather})`);
    }
  }
});

test('blue hour 19.05h peaks totem & canopy glow and night 20.0h–23.5h stays warmly lit', () => {
  const dusk = evaluateMetroEntranceNightGlow(18.0, 'clear');
  const blueHour = evaluateMetroEntranceNightGlow(19.05, 'clear');
  const night21 = evaluateMetroEntranceNightGlow(21.0, 'clear');
  const night235 = evaluateMetroEntranceNightGlow(23.5, 'clear');
  const lateNight = evaluateMetroEntranceNightGlow(2.0, 'clear');

  for (const sample of [dusk, blueHour, night21, night235, lateNight]) {
    for (const key of ['totemGlow', 'canopyGlow', 'trimGlow', 'warmBias']) {
      assert.ok(Number.isFinite(sample[key]), `${key} must be finite`);
      assert.ok(sample[key] >= 0 && sample[key] <= 1, `${key} must stay in [0, 1]`);
    }
  }

  // Blue hour 19.05h peak
  assert.ok(blueHour.totemGlow > night21.totemGlow, '19.05h totemGlow should peak above steady night');
  assert.ok(blueHour.canopyGlow > night21.canopyGlow, '19.05h canopyGlow should peak above steady night');
  assert.ok(blueHour.trimGlow > night21.trimGlow, '19.05h trimGlow should peak above steady night');
  assert.ok(blueHour.totemGlow > dusk.totemGlow, '19.05h should exceed early dusk');
  assert.ok(blueHour.totemGlow >= 0.95, '19.05h totemGlow should reach peak luminance');

  // Steady evening/night illumination (20.0h–23.5h)
  assert.ok(night21.totemGlow > 0.7 && night21.canopyGlow > 0.6);
  assert.ok(night235.totemGlow > 0.7 && night235.canopyGlow > 0.6);
  assert.ok(night21.warmBias > 0.7, 'night canopy lining should keep warm-white bias');

  // Late night softly dimmed relative to evening
  assert.ok(lateNight.totemGlow > 0 && lateNight.totemGlow < night21.totemGlow);

  // 24h wraparound equivalence
  assert.deepEqual(evaluateMetroEntranceNightGlow(19.05 + 24, 'clear'), blueHour);
  assert.deepEqual(evaluateMetroEntranceNightGlow(-4.95, 'clear'), blueHour);
});

test('rain, storm, fog, and mist softly attenuate glow to prevent overexposure', () => {
  const clear = evaluateMetroEntranceNightGlow(19.05, 'clear');
  const rain = evaluateMetroEntranceNightGlow(19.05, 'rain');
  const storm = evaluateMetroEntranceNightGlow(19.05, 'storm');
  const mist = evaluateMetroEntranceNightGlow(19.05, 'mist');
  const fog = evaluateMetroEntranceNightGlow(19.05, 'fog');

  for (const damp of [rain, storm, mist, fog]) {
    assert.ok(damp.totemGlow > 0 && damp.totemGlow < clear.totemGlow);
    assert.ok(damp.canopyGlow > 0 && damp.canopyGlow < clear.canopyGlow);
    assert.ok(damp.trimGlow > 0 && damp.trimGlow < clear.trimGlow);
  }
  assert.ok(storm.totemGlow < rain.totemGlow, 'storm should attenuate more than rain');
  assert.ok(fog.totemGlow < mist.totemGlow, 'fog should attenuate more than mist');
});

test('invalid inputs safely zero out without throwing', () => {
  for (const badHour of [NaN, Infinity, -Infinity, null, undefined, '19.05', {}]) {
    const glow = evaluateMetroEntranceNightGlow(badHour, 'clear');
    assert.deepEqual(glow, { totemGlow: 0, canopyGlow: 0, trimGlow: 0, warmBias: 0 });
  }
  // Invalid weather safely falls back to clear
  const clear = evaluateMetroEntranceNightGlow(19.05, 'clear');
  assert.deepEqual(evaluateMetroEntranceNightGlow(19.05, null), clear);
  assert.deepEqual(evaluateMetroEntranceNightGlow(19.05, undefined), clear);
  assert.deepEqual(evaluateMetroEntranceNightGlow(19.05, 'unknown-weather'), clear);
  // No-arg calls on helper & decorator never throw
  assert.deepEqual(applyMetroEntranceNightGlow(), { totemGlow: 0, canopyGlow: 0, trimGlow: 0, warmBias: 0 });
  assert.doesNotThrow(() => decorateMetroEntrances());
});

test('material update hook modulates emissive smoothly without adding DrawCalls', () => {
  const makeMaterials = () => ({
    pavement: new THREE.MeshStandardMaterial({ color: '#777777' }),
    cream: new THREE.MeshStandardMaterial({ color: '#e8e2d5' }),
    dark: new THREE.MeshStandardMaterial({ color: '#1b1d22' }),
    trim: new THREE.MeshStandardMaterial({ color: '#c4c8ce', emissive: '#ffffff', emissiveIntensity: 0 }),
    clearGlass: new THREE.MeshStandardMaterial({ color: '#99b8cc' }),
    orange: new THREE.MeshStandardMaterial({ color: '#e66b28' }),
    glow: new THREE.MeshStandardMaterial({ color: '#fff3d6', emissive: '#ffdfaa', emissiveIntensity: 0 }),
    leaf: new THREE.MeshStandardMaterial({ color: '#446644' }),
    hedge: new THREE.MeshStandardMaterial({ color: '#335533' })
  });

  const groupBase = new THREE.Group();
  const entryBase = { originX: -3072, originZ: 0, furniture: [] };
  const matsBase = makeMaterials();
  decorateMetroEntrances(groupBase, entryBase, () => 50, matsBase, () => {}, SURFACE_METRO_EXITS);

  const groupNight = new THREE.Group();
  const entryNight = { originX: -3072, originZ: 0, furniture: [] };
  const matsNight = makeMaterials();
  decorateMetroEntrances(
    groupNight,
    entryNight,
    () => 50,
    matsNight,
    () => {},
    SURFACE_METRO_EXITS,
    1024,
    { hour: 19.05, weather: 'clear' }
  );

  // Zero DrawCall increase
  assert.equal(groupNight.children.length, groupBase.children.length);
  assert.ok(matsNight.glow.emissiveIntensity > 1.0);
  assert.ok(matsNight.trim.emissiveIntensity > 0);

  // Dynamic update via userData hook
  const noonGlow = groupNight.userData.updateMetroNightGlow(12.0, 'clear');
  assert.equal(noonGlow.totemGlow, 0);
  assert.equal(matsNight.glow.emissiveIntensity, 0);
  assert.equal(matsNight.trim.emissiveIntensity, 0);

  const rainGlow = groupNight.userData.updateMetroNightGlow(19.05, 'rain');
  const rainIntensity = matsNight.glow.emissiveIntensity;
  const clearGlow = groupNight.userData.updateMetroNightGlow(19.05, 'clear');
  const clearIntensity = matsNight.glow.emissiveIntensity;
  assert.ok(rainGlow.totemGlow < clearGlow.totemGlow);
  assert.ok(rainIntensity > 0 && rainIntensity < clearIntensity);
});

test('source guard: zero PointLight and zero requestAnimationFrame in metro-entrance-render.mjs', async () => {
  const source = await readFile(new URL('../src/metro-entrance-render.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bPointLight\b/, 'metro-entrance-render.mjs must not instantiate PointLight');
  assert.doesNotMatch(source, /\brequestAnimationFrame\b/, 'metro-entrance-render.mjs must not call requestAnimationFrame');
});

test('runtime wiring: wuyi-metro-render.mjs and world.mjs forward hour/weather and invoke updateMetroNightGlow', async () => {
  const makeMaterials = () => ({
    pavement: new THREE.MeshStandardMaterial({ color: '#777777' }),
    cream: new THREE.MeshStandardMaterial({ color: '#e8e2d5' }),
    dark: new THREE.MeshStandardMaterial({ color: '#1b1d22' }),
    trim: new THREE.MeshStandardMaterial({ color: '#c4c8ce', emissive: '#ffffff', emissiveIntensity: 0 }),
    clearGlass: new THREE.MeshStandardMaterial({ color: '#99b8cc' }),
    orange: new THREE.MeshStandardMaterial({ color: '#e66b28' }),
    glow: new THREE.MeshStandardMaterial({ color: '#fff3d6', emissive: '#ffdfaa', emissiveIntensity: 0 }),
    leaf: new THREE.MeshStandardMaterial({ color: '#446644' }),
    hedge: new THREE.MeshStandardMaterial({ color: '#335533' })
  });

  // 1) Explicit options forwarded by decorateSurfaceMetroExits
  const groupDirect = new THREE.Group();
  const entryDirect = { originX: -3072, originZ: 0, terrain: { size: 1024 }, furniture: [] };
  const matsDirect = makeMaterials();
  decorateSurfaceMetroExits(
    groupDirect,
    entryDirect,
    () => 50,
    matsDirect,
    () => {},
    { hour: 19.05, weather: 'clear' }
  );
  assert.equal(typeof groupDirect.userData.updateMetroNightGlow, 'function');
  assert.equal(entryDirect.updateMetroNightGlow, groupDirect.userData.updateMetroNightGlow);
  assert.ok(matsDirect.glow.emissiveIntensity > 1.0, '19.05h blue hour should light metro exits via decorateSurfaceMetroExits');
  groupDirect.userData.updateMetroNightGlow(12.0, 'clear');
  assert.equal(matsDirect.glow.emissiveIntensity, 0, 'noon 12.0h must extinguish metro exit glow');

  // 2) entry.metroNightGlowOptions fallback forwarded when called with 5 args (as from wuyi.mjs)
  const groupFallback = new THREE.Group();
  const entryFallback = {
    originX: -3072,
    originZ: 0,
    terrain: { size: 1024 },
    furniture: [],
    metroNightGlowOptions: { hour: 21.5, weather: 'rain' }
  };
  const matsFallback = makeMaterials();
  decorateSurfaceMetroExits(groupFallback, entryFallback, () => 50, matsFallback, () => {});
  assert.equal(typeof entryFallback.updateMetroNightGlow, 'function');
  assert.ok(matsFallback.glow.emissiveIntensity > 0, 'entry.metroNightGlowOptions should light metro exits on initial decorate');
  entryFallback.updateMetroNightGlow(12.0, 'clear');
  assert.equal(matsFallback.glow.emissiveIntensity, 0);

  // 3) Source wiring regression guards on wuyi-metro-render.mjs and world.mjs
  const wuyiMetroSource = await readFile(new URL('../src/wuyi-metro-render.mjs', import.meta.url), 'utf8');
  assert.match(
    wuyiMetroSource,
    /decorateMetroEntrances\([^)]*SURFACE_METRO_EXITS\s*,\s*size\s*,\s*resolvedOptions\s*\)/,
    'wuyi-metro-render.mjs must forward options (hour/weather) to decorateMetroEntrances'
  );
  const worldSource = await readFile(new URL('../src/world.mjs', import.meta.url), 'utf8');
  assert.match(worldSource, /metroNightGlowOptions\s*=\s*\{/, 'world.mjs must pass hour/weather options into wuyi metro decoration');
  assert.match(worldSource, /updateMetroNightGlow/, 'world.mjs must register and invoke updateMetroNightGlow');
  assert.match(worldSource, /lastMetroNightGlowKey/, 'world.mjs must deduplicate metro night glow updates with dirty key');
});
