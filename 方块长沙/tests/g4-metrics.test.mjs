import test from 'node:test';
import assert from 'node:assert/strict';
import {
  eraScorecard,
  gen4Metrics,
  imageMetrics,
} from '../scripts/lib/image-metrics.mjs';

function makeFrame(width, height, sampler) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = sampler(x, y);
      data.set([r, g, b, 255], 4 * (y * width + x));
    }
  }
  return { data, width, height };
}

test('gen4Metrics (a) GI indirect lift and shadow detail retention ratio', () => {
  // Reference without GI: dark shadow block with crushed detail on left half, lit right half
  const noGi = makeFrame(32, 16, (x, y) => {
    if (x < 16) return [4, 4, 4];
    return [180, 180, 180];
  });
  // GI frame: shadow region lifted and retains subtle spatial variation (non-crushed)
  const withGi = makeFrame(32, 16, (x, y) => {
    if (x < 16) {
      const detail = ((x + y) % 2) ? 32 : 20;
      return [detail, detail, detail + 4];
    }
    return [184, 184, 184];
  });

  const single = gen4Metrics(withGi);
  assert.equal(single.hasComparison, false);
  assert.equal(single.temporal.available, false);
  assert.ok(single.gi.shadowSamples > 0);
  assert.equal(single.gi.shadowNonCrushRatio, 1);

  const compared = gen4Metrics(withGi, noGi, { masks: { shadow: [0, 0, 0.45, 1] } });
  assert.equal(compared.hasComparison, true);
  assert.ok(compared.gi.indirectLift > 0.05, 'GI must lift shadow mean luma');
  assert.ok(compared.gi.indirectLiftRatio > 3, 'GI shadow lift ratio should exceed 3x over crushed baseline');
  assert.equal(compared.gi.shadowDetailRetentionRatio, 1, 'GI preserves detail over flat crushed shadow');
});

test('gen4Metrics (b) volumetric atmosphere and Tyndall scattering layering contrast', () => {
  const flatSky = makeFrame(32, 16, () => [120, 130, 145]);
  // Smooth diagonal volumetric light shafts across sky/atmosphere
  const tyndallSky = makeFrame(32, 16, (x, y) => {
    const shaft = Math.round(90 + 110 * (0.5 + 0.5 * Math.sin((x + y) * 0.25)));
    return [shaft, shaft + 5, Math.min(255, shaft + 15)];
  });

  const flatM = gen4Metrics(flatSky);
  const shaftM = gen4Metrics(tyndallSky, flatSky);

  assert.equal(flatM.volumetric.scatterLayerContrast, 0);
  assert.ok(shaftM.volumetric.scatterDynamicRange > 0.3, 'Tyndall shafts should create strong scatter dynamic range');
  assert.ok(shaftM.volumetric.scatterLayerContrast > 0.25, 'Tyndall shafts should have positive layer contrast');
  assert.ok(shaftM.volumetric.tyndallShaftContrastDelta > 0.1, 'Volumetric scatter should exceed flat reference contrast');
  assert.ok(shaftM.volumetric.smoothnessRatio > 0.4, 'Smooth raymarched shafts should maintain high smoothness');
});

test('gen4Metrics (c) temporal stability measures high-frequency flicker and PSNR across frames', () => {
  const base = makeFrame(24, 16, (x, y) => {
    const v = 80 + x * 4 + y * 2;
    return [v, v, v];
  });
  const taaStable = makeFrame(24, 16, (x, y) => {
    const v = 80 + x * 4 + y * 2 + ((x + y) % 2 ? 1 : 0);
    return [v, v, v];
  });
  const shimmering = makeFrame(24, 16, (x, y) => {
    const v = 80 + x * 4 + y * 2 + ((x + y) % 2 ? 45 : -45);
    return [v, v, v];
  });

  const identical = gen4Metrics(base, base);
  assert.equal(identical.temporal.available, true);
  assert.equal(identical.temporal.mse, 0);
  assert.equal(identical.temporal.psnrDb, 99.0);
  assert.ok(Number.isFinite(identical.temporal.psnrDb), 'identical frames psnrDb must be finite');
  assert.equal(identical.temporal.highFreqFlicker, 0);
  assert.equal(identical.temporal.stabilityScore, 1);

  const assertAllNumbersFiniteAndJsonSafe = (metricsObj, label) => {
    const visit = (value, path) => {
      if (typeof value === 'number') {
        assert.ok(Number.isFinite(value), `${label}.${path} must be finite, got ${value}`);
      } else if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) {
          visit(v, path ? `${path}.${k}` : k);
        }
      }
    };
    visit(metricsObj, '');
    const roundTripped = JSON.parse(JSON.stringify(metricsObj));
    assert.deepEqual(roundTripped, metricsObj, `${label} must survive JSON round-trip without nullifying numbers`);
  };
  assertAllNumbersFiniteAndJsonSafe(identical, 'identical');
  assert.notEqual(JSON.parse(JSON.stringify(identical)).temporal.psnrDb, null);

  const stable = gen4Metrics(taaStable, base);
  const unstable = gen4Metrics(shimmering, base);
  assertAllNumbersFiniteAndJsonSafe(stable, 'stable');
  assertAllNumbersFiniteAndJsonSafe(unstable, 'unstable');
  assert.ok(identical.temporal.psnrDb > stable.temporal.psnrDb, 'identical frames PSNR cap must exceed non-identical frame');
  assert.ok(stable.temporal.psnrDb > unstable.temporal.psnrDb, 'TAA-stabilized frame must have higher PSNR');
  assert.ok(stable.temporal.highFreqFlicker < unstable.temporal.highFreqFlicker, 'TAA must reduce high-frequency flicker');
  assert.ok(stable.temporal.stabilityScore > unstable.temporal.stabilityScore, 'TAA must score higher temporal stability');
});

test('gen4Metrics handles mismatched frame dimensions and preserves imageMetrics/eraScorecard compatibility', () => {
  const a = makeFrame(16, 16, (x) => [x * 12, x * 12, x * 12]);
  const bSmall = makeFrame(8, 8, (x) => [x * 24, x * 24, x * 24]);

  const res = gen4Metrics(a, bSmall);
  assert.equal(res.width, 16);
  assert.equal(res.height, 16);
  assert.equal(res.temporal.available, true);

  // Existing imageMetrics & eraScorecard remain unchanged
  const legacyM = imageMetrics(a);
  assert.ok(Number.isFinite(legacyM.michelson));
  const card = eraScorecard(legacyM, 'day');
  assert.equal(card.version, 2);

  assert.throws(() => gen4Metrics({ data: new Uint8ClampedArray(8), width: 2, height: 1 }), /Expected RGBA frameA/);
});
