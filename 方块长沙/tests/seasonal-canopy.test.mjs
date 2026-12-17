import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createCanopyFoliage } from '../src/canopy-foliage.mjs';
import {
  SOLAR_TERMS,
  computeSolarTerm,
  samplePhenology,
  sampleCanopySeason,
  groundRetentionSeconds,
  groundLeafFade,
  createSeasonalEcology,
} from '../src/seasonal-ecology.mjs';

const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

function termMidpoint(year, termIndex) {
  let cursor = Date.UTC(year, 0, 1);
  for (let i = 0; i < 400; i++) {
    const term = computeSolarTerm(new Date(cursor));
    if (term.index === termIndex) {
      return new Date((term.startsAt.getTime() + term.nextAt.getTime()) / 2);
    }
    cursor = term.nextAt.getTime() + 60_000;
  }
  throw new Error(`term ${termIndex} not found in ${year}`);
}

const compile = (material) => {
  const shader = { ...THREE.ShaderLib.lambert, uniforms: {} };
  material.onBeforeCompile(shader);
  return shader;
};

function collectLeafMeshes(root) {
  const meshes = [];
  root.traverse((obj) => {
    if (obj.isInstancedMesh && obj.name.startsWith('SeasonalLeafMesh_')) meshes.push(obj);
  });
  return meshes;
}

function decodeInstances(mesh) {
  const out = [];
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const euler = new THREE.Euler();
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    m.decompose(pos, quat, scale);
    euler.setFromQuaternion(quat);
    out.push({
      x: pos.x, y: pos.y, z: pos.z,
      qx: quat.x, qy: quat.y, qz: quat.z, qw: quat.w,
      rx: euler.x, ry: euler.y, rz: euler.z,
      scale: scale.x,
    });
  }
  return out;
}

test('sampleCanopySeason maps 24 solar terms to clamped multiplicative crown payloads', () => {
  const qingming = sampleCanopySeason(termMidpoint(2026, 4));
  const xiazhi = sampleCanopySeason(termMidpoint(2026, 9));
  const hanlu = sampleCanopySeason(termMidpoint(2026, 16));
  const lidong = sampleCanopySeason(termMidpoint(2026, 18));

  assert.equal(qingming.termIndex, 4);
  assert.ok(qingming.flush > 0.5, `清明 flush ${qingming.flush} should be positive`);
  assert.ok(qingming.oldLeaf > 0.5, `清明 oldLeaf ${qingming.oldLeaf} should be positive`);
  assert.equal(xiazhi.termIndex, 9);
  // Spring/summer deciduous multipliers stay at 1 (baseline green).
  assert.ok(xiazhi.deciduous.every((v) => Math.abs(v - 1) < 1e-9), `夏至 deciduous ${xiazhi.deciduous}`);
  assert.equal(xiazhi.flush, 0);
  assert.equal(hanlu.termIndex, 16);
  assert.ok(hanlu.bloomAmount > 0.5, `寒露 bloomAmount ${hanlu.bloomAmount} should be positive`);
  assert.ok(Math.abs(hanlu.bloom[0] - 0xe7 / 255) < 1e-9);
  assert.ok(Math.abs(hanlu.bloom[1] - 0xb5 / 255) < 1e-9);
  assert.ok(Math.abs(hanlu.bloom[2] - 0x3c / 255) < 1e-9);
  assert.equal(lidong.termIndex, 18);
  // 立冬 deciduous turns yellow-red: r/g ratio rises well above summer green.
  const autumnRatio = lidong.deciduous[0] / lidong.deciduous[1];
  const summerRatio = xiazhi.deciduous[0] / xiazhi.deciduous[1];
  assert.ok(lidong.deciduous[0] > lidong.deciduous[1], '立冬 deciduous must be warm (r > g)');
  assert.ok(autumnRatio > summerRatio + 0.2, `立冬 deciduous r/g ${autumnRatio} vs summer ${summerRatio}`);
  assert.ok(qingming.oldLeaf > xiazhi.oldLeaf);
  assert.equal(qingming.provenance, 'authored-estimate');
  assert.equal(hanlu.provenance, 'authored-estimate');

  // Every day of the year: channel clamps, luminance clamp, share band, finite values.
  for (let day = 0; day < 366; day++) {
    const date = new Date(Date.UTC(2026, 0, 1) + day * 86_400_000);
    const s = sampleCanopySeason(date);
    assert.ok(Number.isInteger(s.termIndex) && s.termIndex >= 0 && s.termIndex < 24);
    assert.ok(s.deciduousShare >= 0.18 - 1e-9 && s.deciduousShare <= 0.28 + 1e-9, `share ${s.deciduousShare}`);
    for (const key of ['flush', 'oldLeaf', 'bloomAmount']) {
      assert.ok(Number.isFinite(s[key]) && s[key] >= 0 && s[key] <= 1, `${key} ${s[key]}`);
    }
    for (const colour of [s.evergreen, s.deciduous]) {
      assert.equal(colour.length, 3);
      for (const v of colour) assert.ok(Number.isFinite(v) && v >= 0.75 - 1e-9 && v <= 1.9 + 1e-9, `coeff ${colour}`);
      const L = luma(colour);
      assert.ok(L >= 0.85 - 1e-9 && L <= 1.35 + 1e-9, `luma ${L} day ${day}`);
    }
    for (const v of s.bloom) assert.ok(Number.isFinite(v) && v >= 0 && v <= 1);
  }

  // Deterministic for identical dates; malformed dates stay finite.
  const date = termMidpoint(2026, 16);
  assert.deepEqual(sampleCanopySeason(date), sampleCanopySeason(new Date(date.getTime())));
  for (const bad of [null, undefined, NaN, 'invalid', new Date('invalid'), {}]) {
    const s = sampleCanopySeason(bad);
    assert.ok(Number.isFinite(s.deciduousShare));
    assert.ok(s.evergreen.every(Number.isFinite) && s.deciduous.every(Number.isFinite));
    assert.ok(Number.isFinite(s.flush) && Number.isFinite(s.oldLeaf) && Number.isFinite(s.bloomAmount));
  }
});

