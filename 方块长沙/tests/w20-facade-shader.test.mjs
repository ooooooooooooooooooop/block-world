import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { getFacadeSwatchLut, useFacadeAtlas } from '../src/building-facade.mjs';
import { FACADE_SWATCHES } from '../src/building-facade-look.mjs';
import { createBuildingMaterialPalette } from '../src/building-materials.mjs';

test('WP20-01: swatchLut DataTexture has exact dimensions, filtering, worldShared, and bit-exact RGB values', () => {
  const lut = getFacadeSwatchLut();
  const lut2 = getFacadeSwatchLut();
  assert.equal(lut, lut2, 'swatchLut should be a lazy module-level singleton');
  assert.ok(lut instanceof THREE.DataTexture);
  assert.equal(lut.image.width, FACADE_SWATCHES.length);
  assert.equal(lut.image.height, 3);
  assert.equal(lut.format, THREE.RGBAFormat);
  assert.equal(lut.type, THREE.FloatType);
  assert.equal(lut.minFilter, THREE.NearestFilter);
  assert.equal(lut.magFilter, THREE.NearestFilter);
  assert.equal(lut.generateMipmaps, false);
  assert.equal(lut.colorSpace, THREE.NoColorSpace);
  assert.equal(lut.userData.worldShared, true);

  const data = lut.image.data;
  const channels = ['wall', 'glass', 'frame'];
  for (let y = 0; y < 3; y++) {
    const channel = channels[y];
    for (let x = 0; x < FACADE_SWATCHES.length; x++) {
      const [r, g, b] = FACADE_SWATCHES[x][channel];
      const offset = (y * FACADE_SWATCHES.length + x) * 4;
      assert.ok(Math.abs(data[offset] - r) < 1e-6, `${channel}[${x}].r mismatch`);
      assert.ok(Math.abs(data[offset + 1] - g) < 1e-6, `${channel}[${x}].g mismatch`);
      assert.ok(Math.abs(data[offset + 2] - b) < 1e-6, `${channel}[${x}].b mismatch`);
      assert.equal(data[offset + 3], 1.0, `${channel}[${x}].a should be 1.0`);
    }
  }
});

test('WP20-01: enhanced facade fragmentShader uses citySwatchLut texelFetch instead of expanded swatch if-chains', () => {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const palette = createBuildingMaterialPalette();
  useFacadeAtlas(mat, { layers: null, palette, rows: 3, enhancedFacades: true });
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  mat.onBeforeCompile(shader);

  assert.equal(shader.uniforms.citySwatchLut?.value, getFacadeSwatchLut());
  assert.match(shader.fragmentShader, /uniform sampler2D citySwatchLut;/);
  assert.match(shader.fragmentShader, /vec3 citySwatch_wall\(uint swatch\) \{ return texelFetch\(citySwatchLut,/);
  assert.match(shader.fragmentShader, /vec3 citySwatch_glass\(uint swatch\) \{ return texelFetch\(citySwatchLut,/);
  assert.match(shader.fragmentShader, /vec3 citySwatch_frame\(uint swatch\) \{ return texelFetch\(citySwatchLut,/);
  assert.doesNotMatch(shader.fragmentShader, /if \(swatch == \d+u\) return vec3/);
  assert.match(mat.customProgramCacheKey(), /-lut-1-/);
});
