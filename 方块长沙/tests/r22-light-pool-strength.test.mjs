import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createLightPoolDecals, LIGHT_POOL_CAPACITY} from '../src/light-pool-decals.mjs';

const makeLamp = (id, overrides = {}) => ({
  id,
  x: 0,
  y: 7,
  z: 0,
  surfaceY: 0,
  range: 14,
  color: 0xffd09c,
  intensity: 150,
  ...overrides,
});

const expectedPoolColor = (hex, intensity, factor) => {
  const white = new THREE.Color(0xffffff);
  return new THREE.Color(hex)
    .lerp(white, 0.24)
    .multiplyScalar(THREE.MathUtils.clamp(intensity / 180, 0.04, 1) * factor);
};

test('WP-R22-LIGHT-POOLS: intensity=150 warm lamp lifts luminance over legacy 0.22 without clipping >0.50', t => {
  const scene = new THREE.Scene();
  const parent = new THREE.Group();
  scene.add(parent);
  const pool = createLightPoolDecals(parent);
  t.after(pool.dispose);

  pool.setGlow(1);
  pool.update({x: 0, z: 0}, [
    makeLamp('warm:150', {x: 0, color: 0xffd09c, intensity: 150}),
    makeLamp('cool:150', {x: 4, color: 0xa8d5ff, intensity: 150}),
  ]);

  assert.equal(pool.mesh.count, 2);
  assert.equal(LIGHT_POOL_CAPACITY, 256);
  assert.equal(pool.mesh.material.blending, THREE.AdditiveBlending);
  assert.equal(pool.mesh.material.depthWrite, false);
  assert.equal(pool.mesh.material.polygonOffset, true);
  assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);

  const warmActual = new THREE.Color();
  const coolActual = new THREE.Color();
  pool.mesh.getColorAt(0, warmActual);
  pool.mesh.getColorAt(1, coolActual);

  const legacyWarm = expectedPoolColor(0xffd09c, 150, 0.22);
  const targetWarm = expectedPoolColor(0xffd09c, 150, 0.46);

  assert.ok(Math.abs(warmActual.r - targetWarm.r) < 1e-5);
  assert.ok(Math.abs(warmActual.g - targetWarm.g) < 1e-5);
  assert.ok(Math.abs(warmActual.b - targetWarm.b) < 1e-5);

  const actualMax = Math.max(warmActual.r, warmActual.g, warmActual.b);
  const legacyMax = Math.max(legacyWarm.r, legacyWarm.g, legacyWarm.b);
  assert.ok(actualMax > legacyMax * 2.0, `expected >2x lift over legacy (${actualMax} vs ${legacyMax})`);
  assert.ok(actualMax <= 0.50, `expected non-clipping luminance <= 0.50, got ${actualMax}`);

  // Warm vs cool hue separation remains intact
  assert.ok(warmActual.r > warmActual.b);
  assert.ok(coolActual.b > coolActual.r);
});

test('WP-R22-LIGHT-POOLS: fragment shader uses pow(max(fade, 0.0), 1.35) radial falloff', t => {
  const parent = new THREE.Group();
  const pool = createLightPoolDecals(parent);
  t.after(pool.dispose);

  const frag = pool.mesh.material.fragmentShader;
  assert.match(frag, /pow\(max\(fade,\s*0\.0\),\s*1\.35\)/);
  assert.doesNotMatch(frag, /lampGlow\s*\*\s*fade\s*\*\s*fade/);
});

test('WP-R22-LIGHT-POOLS: boundary intensities (0, negative, tiny, extreme) clamp safely with zero PointLights', t => {
  const scene = new THREE.Scene();
  const parent = new THREE.Group();
  scene.add(parent);
  const pool = createLightPoolDecals(parent);
  t.after(pool.dispose);

  pool.setGlow(1);
  // Zero and negative intensities are ignored
  pool.update({x: 0, z: 0}, [
    makeLamp('zero', {x: 0, intensity: 0}),
    makeLamp('neg', {x: 1, intensity: -50}),
    makeLamp('nan', {x: 2, intensity: Number.NaN}),
  ]);
  assert.equal(pool.mesh.count, 0);
  assert.equal(pool.mesh.visible, false);

  // Tiny positive intensity clamps to lower bound 0.04 * 0.46; extreme clamps to upper bound 1.0 * 0.46
  pool.update({x: 0, z: 0}, [
    makeLamp('tiny', {x: 0, color: 0xffffff, intensity: 1}),
    makeLamp('cap', {x: 2, color: 0xffffff, intensity: 180}),
    makeLamp('huge', {x: 4, color: 0xffffff, intensity: 99999}),
  ]);
  assert.equal(pool.mesh.count, 3);
  assert.equal(pool.mesh.visible, true);

  const tinyColor = new THREE.Color();
  const capColor = new THREE.Color();
  const hugeColor = new THREE.Color();
  pool.mesh.getColorAt(0, tinyColor);
  pool.mesh.getColorAt(1, capColor);
  pool.mesh.getColorAt(2, hugeColor);

  assert.ok(Math.abs(tinyColor.r - 0.04 * 0.46) < 1e-5);
  assert.ok(Math.abs(capColor.r - 0.46) < 1e-5);
  assert.ok(Math.abs(hugeColor.r - 0.46) < 1e-5);
  assert.ok(hugeColor.r <= 0.50 && hugeColor.g <= 0.50 && hugeColor.b <= 0.50);
  assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);
});