test('canopy setSeason consumes sampleCanopySeason, is idempotent, neutral payload restores baseline', () => {
  const canopy = createCanopyFoliage();
  const material = new THREE.MeshLambertMaterial();
  canopy.apply(material);
  const shader = compile(material);
  const u = shader.uniforms;

  // Shader keeps neutral form: defaults multiply by 1 / add 0.
  assert.match(shader.fragmentShader, /crownColour \*= mix\(uSeasonEvergreen, deciduousTint, deciduousActive\);/);
  assert.match(shader.fragmentShader, /mix\(crownColour, crownColour \* vec3\(1\.18, 1\.28, 1\.05\), seasonFlushMask\)/);
  assert.match(shader.fragmentShader, /step\(0\.000001, uSeasonDeciduousShare\)/);
  assert.equal(material.customProgramCacheKey().endsWith('-city-crown-v3'), true);

  const spring = sampleCanopySeason(termMidpoint(2026, 4));
  canopy.setSeason(spring);
  assert.deepEqual(u.uSeasonEvergreen.value.toArray(), spring.evergreen);
  assert.deepEqual(u.uSeasonDeciduous.value.toArray(), spring.deciduous);
  assert.equal(u.uSeasonDeciduousShare.value, spring.deciduousShare);
  assert.equal(u.uSeasonFlush.value, spring.flush);
  assert.equal(u.uSeasonOldLeaf.value, spring.oldLeaf);
  assert.equal(u.uSeasonBloomAmount.value, spring.bloomAmount);
  assert.deepEqual(u.uSeasonBloom.value.toArray(), spring.bloom);

  // Repeated call with the same payload keeps uniform objects and values stable.
  const flushBefore = u.uSeasonFlush.value;
  const evergreenVec = u.uSeasonEvergreen.value;
  canopy.setSeason(sampleCanopySeason(termMidpoint(2026, 4)));
  assert.equal(u.uSeasonFlush.value, flushBefore);
  assert.equal(u.uSeasonEvergreen.value, evergreenVec);
  assert.deepEqual(u.uSeasonEvergreen.value.toArray(), spring.evergreen);

  const autumn = sampleCanopySeason(termMidpoint(2026, 16));
  canopy.setSeason(autumn);
  assert.ok(u.uSeasonBloomAmount.value > 0.5);
  assert.deepEqual(u.uSeasonBloom.value.toArray(), autumn.bloom);

  // Neutral payload returns every seasonal uniform to baseline defaults.
  const neutral = {
    evergreen: [1, 1, 1], deciduous: [1, 1, 1], deciduousShare: 0,
    flush: 0, oldLeaf: 0, bloom: autumn.bloom, bloomAmount: 0,
  };
  canopy.setSeason(neutral);
  assert.deepEqual(u.uSeasonEvergreen.value.toArray(), [1, 1, 1]);
  assert.deepEqual(u.uSeasonDeciduous.value.toArray(), [1, 1, 1]);
  assert.equal(u.uSeasonDeciduousShare.value, 0);
  assert.equal(u.uSeasonFlush.value, 0);
  assert.equal(u.uSeasonOldLeaf.value, 0);
  assert.equal(u.uSeasonBloomAmount.value, 0);
  assert.deepEqual(u.uSeasonBloom.value.toArray(), autumn.bloom);

  canopy.dispose();
  material.dispose();
});

