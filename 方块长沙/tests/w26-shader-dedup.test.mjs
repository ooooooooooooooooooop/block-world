import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { useInstancedSurfaceUV } from '../src/pixel-surfaces.mjs';
import { createRoadWetness } from '../src/city-surfaces.mjs';
import { createMaterialGrain } from '../src/material-grain.mjs';

function makeMockShader() {
  return {
    uniforms: {},
    vertexShader: '#include <common>\n#include <uv_vertex>\n#include <project_vertex>',
    fragmentShader: [
      '#include <common>',
      '#include <map_fragment>',
      '#include <lights_lambert_pars_fragment>',
      '#include <lights_lambert_fragment>',
      '#include <envmap_fragment>',
      '#include <opaque_fragment>',
    ].join('\n'),
  };
}

test('useInstancedSurfaceUV merges cacheKey across repeatMetres via per-material uniform', () => {
  const matA = new THREE.MeshLambertMaterial();
  const matB = new THREE.MeshLambertMaterial();
  useInstancedSurfaceUV(matA, 2.0);
  useInstancedSurfaceUV(matB, 6.5);

  assert.equal(matA.customProgramCacheKey(), 'city-part-uv');
  assert.equal(matB.customProgramCacheKey(), 'city-part-uv');
  assert.equal(matA.customProgramCacheKey(), matB.customProgramCacheKey());

  const shaderA = makeMockShader();
  const shaderB = makeMockShader();
  matA.onBeforeCompile(shaderA, {});
  matB.onBeforeCompile(shaderB, {});

  assert.equal(shaderA.vertexShader, shaderB.vertexShader);
  assert.match(shaderA.vertexShader, /uniform float uCityPartRepeat;/);
  assert.doesNotMatch(shaderA.vertexShader, /2\.000000|6\.500000/);
  assert.equal(shaderA.uniforms.uCityPartRepeat.value, 2.0);
  assert.equal(shaderB.uniforms.uCityPartRepeat.value, 6.5);
  assert.notEqual(shaderA.uniforms.uCityPartRepeat, shaderB.uniforms.uCityPartRepeat);

  const cleanA = new THREE.MeshLambertMaterial({ map: { userData: { pixelSurface: 'grass' } } });
  const cleanB = new THREE.MeshLambertMaterial({ map: { userData: { pixelSurface: 'earth' } } });
  useInstancedSurfaceUV(cleanA, 4.0);
  useInstancedSurfaceUV(cleanB, 12.0);
  assert.equal(cleanA.customProgramCacheKey(), 'city-part-uv-ground');
  assert.equal(cleanB.customProgramCacheKey(), 'city-part-uv-ground');
});

test('ground wetness controller merges grass/earth/plain cacheKeys via per-material uniforms', () => {
  const wetness = createRoadWetness();
  const grass = new THREE.MeshLambertMaterial({ map: { userData: { pixelSurface: 'grass' } } });
  const earth = new THREE.MeshLambertMaterial({ map: { userData: { pixelSurface: 'earth' } } });
  const plain = new THREE.MeshLambertMaterial({ map: { userData: { pixelSurface: 'concrete' } } });
  const cover = new THREE.MeshLambertMaterial({ map: { userData: { pixelSurface: 'grass' } } });
  cover.userData.groundCover = true;

  wetness.apply(grass, { texture: 'ground' });
  wetness.apply(earth, { texture: 'ground' });
  wetness.apply(plain, { texture: 'ground' });
  wetness.apply(cover, { texture: 'ground' });

  assert.equal(grass.customProgramCacheKey(), earth.customProgramCacheKey());
  assert.equal(grass.customProgramCacheKey(), plain.customProgramCacheKey());
  assert.notEqual(cover.customProgramCacheKey(), grass.customProgramCacheKey());

  const sGrass = makeMockShader();
  const sEarth = makeMockShader();
  const sPlain = makeMockShader();
  grass.onBeforeCompile(sGrass, {});
  earth.onBeforeCompile(sEarth, {});
  plain.onBeforeCompile(sPlain, {});

  assert.equal(sGrass.fragmentShader, sEarth.fragmentShader);
  assert.equal(sGrass.fragmentShader, sPlain.fragmentShader);
  assert.match(sGrass.fragmentShader, /uniform float uGroundGrass, uGroundEarth;/);

  assert.equal(sGrass.uniforms.uGroundGrass.value, 1);
  assert.equal(sGrass.uniforms.uGroundEarth.value, 0);
  assert.equal(sEarth.uniforms.uGroundGrass.value, 0);
  assert.equal(sEarth.uniforms.uGroundEarth.value, 1);
  assert.equal(sPlain.uniforms.uGroundGrass.value, 0);
  assert.equal(sPlain.uniforms.uGroundEarth.value, 0);
});

test('material grain shares cacheKey across kinds with isolated uMaterialGrainParams uniforms', () => {
  const grain = createMaterialGrain();
  const m1 = new THREE.MeshStandardMaterial();
  const m2 = new THREE.MeshStandardMaterial();
  grain.apply(m1, 'stone');
  grain.apply(m2, 'asphalt');

  assert.equal(m1.customProgramCacheKey(), m2.customProgramCacheKey());

  const s1 = makeMockShader();
  const s2 = makeMockShader();
  m1.onBeforeCompile(s1, {});
  m2.onBeforeCompile(s2, {});

  assert.equal(s1.fragmentShader, s2.fragmentShader);
  assert.notEqual(s1.uniforms.uMaterialGrainParams, s2.uniforms.uMaterialGrainParams);
});
