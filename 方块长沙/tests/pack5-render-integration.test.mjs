import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createPixelPalette, unpackEmissiveAtlasPixels } from '../src/pixel-surfaces.mjs';
import { resolveBuildingAsset } from '../src/building-assets.mjs';
import { resolveBuildingDimensions } from '../src/building-dimensions.mjs';
import { createBuildingMaterialPalette } from '../src/building-materials.mjs';
import { createCityMaterial } from '../src/city-materials.mjs';
import {
  FACADE_NIGHT_GLOW_BY_TIME,
  createBuildingGeometry,
  createBuildingKit,
  resolveFacadeHeightBand,
  selectFacadeProfile,
  useFacadeAtlas,
} from '../src/building-facade.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RING = [[0, 0], [16, 0], [16, 12], [0, 12], [0, 0]];

function makePack5Fixture({ includeEmissive = true } = {}) {
  const catalog = JSON.parse(readFileSync(path.join(ROOT, 'scripts', 'lib', 'texture-catalog.json'), 'utf8'));
  const width = 544;
  const rows = 12;
  const height = rows * 68;
  const albedo = new Uint8Array(width * height * 4);
  const mask = new Uint8Array(width * height * 4);
  const emissive = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    albedo[i * 4] = i % 251;
    albedo[i * 4 + 1] = (i * 3) % 241;
    albedo[i * 4 + 2] = (i * 5) % 233;
    albedo[i * 4 + 3] = 255;
    mask[i * 4] = i % 4;
    mask[i * 4 + 3] = 255;
    emissive[i * 4] = (i * 7) % 256;
    emissive[i * 4 + 1] = (i * 11) % 256;
    emissive[i * 4 + 2] = (i * 13) % 256;
    emissive[i * 4 + 3] = 255;
  }
  const manifest = {
    schemaVersion: 1,
    atlas: {
      columns: 8,
      rows,
      tileSize: 68,
      padding: 2,
      innerSize: 64,
      width,
      height,
      path: 'assets/textures/packed/facade-atlas.png',
      rolesMaskPath: 'assets/textures/packed/facade-roles-mask.png',
      ...(includeEmissive ? { emissiveAtlas: 'assets/textures/packed/facade-emissive-atlas.png' } : {}),
    },
    facades: catalog.facades.map((slot) => ({
      slotKey: slot.slotKey,
      family: slot.family,
      baseFamily: slot.baseFamily,
      zone: slot.zone,
      profileIndex: slot.profileIndex,
      tileIndex: slot.tileIndex,
      heightBand: slot.heightBand,
      path: `assets/textures/facade/${slot.slotKey.replace('/', '-')}.png`,
      references: Array.from({ length: 4 }, (_, role) => ({ mode: [180, 175, 170 + role], median: [180, 175, 170 + role], count: 10 })),
    })),
    surfaces: [],
  };
  return { manifest, width, height, rows, albedo, mask, emissive };
}

test('resolveFacadeHeightBand 严格按 <15m / 15-40m / >=40m 分档', () => {
  assert.equal(resolveFacadeHeightBand(6), 'low');
  assert.equal(resolveFacadeHeightBand(14.99), 'low');
  assert.equal(resolveFacadeHeightBand(15), 'mid');
  assert.equal(resolveFacadeHeightBand(39.99), 'mid');
  assert.equal(resolveFacadeHeightBand(40), 'high');
  assert.equal(resolveFacadeHeightBand(120), 'high');
  assert.equal(resolveFacadeHeightBand(0), null);
  assert.equal(resolveFacadeHeightBand(NaN), null);
});