test('grounded leaf retention scales monotonically with fallRate and fades over the last 30%', () => {
  assert.equal(groundRetentionSeconds(0), 3.5);
  assert.equal(groundRetentionSeconds(1), 22);
  assert.ok(Math.abs(groundRetentionSeconds(0.5) - 12.75) < 1e-9);
  let prev = -Infinity;
  for (let r = 0; r <= 1.0001; r += 0.05) {
    const cur = groundRetentionSeconds(Math.min(1, r));
    assert.ok(cur > prev, `retention must increase at fallRate ${r}`);
    prev = cur;
  }
  assert.equal(groundRetentionSeconds(NaN), 3.5);
  assert.equal(groundRetentionSeconds(-2), 3.5);

  const life = 12;
  assert.equal(groundLeafFade(0, life), 1);
  assert.equal(groundLeafFade(0.69 * life, life), 1);
  assert.ok(Math.abs(groundLeafFade(0.85 * life, life) - 0.5) < 1e-9);
  assert.equal(groundLeafFade(life, life), 0);
  let prevFade = 1;
  for (let age = 0; age <= life + 1; age += life / 50) {
    const f = groundLeafFade(age, life);
    assert.ok(f <= prevFade + 1e-9 && f >= 0 && f <= 1);
    prevFade = f;
  }
  assert.ok(Number.isFinite(groundLeafFade(NaN, NaN)));

  const spring = samplePhenology(termMidpoint(2026, 4));
  const summer = samplePhenology(termMidpoint(2026, 9));
  assert.ok(
    groundRetentionSeconds(spring.fallRate) > groundRetentionSeconds(summer.fallRate),
    'spring shedding persists longer on the ground than summer',
  );
});

test('seasonal ecology lands leaves on groundAt (priority), groundY, or camera-height fallback', () => {
  const springDate = termMidpoint(2026, 4);
  const emitterVolumes = [{ x: 0, y: 6, z: 0, radius: 4, height: 4 }];
  const run = (ctx) => {
    const eco = createSeasonalEcology({ quality: 'ultra', reducedMotion: false, seed: 7, emitterVolumes });
    try {
      eco.update(0.25, { date: springDate, hour: 14, ...ctx });
      const leaves = collectLeafMeshes(eco.root).flatMap((mesh) => decodeInstances(mesh));
      assert.ok(leaves.length > 0, 'expected spawned leaves');
      return { leaves, state: eco.getState() };
    } finally {
      eco.dispose();
    }
  };

  const byGroundAt = run({ groundAt: () => 50, groundY: 10, cameraPosition: { x: 0, y: 2, z: 0 } });
  for (const leaf of byGroundAt.leaves) {
    assert.ok(Math.abs(leaf.y - 50) < 1e-4, `groundAt must win over groundY, got y=${leaf.y}`);
    // Lying flat: rotation is a pure y-axis yaw (no x/z quaternion components).
    assert.ok(Math.abs(leaf.qx) < 1e-4 && Math.abs(leaf.qz) < 1e-4, 'grounded leaves lie flat');
  }
  assert.equal(byGroundAt.state.groundedParticles, byGroundAt.leaves.length);

  const byGroundY = run({ groundY: 48.5, cameraPosition: { x: 0, y: 2, z: 0 } });
  for (const leaf of byGroundY.leaves) {
    assert.ok(Math.abs(leaf.y - 48.5) < 1e-4, `groundY landing y=${leaf.y}`);
  }

  // No groundAt/groundY: fallback is camera eye height minus 1.65 (not 0.03).
  const byFallback = run({ cameraPosition: { x: 0, y: 12, z: 0 } });
  for (const leaf of byFallback.leaves) {
    assert.ok(Math.abs(leaf.y - (12 - 1.65)) < 1e-4, `camera fallback y=${leaf.y}`);
    assert.ok(Math.abs(leaf.y - 0.03) > 1, 'must not use legacy absolute 0.03 height');
  }

  // Non-finite groundAt return falls back to groundY.
  const invalidGroundAt = run({ groundAt: () => NaN, groundY: 12.5, cameraPosition: { x: 0, y: 2, z: 0 } });
  for (const leaf of invalidGroundAt.leaves) {
    assert.ok(Math.abs(leaf.y - 12.5) < 1e-4, `invalid groundAt fallback y=${leaf.y}`);
  }
});

