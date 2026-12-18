import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  STALL_PREFABS,
  createOldStreetStalls,
  evaluateStallAtmosphere,
} from '../src/old-street-stalls.mjs';

const CRAFT_STALL_SITES = [
  { id: 'pozi-tofu', kind: 'stinky-tofu-smoke', position: [-3090, 52.0, 725], facing: -1.1, seed: 2802 },
  { id: 'taiping-baba', kind: 'sugar-oil-baba', position: [-3093, 52.0, 720], facing: -0.6, seed: 2805 },
  { id: 'pozi-noodle', kind: 'noodle-steam', position: [-3096, 52.0, 718], facing: 0.4, seed: 2801 },
];

test('evaluateStallAtmosphere: day -> blue-hour (19.05h) -> night-market (20.0h-23.5h) progression', () => {
  const noon = evaluateStallAtmosphere(12.0, 'clear', 0, true);
  const blueHour = evaluateStallAtmosphere(19.05, 'clear', 0, true);
  const nightStart = evaluateStallAtmosphere(20.0, 'clear', 0, true);
  const nightMid = evaluateStallAtmosphere(21.5, 'clear', 0, true);
  const nightEnd = evaluateStallAtmosphere(23.5, 'clear', 0, true);

  assert.equal(noon.phase, 'day');
  assert.equal(blueHour.phase, 'blue-hour');
  assert.equal(nightStart.phase, 'night-market');
  assert.equal(nightMid.phase, 'night-market');
  assert.equal(nightEnd.phase, 'night-market');

  // Red-gold lantern glow rises from faint daylight -> warm blue-hour -> rich night-market peak
  assert.ok(noon.lanternGlow >= 0 && noon.lanternGlow <= 0.15, `noon lanternGlow=${noon.lanternGlow}`);
  assert.ok(blueHour.lanternGlow > noon.lanternGlow + 0.4, 'blue-hour lanternGlow must rise well above noon');
  assert.ok(nightMid.lanternGlow > blueHour.lanternGlow + 0.15, 'night-market lanternGlow must exceed blue-hour');
  assert.ok(nightStart.lanternGlow >= 0.9 && nightEnd.lanternGlow >= 0.9, '20.0h-23.5h should sustain peak lantern glow');

  // Steam visibility: naturally light in daytime, rich at night-market
  assert.ok(noon.steamVisibility > 0.2 && noon.steamVisibility < 0.45, `noon steamVisibility=${noon.steamVisibility}`);
  assert.ok(blueHour.steamVisibility > noon.steamVisibility, 'blue-hour steam should be clearer than noon');
  assert.ok(nightMid.steamVisibility > blueHour.steamVisibility, 'night-market steam should peak under lanterns');

  // Hearth base climbs from daytime to night-market
  assert.ok(noon.hearthPulse < blueHour.hearthPulse && blueHour.hearthPulse < nightMid.hearthPulse);

  // Robustness on edge/wrapped inputs
  const wrapped = evaluateStallAtmosphere(-2.5, { kind: 'clear' }, Number.NaN, false);
  assert.equal(wrapped.hour, 21.5);
  assert.equal(wrapped.phase, 'night-market');
  for (const val of [wrapped.lanternGlow, wrapped.hearthPulse, wrapped.steamVisibility, wrapped.nightFactor]) {
    assert.ok(Number.isFinite(val) && val >= 0 && val <= 1);
  }
});

