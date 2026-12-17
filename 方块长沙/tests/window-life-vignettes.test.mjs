import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import {
  CURTAIN_SWATCHES,
  ROOFTOP_SHOW_PATTERNS,
  WINDOW_LIFE_PROVENANCE,
  buildWindowLifeGLSL,
  computeHourlyTurnoffCurve,
  evaluateFloorTurnoffWeight,
  evaluateOfficeCleaningSweep,
  evaluateSupperGroundRetention,
  sampleRooftopLightProgram,
  sampleWindowLifeVignette,
} from '../src/window-life-vignettes.mjs';
import {
  buildNightWindowLightingGLSL,
  findReservedGLSLWords,
} from '../src/night-city-atmosphere.mjs';
import {
  FACADE_NIGHT_CLASS,
  evaluateFacadeWindowLife,
} from '../src/building-facade-look.mjs';
import { createNeonTrim } from '../src/neon-trim.mjs';

test('deterministic by buildingId + hour and strictly monotonic turn-off 22:00 -> 02:00', () => {
  const a = sampleWindowLifeVignette('res-changsha-01', { family: 'residential', hour: 21.5, floorIndex: 4, bayIndex: 3 });
  const b = sampleWindowLifeVignette('res-changsha-01', { family: 'residential', hour: 21.5, floorIndex: 4, bayIndex: 3 });
  assert.deepEqual(a, b);

  // 22:00 -> 02:00 hourly curve must be strictly monotonically decreasing across all families.
  const hours = [22, 22.5, 23, 23.5, 0, 0.5, 1, 1.5, 2];
  for (const family of ['residential', 'hotel', 'office', 'commercial']) {
    let prev = Infinity;
    for (const h of hours) {
      const val = computeHourlyTurnoffCurve(h, family);
      assert.ok(val < prev, `${family} turn-off curve must strictly decrease at hour=${h}: ${val} >= ${prev}`);
      prev = val;
    }
  }

  // Per-floor turn-off weight and building aggregate lit count must never increase from 22:00 -> 02:00.
  let prevLitCount = Infinity;
  for (const h of hours) {
    let litCount = 0;
    for (let f = 1; f <= 12; f++) {
      const w = evaluateFloorTurnoffWeight(h, f, 12, 'residential');
      assert.ok(w >= 0 && w <= 1);
      for (let bay = 0; bay < 10; bay++) {
        const cell = sampleWindowLifeVignette('res-changsha-01', {
          family: 'residential',
          hour: h,
          floorIndex: f,
          bayIndex: bay,
          totalFloors: 12,
        });
        if (cell.lit) litCount++;
      }
    }
    assert.ok(litCount <= prevLitCount, `residential lit count should not increase at hour=${h}: ${litCount} > ${prevLitCount}`);
    prevLitCount = litCount;
  }
  const litAt22 = (() => {
    let n = 0;
    for (let f = 1; f <= 12; f++) {
      for (let bay = 0; bay < 10; bay++) {
        if (sampleWindowLifeVignette('res-changsha-01', { family: 'residential', hour: 22, floorIndex: f, bayIndex: bay, totalFloors: 12 }).lit) n++;
      }
    }
    return n;
  })();
  assert.ok(litAt22 > prevLitCount, `expected 22:00 (${litAt22}) > 02:00 (${prevLitCount})`);
});

test('residential TV blue flicker, curtain color variation, supper ground shops, and office cleaning sweep', () => {
  const curtainIds = new Set();
  let tvCount = 0;
  for (let f = 1; f <= 10; f++) {
    for (let bay = 0; bay < 12; bay++) {
      const cell = sampleWindowLifeVignette('xiangjiang-apt-07', {
        family: 'residential',
        hour: 21.0,
        floorIndex: f,
        bayIndex: bay,
        totalFloors: 10,
      });
      curtainIds.add(cell.curtain.id);
      if (cell.tvActive) {
        tvCount++;
        const [r, g, b] = cell.tvFlicker.tintLinear;
        assert.ok(b > g && b > r, 'TV flicker tint must be cool blue-dominant');
        assert.ok(cell.tvFlicker.freqHz > 0 && cell.tvFlicker.depth > 0);
      }
    }
  }
  assert.ok(curtainIds.size >= 3, `expected diverse curtain swatches, got ${curtainIds.size}`);
  assert.ok(CURTAIN_SWATCHES.length >= 4);
  assert.ok(tvCount > 0, 'expected residential evening TV flicker windows');

  // Daytime produces zero lit windows and zero TV flicker.
  const dayCell = sampleWindowLifeVignette('xiangjiang-apt-07', {
    family: 'residential',
    hour: 12.0,
    floorIndex: 3,
    bayIndex: 2,
  });
  assert.equal(dayCell.lit, false);
  assert.equal(dayCell.tvActive, false);
  assert.equal(dayCell.intensity, 0);

  // Supper hours (夜宵时段 00:30): commercial ground floor stays bright while upper residential dims.
  const supper = evaluateSupperGroundRetention(0.5, 'commercial');
  assert.equal(supper.active, true);
  assert.ok(supper.rateMultiplier >= 0.8);
  let groundLit = 0;
  for (let bay = 0; bay < 24; bay++) {
    const shop = sampleWindowLifeVignette('pozi-supper-01', {
      family: 'commercial',
      hour: 0.5,
      floorIndex: 0,
      bayIndex: bay,
      totalFloors: 6,
    });
    if (shop.lit && shop.supperShopActive) groundLit++;
  }
  assert.ok(groundLit >= 14, `expected commercial ground supper shops lit (>=14/24), got ${groundLit}`);

  // Office cleaning sweep moves across floors during late evening/night.
  const sweepFloors = new Set();
  for (const h of [21.0, 22.0, 23.0, 0.0]) {
    const sweep = evaluateOfficeCleaningSweep('ifs-office-east', h, 20);
    assert.equal(sweep.active, true);
    assert.ok(sweep.cleaningFloor >= 1 && sweep.cleaningFloor < 20);
    sweepFloors.add(sweep.cleaningFloor);
    const cell = sampleWindowLifeVignette('ifs-office-east', {
      family: 'office',
      hour: h,
      floorIndex: sweep.cleaningFloor,
      bayIndex: 2,
      totalFloors: 20,
    });
    assert.equal(cell.cleaning.isCleaningFloor, true);
    assert.ok(cell.cleaning.intensityBoost > 1);
  }
  assert.ok(sweepFloors.size >= 2, 'cleaning sweep should advance across floors over hours');
});

