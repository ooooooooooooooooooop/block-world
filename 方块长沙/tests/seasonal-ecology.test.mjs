import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SOLAR_TERMS,
  PHENOLOGY,
  QUALITY_CONFIG,
  computeApparentSolarLongitude,
  computeSolarTerm,
  samplePhenology,
  sampleCanopySeason,
  groundRetentionSeconds,
  groundLeafFade,
  sampleDistantStorm,
  createSeasonalEcology,
  localize,
} from '../src/seasonal-ecology.mjs';
import { QUALITY_TIERS } from '../src/quality-governor.mjs';

function findChildByPredicate(root, predicate) {
  let found = null;
  root.traverse((obj) => {
    if (!found && predicate(obj)) found = obj;
  });
  return found;
}

function collectLeafMeshes(root) {
  const meshes = [];
  root.traverse((obj) => {
    if (obj.isInstancedMesh && obj.name.startsWith('SeasonalLeafMesh_')) {
      meshes.push(obj);
    }
  });
  return meshes;
}

function countPointLights(root) {
  let count = 0;
  root.traverse((obj) => {
    if (obj?.isPointLight || obj?.type === 'PointLight') count++;
  });
  return count;
}

test('Meeus equinoxes/solstices hit exact date windows and solar longitude precision across years', () => {
  for (const year of [2024, 2025, 2026, 2028, 2030]) {
    const chunfen = computeSolarTerm(new Date(Date.UTC(year, 2, 21, 4, 0, 0)));
    assert.equal(chunfen.key, 'chunfen');
    assert.equal(chunfen.startsAt.getUTCMonth(), 2);
    assert.ok(chunfen.startsAt.getUTCDate() >= 19 && chunfen.startsAt.getUTCDate() <= 22);

    const xiazhi = computeSolarTerm(new Date(Date.UTC(year, 5, 21, 12, 0, 0)));
    assert.equal(xiazhi.key, 'xiazhi');
    assert.equal(xiazhi.startsAt.getUTCMonth(), 5);
    assert.ok(xiazhi.startsAt.getUTCDate() >= 20 && xiazhi.startsAt.getUTCDate() <= 22);

    const qiufen = computeSolarTerm(new Date(Date.UTC(year, 8, 23, 4, 0, 0)));
    assert.equal(qiufen.key, 'qiufen');
    assert.equal(qiufen.startsAt.getUTCMonth(), 8);
    assert.ok(qiufen.startsAt.getUTCDate() >= 21 && qiufen.startsAt.getUTCDate() <= 24);

    const dongzhi = computeSolarTerm(new Date(Date.UTC(year, 11, 22, 4, 0, 0)));
    assert.equal(dongzhi.key, 'dongzhi');
    assert.equal(dongzhi.startsAt.getUTCMonth(), 11);
    assert.ok(dongzhi.startsAt.getUTCDate() >= 20 && dongzhi.startsAt.getUTCDate() <= 23);

    // Apparent solar longitude at each solved instant must match its exact target longitude
    for (const [term, expectedDeg] of [
      [chunfen, 0],
      [xiazhi, 90],
      [qiufen, 180],
      [dongzhi, 270],
    ]) {
      const lam = computeApparentSolarLongitude(term.startsAt.getTime());
      const diff = Math.abs((((lam - expectedDeg + 540) % 360) + 360) % 360 - 180);
      assert.ok(diff < 1e-4, `${year} ${term.key} longitude error ${diff} deg`);
    }
  }
});