test('selectFacadeProfile 按 heightBand 精准过滤并兼容 any 与旧数据回退', () => {
  const variants = {
    residential: [
      { profileIndex: 1, heightBand: 'mid' },
      { profileIndex: 11, heightBand: 'low' },
      { profileIndex: 12, heightBand: 'high' },
      { profileIndex: 24, heightBand: 'high' },
      { profileIndex: 25, heightBand: 'low' },
      { profileIndex: 26, heightBand: 'mid' },
      { profileIndex: 31, heightBand: 'high' },
    ],
    unknown: [
      { profileIndex: 0, heightBand: 'any' },
      { profileIndex: 8, heightBand: 'low' },
      { profileIndex: 9, heightBand: 'mid' },
      { profileIndex: 10, heightBand: 'mid' },
    ],
    house: [
      { profileIndex: 2, heightBand: 'low' },
      { profileIndex: 30, heightBand: 'low' },
    ],
  };

  for (let i = 0; i < 40; i += 1) {
    const lowBuilding = { id: `res-low-${i}`, height: 12, assetSource: { key: `way/res-low-${i}`, tags: { building: 'apartments' } } };
    const lowPicked = selectFacadeProfile(lowBuilding, resolveBuildingAsset(lowBuilding), variants);
    assert.ok([11, 25].includes(lowPicked), `low residential picked unexpected profile ${lowPicked}`);

    const midBuilding = { id: `res-mid-${i}`, heightMeters: 24, assetSource: { key: `way/res-mid-${i}`, tags: { building: 'apartments' } } };
    const midPicked = selectFacadeProfile(midBuilding, resolveBuildingAsset(midBuilding), variants);
    assert.ok([1, 26].includes(midPicked), `mid residential picked unexpected profile ${midPicked}`);

    const highBuilding = { id: `res-high-${i}`, height: 60, assetSource: { key: `way/res-high-${i}`, tags: { building: 'apartments' } } };
    const highPicked = selectFacadeProfile(highBuilding, resolveBuildingAsset(highBuilding), variants);
    assert.ok([12, 24, 31].includes(highPicked), `high residential picked unexpected profile ${highPicked}`);

    const unknownHigh = { id: `unk-high-${i}`, height: 55, assetSource: { key: `way/unk-high-${i}`, tags: { building: 'yes' } } };
    const unknownHighPicked = selectFacadeProfile(unknownHigh, resolveBuildingAsset(unknownHigh), variants);
    assert.equal(unknownHighPicked, 0, 'high unknown should match the any profile');

    // house 家族在 high 档无候选，应优雅回退到该家族全部候选（[2, 30]）
    const tallHouse = { id: `house-high-${i}`, height: 48, assetSource: { key: `way/house-high-${i}`, tags: { building: 'house' } } };
    const tallHousePicked = selectFacadeProfile(tallHouse, resolveBuildingAsset(tallHouse), variants);
    assert.ok([2, 30].includes(tallHousePicked), `missing band should fall back to full house pool, got ${tallHousePicked}`);
  }

  // 旧 48 槽 manifest（纯数字数组与无 heightBand 对象）保持完全兼容
  const legacyNumbers = { residential: [1, 11, 12] };
  const legacyObjects = { residential: [{ profileIndex: 1 }, { profileIndex: 11 }, { profileIndex: 12 }] };
  for (let i = 0; i < 20; i += 1) {
    const b = { id: `legacy-${i}`, height: 55, assetSource: { key: `way/legacy-${i}`, tags: { building: 'apartments' } } };
    const asset = resolveBuildingAsset(b);
    const numPicked = selectFacadeProfile(b, asset, legacyNumbers);
    const objPicked = selectFacadeProfile(b, asset, legacyObjects);
    assert.ok([1, 11, 12].includes(numPicked));
    assert.equal(objPicked, numPicked);
  }
});

