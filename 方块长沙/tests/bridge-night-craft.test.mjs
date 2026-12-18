import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  createBridgeUnderGlowPatches,
  evaluateBridgeNightPalette,
  sampleBridgeNightState,
} from '../src/bridge-night-program.mjs';

function assertFinitePalette(palette) {
  const numericFields = [
    'hour',
    'nightFactor',
    'blueHourWeight',
    'deepNightWeight',
    'weatherAttenuation',
    'breathFactor',
    'primaryHex',
    'secondaryHex',
    'waterReflectionHex',
    'primaryIntensity',
    'secondaryIntensity',
    'lampEmissiveIntensity',
    'archWashIntensity',
    'waterGlowIntensity',
  ];
  for (const key of numericFields) {
    assert.ok(Number.isFinite(palette[key]), `palette.${key} must be finite, got ${palette[key]}`);
  }
  for (const hexKey of ['primaryHex', 'secondaryHex', 'waterReflectionHex']) {
    assert.ok(Number.isInteger(palette[hexKey]), `${hexKey} must be integer`);
    assert.ok(palette[hexKey] >= 0 && palette[hexKey] <= 0xffffff, `${hexKey} out of 24-bit RGB range`);
  }
  for (const rgb of [palette.primaryRgb, palette.secondaryRgb]) {
    for (const ch of ['r', 'g', 'b']) {
      assert.ok(Number.isFinite(rgb[ch]) && rgb[ch] >= 0 && rgb[ch] <= 1, `rgb.${ch} out of [0,1]`);
    }
  }
  assert.ok(palette.primaryIntensity >= 0 && palette.primaryIntensity <= 1.5);
  assert.ok(palette.secondaryIntensity >= 0 && palette.secondaryIntensity <= 1.2);
  assert.ok(palette.lampEmissiveIntensity >= 0 && palette.lampEmissiveIntensity <= 5.0);
  assert.ok(palette.archWashIntensity >= 0 && palette.archWashIntensity <= 1.5);
  assert.ok(palette.waterGlowIntensity >= 0 && palette.waterGlowIntensity <= 1.6);
}

test('blue hour 19.05h (and 18.4h-19.6h band) renders warm amber-gold primary + cool Xiangjiang river secondary', () => {
  const peak = evaluateBridgeNightPalette(19.05, 'clear', 0, false);
  assertFinitePalette(peak);
  assert.equal(peak.active, true);
  assert.equal(peak.stage, 'blue-hour');
  assert.equal(peak.blueHourWeight, 1);

  // Warm amber-gold primary: R > G > B
  assert.ok(peak.primaryRgb.r > peak.primaryRgb.g && peak.primaryRgb.g > peak.primaryRgb.b,
    `expected warm amber-gold primary, got ${JSON.stringify(peak.primaryRgb)}`);
  // Cool Xiangjiang river secondary: B > R
  assert.ok(peak.secondaryRgb.b > peak.secondaryRgb.r,
    `expected cool Xiangjiang river secondary, got ${JSON.stringify(peak.secondaryRgb)}`);
  assert.ok(peak.primaryIntensity > 0.7);
  assert.ok(peak.secondaryIntensity > 0.45);

  // Boundary hours inside 18.4h-19.6h remain in blue-hour band with positive contrast.
  for (const h of [18.4, 18.75, 19.05, 19.4, 19.6]) {
    const sample = evaluateBridgeNightPalette(h, 'clear', 0, false);
    assertFinitePalette(sample);
    assert.equal(sample.stage, 'blue-hour', `hour ${h} should be in blue-hour stage`);
    assert.ok(sample.blueHourWeight >= 0.45, `hour ${h} should have significant blueHourWeight`);
    assert.ok(sample.primaryRgb.r > sample.primaryRgb.b);
    assert.ok(sample.secondaryRgb.b > sample.secondaryRgb.r);
  }

  // Blue hour lifts cool river accent higher than deep night.
  const deep = evaluateBridgeNightPalette(22.5, 'clear', 0, false);
  assert.equal(deep.stage, 'deep-night');
  assert.ok(peak.secondaryIntensity > deep.secondaryIntensity,
    'blue hour should emphasize Xiangjiang cool river accent more than deep night');
});

