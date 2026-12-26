import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  configureSharpFacadeTexture,
  useFacadeAtlas,
  createBuildingKit,
  createFacadeHalos,
} from '../src/building-facade.mjs';
import { createPixelPalette } from '../src/pixel-surfaces.mjs';
import { createBuildingMaterialPalette } from '../src/building-materials.mjs';
import { createCityMaterial } from '../src/city-materials.mjs';

test('configureSharpFacadeTexture enables trilinear mipmaps and clamps anisotropy for normal textures', () => {
  const tex = new THREE.DataTexture(new Uint8Array(16), 2, 2, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 1;
  const beforeVersion = tex.version;

  const returned = configureSharpFacadeTexture(tex);
  assert.equal(returned, tex);
  assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(tex.magFilter, THREE.LinearFilter);
  assert.equal(tex.generateMipmaps, true);
  assert.equal(tex.anisotropy, 8);
  assert.ok(tex.version > beforeVersion);
  tex.dispose();
});

test('configureSharpFacadeTexture preserves NearestFilter magnification in pixelArt mode while upgrading minFilter and anisotropy', () => {
  const tex = new THREE.DataTexture(new Uint8Array(16), 2, 2, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 1;

  configureSharpFacadeTexture(tex, { maxAnisotropy: 6, pixelArt: true });
  assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(tex.magFilter, THREE.NearestFilter);
  assert.equal(tex.generateMipmaps, true);
  assert.equal(tex.anisotropy, 6);
  tex.dispose();
});

test('configureSharpFacadeTexture enforces generateMipmaps and needsUpdate on CanvasTexture and plain texture-like objects', () => {
  const canvasTex = new THREE.CanvasTexture({ width: 64, height: 64 });
  canvasTex.generateMipmaps = false;
  canvasTex.minFilter = THREE.LinearFilter;
  canvasTex.anisotropy = 1;
  const beforeVersion = canvasTex.version;

  configureSharpFacadeTexture(canvasTex, { maxAnisotropy: 16 });
  assert.equal(canvasTex.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(canvasTex.magFilter, THREE.LinearFilter);
  assert.equal(canvasTex.generateMipmaps, true);
  assert.equal(canvasTex.anisotropy, 8);
  assert.ok(canvasTex.version > beforeVersion);
  canvasTex.dispose();

  const mockTex = {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
    anisotropy: 1,
    needsUpdate: false,
  };
  configureSharpFacadeTexture(mockTex);
  assert.equal(mockTex.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(mockTex.magFilter, THREE.LinearFilter);
  assert.equal(mockTex.generateMipmaps, true);
  assert.equal(mockTex.anisotropy, 8);
  assert.equal(mockTex.needsUpdate, true);
});

test('configureSharpFacadeTexture clamps anisotropy to [4, 8] and falls back safely on invalid inputs', () => {
  const cases = [
    [-4, 4],
    [0, 4],
    [1, 4],
    [3.5, 4],
    [4, 4],
    [6, 6],
    [8, 8],
    [16, 8],
    [NaN, 8],
    [Infinity, 8],
    [-Infinity, 8],
    [undefined, 8],
  ];
  for (const [input, expected] of cases) {
    const tex = { anisotropy: 1 };
    configureSharpFacadeTexture(tex, { maxAnisotropy: input });
    assert.equal(tex.anisotropy, expected, `maxAnisotropy=${String(input)} -> ${expected}`);
  }

  for (const invalid of [null, undefined, 0, 'texture', false]) {
    assert.equal(configureSharpFacadeTexture(invalid), invalid);
  }
});

test('useFacadeAtlas and createBuildingKit apply sharp mipmap and anisotropy settings to facade atlas, role layers and emissive map', (t) => {
  const surfaces = createPixelPalette();
  const palette = createBuildingMaterialPalette();
  const emissiveMap = new THREE.DataTexture(new Uint8Array(68 * 68 * 4), 68, 68, THREE.RGBAFormat);
  emissiveMap.minFilter = THREE.NearestMipmapLinearFilter;
  emissiveMap.magFilter = THREE.NearestFilter;
  emissiveMap.anisotropy = 1;

  t.after(() => {
    emissiveMap.dispose();
    palette.dispose();
    surfaces.dispose();
  });

  const atlas = surfaces.texture('buildingAtlas');
  const roles = surfaces.texture('buildingRoles');
  const material = useFacadeAtlas(
    createCityMaterial(0xffffff, { map: atlas, vertexColors: true }),
    { layers: roles, palette, emissiveMap, maxAnisotropy: 16 },
  );
  t.after(() => material.dispose());

  assert.equal(atlas.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(atlas.magFilter, THREE.LinearFilter);
  assert.equal(atlas.generateMipmaps, true);
  assert.equal(atlas.anisotropy, 8);

  for (const tex of [roles, emissiveMap]) {
    assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter);
    assert.equal(tex.magFilter, THREE.NearestFilter);
    assert.equal(tex.generateMipmaps, true);
    assert.equal(tex.anisotropy, 8);
  }

  const kit = createBuildingKit({ surfaces, facadeEmissive: emissiveMap, maxAnisotropy: 5 });
  t.after(() => kit.dispose());
  assert.equal(kit.material.map.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(kit.material.map.magFilter, THREE.LinearFilter);
  assert.equal(kit.material.map.anisotropy, 5);
  assert.equal(roles.anisotropy, 5);
  assert.equal(emissiveMap.anisotropy, 5);
});

test('createFacadeHalos upgrades source window map and emissiveMap to sharp trilinear filtering', (t) => {
  const halos = createFacadeHalos();
  const map = new THREE.DataTexture(new Uint8Array(16), 2, 2, THREE.RGBAFormat);
  const emissiveMap = new THREE.DataTexture(new Uint8Array(16), 2, 2, THREE.RGBAFormat);
  map.minFilter = THREE.NearestFilter;
  map.anisotropy = 1;
  emissiveMap.minFilter = THREE.NearestFilter;
  emissiveMap.anisotropy = 1;

  const mat = new THREE.MeshStandardMaterial({ map, emissiveMap });
  mat.userData.bloomRole = 'window';
  const group = new THREE.Group();
  group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat));

  t.after(() => {
    halos.dispose();
    mat.dispose();
    map.dispose();
    emissiveMap.dispose();
  });

  halos.add(group, []);
  for (const tex of [map, emissiveMap]) {
    assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter);
    assert.equal(tex.magFilter, THREE.LinearFilter);
    assert.equal(tex.generateMipmaps, true);
    assert.equal(tex.anisotropy, 8);
  }
});
