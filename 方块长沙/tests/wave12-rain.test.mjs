import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCityWeather } from '../src/city-weather.mjs';
import { MAX_RAIN_RINGS, MAX_RAIN_SPLASHES } from '../src/rain-impact-fx.mjs';

function makePlane(name, { width = 80, depth = 80, x = 0, y = 0, z = 0, water = false } = {}) {
  const geometry = new THREE.PlaneGeometry(width, depth);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({ color: water ? 0x336688 : 0x666666 });
  if (water) {
    material.customProgramCacheKey = () => 'city-water-v6-w2-b0-p0-s0';
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.updateMatrixWorld(true);
  return mesh;
}

function disposePlane(mesh) {
  mesh.geometry.dispose();
  mesh.material.dispose();
}

test('wave12 rain impact fx separates ground splashes and water rings across land-water boundary', (t) => {
  const scene = new THREE.Scene();
  const ground = makePlane('wuyi-ground', { width: 40, depth: 80, x: -20, y: 0, z: 0, water: false });
  const water = makePlane('xiangjiang-water', { width: 40, depth: 80, x: 20, y: -0.5, z: 0, water: true });
  scene.add(ground, water);

  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.7, 0);
  const weather = createCityWeather(scene, { quality: 'high' });
  t.after(() => {
    weather.dispose();
    disposePlane(ground);
    disposePlane(water);
  });

  weather.setWeather('rain');
  // Run several frames so bounded per-frame probes populate both ground splashes and water rings.
  for (let i = 0; i < 6; i++) {
    weather.advance(0.05);
    weather.syncFrame(camera, 0, 0, 'outdoor');
  }

  const ev = weather.evidence();
  assert.ok(ev.impact.activeSplashes > 0, 'expected ground splashes on land side');
  assert.ok(ev.impact.activeRings > 0, 'expected water rings on water side');
  assert.ok(ev.impact.activeSplashes <= MAX_RAIN_SPLASHES);
  assert.ok(ev.impact.activeRings <= MAX_RAIN_RINGS);
  assert.equal(ev.impact.drawCalls, 2);
  assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);

  const rainMesh = scene.getObjectByName('city-rain');
  const splashMesh = rainMesh.getObjectByName('rain-impact-splashes');
  const ringMesh = rainMesh.getObjectByName('rain-impact-rings');
  assert.ok(splashMesh.isInstancedMesh && ringMesh.isInstancedMesh);

  const mat = new THREE.Matrix4();
  for (let i = 0; i < splashMesh.count; i++) {
    splashMesh.getMatrixAt(i, mat);
    const worldX = mat.elements[12] + camera.position.x;
    assert.ok(worldX <= 0.05, `splash ${i} must stay on land side, got x=${worldX}`);
  }
  for (let i = 0; i < ringMesh.count; i++) {
    ringMesh.getMatrixAt(i, mat);
    const worldX = mat.elements[12] + camera.position.x;
    assert.ok(worldX >= -0.05, `ring ${i} must stay on water side, got x=${worldX}`);
  }
});

test('wave12 rain impact fx blocks indoor rain, clears on clear/mist, and reuses pooled meshes', (t) => {
  const scene = new THREE.Scene();
  const ground = makePlane('plaza-ground', { width: 80, depth: 80, y: 0 });
  scene.add(ground);

  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.7, 0);
  const weather = createCityWeather(scene, { quality: 'medium' });
  t.after(() => {
    weather.dispose();
    disposePlane(ground);
  });

  weather.setWeather('rain');
  for (let i = 0; i < 4; i++) {
    weather.advance(0.05);
    weather.syncFrame(camera, 0, 0, 'outdoor');
  }
  const rainMesh = scene.getObjectByName('city-rain');
  const splashMesh = rainMesh.getObjectByName('rain-impact-splashes');
  const ringMesh = rainMesh.getObjectByName('rain-impact-rings');
  const splashGeo = splashMesh.geometry;
  const splashMat = splashMesh.material;
  const ringGeo = ringMesh.geometry;
  const ringMat = ringMesh.material;
  assert.ok(weather.evidence().impact.activeSplashes > 0);

  // Indoor shelter must immediately suppress all impact visuals and draw calls.
  weather.syncFrame(camera, 0, 0, 'interior');
  assert.equal(weather.evidence().impact.activeSplashes, 0);
  assert.equal(weather.evidence().impact.activeRings, 0);
  assert.equal(weather.evidence().impact.drawCalls, 0);
  assert.equal(weather.evidence().drawCalls, 0);
  assert.equal(splashMesh.visible, false);
  assert.equal(ringMesh.visible, false);

  // Returning outdoor resumes impacts.
  weather.syncFrame(camera, 0, 0, 'outdoor');
  assert.ok(weather.evidence().impact.activeSplashes > 0);

  // Switching to clear or mist leaves zero residue.
  weather.setWeather('clear');
  assert.equal(weather.evidence().impact.activeSplashes, 0);
  assert.equal(weather.evidence().impact.activeRings, 0);
  assert.equal(weather.evidence().drawCalls, 0);

  weather.setWeather('mist');
  weather.syncFrame(camera, 0, 0, 'outdoor');
  assert.equal(weather.evidence().impact.activeSplashes, 0);
  assert.equal(weather.evidence().drawCalls, 0);

  // Switching back to rain reuses the exact same instanced meshes, geometries, and materials.
  weather.setWeather('rain');
  weather.syncFrame(camera, 0, 0, 'outdoor');
  assert.equal(rainMesh.getObjectByName('rain-impact-splashes'), splashMesh);
  assert.equal(rainMesh.getObjectByName('rain-impact-rings'), ringMesh);
  assert.equal(splashMesh.geometry, splashGeo);
  assert.equal(splashMesh.material, splashMat);
  assert.equal(ringMesh.geometry, ringGeo);
  assert.equal(ringMesh.material, ringMat);
});