test('evaluateStallAtmosphere: rain softly dampens steam visibility and softens lantern/hearth glow', () => {
  const clearNight = evaluateStallAtmosphere(21.5, 'clear', 0, true);
  const drizzleNight = evaluateStallAtmosphere(21.5, 'drizzle', 0, true);
  const rainNight = evaluateStallAtmosphere(21.5, 'rain', 0, true);
  const heavyRainNight = evaluateStallAtmosphere(21.5, 'heavy-rain', 0, true);
  const objRainNight = evaluateStallAtmosphere(21.5, { rain: 0.8 }, 0, true);

  assert.equal(clearNight.isRain, false);
  assert.equal(drizzleNight.isRain, true);
  assert.equal(rainNight.isRain, true);
  assert.equal(heavyRainNight.isRain, true);
  assert.equal(objRainNight.isRain, true);

  // Monotonic gentle dampening with heavier rain, never abruptly zeroed
  assert.ok(drizzleNight.steamVisibility < clearNight.steamVisibility);
  assert.ok(rainNight.steamVisibility < drizzleNight.steamVisibility);
  assert.ok(heavyRainNight.steamVisibility < rainNight.steamVisibility);
  assert.ok(heavyRainNight.steamVisibility > 0.35, 'rain should softly dampen steam without zeroing it');

  assert.ok(rainNight.lanternGlow < clearNight.lanternGlow && rainNight.lanternGlow > 0.75);
  assert.ok(rainNight.hearthPulse < clearNight.hearthPulse && rainNight.hearthPulse > 0.65);

  // Daytime rain also dampens steam further from already-light daytime baseline
  const clearNoon = evaluateStallAtmosphere(12.0, 'clear', 0, true);
  const rainNoon = evaluateStallAtmosphere(12.0, 'rain', 0, true);
  assert.ok(rainNoon.steamVisibility < clearNoon.steamVisibility);
});

test('evaluateStallAtmosphere: reducedMotion locks pulse static while normal mode pulses organically', () => {
  const times = [0, 0.35, 0.9, 1.6, 2.75, 5.4, 12.1];

  const staticSamples = times.map((t) => evaluateStallAtmosphere(21.5, 'clear', t, true));
  for (const s of staticSamples) {
    assert.equal(s.reducedMotion, true);
    assert.equal(s.hearthPulse, staticSamples[0].hearthPulse, 'reducedMotion must lock hearthPulse across time');
    assert.equal(s.lanternGlow, staticSamples[0].lanternGlow, 'reducedMotion must lock lanternGlow across time');
  }

  const liveSamples = times.map((t) => evaluateStallAtmosphere(21.5, 'clear', t, false));
  const minHearth = Math.min(...liveSamples.map((s) => s.hearthPulse));
  const maxHearth = Math.max(...liveSamples.map((s) => s.hearthPulse));
  assert.ok(maxHearth - minHearth > 0.08, `expected visible hearth pulse swing, got ${(maxHearth - minHearth).toFixed(4)}`);
  assert.ok(minHearth > 0.7 && maxHearth < 1.0, 'hearth pulse should breathe without hard clipping');
});