test('loadExternalTextures 加载 emissiveAtlas（NearestFilter / SRGB / flipY=false）并在缺失时回退 null', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const withEmissive = makePack5Fixture({ includeEmissive: true });
  const images = new Map([
    ['/assets/textures/packed/facade-atlas.png', { data: withEmissive.albedo, width: withEmissive.width, height: withEmissive.height }],
    ['/assets/textures/packed/facade-roles-mask.png', { data: withEmissive.mask, width: withEmissive.width, height: withEmissive.height }],
    ['/assets/textures/packed/facade-emissive-atlas.png', { data: withEmissive.emissive, width: withEmissive.width, height: withEmissive.height }],
  ]);
  const fetcher = async (url) => {
    if (url === '/data/texture-manifest.json') return { ok: true, json: async () => withEmissive.manifest };
    return images.has(url) ? { ok: true, blob: async () => ({ url }) } : { ok: false, status: 404 };
  };

  const palette = createPixelPalette();
  const res = await palette.loadExternalTextures({ fetcher, decodeImage: async (blob) => images.get(blob.url) });
  assert.equal(res.facadeAtlasLoaded, true);
  assert.equal(res.facadeAtlasRows, 12);
  assert.ok(res.emissiveAtlas instanceof THREE.Texture);
  const meta = palette.getFacadeMeta();
  assert.equal(meta.emissiveAtlas, res.emissiveAtlas);
  assert.equal(meta.emissiveAtlas.magFilter, THREE.NearestFilter);
  assert.equal(meta.emissiveAtlas.colorSpace, THREE.SRGBColorSpace);
  assert.equal(meta.emissiveAtlas.flipY, false);
  const expectedEmissive = unpackEmissiveAtlasPixels({
    emissiveRgba: withEmissive.emissive,
    width: withEmissive.width,
    height: withEmissive.height,
    rows: withEmissive.rows,
  });
  assert.deepEqual(meta.emissiveAtlas.image.data, expectedEmissive.data);
  assert.ok(meta.variantProfiles.residential.some((p) => p.profileIndex === 12 && p.heightBand === 'high'));
  assert.ok(meta.variantProfiles.residential.some((p) => p.profileIndex === 11 && p.heightBand === 'low'));
  palette.dispose();

  // 无 emissiveAtlas 的旧 manifest 优雅回退为 null
  const withoutEmissive = makePack5Fixture({ includeEmissive: false });
  const legacyPalette = createPixelPalette();
  const legacyRes = await legacyPalette.loadExternalTextures({
    fetcher: async (url) => {
      if (url === '/data/texture-manifest.json') return { ok: true, json: async () => withoutEmissive.manifest };
      return images.has(url) ? { ok: true, blob: async () => ({ url }) } : { ok: false, status: 404 };
    },
    decodeImage: async (blob) => images.get(blob.url),
  });
  assert.equal(legacyRes.facadeAtlasLoaded, true);
  assert.equal(legacyRes.emissiveAtlas, null);
  assert.equal(legacyPalette.getFacadeMeta().emissiveAtlas, null);
  legacyPalette.dispose();
});