test('wave12 rain impact fx follows camera movement, survives 2048m rebase, and disables on low quality', (t) => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(10, 1.7, 10);

  const weather = createCityWeather(scene, {
    quality: 'high',
    sampleSurface: (worldX) => ({ kind: worldX >= 1000 ? 'water' : 'ground', y: 0 }),
  });
  t.after(() => weather.dispose());

  weather.setWeather('rain');
  for (let i = 0; i < 4; i++) {
    weather.advance(0.04);
    weather.syncFrame(camera, 0, 0, 'outdoor');
  }
  assert.ok(weather.evidence().impact.activeSplashes > 0);
  assert.equal(weather.evidence().impact.activeRings, 0);

  // Move camera into water region: out-of-range ground splashes retire, water rings spawn.
  camera.position.set(1050, 1.7, 10);
  for (let i = 0; i < 4; i++) {
    weather.advance(0.04);
    weather.syncFrame(camera, 0, 0, 'outdoor');
  }
  assert.equal(weather.evidence().impact.activeSplashes, 0);
  assert.ok(weather.evidence().impact.activeRings > 0);

  // 2048m origin rebase preserves active rings without clearing.
  const ringsBeforeRebase = weather.evidence().impact.activeRings;
  camera.position.x -= 2048;
  weather.syncFrame(camera, 2048, 0, 'outdoor');
  assert.ok(weather.evidence().impact.activeRings >= ringsBeforeRebase);

  // Low quality disables impact FX cleanly; medium re-enables it.
  weather.setQuality('low');
  assert.equal(weather.evidence().impact.enabled, false);
  assert.equal(weather.evidence().impact.activeRings, 0);
  assert.equal(weather.evidence().impact.drawCalls, 0);

  weather.setQuality('medium');
  weather.syncFrame(camera, 2048, 0, 'outdoor');
  assert.equal(weather.evidence().impact.enabled, true);
  assert.ok(weather.evidence().impact.activeRings > 0);
});

test('wave12 rain impact fx disposes all geometries and materials cleanly', () => {
  const scene = new THREE.Scene();
  const ground = makePlane('ground', { width: 40, depth: 40, y: 0 });
  scene.add(ground);

  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.7, 0);
  const weather = createCityWeather(scene, { quality: 'high' });
  weather.setWeather('rain');
  weather.syncFrame(camera, 0, 0, 'outdoor');

  const rainMesh = scene.getObjectByName('city-rain');
  const splashMesh = rainMesh.getObjectByName('rain-impact-splashes');
  const ringMesh = rainMesh.getObjectByName('rain-impact-rings');

  let disposedCount = 0;
  splashMesh.geometry.addEventListener('dispose', () => disposedCount++);
  splashMesh.material.addEventListener('dispose', () => disposedCount++);
  ringMesh.geometry.addEventListener('dispose', () => disposedCount++);
  ringMesh.material.addEventListener('dispose', () => disposedCount++);

  let meshDisposeCalls = 0;
  const origSplashDispose = splashMesh.dispose.bind(splashMesh);
  splashMesh.dispose = () => {
    meshDisposeCalls++;
    return origSplashDispose();
  };
  const origRingDispose = ringMesh.dispose.bind(ringMesh);
  ringMesh.dispose = () => {
    meshDisposeCalls++;
    return origRingDispose();
  };

  weather.dispose();
  assert.equal(disposedCount, 4);
  assert.equal(meshDisposeCalls, 2);

  weather.dispose(); // idempotent
  assert.equal(disposedCount, 4);
  assert.equal(meshDisposeCalls, 2);
  assert.equal(weather.evidence().impact.disposed, true);
  assert.equal(scene.getObjectByName('city-rain'), undefined);

  disposePlane(ground);
});
