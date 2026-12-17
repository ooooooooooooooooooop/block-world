import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  canopyCellPoint,
  setCanopyAttributes,
  createCanopyFoliage,
} from '../src/canopy-foliage.mjs';
import {
  createG4CityLifeMicro,
  G4_CITY_LIFE_QUALITY_PRESETS,
} from '../src/g4-city-life-micro.mjs';

function compileMaterial(material) {
  const shader = { ...THREE.ShaderLib.lambert, uniforms: {} };
  material.onBeforeCompile(shader);
  return shader;
}

test('canopy attributes, reducedMotion zeroing, sun-fleck/wetness shader hooks and dispose restore', () => {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  setCanopyAttributes(geometry, [
    { x: 120, z: -45, base: 10, anchor: 12, top: 18 },
    { x: 132, z: -38, base: 11, anchor: 13, top: 20 },
  ]);
  const dummyMat = new THREE.MeshLambertMaterial();
  const instanced = new THREE.InstancedMesh(geometry, dummyMat, 2);
  assert.deepEqual(canopyCellPoint(instanced, 0), [120, -45]);
  assert.deepEqual(canopyCellPoint(instanced, 1), [132, -38]);
  assert.ok(geometry.hasAttribute('color'));
  assert.ok(geometry.hasAttribute('instanceCrown'));
  assert.ok(geometry.hasAttribute('instanceCrownWindBase'));

  const preference = { matches: false };
  const canopy = createCanopyFoliage({ motionPreference: preference });
  const material = new THREE.MeshLambertMaterial();
  const origCompile = material.onBeforeCompile;
  const origKey = material.customProgramCacheKey;

  canopy.apply(material);
  const shader = compileMaterial(material);

  // Dual-wave wind field & spatial gust phase gradient in vertex shader
  assert.match(shader.vertexShader, /gustPhase/);
  assert.match(shader.vertexShader, /primaryWave/);
  assert.match(shader.vertexShader, /secondaryWave/);
  assert.match(shader.vertexShader, /vCrownWorldXZ/);

  // Sun-fleck & rain/mist wet-leaf modulation in fragment shader (no PointLight)
  assert.match(shader.fragmentShader, /uCrownSunFleck/);
  assert.match(shader.fragmentShader, /uCrownWetness/);
  assert.match(shader.fragmentShader, /sunFleck/);
  assert.match(shader.fragmentShader, /sunFleckDelta/);
  assert.match(shader.fragmentShader, /clamp\(1\.0 \+ sunFleckDelta - wetDarken,\s*0\.78,\s*1\.18\)/);
  assert.match(shader.fragmentShader, /wetSheen/);

  // Weather & time sync modulates sun-fleck and wetness
  canopy.sync({ time: 'day', weather: 'clear' });
  assert.equal(shader.uniforms.uCrownBreeze.value, 0.10);
  assert.equal(shader.uniforms.uCrownSunFleck.value, 1.0);
  assert.equal(shader.uniforms.uCrownWetness.value, 0);

  canopy.sync({ time: 'sunset', weather: 'mist' });
  assert.equal(shader.uniforms.uCrownBreeze.value, 0.08);
  assert.ok(Math.abs(shader.uniforms.uCrownSunFleck.value - 0.65 * 0.35) < 1e-6);
  assert.equal(shader.uniforms.uCrownWetness.value, 0.38);

  canopy.sync({ time: 'night', weather: 'rain' });
  assert.equal(shader.uniforms.uCrownBreeze.value, 0.18);
  assert.equal(shader.uniforms.uCrownSunFleck.value, 0);
  assert.equal(shader.uniforms.uCrownWetness.value, 0.85);

  // NaN / Infinity inputs must never pollute shader uniforms
  canopy.sync({
    originX: Number.NaN,
    originZ: Number.POSITIVE_INFINITY,
    time: Number.NaN,
    weather: 'clear',
    wetness: Number.NaN,
    sunFleck: Number.POSITIVE_INFINITY,
    blend: { a: 'day', b: 'night', weight: Number.NaN },
    reducedMotion: false,
  });
  assert.equal(shader.uniforms.uCrownOrigin.value.x, 0);
  assert.equal(shader.uniforms.uCrownOrigin.value.y, 0);
  assert.ok(Number.isFinite(shader.uniforms.uCrownClock.value));
  assert.ok(Number.isFinite(shader.uniforms.uCrownBreeze.value));
  assert.ok(Number.isFinite(shader.uniforms.uCrownSunFleck.value));
  assert.ok(Number.isFinite(shader.uniforms.uCrownWetness.value));
  for (const vec of [
    shader.uniforms.uCrownShade.value,
    shader.uniforms.uCrownMiddle.value,
    shader.uniforms.uCrownTop.value,
  ]) {
    assert.ok(vec.toArray().every(Number.isFinite));
  }

  // Strict reducedMotion & motionPreference zeroing
  canopy.sync({ time: 'day', weather: 'rain', reducedMotion: true });
  assert.equal(shader.uniforms.uCrownBreeze.value, 0);

  preference.matches = true;
  canopy.sync({ time: 'day', weather: 'clear', reducedMotion: false });
  assert.equal(shader.uniforms.uCrownBreeze.value, 0);

  // Dispose restores original hooks cleanly
  canopy.dispose();
  assert.equal(material.onBeforeCompile, origCompile);
  assert.equal(material.customProgramCacheKey, origKey);

  geometry.dispose();
  dummyMat.dispose();
  material.dispose();
});