test('24 solar terms are strictly monotonic with 14-17 day intervals and cross year boundaries cleanly', () => {
  // Walk all 24 consecutive terms starting from 2026-02-05 (crosses 2026 -> 2027)
  let cursor = new Date(Date.UTC(2026, 1, 5, 0, 0, 0));
  const seenIndices = [];
  let totalYearDays = 0;
  let prevNextMs = null;

  for (let i = 0; i < 24; i++) {
    const term = computeSolarTerm(cursor);
    seenIndices.push(term.index);
    const startMs = term.startsAt.getTime();
    const nextMs = term.nextAt.getTime();
    assert.ok(nextMs > startMs, `${term.key} must have nextAt > startsAt`);
    if (prevNextMs !== null) {
      assert.ok(Math.abs(startMs - prevNextMs) < 1000, `${term.key} boundary continuity`);
    }
    const spanDays = (nextMs - startMs) / 86_400_000;
    assert.ok(spanDays >= 14 && spanDays <= 17, `${term.key} span ${spanDays} out of [14, 17]`);
    assert.ok(term.progress >= 0 && term.progress <= 1);
    totalYearDays += spanDays;
    prevNextMs = nextMs;
    cursor = new Date(nextMs + 60_000);
  }

  assert.equal(seenIndices.length, 24);
  for (let i = 0; i < 24; i++) {
    assert.equal(seenIndices[i], (seenIndices[0] + i) % 24);
  }
  assert.ok(totalYearDays > 364.5 && totalYearDays < 366.0, `tropical year span ${totalYearDays}`);

  // Explicit Dec 31 -> Jan 1 year-crossing check (non-leap 2026->2027 and leap 2023->2024)
  for (const year of [2023, 2026]) {
    const dec31 = computeSolarTerm(new Date(Date.UTC(year, 11, 31, 23, 59, 0)));
    const jan01 = computeSolarTerm(new Date(Date.UTC(year + 1, 0, 1, 0, 1, 0)));
    assert.equal(dec31.key, 'dongzhi');
    assert.equal(jan01.key, 'dongzhi');
    assert.ok(Math.abs(dec31.startsAt.getTime() - jan01.startsAt.getTime()) < 1000);
    assert.ok(Math.abs(dec31.nextAt.getTime() - jan01.nextAt.getTime()) < 1000);
    assert.equal(jan01.nextAt.getUTCFullYear(), year + 1);
    assert.ok(jan01.progress > dec31.progress);

    const xiaohan = computeSolarTerm(new Date(Date.UTC(year + 1, 0, 10, 0, 0, 0)));
    assert.equal(xiaohan.key, 'xiaohan');
    assert.equal(xiaohan.startsAt.getUTCFullYear(), year + 1);
  }
});

test('PHENOLOGY covers Changsha ecological cycles with complete provenance and bilingual labels', () => {
  const validProvenance = new Set(['measured', 'sourced', 'authored-local', 'estimated']);
  const ids = new Set(PHENOLOGY.map((p) => p.id));
  for (const required of [
    'camphor-spring-shedding',
    'meiyu-plum-rain',
    'midsummer-convection',
    'osmanthus-autumn-bloom',
    'sycamore-ginkgo-gold',
    'yuelu-maple-crimson',
    'winter-sleet-chill',
  ]) {
    assert.ok(ids.has(required), `missing phenology record ${required}`);
  }

  for (const entry of PHENOLOGY) {
    assert.ok(validProvenance.has(entry.provenance), `${entry.id} invalid provenance`);
    assert.ok(entry.sourceUrl === null || typeof entry.sourceUrl === 'string');
    assert.equal(typeof entry.note, 'string');
    assert.ok(entry.note.length > 10);
    assert.ok(Array.isArray(entry.termRange) && entry.termRange.length === 2);
    assert.ok(entry.termRange[0] >= 0 && entry.termRange[0] < 24);
    assert.ok(entry.termRange[1] >= 0 && entry.termRange[1] < 24);

    const zh = localize(entry.titleKey, 'zh');
    const en = localize(entry.titleKey, 'en');
    assert.ok(zh.length > 0 && zh !== entry.titleKey);
    assert.ok(en.length > 0 && en !== entry.titleKey);
  }
});

