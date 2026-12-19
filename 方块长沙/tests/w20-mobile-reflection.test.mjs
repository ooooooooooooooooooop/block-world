import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createPlanarReflection,
  reflectionTier,
  resolvePlanarReflectionActive,
} from '../src/planar-reflection.mjs';
import {createCityWater} from '../src/city-water.mjs';

function makeCamera() {
  const camera = new THREE.PerspectiveCamera(65, 390 / 844, 0.1, 1000);
  camera.position.set(0, 6, 8);
  camera.lookAt(0, 0, -12);
  camera.updateMatrixWorld();
  return camera;
}

test('reflectionTier preserves original semantics and resolvePlanarReflectionActive gates mobileWelcome', () => {
  assert.equal(reflectionTier('high'), true);
  assert.equal(reflectionTier('ultra'), true);
  assert.equal(reflectionTier('low'), false);

  assert.equal(resolvePlanarReflectionActive('low'), false);
  assert.equal(resolvePlanarReflectionActive('low', {mobileWelcome: false}), false);
  assert.equal(resolvePlanarReflectionActive('low', {mobileWelcome: true}), true);
  assert.equal(resolvePlanarReflectionActive('high', {mobileWelcome: false}), true);
  assert.equal(resolvePlanarReflectionActive('ultra', {mobileWelcome: false}), true);
});

test('mobileWelcome renders low-quality reflection at 0.35 scale with half-rate reuse and keeps desktop scales unchanged', t => {
  const cityWater = createCityWater({material: new THREE.MeshLambertMaterial(), quality: 'low'});
  const planar = createPlanarReflection({uniforms: cityWater.uniforms});
  t.after(() => {
    planar.release();
    cityWater.dispose();
  });

  const scene = new THREE.Scene();
  const camera = makeCamera();
  const building = new THREE.Mesh();
  building.userData.building = true;
  scene.add(building);

  const draws = [];
  let target = {id: 'main'};
  const renderer = {
    autoClear: false,
    shadowMap: {autoUpdate: true, needsUpdate: true},
    getRenderTarget: () => target,
    setRenderTarget: value => {
      target = value;
    },
    render() {
      draws.push([target.width, target.height]);
    },
  };

  const resolution = new THREE.Vector2(390, 844);
  const frame = (coverage, quality, mobileWelcome = false) => {
    planar.prepare({coverage, quality, mobileWelcome, waterY: 0, originX: 0, originZ: 0});
    planar.pass({renderer, scene, camera, resolution});
  };

  // Without mobileWelcome, low stays disabled.
  frame(0.2, 'low', false);
  frame(0.2, 'low', false);
  assert.equal(draws.length, 0);

  // Toggling mobileWelcome on releases prior state, warms previousCoverage, then renders at 0.35x with half-rate skip.
  frame(0.2, 'low', true);
  assert.equal(draws.length, 0);
  frame(0.2, 'low', true);
  frame(0.2, 'low', true);
  frame(0.2, 'low', true);
  assert.deepEqual(draws, [[137, 295], [137, 295]]);

  // Toggling mobileWelcome off disables reflection and releases target.
  frame(0.2, 'low', false);
  assert.equal(cityWater.uniforms.uPlanarEnabled.value, 0);
  assert.equal(draws.length, 2);

  // Desktop high (0.5x) and ultra (0.75x) remain unchanged.
  frame(0.2, 'high', false);
  frame(0.2, 'high', false);
  assert.deepEqual(draws.slice(2), [[195, 422]]);

  frame(0.2, 'ultra', false);
  frame(0.2, 'ultra', false);
  assert.deepEqual(draws.slice(3), [[293, 633]]);
});