test('canopy 4π clock wrap keeps wind continuous and bottom-crown fragment color never blacks out', () => {
  const canopy = createCanopyFoliage();
  const material = new THREE.MeshLambertMaterial();
  canopy.apply(material);
  const shader = compileMaterial(material);

  // Advance clock across 2π and verify it wraps at 4π rather than 2π
  let sawAboveTwoPi = false;
  let wrappedAfterFourPi = false;
  let prevClock = shader.uniforms.uCrownClock.value;
  for (let i = 0; i < 140; i++) {
    canopy.update(0.1);
    const cur = shader.uniforms.uCrownClock.value;
    assert.ok(Number.isFinite(cur) && cur >= 0 && cur < 4 * Math.PI);
    if (cur > 2 * Math.PI) sawAboveTwoPi = true;
    if (cur < prevClock) {
      assert.ok(prevClock > 4 * Math.PI - 0.15, `clock wrapped early at ${prevClock}`);
      wrappedAfterFourPi = true;
    }
    prevClock = cur;
  }
  assert.ok(sawAboveTwoPi, 'uCrownClock must advance past 2π up to 4π');
  assert.ok(wrappedAfterFourPi, 'uCrownClock must wrap cleanly at 4π');

  // Evaluate vertex wind formula at spatial gust phase = π/2 across the 4π seam
  const evalWindOffset = (clock, crownX, crownZ, leafX, leafZ, crownHeight, breeze = 0.18) => {
    const gustPhase = crownX * 0.019 + crownZ * -0.023 - clock * 0.5;
    const gustEnvelope = 0.72 + 0.28 * Math.sin(gustPhase);
    const primaryWave = Math.sin(crownX * 0.067 + crownZ * 0.048 + clock);
    const secondaryWave = 0.34 * Math.sin(leafX * 0.19 - leafZ * 0.14 + 3.0 * clock + crownHeight * 1.4);
    const bend = (primaryWave + secondaryWave) * gustEnvelope;
    const crossPrimary = Math.sin(crownX * -0.031 + crownZ * 0.079 + 2.0 * clock);
    const crossSecondary = 0.30 * Math.cos(leafX * -0.15 + leafZ * 0.21 + 2.0 * clock - crownHeight * 1.1);
    const crossBend = (crossPrimary + crossSecondary) * gustEnvelope;
    return {
      gustEnvelope,
      x: 0.75 * bend * breeze,
      z: 0.55 * crossBend * breeze,
    };
  };

  // Pick crownX so dot(crownWorld, vec2(0.019, -0.023)) === π/2 (worst case for half-freq 2π wrap)
  const piHalfX = (Math.PI / 2) / 0.019;
  const eps = 1e-4;
  const beforeWrap = evalWindOffset(4 * Math.PI - eps, piHalfX, 0, piHalfX + 1.2, 0.5, 0.8);
  const atWrapZero = evalWindOffset(0, piHalfX, 0, piHalfX + 1.2, 0.5, 0.8);
  const atWrapFourPi = evalWindOffset(4 * Math.PI, piHalfX, 0, piHalfX + 1.2, 0.5, 0.8);
  const afterWrap = evalWindOffset(eps, piHalfX, 0, piHalfX + 1.2, 0.5, 0.8);

  assert.ok(Math.abs(atWrapZero.gustEnvelope - atWrapFourPi.gustEnvelope) < 1e-12);
  assert.ok(Math.abs(atWrapZero.x - atWrapFourPi.x) < 1e-12);
  assert.ok(Math.abs(atWrapZero.z - atWrapFourPi.z) < 1e-12);
  assert.ok(Math.abs(beforeWrap.gustEnvelope - atWrapZero.gustEnvelope) < 1e-3);
  assert.ok(Math.abs(afterWrap.gustEnvelope - atWrapZero.gustEnvelope) < 1e-3);
  assert.ok(Math.abs(beforeWrap.x - afterWrap.x) < 1e-3);
  assert.ok(Math.abs(beforeWrap.z - afterWrap.z) < 1e-3);

  // Verify fragment color modulation never zeroes or blacks out at bottom canopy heights (<= 0.12)
  const smoothstep = (e0, e1, x) => {
    const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const evalCrownColour = (h, wx, wz) => {
    const shade = shader.uniforms.uCrownShade.value;
    const mid = shader.uniforms.uCrownMiddle.value;
    const top = shader.uniforms.uCrownTop.value;
    const c = shade.clone().lerp(mid, smoothstep(0.23, 0.43, h)).lerp(top, smoothstep(0.60, 0.80, h));
    const fleckWaveA = Math.sin(wx * 0.73 + wz * 0.59 + h * 2.4);
    const fleckWaveB = Math.cos(wx * 1.37 - wz * 1.13 - h * 1.7);
    const sunFleck = smoothstep(0.18, 0.88, 0.5 + 0.28 * fleckWaveA + 0.22 * fleckWaveB);
    const sunFleckMask = smoothstep(0.12, 0.85, h);
    const sunFleckDelta = THREE.MathUtils.lerp(-0.08, 0.14, sunFleck) * sunFleckMask * shader.uniforms.uCrownSunFleck.value;
    const wetDarken = 0.20 * shader.uniforms.uCrownWetness.value;
    const leafMod = THREE.MathUtils.clamp(1.0 + sunFleckDelta - wetDarken, 0.78, 1.18);
    const wetSheen = shader.uniforms.uCrownWetness.value * 0.14 * smoothstep(0.45, 0.98, h) * (0.6 + 0.4 * sunFleck);
    c.multiplyScalar(leafMod).add(new THREE.Vector3(0.06 * wetSheen, 0.08 * wetSheen, 0.09 * wetSheen));
    return { c, leafMod };
  };

  for (const state of [
    { time: 'day', weather: 'clear' },
    { time: 'sunset', weather: 'mist' },
    { time: 'day', weather: 'rain' },
    { time: 'night', weather: 'rain' },
  ]) {
    canopy.sync(state);
    for (const h of [0.0, 0.05, 0.12, 0.5, 1.0]) {
      const { c, leafMod } = evalCrownColour(h, 123.4, -56.7);
      assert.ok(leafMod >= 0.78 && leafMod <= 1.18, `leafMod out of range at h=${h}: ${leafMod}`);
      for (const ch of c.toArray()) {
        assert.ok(Number.isFinite(ch) && ch > 0.55, `bottom/canopy color blacked out at h=${h}, ${JSON.stringify(state)}: ${ch}`);
      }
    }
  }

  canopy.dispose();
  material.dispose();
});

test('g4-city-life-micro respects quality preset limits, decorative userData, and 0 PointLight', (t) => {
  const scene = new THREE.Scene();
  const micro = createG4CityLifeMicro({ quality: 'ultra', loopDurationSec: 5.5 });
  t.after(() => micro.dispose());
  micro.attach(scene);

  // Decorative userData markers on root and all 3 InstancedMesh groups
  assert.equal(micro.root.userData.decorative, true);
  assert.equal(micro.root.userData.estimated, true);
  for (const mesh of Object.values(micro.meshes)) {
    assert.equal(mesh.userData.decorative, true);
    assert.equal(mesh.userData.decorativeVisual, true);
    assert.equal(mesh.userData.estimated, true);
  }

  // Quality tier instance count bounds (dusk activates all 3 groups)
  const duskState = { timeOfDay: 'sunset', weather: 'clear' };
  for (const tier of ['ultra', 'high', 'medium', 'low']) {
    micro.setQuality(tier);
    micro.update(1.25, duskState);
    const preset = G4_CITY_LIFE_QUALITY_PRESETS[tier];
    const ev = micro.evidence();
    assert.equal(ev.pointLights, 0);
    assert.ok(ev.groups.gulls.count <= preset.gulls, `${tier} gulls <= ${preset.gulls}`);
    assert.ok(ev.groups.lanterns.count <= preset.lanterns, `${tier} lanterns <= ${preset.lanterns}`);
    assert.ok(ev.groups.traffic.count <= preset.trafficStreaks, `${tier} traffic <= ${preset.trafficStreaks}`);
    if (tier === 'low') {
      assert.equal(ev.instanceCount, 0);
      assert.equal(ev.drawCalls, 0);
    } else {
      assert.equal(ev.groups.lanterns.count, preset.lanterns);
      assert.ok(ev.groups.gulls.count > 0);
      assert.ok(ev.groups.traffic.count > 0);
    }
  }

  let lightCount = 0;
  scene.traverse((obj) => {
    if (obj.isLight || obj.isPointLight) lightCount++;
  });
  assert.equal(lightCount, 0);
});

test('g4-city-life-micro deepens lantern color breathing, gull banking, and traffic color temperature transitions with exact 5.5s loop', (t) => {
  const micro = createG4CityLifeMicro({ quality: 'high', loopDurationSec: 5.5 });
  t.after(() => micro.dispose());

  const duskRain = { timeOfDay: 'sunset', weather: 'rain' };
  micro.update(0, duskRain);

  const c0Lantern = new THREE.Color();
  const c1Lantern = new THREE.Color();
  micro.meshes.lanterns.getColorAt(0, c0Lantern);

  const c0Traffic = new THREE.Color();
  const c1Traffic = new THREE.Color();
  micro.meshes.traffic.getColorAt(0, c0Traffic);

  const m0Gull = new THREE.Matrix4();
  const m1Gull = new THREE.Matrix4();
  micro.meshes.gulls.getMatrixAt(0, m0Gull);

  // Mid-cycle multi-sample: gull banking roll is non-zero and varies dynamically across the flight orbit
  const tmpMat = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const sampleGullPose = (tSec) => {
    micro.update(tSec, duskRain);
    micro.meshes.gulls.getMatrixAt(0, tmpMat);
    tmpMat.decompose(tmpPos, tmpQuat, tmpScale);
    tmpEuler.setFromQuaternion(tmpQuat, 'YXZ');
    return {
      pos: tmpPos.clone(),
      quat: tmpQuat.clone(),
      bankRoll: tmpEuler.z,
      matrix: tmpMat.clone(),
    };
  };

  const bankRolls = [0, 0.9, 1.75, 2.75, 3.85, 4.65].map((tSec) => sampleGullPose(tSec).bankRoll);
  assert.ok(bankRolls.every(Number.isFinite), 'Gull bankRoll must always be finite');
  assert.ok(bankRolls.some((r) => Math.abs(r) > 0.05), 'Gull bankRoll should be visibly non-zero during turns');
  assert.ok(Math.max(...bankRolls) - Math.min(...bankRolls) > 0.05, 'Gull bankRoll should vary across mid-cycle flight');

  // Mid-cycle sample: lantern instanceColor breathes, traffic color temperature shifts
  micro.update(1.75, duskRain);
  micro.meshes.lanterns.getColorAt(0, c1Lantern);
  micro.meshes.traffic.getColorAt(0, c1Traffic);
  micro.meshes.gulls.getMatrixAt(0, m1Gull);

  const lanternColorDelta = Math.abs(c0Lantern.r - c1Lantern.r) + Math.abs(c0Lantern.g - c1Lantern.g);
  const trafficColorDelta = Math.abs(c0Traffic.r - c1Traffic.r) + Math.abs(c0Traffic.g - c1Traffic.g) + Math.abs(c0Traffic.b - c1Traffic.b);
  assert.ok(lanternColorDelta > 1e-3, 'Lantern instanceColor should breathe across the cycle');
  assert.ok(trafficColorDelta > 1e-3, 'Traffic instanceColor should transition across junctions');

  // Seam continuity across the 5.5s loop boundary with small steps (5.49s -> 5.50s -> 0.01s)
  const gullBeforeSeam = sampleGullPose(5.49);
  const gullAtSeam = sampleGullPose(5.50);
  const gullAfterSeam = sampleGullPose(0.01);
  const stepBefore = gullBeforeSeam.pos.distanceTo(gullAtSeam.pos);
  const stepAfter = gullAtSeam.pos.distanceTo(gullAfterSeam.pos);
  assert.ok(stepBefore > 0 && stepAfter > 0, 'Gull should remain in motion across the seam');
  assert.ok(Math.abs(stepBefore - stepAfter) < 0.08, `Gull seam step discontinuity: ${stepBefore} vs ${stepAfter}`);
  assert.ok(Math.abs(gullBeforeSeam.bankRoll - gullAtSeam.bankRoll) < 0.08, 'Gull bankRoll should be continuous before seam');
  assert.ok(Math.abs(gullAtSeam.bankRoll - gullAfterSeam.bankRoll) < 0.08, 'Gull bankRoll should be continuous after seam');

  // Exact loop closure at t = 5.5s for matrices and instanceColors
  micro.update(5.5, duskRain);
  const cEndLantern = new THREE.Color();
  const cEndTraffic = new THREE.Color();
  const mEndGull = new THREE.Matrix4();
  micro.meshes.lanterns.getColorAt(0, cEndLantern);
  micro.meshes.traffic.getColorAt(0, cEndTraffic);
  micro.meshes.gulls.getMatrixAt(0, mEndGull);

  assert.ok(Math.abs(c0Lantern.r - cEndLantern.r) < 1e-4);
  assert.ok(Math.abs(c0Traffic.r - cEndTraffic.r) < 1e-4);
  for (let j = 0; j < 16; j++) {
    assert.ok(Math.abs(m0Gull.elements[j] - mEndGull.elements[j]) < 1e-4);
  }
});

test('street canopy voxel shade is uniform-driven: default 0 matches HEAD and key stays -city-crown-v3', () => {
  const baseline = createCanopyFoliage();
  const tuned = createCanopyFoliage({
    canopyShadeContrast: 0.7,
    sunDirection: [0.3, 0.9, 0.2],
  });
  const matA = new THREE.MeshLambertMaterial();
  const matB = new THREE.MeshLambertMaterial();
  baseline.apply(matA);
  tuned.apply(matB);
  const shaderA = compileMaterial(matA);
  const shaderB = compileMaterial(matB);

  // Default shaders are identical; only uniforms differ before compile.
  assert.equal(shaderA.fragmentShader, shaderB.fragmentShader);
  assert.equal(shaderA.vertexShader, shaderB.vertexShader);
  assert.equal(shaderA.uniforms.uCrownShadeContrast.value, 0);
  assert.equal(shaderB.uniforms.uCrownShadeContrast.value, 0.7);
  assert.ok(matA.customProgramCacheKey().endsWith('-city-crown-v3'));
  assert.ok(matB.customProgramCacheKey().endsWith('-city-crown-v3'));
  assert.equal(matA.customProgramCacheKey(), matB.customProgramCacheKey(), 'contrast must not change program cache key');

  // Runtime contrast/sun updates keep the key stable and leave sun-fleck path intact.
  tuned.setShadeContrast(0.25);
  tuned.setSunDirection(0.0, 1.0, 0.0);
  assert.equal(shaderB.uniforms.uCrownShadeContrast.value, 0.25);
  assert.equal(matB.customProgramCacheKey(), matA.customProgramCacheKey());
  assert.match(shaderB.fragmentShader, /sunFleckDelta/);
  assert.match(shaderB.fragmentShader, /clamp\(1\.0 \+ sunFleckDelta - wetDarken,\s*0\.78,\s*1\.18\)/);

  baseline.dispose();
  tuned.dispose();
  matA.dispose();
  matB.dispose();
});