test('samplePhenology reflects camphor spring shedding, autumn osmanthus, Yuelu maple crimson, and smooth transitions', () => {
  const springCamphor = samplePhenology(new Date(Date.UTC(2026, 3, 5, 8, 0, 0))); // 清明
  const summer = samplePhenology(new Date(Date.UTC(2026, 6, 23, 8, 0, 0))); // 大暑
  const osmanthus = samplePhenology(new Date(Date.UTC(2026, 9, 8, 8, 0, 0))); // 寒露
  const ginkgo = samplePhenology(new Date(Date.UTC(2026, 10, 7, 8, 0, 0))); // 立冬
  const autumnMaple = samplePhenology(new Date(Date.UTC(2026, 10, 25, 8, 0, 0))); // 小雪
  const winter = samplePhenology(new Date(Date.UTC(2026, 11, 25, 8, 0, 0))); // 冬至

  // Summer maple stays green (G > R); late-Nov Yuelu maple turns crimson (R > G + 40)
  const sumR = (summer.foliageTint.maple >> 16) & 0xff;
  const sumG = (summer.foliageTint.maple >> 8) & 0xff;
  assert.ok(sumG > sumR, 'summer maple should stay green');

  const autR = (autumnMaple.foliageTint.maple >> 16) & 0xff;
  const autG = (autumnMaple.foliageTint.maple >> 8) & 0xff;
  assert.ok(autR > autG + 40, 'Yuelu maple peak should turn crimson');

  // Camphor spring shedding, autumn osmanthus, ginkgo gold, summer convection
  assert.equal(springCamphor.petalKind, 'camphor-leaf');
  assert.ok(springCamphor.fallRate > 0.6);
  assert.equal(osmanthus.petalKind, 'osmanthus-petal');
  assert.equal(ginkgo.petalKind, 'ginkgo-leaf');
  assert.equal(autumnMaple.petalKind, 'maple-leaf');
  assert.ok(summer.stormPropensity > 0.7);
  assert.ok(winter.stormPropensity < 0.1);

  // Smoothness across solar term boundary (no abrupt discontinuity)
  const term = computeSolarTerm(new Date(Date.UTC(2026, 10, 25, 0, 0, 0)));
  const before = samplePhenology(new Date(term.nextAt.getTime() - 1000));
  const after = samplePhenology(new Date(term.nextAt.getTime() + 1000));
  assert.ok(Math.abs(before.fallRate - after.fallRate) < 0.02);
  assert.ok(Math.abs(before.stormPropensity - after.stormPropensity) < 0.02);
});

test('sampleDistantStorm is deterministic for same seed, enforces 343 m/s thunder delay, and peaks in afternoon', () => {
  const date = new Date(Date.UTC(2026, 6, 25, 7, 0, 0));

  // Deterministic for numeric and string seeds
  const a = sampleDistantStorm(date, 16, 42, 0.9);
  const b = sampleDistantStorm(date, 16, 42, 0.9);
  assert.deepEqual(a, b);

  const s1 = sampleDistantStorm(date, 16, 'changsha-summer', 0.9);
  const s2 = sampleDistantStorm(date, 16, 'changsha-summer', 0.9);
  assert.deepEqual(s1, s2);

  // Across multiple seeds, active storms obey distance & 343 m/s thunder delay contract
  let activeCount = 0;
  const azimuths = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const cell = sampleDistantStorm(date, 16, seed, 0.95);
    if (cell.active) {
      activeCount++;
      azimuths.add(Math.round(cell.azimuthDeg * 100));
      assert.ok(cell.distanceM >= 2400 && cell.distanceM <= 9200);
      assert.ok(Math.abs(cell.thunderDelayS - cell.distanceM / 343) < 1e-9);
      assert.ok(cell.azimuthRad >= 0 && cell.azimuthRad < Math.PI * 2);
      assert.ok(['developing', 'mature', 'dissipating'].includes(cell.lifecyclePhase));
    }
  }
  assert.ok(activeCount >= 15, 'high summer propensity should produce active distant cells');
  assert.ok(azimuths.size > 5, 'different seeds should produce distinct azimuths');

  // Afternoon (16:00) convective rate exceeds pre-dawn (04:00)
  let afternoonHits = 0;
  let predawnHits = 0;
  for (let seed = 1; seed <= 200; seed++) {
    if (sampleDistantStorm(date, 16, seed, 0.65).active) afternoonHits++;
    if (sampleDistantStorm(date, 4, seed, 0.65).active) predawnHits++;
  }
  assert.ok(afternoonHits > predawnHits, `expected afternoon (${afternoonHits}) > predawn (${predawnHits})`);

  // Zero propensity is always calm
  const calm = sampleDistantStorm(date, 16, 42, 0);
  assert.equal(calm.active, false);
});

