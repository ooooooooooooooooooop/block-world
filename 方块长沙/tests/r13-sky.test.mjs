import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createAmbientLife } from '../src/ambient-life.mjs';
import { CASCADE_SPLITS, computeCascadeShadowBias, createCascadedShadows } from '../src/cascaded-shadows.mjs';
import { createShadowBasis, setCelestialDirection } from '../src/city-lighting.mjs';
import { createShadowPass } from '../src/shadow-pass.mjs';

test('R13 WP-E: ambient-life culls particles within 4m, caps angular projection, and avoids dark/black shading', () => {
  const scene = new THREE.Scene();
  const life = createAmbientLife(scene, () => ({ y: 20, green: true, open: true }));
  const mesh = scene.getObjectByName('ambient-life-particles');
  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const rot = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const color = new THREE.Color();

  try {
    assert.ok(mesh.isInstancedMesh);
    assert.equal(mesh.material.vertexColors, true);
    assert.equal(mesh.material.toneMapped, true);
    assert.equal(mesh.castShadow, false);
    assert.equal(mesh.receiveShadow, false);
    assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);

    // Underside vertex shade stays warm/bright (>= 0.70) so particles never silhouette near-black against sky
    const vColors = mesh.geometry.attributes.color;
    let minShade = Infinity;
    for (let i = 0; i < vColors.count; i++) {
      minShade = Math.min(minShade, vColors.getX(i), vColors.getY(i), vColors.getZ(i));
    }
    assert.ok(minShade >= 0.70, `vertex shade floor must be >= 0.70, got ${minShade}`);

    // Sweep camera positions & timestamps: no leaf/mote within 4.0m, angular ratio <= 0.011, luminance well above black
    const cam = { x: 100, y: 22, z: 100 };
    let leafCount = 0;
    let birdCount = 0;
    for (const seconds of [0, 1.25, 2.5, 4.0, 6.5]) {
      life.sync({ ...cam, seconds, quality: 'high', time: 'day', weather: 'clear' });
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        matrix.decompose(pos, rot, scale);
        mesh.getColorAt(i, color);
        const luma = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
        assert.ok(luma > 0.25, `particle luminance too dark (near-black risk): ${luma.toFixed(3)}`);

        const camDist = Math.hypot(pos.x - cam.x, pos.y - cam.y, pos.z - cam.z);
        const maxDim = Math.max(scale.x, scale.y, scale.z);
        if (pos.y < 30) {
          leafCount++;
          assert.ok(camDist >= 4.0 - 1e-4, `leaf/mote within 4m near-camera cull zone: ${camDist.toFixed(3)}m`);
          assert.ok(maxDim / camDist <= 0.011 + 1e-5, `leaf/mote angular size exceeded 0.011 cap: ${(maxDim / camDist).toFixed(5)}`);
        } else {
          birdCount++;
          assert.ok(camDist >= 51 - 1.5, `bird within near-camera cull zone: ${camDist.toFixed(2)}m`);
          assert.ok(maxDim / camDist <= 0.020 + 1e-4, `bird part angular size exceeded cap: ${(maxDim / camDist).toFixed(5)}`);
        }
      }
    }
    assert.ok(leafCount > 0, 'mid-range leaves/motes must remain visible');
    assert.ok(birdCount > 0, 'distant sky birds must remain visible');

    // Night, rain, interior, reducedMotion, and invalid coordinates clear all particles cleanly
    for (const hidden of [
      { time: 'night' },
      { weather: 'rain' },
      { interior: true },
      { reducedMotion: true },
      { x: NaN },
    ]) {
      life.sync({ ...cam, seconds: 1, quality: 'high', ...hidden });
      assert.equal(mesh.count, 0);
      assert.equal(mesh.visible, false);
    }
  } finally {
    life.dispose();
  }
});