test('tofu/baba/noodle prefabs carry lantern and hearth glow roles and drive material atmosphere without extra DrawCalls', () => {
  for (const kind of ['stinky-tofu-smoke', 'sugar-oil-baba', 'noodle-steam']) {
    const openGlows = STALL_PREFABS[kind].open.filter((p) => p.shape === 'glow');
    assert.ok(openGlows.some((p) => p.glowRole === 'lantern'), `${kind} should include a warm lantern glow part`);
    assert.ok(openGlows.some((p) => p.glowRole === 'hearth'), `${kind} should include a hearth/pan glow part`);
    assert.equal(STALL_PREFABS[kind].closed.some((p) => p.shape === 'glow'), false, `${kind} closed form must stay unlit`);
  }

  const stalls = createOldStreetStalls({ sites: CRAFT_STALL_SITES, quality: 'high', reducedMotion: false });
  const cam = { x: -3093, y: 53.7, z: 722 };

  // Zero Lights & <= 3 InstancedMesh DrawCalls
  let lightCount = 0;
  let meshCount = 0;
  stalls.root.traverse((obj) => {
    if (obj.isLight) lightCount++;
    if (obj.isMesh) {
      meshCount++;
      assert.equal(obj.isInstancedMesh, true);
    }
  });
  assert.equal(lightCount, 0, 'zero Lights allowed in stall scene graph');
  assert.ok(meshCount <= 3 && meshCount >= 1, `DrawCall mesh count must remain <= 3, got ${meshCount}`);

  const body = stalls.root.getObjectByName('stall-body');
  const glow = stalls.root.getObjectByName('stall-glow');
  const cNoon = new THREE.Color();
  const cBlue = new THREE.Color();
  const cNight = new THREE.Color();

  // Noon -> Blue Hour (19.05h) -> Night Market (21.5h)
  stalls.update(0.016, { hour: 12.0, weather: 'clear', cameraPosition: cam, timeSec: 0 });
  const noonEmissive = body.material.emissiveIntensity;
  const noonAtmo = stalls.getState().atmosphere;
  glow.getColorAt(0, cNoon);

  stalls.update(0.016, { hour: 19.05, weather: 'clear', cameraPosition: cam, timeSec: 0 });
  const blueEmissive = body.material.emissiveIntensity;
  const blueAtmo = stalls.getState().atmosphere;
  glow.getColorAt(0, cBlue);

  stalls.update(0.016, { hour: 21.5, weather: 'clear', cameraPosition: cam, timeSec: 0 });
  const nightEmissive = body.material.emissiveIntensity;
  const nightAtmo = stalls.getState().atmosphere;
  glow.getColorAt(0, cNight);

  assert.equal(noonAtmo.phase, 'day');
  assert.equal(blueAtmo.phase, 'blue-hour');
  assert.equal(nightAtmo.phase, 'night-market');
  assert.ok(blueEmissive > noonEmissive && nightEmissive > blueEmissive, 'warm ambient emissive should climb into night-market');
  assert.ok(
    (cNight.r + cNight.g + cNight.b) > (cBlue.r + cBlue.g + cBlue.b) &&
    (cBlue.r + cBlue.g + cBlue.b) > (cNoon.r + cNoon.g + cNoon.b),
    'glow instance luminance should increase from noon to blue-hour to night-market',
  );

  // Live pulse updates glow instanceColor WITHOUT rewriting instanceMatrix
  const vBody = body.instanceMatrix.version;
  const vGlow = glow.instanceMatrix.version;
  const vGlowColorBefore = glow.instanceColor.version;
  stalls.update(0.2, { hour: 21.5, weather: 'clear', cameraPosition: cam, timeSec: 0.55 });
  assert.equal(body.instanceMatrix.version, vBody, 'pulse must not rewrite body instanceMatrix');
  assert.equal(glow.instanceMatrix.version, vGlow, 'pulse must not rewrite glow instanceMatrix');
  assert.ok(glow.instanceColor.version > vGlowColorBefore, 'live pulse should refresh glow instanceColor');

  // reducedMotion freezes glow instanceColor across repeated updates
  stalls.setReducedMotion(true);
  stalls.update(0.016, { hour: 21.5, weather: 'clear', cameraPosition: cam });
  const vGlowColorFrozen = glow.instanceColor.version;
  for (let i = 0; i < 6; i++) {
    stalls.update(0.15, { hour: 21.5, weather: 'clear', cameraPosition: cam });
  }
  assert.equal(glow.instanceColor.version, vGlowColorFrozen, 'reducedMotion must keep glow instanceColor static');
  assert.equal(glow.instanceMatrix.version, vGlow, 'reducedMotion must not rewrite glow instanceMatrix');

  stalls.dispose();
});

test('craft redlines: zero PointLight and zero rAF tokens in old-street-stalls.mjs', () => {
  const source = readFileSync(new URL('../src/old-street-stalls.mjs', import.meta.url), 'utf8');
  const forbidden = [
    ['Point', 'Light'].join(''),
    ['request', 'Animation', 'Frame'].join(''),
    ['set', 'Interval'].join(''),
    ['set', 'Timeout'].join(''),
  ];
  for (const tok of forbidden) {
    assert.equal(source.includes(tok), false, `Forbidden token found in old-street-stalls.mjs: ${tok}`);
  }
});