test('noon 12.0h and daytime hours automatically extinguish all bridge night emissions', () => {
  for (const h of [9.0, 12.0, 14.5, 16.5]) {
    const p = evaluateBridgeNightPalette(h, 'clear', 1.2, false);
    assertFinitePalette(p);
    assert.equal(p.active, false);
    assert.equal(p.stage, 'day');
    assert.equal(p.nightFactor, 0);
    assert.equal(p.blueHourWeight, 0);
    assert.equal(p.deepNightWeight, 0);
    assert.equal(p.primaryIntensity, 0);
    assert.equal(p.secondaryIntensity, 0);
    assert.equal(p.lampEmissiveIntensity, 0);
    assert.equal(p.archWashIntensity, 0);
    assert.equal(p.waterGlowIntensity, 0);
  }

  const stateNoon = sampleBridgeNightState({ id: 'orange-main-r168', era: 'historic' }, {
    hour: 12.0,
    weather: 'clear',
    timeSec: 12,
  });
  assert.equal(stateNoon.nightFactor, 0);
  assert.equal(stateNoon.lampEmissiveIntensity, 0);
  assert.equal(stateNoon.archWashIntensity, 0);
  assert.equal(stateNoon.waterGlowIntensity, 0);
  assert.equal(stateNoon.palette.stage, 'day');
});

test('rain and mist weather attenuate bridge lighting to prevent bloom overexposure', () => {
  for (const hour of [19.05, 22.5]) {
    const clear = evaluateBridgeNightPalette(hour, 'clear', 0, true);
    const mist = evaluateBridgeNightPalette(hour, 'mist', 0, true);
    const fog = evaluateBridgeNightPalette(hour, 'fog', 0, true);
    const rain = evaluateBridgeNightPalette(hour, 'rain', 0, true);
    const heavyRain = evaluateBridgeNightPalette(hour, 'heavy-rain', 0, true);

    for (const p of [clear, mist, fog, rain, heavyRain]) {
      assertFinitePalette(p);
      assert.ok(p.primaryIntensity > 0);
      assert.ok(p.lampEmissiveIntensity > 0);
    }

    assert.ok(mist.weatherAttenuation < clear.weatherAttenuation);
    assert.equal(fog.weatherAttenuation, mist.weatherAttenuation);
    assert.ok(rain.weatherAttenuation < clear.weatherAttenuation);
    assert.ok(heavyRain.weatherAttenuation < rain.weatherAttenuation);

    assert.ok(mist.primaryIntensity < clear.primaryIntensity);
    assert.ok(rain.primaryIntensity < clear.primaryIntensity);
    assert.ok(rain.lampEmissiveIntensity < clear.lampEmissiveIntensity);
    assert.ok(rain.archWashIntensity < clear.archWashIntensity);
    assert.ok(rain.waterGlowIntensity < clear.waterGlowIntensity);

    // Program state path also respects rain/mist attenuation.
    const stateClear = sampleBridgeNightState({ id: 'orange-main-r168', era: 'historic' }, {
      hour,
      weather: 'clear',
      timeSec: 5,
      reducedMotion: true,
    });
    const stateRain = sampleBridgeNightState({ id: 'orange-main-r168', era: 'historic' }, {
      hour,
      weather: 'rain',
      timeSec: 5,
      reducedMotion: true,
    });
    assert.ok(stateRain.lampEmissiveIntensity < stateClear.lampEmissiveIntensity);
    assert.ok(stateRain.archWashIntensity < stateClear.archWashIntensity);
    assert.ok(stateRain.waterGlowIntensity < stateClear.waterGlowIntensity);
  }
});