test('rain darkens grounded leaves by 0.78, pools stay fixed-size, and output is deterministic', () => {
  const springDate = termMidpoint(2026, 4);
  const emitterVolumes = [{ x: 0, y: 6, z: 0, radius: 4, height: 4 }];
  const make = () => createSeasonalEcology({ quality: 'ultra', reducedMotion: false, seed: 11, emitterVolumes });
  const step = (eco, weather) => eco.update(0.25, {
    date: springDate, hour: 14, weather, wind: { x: 1.0, z: 0.3 },
    cameraPosition: { x: 0, y: 2, z: 0 }, groundAt: () => 50,
  });

  const clearEco = make();
  const rainEco = make();
  try {
    step(clearEco, 'clear');
    step(rainEco, 'rain');
    const clearMeshes = collectLeafMeshes(clearEco.root);
    const rainMeshes = collectLeafMeshes(rainEco.root);
    assert.equal(clearMeshes.length, 4);
    let compared = 0;
    for (let m = 0; m < clearMeshes.length; m++) {
      const clear = clearMeshes[m];
      const rain = rainMeshes[m];
      assert.equal(clear.name, rain.name);
      assert.equal(clear.count, rain.count);
      assert.equal(clear.instanceMatrix.array.length, 120 * 16, 'pool capacity must not grow');
      assert.equal(clear.instanceColor.array.length, 120 * 3, 'color buffer must not grow');
      for (let i = 0; i < clear.count; i++) {
        for (let k = 0; k < 3; k++) {
          const c = clear.instanceColor.array[i * 3 + k];
          const r = rain.instanceColor.array[i * 3 + k];
          assert.ok(Math.abs(r - c * 0.78) < 1e-4, `rain wet darken mismatch ${r} vs ${c}`);
        }
        compared++;
      }
    }
    assert.ok(compared > 0, 'expected grounded instance colors to compare');
  } finally {
    clearEco.dispose();
    rainEco.dispose();
  }

  // Same seed + same inputs => identical matrices and colors across frames.
  const a = make();
  const b = make();
  try {
    for (let i = 0; i < 40; i++) {
      step(a, 'clear');
      step(b, 'clear');
    }
    const ma = collectLeafMeshes(a.root);
    const mb = collectLeafMeshes(b.root);
    for (let m = 0; m < 4; m++) {
      assert.equal(ma[m].count, mb[m].count);
      assert.deepEqual(ma[m].instanceMatrix.array.slice(0, ma[m].count * 16), mb[m].instanceMatrix.array.slice(0, mb[m].count * 16));
      assert.deepEqual(ma[m].instanceColor.array.slice(0, ma[m].count * 3), mb[m].instanceColor.array.slice(0, ma[m].count * 3));
    }
  } finally {
    a.dispose();
    a.dispose();
    b.dispose();
    b.dispose();
  }
});

test('seasonal canopy sources add no lights, timers, or animation loops and keep authored-estimate provenance', () => {
  const canopySrc = readFileSync(new URL('../src/canopy-foliage.mjs', import.meta.url), 'utf8');
  const ecoSrc = readFileSync(new URL('../src/seasonal-ecology.mjs', import.meta.url), 'utf8');
  for (const [name, src] of [['canopy-foliage.mjs', canopySrc], ['seasonal-ecology.mjs', ecoSrc]]) {
    assert.doesNotMatch(src, /new THREE\.[A-Za-z]*Light\b/, `${name} must not add lights`);
    assert.doesNotMatch(src, /requestAnimationFrame|setInterval|setTimeout/, `${name} must not add timers`);
  }
  assert.match(canopySrc, /-city-crown-v3/);
  assert.match(canopySrc, /stylised estimate|authored-estimate/i);
  assert.match(ecoSrc, /SEASON_CANOPY_PROVENANCE = 'authored-estimate'/);
  assert.ok(SOLAR_TERMS.length === 24);
});