test('fractal lightning vertex count stays within each quality tier cap including mid-flash downgrade', () => {
  const summerDate = new Date(Date.UTC(2026, 6, 25, 8, 0, 0));
  // Pick a seed guaranteed to produce an active midsummer storm at 16:00
  let activeSeed = 2026;
  for (let s = 1; s <= 100; s++) {
    if (sampleDistantStorm(summerDate, 16, s, 0.88).active) {
      activeSeed = s;
      break;
    }
  }

  for (const tier of QUALITY_TIERS) {
    const eco = createSeasonalEcology({ quality: tier, reducedMotion: false, seed: activeSeed });
    const boltLines = findChildByPredicate(eco.root, (obj) => obj.isLineSegments);
    assert.ok(boltLines, 'bolt LineSegments must exist in scene graph');

    let sawBolt = false;
    const cap = QUALITY_CONFIG[tier].maxLightningPoints;
    for (let i = 0; i < 400; i++) {
      eco.update(0.1, { date: summerDate, hour: 16, cameraPosition: { x: 0, y: 2, z: 0 } });
      const count = boltLines.geometry.drawRange.count;
      assert.ok(count <= cap, `tier ${tier} bolt points ${count} exceeded cap ${cap}`);
      assert.equal(count % 2, 0, 'LineSegments vertex count must be even');
      assert.equal(eco.getState().lightningPoints, count);
      if (count > 0) sawBolt = true;
    }
    assert.ok(sawBolt, `tier ${tier} should emit at least one cloud-to-ground fractal bolt`);
    eco.dispose();
  }

  // Mid-flash downgrade from ultra -> low must immediately clamp drawRange.count
  const eco = createSeasonalEcology({ quality: 'ultra', reducedMotion: false, seed: activeSeed });
  const boltLines = findChildByPredicate(eco.root, (obj) => obj.isLineSegments);
  for (let i = 0; i < 400 && boltLines.geometry.drawRange.count <= QUALITY_CONFIG.low.maxLightningPoints; i++) {
    eco.update(0.1, { date: summerDate, hour: 16 });
  }
  assert.ok(boltLines.geometry.drawRange.count > QUALITY_CONFIG.low.maxLightningPoints);
  eco.setQuality('low');
  assert.ok(boltLines.geometry.drawRange.count <= QUALITY_CONFIG.low.maxLightningPoints);
  eco.dispose();
});