test('rooftop light program carries authored-local schedule and integrates with neon-trim and facade-look', () => {
  const showNight = sampleRooftopLightProgram('wuyi-landmark-01', {
    family: 'commercial',
    heightMeters: 88,
    hour: 20.5,
  });
  assert.equal(showNight.eligible, true);
  assert.equal(showNight.active, true);
  assert.equal(showNight.provenance, WINDOW_LIFE_PROVENANCE);
  assert.equal(showNight.schedule.label, 'authored-local');
  assert.ok(ROOFTOP_SHOW_PATTERNS.includes(showNight.pattern));
  assert.ok(showNight.intensity > 0);

  const showLate = sampleRooftopLightProgram('wuyi-landmark-01', {
    family: 'commercial',
    heightMeters: 88,
    hour: 2.0,
  });
  assert.equal(showLate.active, false);
  assert.equal(showLate.intensity, 0);

  const facadeLife = evaluateFacadeWindowLife({
    buildingId: 'wuyi-landmark-01',
    nightClass: FACADE_NIGHT_CLASS.WUYI_SKYLINE,
    floorIndex: 5,
    bayIndex: 2,
    totalFloors: 18,
    hour: 20.5,
    heightMeters: 72,
  });
  assert.equal(facadeLife.rooftopProgram.active, true);
  assert.equal(facadeLife.rooftopProgram.provenance, 'authored-local');

  // Neon trim integration with rooftop program (0 PointLight, 0 rAF).
  const root = new THREE.Group();
  root.userData.facadeReliefEdges = [{
    buildingId: 'wuyi-landmark-01',
    family: 'commercial',
    edges: {
      crown: [{ start: [0, 60, 0], end: [12, 60, 0] }],
      bands: [{ start: [0, 50, 0], end: [12, 50, 0] }],
      corners: [[0, 60, 0]],
    },
  }];
  const trim = createNeonTrim(root, { originX: 0, originZ: 0 });
  assert.ok(trim);
  trim.sync(0, 0, 'high', 1.0, { hour: 20.5 });
  assert.equal(trim.mesh.visible, true);
  assert.ok(trim.mesh.count > 0);
  trim.mesh.geometry.dispose();
  trim.mesh.material.dispose();
});

test('GLSL helpers are shader-time-driven, reserved-word-free, and defend against null/NaN inputs', async () => {
  const wlGlsl = buildWindowLifeGLSL();
  assert.ok(wlGlsl.code.includes('uniform float uTime'));
  assert.ok(wlGlsl.code.includes('wlEvalTvFlicker'));
  assert.ok(wlGlsl.code.includes('wlEvalRooftopLightShow'));
  assert.deepEqual(findReservedGLSLWords(wlGlsl.code), []);

  const atmGlsl = buildNightWindowLightingGLSL({ includeWindowLife: true });
  assert.ok(atmGlsl.code.includes('ncEvalWindowLifeTvFlicker'));
  assert.deepEqual(findReservedGLSLWords(atmGlsl.code), []);

  // Null / NaN / non-object input defenses.
  assert.doesNotThrow(() => computeHourlyTurnoffCurve(NaN, null));
  assert.doesNotThrow(() => evaluateFloorTurnoffWeight(undefined, NaN, NaN, 123));
  assert.doesNotThrow(() => evaluateOfficeCleaningSweep(null, NaN, NaN));
  assert.doesNotThrow(() => sampleRooftopLightProgram(null, null));
  assert.doesNotThrow(() => sampleWindowLifeVignette(null, null));
  assert.doesNotThrow(() => evaluateFacadeWindowLife(null));
  assert.equal(createNeonTrim(null), null);

  // Redline check: 0 PointLight and 0 requestAnimationFrame in new & modified files.
  for (const rel of ['../src/window-life-vignettes.mjs', '../src/neon-trim.mjs']) {
    const src = await readFile(new URL(rel, import.meta.url), 'utf8');
    assert.equal([...src.matchAll(/\bPointLight\b/g)].length, 0, `${rel} must have 0 PointLight`);
    assert.equal([...src.matchAll(/\brequestAnimationFrame\b/g)].length, 0, `${rel} must have 0 requestAnimationFrame`);
  }
});
