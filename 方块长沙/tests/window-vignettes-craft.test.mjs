import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  evaluateWindowLifeSchedule,
  sampleWindowLifeVignette,
} from '../src/window-life-vignettes.mjs';

test('daytime 9.0h-17.0h and noon strictly return zero across residential, office, and shop', () => {
  const dayHours = [9.0, 10.5, 12.0, 14.25, 16.5, 17.0];
  for (const kind of ['residential', 'office', 'shop']) {
    for (const hour of dayHours) {
      for (const weather of ['clear', 'rain']) {
        const res = evaluateWindowLifeSchedule(hour, weather, kind);
        assert.equal(res.intensity, 0, `${kind} at ${hour}h (${weather}) must be 0`);
        assert.equal(res.occupancy, 0, `${kind} occupancy at ${hour}h (${weather}) must be 0`);
      }
    }
  }

  const noonVignette = sampleWindowLifeVignette('changsha-noon-01', {
    family: 'residential',
    hour: 12.0,
    floorIndex: 4,
    bayIndex: 2,
    weather: 'clear',
  });
  assert.equal(noonVignette.lit, false);
  assert.equal(noonVignette.intensity, 0);
  assert.equal(noonVignette.schedule.intensity, 0);
});

test('residential rhythm: 19.05h blue hour already bright, 18.5h-22.5h warm amber peak, 23.0h-02.0h gradual turn-off', () => {
  const blueHour = evaluateWindowLifeSchedule(19.05, 'clear', 'residential');
  assert.ok(blueHour.intensity >= 0.85, `19.05h blue hour should be largely lit, got ${blueHour.intensity}`);
  assert.ok(blueHour.warmth >= 0.8, 'residential should have warm amber warmth');
  assert.ok(blueHour.tintLinear[0] > blueHour.tintLinear[2], 'residential tint should be warm amber');

  for (const h of [18.5, 19.5, 20.5, 21.5, 22.5]) {
    const prime = evaluateWindowLifeSchedule(h, 'clear', 'residential');
    assert.ok(prime.intensity >= 0.75, `residential peak at ${h}h should be bright, got ${prime.intensity}`);
  }

  const lateHours = [23.0, 23.5, 0.0, 0.5, 1.0, 1.5, 2.0];
  let prev = Infinity;
  for (const h of lateHours) {
    const step = evaluateWindowLifeSchedule(h, 'clear', 'residential');
    assert.ok(step.intensity < prev, `residential 23:00->02:00 must decrease at ${h}h: ${step.intensity} >= ${prev}`);
    prev = step.intensity;
  }
  assert.ok(prev > 0 && prev <= 0.2, `02:00 residential should retain small night light, got ${prev}`);
});

test('office rhythm: 18.0h-21.0h crisp warm-white overtime lights, fast drop after 22.0h', () => {
  for (const h of [18.0, 19.0, 20.0, 21.0]) {
    const ot = evaluateWindowLifeSchedule(h, 'clear', 'office');
    assert.ok(ot.intensity >= 0.8, `office overtime at ${h}h should be prominent, got ${ot.intensity}`);
    assert.ok(ot.tintLinear[2] > 0.75, 'office should be crisp warm-white');
  }

  const at21 = evaluateWindowLifeSchedule(21.0, 'clear', 'office');
  const at22 = evaluateWindowLifeSchedule(22.0, 'clear', 'office');
  const at23 = evaluateWindowLifeSchedule(23.0, 'clear', 'office');
  const at01 = evaluateWindowLifeSchedule(1.0, 'clear', 'office');

  assert.ok(at22.intensity < at21.intensity * 0.6, `office should drop sharply by 22:00 (${at22.intensity} vs ${at21.intensity})`);
  assert.ok(at23.intensity < at22.intensity && at23.intensity <= 0.25, `office at 23:00 should be low, got ${at23.intensity}`);
  assert.ok(at01.intensity <= 0.08, `office at 01:00 should be minimal, got ${at01.intensity}`);
});

test('shop rhythm: 18.0h-23.5h vibrant warm light and gentle rainy-day attenuation', () => {
  for (const h of [18.0, 19.5, 21.0, 22.5, 23.5]) {
    const clearShop = evaluateWindowLifeSchedule(h, 'clear', 'shop');
    const rainShop = evaluateWindowLifeSchedule(h, 'rain', 'shop');
    assert.ok(clearShop.intensity >= 0.85, `shop at ${h}h clear should stay vibrant, got ${clearShop.intensity}`);
    assert.ok(rainShop.intensity < clearShop.intensity, `shop at ${h}h rain (${rainShop.intensity}) should soften vs clear (${clearShop.intensity})`);
    assert.ok(rainShop.intensity >= 0.65, `shop at ${h}h rain should remain gently lit, got ${rainShop.intensity}`);
  }

  const officeAt23 = evaluateWindowLifeSchedule(23.0, 'clear', 'office');
  const shopAt23 = evaluateWindowLifeSchedule(23.0, 'clear', 'shop');
  assert.ok(shopAt23.intensity > officeAt23.intensity * 2, 'street shop at 23:00 must stay much brighter than office');

  // Vignette integration respects rainy weather softening while staying finite and bounded.
  let clearLit = null;
  let rainLit = null;
  for (let bay = 0; bay < 16; bay++) {
    const c = sampleWindowLifeVignette('pozi-tea-01', {
      family: 'commercial',
      hour: 21.5,
      floorIndex: 0,
      bayIndex: bay,
      weather: 'clear',
    });
    if (c.lit) {
      clearLit = c;
      rainLit = sampleWindowLifeVignette('pozi-tea-01', {
        family: 'commercial',
        hour: 21.5,
        floorIndex: 0,
        bayIndex: bay,
        weather: 'heavy_rain',
      });
      break;
    }
  }
  assert.ok(clearLit && rainLit, 'expected at least one lit ground shop bay');
  assert.ok(rainLit.intensity < clearLit.intensity, 'heavy rain should softly attenuate shop vignette intensity');
});

test('all outputs are finite/bounded under edge inputs and strictly 0 PointLight / 0 rAF', async () => {
  const edgeHours = [NaN, null, undefined, -3, 27.5, 'night', { hour: 20.25 }];
  const edgeWeathers = [null, undefined, NaN, 'rain', { rain: 0.6 }, { type: 'storm' }];
  const edgeKinds = [undefined, null, 'residential', 'office', 'shop', 'unknown'];

  for (const h of edgeHours) {
    for (const w of edgeWeathers) {
      for (const k of edgeKinds) {
        const out = evaluateWindowLifeSchedule(h, w, k);
        assert.ok(Number.isFinite(out.intensity) && out.intensity >= 0 && out.intensity <= 1);
        assert.ok(Number.isFinite(out.occupancy) && out.occupancy >= 0 && out.occupancy <= 1);
        assert.ok(Number.isFinite(out.weatherAttenuation) && out.weatherAttenuation > 0 && out.weatherAttenuation <= 1);
      }
    }
  }

  const src = await readFile(new URL('../src/window-life-vignettes.mjs', import.meta.url), 'utf8');
  assert.equal([...src.matchAll(/\bPointLight\b/g)].length, 0, 'window-life-vignettes.mjs must contain 0 PointLight');
  assert.equal([...src.matchAll(/\brequestAnimationFrame\b/g)].length, 0, 'window-life-vignettes.mjs must contain 0 requestAnimationFrame');
});