test('leaf InstancedMesh pools perform strict zero-growth reuse across hundreds of frames and tier changes', () => {
  const eco = createSeasonalEcology({
    quality: 'ultra',
    reducedMotion: false,
    emitterVolumes: [{ x: 0, y: 6, z: 0, radius: 8, height: 4 }],
  });

  const leafMeshes = collectLeafMeshes(eco.root);
  assert.equal(leafMeshes.length, 4);

  // Capture initial pre-allocated typed arrays before any update()
  const initialBuffers = leafMeshes.map((mesh) => ({
    name: mesh.name,
    matrixArray: mesh.instanceMatrix.array,
    matrixLen: mesh.instanceMatrix.array.length,
    colorArray: mesh.instanceColor?.array,
    colorLen: mesh.instanceColor?.array.length,
  }));
  for (const snap of initialBuffers) {
    assert.ok(snap.matrixArray instanceof Float32Array && snap.matrixLen === 120 * 16);
    assert.ok(snap.colorArray instanceof Float32Array && snap.colorLen === 120 * 3);
  }

  // Run 450 frames during peak camphor spring shedding & peak maple autumn (forces full pool wraparound & recycling)
  const springPeak = new Date(Date.UTC(2026, 3, 5, 8, 0, 0));
  const autumnPeak = new Date(Date.UTC(2026, 10, 25, 8, 0, 0));
  let peakTotal = 0;
  for (let i = 0; i < 450; i++) {
    eco.update(0.1, {
      date: i < 225 ? springPeak : autumnPeak,
      hour: 14,
      wind: { x: 1.0, z: 0.3 },
      cameraPosition: { x: 0, y: 2, z: 0 },
    });
    const total = leafMeshes.reduce((sum, m) => sum + m.count, 0);
    peakTotal = Math.max(peakTotal, total);
    assert.ok(total <= QUALITY_CONFIG.ultra.maxParticles);
  }
  assert.ok(peakTotal > 80, `expected high particle activity, got peak ${peakTotal}`);

  // Verify exact same TypedArray buffer instances (zero reallocation / zero growth)
  for (let i = 0; i < leafMeshes.length; i++) {
    assert.equal(leafMeshes[i].instanceMatrix.array, initialBuffers[i].matrixArray);
    assert.equal(leafMeshes[i].instanceMatrix.array.length, initialBuffers[i].matrixLen);
    assert.equal(leafMeshes[i].instanceColor.array, initialBuffers[i].colorArray);
    assert.equal(leafMeshes[i].instanceColor.array.length, initialBuffers[i].colorLen);
    assert.ok(leafMeshes[i].count <= 120);
  }

  // Downgrading to low immediately enforces low maxParticles cap
  eco.setQuality('low');
  eco.update(0.05, { date: springPeak, hour: 14 });
  const lowTotal = leafMeshes.reduce((sum, m) => sum + m.count, 0);
  assert.ok(lowTotal <= QUALITY_CONFIG.low.maxParticles);
  eco.dispose();
});

test('reducedMotion caps skyFlash, suppresses fractal bolts and thunder strobing, and scales particle budget', () => {
  const summerDate = new Date(Date.UTC(2026, 6, 25, 8, 0, 0));
  const springDate = new Date(Date.UTC(2026, 3, 5, 8, 0, 0));
  let activeSeed = 2026;
  for (let s = 1; s <= 100; s++) {
    if (sampleDistantStorm(summerDate, 16, s, 0.88).active) {
      activeSeed = s;
      break;
    }
  }

  const eco = createSeasonalEcology({ quality: 'high', reducedMotion: true, seed: activeSeed });
  const boltLines = findChildByPredicate(eco.root, (obj) => obj.isLineSegments);
  const leafMeshes = collectLeafMeshes(eco.root);
  const reducedCap = Math.max(8, Math.round(QUALITY_CONFIG.high.maxParticles * 0.35));

  for (let i = 0; i < 80; i++) {
    eco.update(0.1, { date: summerDate, hour: 16 });
    assert.ok(eco.getSkyFlash() <= 0.16 + 1e-6);
    assert.equal(boltLines.geometry.drawRange.count, 0);
    assert.equal(boltLines.material.opacity, 0);
    assert.deepEqual(eco.drainEvents(), []);
  }

  for (let i = 0; i < 120; i++) {
    eco.update(0.1, { date: springDate, hour: 14 });
    const total = leafMeshes.reduce((sum, m) => sum + m.count, 0);
    assert.ok(total <= reducedCap, `reducedMotion particle count ${total} exceeded ${reducedCap}`);
  }

  // Runtime toggle off -> on clears active bolts & caps skyFlash immediately
  eco.setReducedMotion(false);
  for (let i = 0; i < 100; i++) eco.update(0.1, { date: summerDate, hour: 16 });
  eco.setReducedMotion(true);
  assert.equal(boltLines.geometry.drawRange.count, 0);
  assert.equal(boltLines.material.opacity, 0);
  assert.ok(eco.getSkyFlash() <= 0.16 + 1e-6);
  eco.dispose();
});