test('useFacadeAtlas 注入 cityNightGlow / cityEmissiveMap 并由 setTime 驱动日/昏/夜强度', () => {
  const surfaces = createPixelPalette();
  const palette = createBuildingMaterialPalette();
  const emissiveTex = new THREE.DataTexture(new Uint8Array(68 * 68 * 4), 68, 68, THREE.RGBAFormat);
  emissiveTex.colorSpace = THREE.SRGBColorSpace;
  emissiveTex.magFilter = THREE.NearestFilter;
  emissiveTex.flipY = false;

  const matWithEmissive = useFacadeAtlas(
    createCityMaterial(0xffffff, { map: surfaces.texture('buildingAtlas'), vertexColors: true }),
    { layers: surfaces.texture('buildingRoles'), palette, rows: 12, emissiveMap: emissiveTex },
  );
  const shaderWith = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  matWithEmissive.onBeforeCompile(shaderWith);
  assert.equal(shaderWith.uniforms.cityNightGlow.value, 0.0);
  assert.equal(shaderWith.uniforms.cityEmissiveMap.value, emissiveTex);
  assert.match(shaderWith.fragmentShader, /uniform sampler2D cityEmissiveMap;/);
  assert.match(shaderWith.fragmentShader, /totalEmissiveRadiance \+= textureGrad\(cityEmissiveMap, cityFacadeUv, cityFacadeDx, cityFacadeDy\)\.rgb \* cityNightGlow;/);

  const matWithoutEmissive = useFacadeAtlas(
    createCityMaterial(0xffffff, { map: surfaces.texture('buildingAtlas'), vertexColors: true }),
    { layers: surfaces.texture('buildingRoles'), palette, rows: 6, emissiveMap: null },
  );
  const shaderWithout = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  matWithoutEmissive.onBeforeCompile(shaderWithout);
  assert.equal(shaderWithout.uniforms.cityNightGlow.value, 0.0);
  assert.equal(shaderWithout.uniforms.cityEmissiveMap.value, null);
  assert.doesNotMatch(shaderWithout.fragmentShader, /textureGrad\(cityEmissiveMap/);
  assert.notEqual(matWithEmissive.customProgramCacheKey(), matWithoutEmissive.customProgramCacheKey());

  // 通过 createBuildingKit 测试 setTime 与 setNightGlow 以及网格 facadeTile 高度分档接线
  const kit = createBuildingKit({
    surfaces,
    facadeRows: 12,
    facadeEmissive: emissiveTex,
    facadeVariants: {
      residential: [
        { profileIndex: 1, heightBand: 'mid' },
        { profileIndex: 11, heightBand: 'low' },
        { profileIndex: 12, heightBand: 'high' },
      ],
    },
  });
  const entry = { key: '0_0', originX: 0, originZ: 0 };
  const highBuilding = { id: 'tower-1', polygon: RING, height: 55, assetSource: { key: 'way/tower-1', tags: { building: 'apartments' } } };
  const dimensions = resolveBuildingDimensions(highBuilding);
  const { geometry } = createBuildingGeometry(highBuilding, entry, dimensions);
  const mesh = kit.create(highBuilding, geometry, 0, entry, dimensions);
  const tileValues = new Set(mesh.geometry.attributes.facadeTile.array);
  assert.ok([...tileValues].every((tile) => Math.floor(tile / 3) === 12), `expected high profile 12, got ${[...tileValues]}`);

  const glowUniform = mesh.material.userData.cityNightGlow;
  assert.equal(glowUniform.value, FACADE_NIGHT_GLOW_BY_TIME.day);
  kit.setTime('sunset');
  assert.equal(glowUniform.value, 0.35);
  kit.setTime('night');
  assert.equal(glowUniform.value, 1.0);
  kit.setTime('day');
  assert.equal(glowUniform.value, 0.0);
  kit.setTime('invalid-mode');
  assert.equal(glowUniform.value, 0.0);
  kit.setNightGlow(1.5);
  assert.equal(glowUniform.value, 1.0);
  kit.setNightGlow(-0.2);
  assert.equal(glowUniform.value, 0.0);
  assert.throws(() => kit.setNightGlow(Number.NaN), RangeError);

  geometry.dispose();
  kit.dispose();
  matWithEmissive.dispose();
  matWithoutEmissive.dispose();
  emissiveTex.dispose();
  palette.dispose();
  surfaces.dispose();
});

test('world.mjs 与 build.mjs 已完成 setTime 联动与 emissiveAtlas 兼容校验接线', () => {
  const worldSource = readFileSync(path.join(ROOT, 'src', 'world.mjs'), 'utf8') + '\n' + readFileSync(path.join(ROOT, 'src', 'world-clock.mjs'), 'utf8');
  assert.match(worldSource, /cityBuildingKit\?\.setTime\?\.\(mode\)/);
  assert.match(worldSource, /facadeVariants:\s*facadeMeta\.variantProfiles\s*\?\?\s*facadeMeta\.variants/);
  assert.match(worldSource, /facadeEmissive:\s*facadeMeta\.emissiveAtlas\s*\?\?\s*null/);

  const buildSource = readFileSync(path.join(ROOT, 'scripts', 'build.mjs'), 'utf8');
  assert.match(buildSource, /textures\.atlas\.emissiveAtlas/);
});
