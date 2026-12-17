import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createCanopyFoliage, setCanopyAttributes } from '../src/canopy-foliage.mjs';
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
  assert.equal(material.customProgramCacheKey(), 'existing-city-crown-v2');
  canopy.sync({ time: 'night', weather: 'rain' });
  assert.equal(material.customProgramCacheKey(), 'existing-city-crown-v2');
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