test('all public APIs defend against null, undefined, NaN, Infinity, and malformed inputs', () => {
  for (const bad of [null, undefined, NaN, Infinity, -Infinity, 1e20, -1e20, '', 'invalid', {}, new Date('invalid')]) {
    const lam = computeApparentSolarLongitude(bad);
    assert.ok(Number.isFinite(lam) && lam >= 0 && lam < 360);

    const term = computeSolarTerm(bad);
    assert.ok(term.index >= 0 && term.index < 24);
    assert.ok(term.startsAt instanceof Date && Number.isFinite(term.startsAt.getTime()));
    assert.ok(term.nextAt instanceof Date && Number.isFinite(term.nextAt.getTime()));
    assert.ok(term.nextAt.getTime() > term.startsAt.getTime());
    assert.ok(Number.isFinite(term.progress) && term.progress >= 0 && term.progress <= 1);

    const pheno = samplePhenology(bad);
    assert.ok(Number.isFinite(pheno.fallRate));
    assert.ok(Number.isFinite(pheno.stormPropensity));
  }

  for (const args of [
    [null, NaN, NaN, NaN],
    [undefined, Infinity, undefined, -Infinity],
    ['bad-date', -500, {}, 99],
    [1e20, null, '', -2],
  ]) {
    const storm = sampleDistantStorm(...args);
    assert.equal(typeof storm.active, 'boolean');
    assert.ok(Number.isFinite(storm.azimuthRad));
    assert.ok(Number.isFinite(storm.distanceM));
    assert.ok(Number.isFinite(storm.thunderDelayS));
    assert.ok(Number.isFinite(storm.intensity));
  }

  const eco = createSeasonalEcology({
    quality: null,
    reducedMotion: NaN,
    seed: NaN,
    emitterVolumes: [null, undefined, { x: NaN, z: Infinity }, { x: 0, y: NaN, z: 0, radius: -5, height: NaN }],
  });
  eco.setQuality('not-a-tier');
  eco.setQuality(null);
  eco.update(NaN, null);
  eco.update(-1, {
    date: NaN,
    hour: Infinity,
    wind: { x: NaN, z: Infinity },
    cameraPosition: { x: Infinity, y: NaN, z: null },
  });
  eco.update(Infinity, { date: new Date('invalid'), hour: -Infinity, wind: [NaN, undefined] });
  assert.ok(Number.isFinite(eco.getSkyFlash()));
  assert.ok(Number.isFinite(eco.root.position.x));
  eco.dispose();
});

test('createSeasonalEcology supports custom canvas, drains thunder events with 343 m/s delay, and disposes idempotently', () => {
  let canvasCalled = 0;
  const mockCanvas = (w, h) => {
    canvasCalled++;
    return {
      width: w,
      height: h,
      getContext: () => ({
        createLinearGradient: () => ({ addColorStop() {} }),
        fillStyle: '',
        fillRect() {},
      }),
    };
  };

  const summerDate = new Date(Date.UTC(2026, 6, 25, 8, 0, 0));
  let activeSeed = 2026;
  for (let s = 1; s <= 100; s++) {
    if (sampleDistantStorm(summerDate, 16, s, 0.88).active) {
      activeSeed = s;
      break;
    }
  }

  const eco = createSeasonalEcology({
    quality: 'high',
    reducedMotion: false,
    createCanvas: mockCanvas,
    seed: activeSeed,
  });

  assert.equal(canvasCalled, 1);
  assert.equal(countPointLights(eco.root), 0);

  const collectedEvents = [];
  for (let i = 0; i < 120; i++) {
    eco.update(0.1, { date: summerDate, hour: 16, weather: 'clear', cameraPosition: { x: 0, y: 2, z: 0 } });
    collectedEvents.push(...eco.drainEvents());
  }
  assert.ok(collectedEvents.length > 0, 'should emit distant thunder events');
  assert.deepEqual(eco.drainEvents(), []);
  for (const ev of collectedEvents) {
    assert.equal(ev.type, 'thunder');
    assert.ok(ev.kind === 'cloud-to-ground' || ev.kind === 'intracloud');
    assert.ok(Math.abs(ev.delayS - ev.distanceM / 343) < 1e-9);
  }
  assert.equal(countPointLights(eco.root), 0);

  // Idempotent dispose: 3 calls + post-dispose update/drain/getSkyFlash remain clean
  eco.dispose();
  eco.dispose();
  eco.dispose();
  assert.equal(eco.root.children.length, 0);
  assert.equal(eco.getState().disposed, true);
  assert.equal(eco.getState().lastStorm, null);
  assert.equal(eco.getState().lastPhenology, null);
  assert.equal(eco.getSkyFlash(), 0);
  eco.update(0.1, { date: summerDate, hour: 16 });
  assert.equal(eco.root.children.length, 0);
  assert.deepEqual(eco.drainEvents(), []);
  assert.equal(eco.getSkyFlash(), 0);

  // Thunder event queue stays bounded <= 128 even without draining
  const boundedEco = createSeasonalEcology({ quality: 'high', reducedMotion: false, seed: 1 });
  for (let i = 0; i < 6000; i++) {
    boundedEco.update(0.25, { date: summerDate, hour: 16 });
  }
  const drained = boundedEco.drainEvents();
  assert.ok(drained.length > 0 && drained.length <= 128, `expected 1..128 events, got ${drained.length}`);
  boundedEco.dispose();
  assert.equal(boundedEco.getState().lastStorm, null);
  assert.equal(boundedEco.getState().lastPhenology, null);
});