test('R13 WP-E: CSM bias and normalBias scale with cascade texel size and grazing angle without peter-panning', () => {
  // Texel scaling: coarser 1024 map gets larger normalBias and stronger negative bias than 2048 map
  const near2048 = computeCascadeShadowBias(80, 2048, 0.55, true, 0);
  const near1024 = computeCascadeShadowBias(80, 1024, 0.55, true, 0);
  assert.ok(near1024.normalBias > near2048.normalBias, 'coarser texel must raise normalBias');
  assert.ok(near1024.bias < near2048.bias, 'coarser texel must strengthen negative depth bias');

  // Grazing progression at same texel size: sunset > afternoon > noon
  const noon = computeCascadeShadowBias(80, 2048, Math.sin(60 * Math.PI / 180), true, 0);
  const afternoon = computeCascadeShadowBias(80, 2048, Math.sin(33 * Math.PI / 180), true, 0);
  const sunset = computeCascadeShadowBias(80, 2048, Math.sin(15 * Math.PI / 180), true, 0);
  assert.ok(sunset.normalBias > afternoon.normalBias && afternoon.normalBias > noon.normalBias);
  assert.ok(sunset.bias < afternoon.bias && afternoon.bias < noon.bias);
  // Noon bias stays bounded to avoid peter-panning at feet/wheels
  assert.ok(noon.normalBias >= 0.135 && noon.normalBias <= 0.16);
  assert.ok(noon.bias <= -0.00045 && noon.bias >= -0.00075);

  // Per-cascade progression: level 2 > level 1 > level 0
  const mid = computeCascadeShadowBias(240, 2048, 0.55, false, 1);
  const far = computeCascadeShadowBias(960, 2048, 0.55, false, 2);
  assert.ok(mid.normalBias > near2048.normalBias && far.normalBias > mid.normalBias);
  assert.ok(mid.bias < near2048.bias && far.bias < mid.bias);

  // Fault inputs never return NaN or positive bias
  for (const args of [
    [NaN, NaN, NaN, true, NaN],
    [-50, 0, -2, false, -1],
    [Infinity, Infinity, Infinity, false, 99],
  ]) {
    const res = computeCascadeShadowBias(...args);
    assert.ok(Number.isFinite(res.normalBias) && res.normalBias > 0);
    assert.ok(Number.isFinite(res.bias) && res.bias < 0);
  }
});

test('R13 WP-E: cascade shader applies grazing slope-scale bias and shadow-pass preserves render contract', () => {
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  scene.add(sun, sun.target);
  const cascades = createCascadedShadows(scene, sun);

  try {
    cascades.setQuality('high');
    cascades.setMode('full');
    const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 4000);
    camera.position.set(0, 4, 0);
    // Afternoon sun (~33 deg elevation, matching helium d04_spawn/d04_sprint)
    const basis = createShadowBasis(setCelestialDirection(130, 33));
    cascades.stageNear(camera, basis, 0, 0);
    cascades.syncFar(1);

    assert.equal(sun.castShadow, true);
    assert.deepEqual(CASCADE_SPLITS.high, [0.5, 28, 160, 900]);
    assert.ok(sun.shadow.normalBias >= 0.15 && sun.shadow.normalBias <= 0.22);
    assert.ok(sun.shadow.bias <= -0.00060 && sun.shadow.bias >= -0.0011);
    assert.ok(cascades.farLights[0].shadow.normalBias > sun.shadow.normalBias);
    assert.ok(cascades.farLights[1].shadow.normalBias > cascades.farLights[0].shadow.normalBias);
    assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);

    // Fragment shader injects receiver slope-scale bias (grazing surfaces get extra bias, facing surfaces keep 1.0x)
    assert.match(THREE.ShaderChunk.lights_fragment_begin, /float cityNdotL = clamp\(dot\(geometryNormal, directLight\.direction\), 0\.0, 1\.0\);/);
    assert.match(THREE.ShaderChunk.lights_fragment_begin, /cityCascade\.shadowBias \* citySlopeScale/);

    // shadow-pass render signature and bias preservation remain intact
    const pass = createShadowPass();
    const renderer = { autoClear: true, clear() {} };
    const state = { sunMatrixKey: 'm1', viewportKey: '2048x2048', staticPageVersion: '1', layerMask: '1:1', contextVersion: 0 };
    const order = [];
    const biasBefore = sun.shadow.bias;
    const normalBiasBefore = sun.shadow.normalBias;
    pass.render(renderer, state, {
      drawStaticDepth: () => order.push('static'),
      drawDynamicNear: () => order.push('dynamic'),
      drawNativePCF: () => order.push('native'),
    });
    assert.deepEqual(order, ['static', 'dynamic']);
    assert.equal(sun.shadow.bias, biasBefore);
    assert.equal(sun.shadow.normalBias, normalBiasBefore);
  } finally {
    cascades.release();
  }
});
