import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  createCanopyFoliage,
  setCanopyAttributes,
  CANOPY_SHADE_SUN_TIERS,
  CANOPY_DEFAULT_SUN_DIR,
  quantizeCanopySunTier,
  computeCanopySeam,
  evaluateCanopyShade,
  applyCanopyVoxelShade,
} from '../src/canopy-foliage.mjs';
import { createCityClouds, MIN_CLOUD_BOTTOM_ALTITUDE } from '../src/city-clouds.mjs';
import { createHeightRiverFog } from '../src/height-river-fog.mjs';
import { createWorld } from '../src/world.mjs';
import { file, fixture, rendererFactory } from './helpers/city-route-world.mjs';

const compile = material => {
  const shader = { ...THREE.ShaderLib.lambert, uniforms: {} };
  material.onBeforeCompile(shader);
  return shader;
};

test('canopy composes with the original shader and height fog, with a stable cache key', () => {
  const material = new THREE.MeshLambertMaterial();
  const original = shader => { shader.uniforms.previous = { value: 1 }; };
  material.onBeforeCompile = original;
  material.customProgramCacheKey = () => 'existing';
  const canopy = createCanopyFoliage(), fog = createHeightRiverFog();
  canopy.apply(material);
  fog.attach(new THREE.Mesh(undefined, material));
  const shader = compile(material);
  assert.equal(shader.uniforms.previous.value, 1);
  assert.match(shader.vertexShader, /vCityFogEye = mvPosition.xyz/);
  assert.match(shader.fragmentShader, /vec3 crownColour/);
  assert.match(shader.fragmentShader, /float cityFogHeight/);
  assert.match(shader.fragmentShader, /float cityFogT/);
  assert.equal(material.customProgramCacheKey(), 'existing-city-crown-v3');
  canopy.sync({ time: 'night', weather: 'rain' });
  assert.equal(material.customProgramCacheKey(), 'existing-city-crown-v3');
  fog.dispose();
  canopy.dispose();
  assert.equal(material.onBeforeCompile, original);
  assert.equal(material.customProgramCacheKey(), 'existing');
  material.dispose();
});

test('crown gradient, fixed anchor, weather limits and reduced motion', () => {
  const preference = { matches: false };
  const canopy = createCanopyFoliage({ motionPreference: preference });
  const material = new THREE.MeshLambertMaterial();
  canopy.apply(material);
  const shader=compile(material);
  const { uCrownBreeze, uCrownTop, uCrownMiddle, uCrownShade, uCrownClock, uCrownOrigin } = shader.uniforms;
  assert.match(shader.vertexShader, /mvPosition\.xyz \+=/);
  assert.doesNotMatch(shader.vertexShader, /transformed\.xz\s*\+=|worldPosition\.xz\s*\+=/);
  assert.doesNotMatch(shader.fragmentShader, /leafCluster|canopyBreakup/);
  const geometry = new THREE.BoxGeometry();
  setCanopyAttributes(geometry, [{ x: 69, z: -15, base: 20, anchor: 22, top: 25 }]);
  const [x, z, base, invHeight] = geometry.getAttribute('instanceCrown').array;
  const limit = geometry.getAttribute('instanceCrownWindBase').getX(0);
  const sway = (height, phase, crossPhase, amplitude) => {
    const h = THREE.MathUtils.clamp((height - base) * invHeight, 0, 1);
    const weight = THREE.MathUtils.smoothstep(h, limit, Math.max(1, limit + .01));
    return Math.hypot(.8 * Math.sin(phase), .6 * Math.sin(crossPhase)) * amplitude * weight;
  };
  for (const time of ['day', 'sunset', 'night']) {
    for (const [weather, amplitude] of [['clear', .10], ['mist', .08], ['rain', .18]]) {
      canopy.sync({ time, weather });
      assert.equal(uCrownBreeze.value, amplitude);
      assert.ok(uCrownTop.value.toArray().every((value, i) => value > uCrownMiddle.value.getComponent(i)));
      assert.ok(uCrownMiddle.value.toArray().every((value, i) => value > uCrownShade.value.getComponent(i)));
      if (time === 'night') assert.ok(uCrownTop.value.toArray().every(value => value <= 1));
      assert.equal(sway(20, 1, 1, amplitude), 0);
      assert.ok(sway(22.00001, 1, 1, amplitude) < 1e-10);
      for (let phase = 0; phase < 7; phase += .01) {
        const peak = sway(25, phase, phase * 2, amplitude);
        assert.ok(Number.isFinite(peak) && peak <= amplitude);
      }
    }
  }
  const shade = uCrownShade.value.clone();
  preference.matches = true;
  canopy.sync({ time: 'night', weather: 'rain' });
  assert.equal(uCrownBreeze.value, 0);
  assert.ok(shade.equals(uCrownShade.value));
  preference.matches = false;
  canopy.sync({ time: 'day', weather: 'rain', reducedMotion: true });
  assert.equal(uCrownBreeze.value, 0);
  canopy.update(Infinity);
  assert.equal(uCrownClock.value, 0);
  canopy.update(.1);
  assert.ok(uCrownClock.value > 0);
  const phaseAt = (originX, originZ) => {
    canopy.sync({ originX, originZ });
    const wx = (x - 4096 - originX) + uCrownOrigin.value.x;
    const wz = (z + 1024 - originZ) + uCrownOrigin.value.y;
    return [Math.sin(wx * .067 + wz * .048 + uCrownClock.value), Math.sin(wx * .039 - wz * .066)];
  };
  assert.deepEqual(phaseAt(0, 0), phaseAt(-4096, 1024));
  assert.deepEqual(phaseAt(0, 0), phaseAt(-3072, 2048));
  geometry.dispose(); canopy.dispose(); material.dispose();
});