test('localize supports zh/en and source has 0 PointLight, 0 rAF/timers, and no banned wording', () => {
  assert.equal(SOLAR_TERMS.length, 24);
  for (const term of SOLAR_TERMS) {
    assert.equal(localize(`solarTerm.${term.key}`, 'zh'), term.nameZh);
    assert.equal(localize(`solarTerm.${term.key}`, 'en'), term.nameEn);
  }
  assert.equal(localize('foliage.camphor', 'zh'), '香樟');
  assert.equal(localize('foliage.camphor', 'en'), 'Camphor');
  assert.equal(localize('storm.virgaCurtain', 'zh'), '远方雨幡');
  assert.equal(localize('storm.virgaCurtain', 'en'), 'Distant Virga Curtain');
  assert.equal(localize(null, 'zh'), '');

  const src = readFileSync(new URL('../src/seasonal-ecology.mjs', import.meta.url), 'utf8');
  for (const banned of ['漫游', '旅游', '游客', '出门逛长沙', '自由游玩体验', '景区', '打卡', '明信片', '印章', '导览']) {
    assert.equal(src.includes(banned), false, `banned term found: ${banned}`);
  }
  for (const forbiddenApi of ['PointLight', 'requestAnimationFrame', 'setInterval', 'setTimeout']) {
    assert.equal(src.includes(forbiddenApi), false, `forbidden API found: ${forbiddenApi}`);
  }
});

test('sampleCanopySeason and grounded-leaf retention stay aligned with phenology records', () => {
  const spring = new Date(Date.UTC(2026, 3, 5, 8, 0, 0)); // 清明
  const autumn = new Date(Date.UTC(2026, 9, 8, 8, 0, 0)); // 寒露
  const canopySpring = sampleCanopySeason(spring);
  const canopyAutumn = sampleCanopySeason(autumn);
  assert.equal(canopySpring.termIndex, 4);
  assert.equal(canopyAutumn.termIndex, 16);
  assert.ok(canopySpring.flush > 0 && canopySpring.oldLeaf > 0);
  assert.ok(canopyAutumn.bloomAmount > 0);
  assert.equal(canopySpring.provenance, 'authored-estimate');
  assert.equal(canopyAutumn.provenance, 'authored-estimate');

  const springFall = samplePhenology(spring).fallRate;
  const autumnFall = samplePhenology(autumn).fallRate;
  assert.ok(groundRetentionSeconds(springFall) >= groundRetentionSeconds(autumnFall));
  const life = groundRetentionSeconds(springFall);
  assert.equal(groundLeafFade(0, life), 1);
  assert.equal(groundLeafFade(life, life), 0);
});