test('deep night composed warm-gold breathing cadence locks static when reducedMotion is true', () => {
  // Animated deep night breathes gently across phases.
  const breathLow = evaluateBridgeNightPalette(23.0, 'clear', -Math.PI / 2, false);
  const breathMid = evaluateBridgeNightPalette(23.0, 'clear', 0, false);
  const breathHigh = evaluateBridgeNightPalette(23.0, 'clear', Math.PI / 2, false);

  assert.equal(breathMid.stage, 'deep-night');
  assert.ok(breathLow.breathFactor < breathMid.breathFactor);
  assert.ok(breathHigh.breathFactor > breathMid.breathFactor);
  assert.ok(breathHigh.primaryIntensity > breathLow.primaryIntensity);
  assert.ok(breathHigh.breathFactor - breathLow.breathFactor <= 0.3, 'breathing should remain composed, not strobing');

  // reducedMotion: true locks all phases identically.
  const lockedA = evaluateBridgeNightPalette(23.0, 'clear', -Math.PI / 2, true);
  const lockedB = evaluateBridgeNightPalette(23.0, 'clear', 0, true);
  const lockedC = evaluateBridgeNightPalette(23.0, 'clear', Math.PI / 2, true);
  assert.equal(lockedA.breathFactor, 1);
  assert.equal(lockedB.breathFactor, 1);
  assert.equal(lockedC.breathFactor, 1);
  assert.equal(lockedA.primaryIntensity, lockedB.primaryIntensity);
  assert.equal(lockedB.primaryIntensity, lockedC.primaryIntensity);
  assert.equal(lockedA.lampEmissiveIntensity, lockedC.lampEmissiveIntensity);

  // sampleBridgeNightState also locks pulse & intensities under reducedMotion: true.
  const st1 = sampleBridgeNightState({ id: 'orange-main-r168', era: 'historic' }, {
    hour: 23.0,
    weather: 'clear',
    timeSec: 0,
    reducedMotion: true,
  });
  const st2 = sampleBridgeNightState({ id: 'orange-main-r168', era: 'historic' }, {
    hour: 23.0,
    weather: 'clear',
    timeSec: 3.125,
    reducedMotion: true,
  });
  assert.equal(st1.pulseFactor, 1);
  assert.equal(st2.pulseFactor, 1);
  assert.equal(st1.archWashIntensity, st2.archWashIntensity);
  assert.equal(st1.waterGlowIntensity, st2.waterGlowIntensity);
});

test('extreme/NaN/Inf inputs are safely clamped and under-glow patches obey 0 PointLight / 0 rAF redlines', async () => {
  const edgeCases = [
    [NaN, null, NaN, false],
    [Infinity, 'rain', Infinity, false],
    [-Infinity, undefined, -Infinity, true],
    [43.05, 'clear', 1e12, false],
    [-4.95, { type: 'mist' }, -1e9, false],
  ];
  for (const [h, w, ph, rm] of edgeCases) {
    const p = evaluateBridgeNightPalette(h, w, ph, rm);
    assertFinitePalette(p);
  }
  // 43.05 wraps to 19.05h (blue hour); -4.95 wraps to 19.05h (blue hour).
  assert.equal(evaluateBridgeNightPalette(43.05, 'clear', 0, false).stage, 'blue-hour');
  assert.equal(evaluateBridgeNightPalette(-4.95, 'clear', 0, false).stage, 'blue-hour');

  const spans = [
    { start: { x: 0, y: 18, z: 0 }, end: { x: 76, y: 18, z: 0 }, width: 18, rise: 7.5 },
  ];
  const patches = createBridgeUnderGlowPatches({
    bridgeSpans: spans,
    bridgeId: 'orange-main-r168',
    era: 'historic',
    hour: 12.0,
  });
  try {
    assert.equal(patches.group.visible, false);
    assert.equal(patches.getStats().opacity, 0);
    assert.equal(patches.getStats().stage, 'day');

    patches.update({ hour: 19.05, timeSec: 2, weather: 'clear', reducedMotion: true });
    assert.equal(patches.group.visible, true);
    assert.equal(patches.getStats().stage, 'blue-hour');
    const clearBlueOpacity = patches.getStats().opacity;
    assert.ok(clearBlueOpacity > 0 && clearBlueOpacity <= 0.75);

    patches.update({ hour: 19.05, timeSec: 2, weather: 'rain', reducedMotion: true });
    assert.ok(patches.getStats().opacity < clearBlueOpacity, 'rain should attenuate under-glow patch opacity');

    let lightCount = 0;
    patches.group.traverse((node) => {
      if (node.isLight || node.isPointLight) lightCount++;
    });
    assert.equal(lightCount, 0);
    assert.equal(patches.getStats().drawCalls, 1);
  } finally {
    patches.dispose();
  }

  const raw = await readFile(new URL('../src/bridge-night-program.mjs', import.meta.url), 'utf8');
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  assert.equal([...stripped.matchAll(/\bPointLight\b/g)].length, 0, 'bridge-night-program.mjs must have 0 PointLight');
  assert.equal(
    [...stripped.matchAll(/\brequestAnimationFrame\b/g)].length,
    0,
    'bridge-night-program.mjs must have 0 requestAnimationFrame',
  );
});