const HOTSPOTS = [
  ['wuyi', { x: -2795, z: 94, yaw: .12, pitch: .02 }],
  ['dufu', { x: -3578.444140009243, y: 35.30777519356171, z: 1283.013313766504, yaw: -1.5631514403903015, pitch: .12 }],
  ['orange-isle', { x: -4389.072081900995, y: 36.28107361777328, z: 3278.1199213485365, yaw: -.5584693497122569, pitch: -.02 }],
  ['yuelu', { x: -6274.48557673422, y: 64.81880789518728, z: 1797.5799156788391, yaw: -1.4701272626871487, pitch: -.02 }],
  ['yanghu', { x: -7279.208928234258, y: 33.068101999999946, z: 8045.232472125672, yaw: 0, pitch: .22 }],
];

test('all five hotspots have identical day/night draw calls and PointLights', async t => {
  const { options } = fixture(t);
  const snapshot = async enabled => {
    let scene, camera;
    const world = await createWorld({
      ...options, visualDetails: { canopyFoliage: enabled },
      rendererFactory: () => ({ ...rendererFactory(), render(s, c) { scene = s; camera = c; } }),
    });
    const rows = [];
    try {
      world.setCameraMode('first');
      for (const [site, pose] of HOTSPOTS) {
        assert.ok(await world.restore(pose), site);
        for (let i = 0; i < 200 && world.getState().loading; i++) {
          await new Promise(resolve => setImmediate(resolve));
          world.pumpStreaming();
        }
        assert.equal(world.getState().loading, false, site);
        for (const time of ['day', 'night']) {
          world.setTime(time);
          world.render();
          scene.updateMatrixWorld();
          camera.updateMatrixWorld();
          let calls = 0, treeCalls = 0, pointLights = 0, visiblePointLights = 0;
          const frustum = new THREE.Frustum().setFromProjectionMatrix(
            new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
          scene.traverse(object => { if (object.isPointLight) pointLights++; });
          scene.traverseVisible(object => {
            if (object.isPointLight) visiblePointLights++;
            if (!(object.isMesh || object.isLine || object.isPoints || object.isSprite) || !camera.layers.test(object.layers)) return;
            if (object.frustumCulled && !object.intersectsFrustum(frustum)) return;
            if (object.isInstancedMesh && !object.count) return;
            const geometry = object.geometry;
            const length = geometry.index?.count ?? geometry.attributes.position.count;
            const groups = Array.isArray(object.material)
              ? geometry.groups.filter(g => object.material[g.materialIndex]?.visible)
              : object.material.visible ? [{ start: 0, count: length }] : [];
            const range = geometry.drawRange;
            const draws = groups.filter(g => Math.min(g.start + g.count, range.start + range.count, length) >
              Math.max(g.start, range.start)).length;
            calls+=draws;
            if(/^(environment-(leaf|bark)|streetscape-(canopy|trunk))$/.test(object.name))treeCalls+=draws;
          });
          rows.push({ site, time, calls, treeCalls, pointLights, visiblePointLights });
        }
      }
    } finally { world.dispose(); }
    return rows;
  };
  const baseline = await snapshot(false);
  assert.deepEqual(await snapshot(true), baseline);
  for(let i=0;i<baseline.length;i+=2){
    assert.equal(baseline[i].treeCalls,baseline[i+1].treeCalls,baseline[i].site);
  }
});

test('ten world lifecycles release canopy buffers and restore shader hooks', async t => {
  const { options } = fixture(t);
  const terrain = { size: 128, resolution: 17, heights: Array(289).fill(32) };
  const chunk = { key: '0_0', ix: 0, iz: 0, terrain };
  const waterBodies = JSON.parse(readFileSync(file('data/water-bodies.json')));
  const origin = { lon: 113, lat: 28.2 };
  const manifest = {
    schemaVersion: 1, origin, chunkSize: 128, start: { x: 64, z: 64 }, chunks: { '0_0': chunk },
    environmentObjects: { sourceSha256: 'fixture', boundarySha256: 'fixture' }, productionScope: { boundarySha256: 'fixture' },
  };
  const environmentObjects = {
    schemaVersion: 1, units: 'metres', sourceSha256: 'fixture', boundarySha256: 'fixture', origin,
    activeChunkKeys: ['0_0'], byChunk: { '0_0': ['node/1'] }, counts: { tree: 1, bench: 0, lamp: 0, guidepost: 0 },
    objects: [{ id: 'node/1', kind: 'tree', x: 72, z: 55, chunkKey: '0_0', source: { url: 'https://example.test/fixture' } }],
  };
  for (let i = 0; i < 10; i++) {
    let scene, disposals = 0;
    const world = await createWorld({
      canvas: options.canvas, manifest, environmentObjects,
      waterBodies,
      sourceModelFactory: options.sourceModelFactory,
      rendererFactory: () => ({ ...rendererFactory(), render(s) { scene = s; }, dispose() { disposals++; } }),
    });
    try {
      assert.equal(world.getTravelState().blocked, null);
      world.render();
      const foliage = [];
      scene.traverse(object => {
        if (object.geometry?.hasAttribute('instanceCrown')) foliage.push(object);
      });
      assert.ok(foliage.length, 'mapped-tree fixture renders actual crowns');
      let buffers = 0;
      for (const { geometry, material } of foliage) {
        geometry.addEventListener('dispose', () => buffers++);
        assert.ok(compile(material).uniforms.uCrownBreeze);
      }
      world.dispose();
      world.dispose();
      assert.equal(disposals, 1);
      assert.equal(buffers, foliage.length);
      for (const { material } of foliage) assert.equal(compile(material).uniforms.uCrownBreeze, undefined);
    } finally { world.dispose(); }
  }
});

test('city clouds form an opaque 72-cloud ring above minimum altitude and darken at night', () => {
  const scene = new THREE.Scene();
  const clouds = createCityClouds(scene);
  try {
    assert.equal(clouds.evidence().cloudCount, 72);
    assert.equal(clouds.mesh.material.transparent, false);
    assert.equal(clouds.mesh.material.depthWrite, true);
    assert.equal(clouds.mesh.material.fog, false);
    const matrix = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    let lowestFace = Infinity;
    for (let i = 0; i < clouds.mesh.count; i++) {
      clouds.mesh.getMatrixAt(i, matrix);
      matrix.decompose(pos, quat, scale);
      lowestFace = Math.min(lowestFace, pos.y - scale.y * 0.5);
    }
    assert.equal(MIN_CLOUD_BOTTOM_ALTITUDE, 350);
    assert.ok(lowestFace >= MIN_CLOUD_BOTTOM_ALTITUDE - 1, `lowest cloud face ${lowestFace} must clear MIN_CLOUD_BOTTOM_ALTITUDE (${MIN_CLOUD_BOTTOM_ALTITUDE}m)`);
    clouds.setTime('night');
    assert.ok(clouds.mesh.material.opacity <= 0.5, 'night clouds should blend softly into the sky');
  } finally {
    clouds.dispose();
  }
});

test('canopy season uniforms default to neutral and setSeason writes only on change', () => {
  const canopy = createCanopyFoliage();
  const material = new THREE.MeshLambertMaterial();
  canopy.apply(material);
  const shader = compile(material);
  const u = shader.uniforms;
  for (const name of [
    'uSeasonEvergreen', 'uSeasonDeciduous', 'uSeasonDeciduousShare',
    'uSeasonFlush', 'uSeasonOldLeaf', 'uSeasonBloom', 'uSeasonBloomAmount',
  ]) {
    assert.ok(u[name], `${name} uniform must exist`);
  }
  assert.deepEqual(u.uSeasonEvergreen.value.toArray(), [1, 1, 1]);
  assert.deepEqual(u.uSeasonDeciduous.value.toArray(), [1, 1, 1]);
  assert.equal(u.uSeasonDeciduousShare.value, 0);
  assert.equal(u.uSeasonFlush.value, 0);
  assert.equal(u.uSeasonOldLeaf.value, 0);
  assert.equal(u.uSeasonBloomAmount.value, 0);
  assert.match(shader.vertexShader, /vCrownAnchor/);
  assert.match(shader.fragmentShader, /uniform vec3 uSeasonEvergreen, uSeasonDeciduous, uSeasonBloom/);
  assert.match(shader.fragmentShader, /uniform float uSeasonDeciduousShare, uSeasonFlush, uSeasonOldLeaf, uSeasonBloomAmount/);
  assert.match(shader.fragmentShader, /vCrownAnchor/);
  assert.equal(material.customProgramCacheKey().endsWith('-city-crown-v3'), true);

  const neutralBloom = u.uSeasonBloom.value.toArray();
  // Neutral payload keeps every uniform at its baseline value.
  canopy.setSeason({
    evergreen: [1, 1, 1], deciduous: [1, 1, 1], deciduousShare: 0,
    flush: 0, oldLeaf: 0, bloom: neutralBloom, bloomAmount: 0,
  });
  assert.deepEqual(u.uSeasonEvergreen.value.toArray(), [1, 1, 1]);
  assert.deepEqual(u.uSeasonDeciduous.value.toArray(), [1, 1, 1]);
  assert.equal(u.uSeasonDeciduousShare.value, 0);
  assert.equal(u.uSeasonFlush.value, 0);
  assert.equal(u.uSeasonOldLeaf.value, 0);
  assert.equal(u.uSeasonBloomAmount.value, 0);

  // Spy on writes: repeating the same payload must not touch any uniform.
  const flushUniform = u.uSeasonFlush;
  let flushWrites = 0;
  let flushStored = flushUniform.value;
  Object.defineProperty(flushUniform, 'value', {
    configurable: true,
    get: () => flushStored,
    set: (value) => { flushWrites++; flushStored = value; },
  });
  const evergreenVec = u.uSeasonEvergreen.value;
  const originalSet = evergreenVec.set.bind(evergreenVec);
  let vecWrites = 0;
  evergreenVec.set = (...args) => { vecWrites++; originalSet(...args); };
  const springPayload = {
    evergreen: [1.8, 1.2, 1.25], deciduous: [1, 1, 1], deciduousShare: 0.2,
    flush: 0.9, oldLeaf: 0.7, bloom: [0.9, 0.7, 0.23], bloomAmount: 0,
  };
  canopy.setSeason(springPayload);
  assert.equal(flushWrites, 1);
  assert.equal(vecWrites, 1);
  assert.equal(u.uSeasonFlush.value, 0.9);
  assert.deepEqual(u.uSeasonEvergreen.value.toArray(), [1.8, 1.2, 1.25]);
  canopy.setSeason({ ...springPayload, evergreen: [...springPayload.evergreen], bloom: [...springPayload.bloom] });
  assert.equal(flushWrites, 1, 'unchanged scalar must not be rewritten');
  assert.equal(vecWrites, 1, 'unchanged vec3 must not be rewritten');
  canopy.setSeason({ ...springPayload, flush: 0.4 });
  assert.equal(flushWrites, 2);
  assert.equal(vecWrites, 1);

  // Invalid payloads sanitise back to neutral defaults instead of NaN.
  canopy.setSeason({ evergreen: [NaN, Infinity, NaN], deciduousShare: 'bad', flush: NaN, oldLeaf: -5, bloom: [NaN, null, undefined], bloomAmount: 9 });
  assert.deepEqual(u.uSeasonEvergreen.value.toArray(), [1, 1, 1]);
  assert.deepEqual(u.uSeasonDeciduous.value.toArray(), [1, 1, 1]);
  assert.equal(u.uSeasonDeciduousShare.value, 0);
  assert.equal(u.uSeasonFlush.value, 0);
  assert.equal(u.uSeasonOldLeaf.value, 0);
  assert.equal(u.uSeasonBloomAmount.value, 1);
  assert.ok(u.uSeasonBloom.value.toArray().every(Number.isFinite));
  canopy.setSeason(null);
  assert.equal(u.uSeasonFlush.value, 0);
  assert.deepEqual(u.uSeasonEvergreen.value.toArray(), [1, 1, 1]);

  canopy.dispose();
  material.dispose();
});

test('voxel crown shade defaults to identity, quantises sun N·L into 3 tiers, and adds crevice AO seams', () => {
  // Default parameters: contrast 0, unit sun direction, stable cache key.
  const canopy = createCanopyFoliage();
  const material = new THREE.MeshLambertMaterial();
  canopy.apply(material);
  const shader = compile(material);
  const u = shader.uniforms;
  assert.equal(u.uCrownShadeContrast.value, 0);
  const sunLen = Math.hypot(u.uCrownSunDir.value.x, u.uCrownSunDir.value.y, u.uCrownSunDir.value.z);
  assert.ok(Math.abs(sunLen - 1) < 1e-6, `default sun direction must be unit length, got ${sunLen}`);
  assert.equal(material.customProgramCacheKey().endsWith('-city-crown-v3'), true);
  assert.match(shader.vertexShader, /vCrownWorldNormal/);
  assert.match(shader.vertexShader, /vCrownLocalPos = transformed;/);
  assert.match(shader.fragmentShader, /uniform float uCrownShadeContrast;/);
  assert.match(shader.fragmentShader, /uniform vec3 uCrownSunDir;/);
  assert.match(shader.fragmentShader, /float crownSunTier = floor\(clamp\(crownSunNL \* 0\.5 \+ 0\.5, 0\.0, 0\.9999\) \* 3\.0\) - 1\.0;/);
  assert.match(shader.fragmentShader, /1\.0 \+ uCrownShadeContrast \* \(crownSunTier \* 0\.14 - crownSeam \* 0\.12\)/);
  assert.equal(u.uCrownShadeContrast.value, 0, 'default contrast must be 0');
  assert.deepEqual(CANOPY_DEFAULT_SUN_DIR.length, 3);
  assert.equal(CANOPY_SHADE_SUN_TIERS, 3);

  // Runtime setters clamp/normalise and reject non-finite inputs.
  assert.equal(canopy.setShadeContrast(0.75), 0.75);
  assert.equal(u.uCrownShadeContrast.value, 0.75);
  assert.equal(canopy.setShadeContrast(9), 1);
  assert.equal(canopy.setShadeContrast(Number.NaN), 0);
  const dir = canopy.setSunDirection(0, 2, 0);
  assert.ok(Math.abs(dir.y - 1) < 1e-9);
  canopy.setSunDirection(0, 0, 0);
  assert.ok(Math.abs(u.uCrownSunDir.value.length() - 1) < 1e-9, 'zero vector falls back to unit sun direction');

  // 3-level quantisation: exactly three distinct tiers {-1, 0, +1}.
  const tiers = new Set();
  for (let nl = -1; nl <= 1.0001; nl += 0.02) {
    const tier = quantizeCanopySunTier(nl);
    tiers.add(tier);
    assert.ok(tier === -1 || tier === 0 || tier === 1, `unexpected tier ${tier} for nl=${nl}`);
  }
  assert.deepEqual([...tiers].sort((a, b) => a - b), [-1, 0, 1]);
  assert.equal(quantizeCanopySunTier(1), 1, 'sun-facing normal is the lit tier');
  assert.equal(quantizeCanopySunTier(0), 0, 'perpendicular normal is the mid tier');
  assert.equal(quantizeCanopySunTier(-1), -1, 'back-facing normal is the shade tier');
  assert.equal(quantizeCanopySunTier(Number.NaN), 0);

  // Crevice AO seam from instance-local box coordinates (unit box -0.5..0.5).
  assert.equal(computeCanopySeam(0, 0.2, 0), 0);
  assert.equal(computeCanopySeam(0.5, 0.2, 0), 1);
  assert.equal(computeCanopySeam(0, -0.5, 0), 1);
  assert.ok(computeCanopySeam(0.42, 0.2, 0) > 0 && computeCanopySeam(0.42, 0.2, 0) < 1);

  // Contrast 0 is strict identity; positive contrast follows sun N·L and seams.
  const sun = [0, 1, 0];
  assert.equal(evaluateCanopyShade({ normal: [0, 1, 0], sunDirection: sun, localPosition: [0, 0, 0], contrast: 0 }), 1);
  assert.equal(evaluateCanopyShade({ normal: [0, -1, 0], sunDirection: sun, localPosition: [0.5, -0.5, 0], contrast: 0 }), 1);
  const lit = evaluateCanopyShade({ normal: [0, 1, 0], sunDirection: sun, localPosition: [0, 0, 0], contrast: 0.8 });
  const mid = evaluateCanopyShade({ normal: [1, 0, 0], sunDirection: sun, localPosition: [0, 0, 0], contrast: 0.8 });
  const shaded = evaluateCanopyShade({ normal: [0, -1, 0], sunDirection: sun, localPosition: [0, 0, 0], contrast: 0.8 });
  const seam = evaluateCanopyShade({ normal: [0, 1, 0], sunDirection: sun, localPosition: [0.5, 0.2, 0], contrast: 0.8 });
  assert.ok(lit > mid && mid > shaded, 'three sun tiers must be strictly ordered');
  assert.ok(seam < lit, 'crevice seam must darken a lit face');
  assert.ok(Math.abs(shaded - (1 - 0.8 * 0.14)) < 1e-9, `shaded tier gain ${shaded}`);
  assert.ok(Math.abs(seam - (1 + 0.8 * (0.14 - 0.12))) < 1e-9, `seam gain ${seam}`);

  canopy.dispose();
  material.dispose();
});

test('applyCanopyVoxelShade patches instanced foliage materials idempotently with a stable cache key', () => {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const handle = applyCanopyVoxelShade(material, { contrast: 0.6, sunDirection: [0.6, 0.7, 0.2] });
  const keyBefore = material.customProgramCacheKey();
  assert.match(keyBefore, /canopy-voxel-shade-v1/);
  const compileKey = () => {
    const shader = { ...THREE.ShaderLib.lambert, uniforms: {} };
    material.onBeforeCompile(shader);
    return shader;
  };
  const shader = compileKey();
  assert.equal(shader.uniforms.uCanopyShadeContrast.value, 0.6);
  assert.ok(Math.abs(shader.uniforms.uCanopySunDir.value.length() - 1) < 1e-9);
  assert.match(shader.vertexShader, /vCanopyVoxelNormal/);
  assert.match(shader.vertexShader, /vCanopyVoxelLocal = transformed;/);
  assert.match(shader.fragmentShader, /\* 3\.0\) - 1\.0;/);

  // Contrast changes stay uniform-driven: same program key, no re-wrap.
  const compileFn = material.onBeforeCompile;
  applyCanopyVoxelShade(material, { contrast: 0.2 });
  assert.equal(material.customProgramCacheKey(), keyBefore);
  assert.equal(material.onBeforeCompile, compileFn);
  assert.equal(shader.uniforms.uCanopyShadeContrast.value, 0.2);
  handle.setSunDirection(0.1, 0.9, 0.3);
  assert.ok(Math.abs(shader.uniforms.uCanopySunDir.value.length() - 1) < 1e-9);

  handle.restore();
  assert.equal(material.userData.canopyVoxelShadeHandle, undefined);
  material.dispose();
});
