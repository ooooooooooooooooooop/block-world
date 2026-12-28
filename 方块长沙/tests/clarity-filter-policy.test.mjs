import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { surfacePixels, createPixelPalette } from '../src/pixel-surfaces.mjs';
import { configureSharpFacadeTexture, createBuildingKit, getFacadeSwatchLut, useFacadeAtlas } from '../src/building-facade.mjs';
import { createBuildingMaterialPalette } from '../src/building-materials.mjs';
import { createCityMaterial } from '../src/city-materials.mjs';
import { createMobileMemoryGovernor, detectMobileRenderProfile, resolveMobileMinDpr } from '../src/world-render-policy.mjs';

const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
const NON_GROUND_KINDS = [
  'facade', 'stone-facade', 'glass', 'wood', 'cloth', 'brick', 'roof-tile',
  'soffit', 'skin', 'hair', 'bark', 'iron', 'leather', 'leaf',
];

test('WP-A r3: explicit pixelArt:false uses trilinear filtering and >=8 anisotropy on non-ground surfaces', t => {
  const palette = createPixelPalette({ pixelArt: false, anisotropy: 8 });
  t.after(() => palette.dispose());
  for (const kind of NON_GROUND_KINDS) {
    const map = palette.texture(kind);
    assert.equal(map.magFilter, THREE.LinearFilter, `${kind} magFilter`);
    assert.equal(map.minFilter, THREE.LinearMipmapLinearFilter, `${kind} minFilter`);
    assert.equal(map.generateMipmaps, true, `${kind} generateMipmaps`);
    assert.ok(map.anisotropy >= 8, `${kind} anisotropy expected >= 8, got ${map.anisotropy}`);
  }
  for (const kind of ['grass', 'paving', 'asphalt', 'sand', 'earth']) {
    const map = palette.texture(kind);
    assert.equal(map.magFilter, THREE.LinearFilter, `${kind} ground magFilter`);
    assert.equal(map.minFilter, THREE.LinearMipmapLinearFilter, `${kind} ground minFilter`);
  }
  // Role mask filtering is never turned into bilinear role bleed by the palette.
  const roles = palette.texture('buildingRoles');
  assert.equal(roles.magFilter, THREE.NearestFilter);
});

test('WP-A r3: omitted pixelArt default and explicit pixelArt:true keep legacy NearestFilter on non-ground surfaces', t => {
  for (const palette of [createPixelPalette({ anisotropy: 8 }), createPixelPalette({ pixelArt: true, anisotropy: 8 })]) {
    t.after(() => palette.dispose());
    for (const kind of ['cloth', 'wood', 'facade', 'glass', 'stone-facade']) {
      const map = palette.texture(kind);
      assert.equal(map.magFilter, THREE.NearestFilter, `${kind} magFilter`);
      assert.equal(map.minFilter, THREE.NearestMipmapLinearFilter, `${kind} minFilter`);
    }
  }
});

test('WP-A r3: procedural facade keeps bounded 128x4m texture and building atlases stay at native resolution', t => {
  const facade = surfacePixels('facade');
  assert.equal(facade.size, 128);
  assert.equal(facade.repeatMetres, 4);
  assert.equal(facade.data.length, 128 * 128 * 4); // 64 KiB, ~4x legacy 16 KiB (no ringing, tiny footprint)
  assert.equal(128 * 128 * 4, 65_536);
  for (let i = 3; i < facade.data.length; i += 4) assert.equal(facade.data[i], 255);
  // Filtered pixel bounds never overshoot source palette endpoints (no cubic ringing).
  for (let i = 0; i < facade.data.length; i += 4) {
    for (const v of [facade.data[i], facade.data[i + 1], facade.data[i + 2]]) {
      assert.ok(v >= 79 && v <= 214, `facade channel ${v} outside source range`);
    }
  }

  const smooth = createPixelPalette({ pixelArt: false, anisotropy: 8 });
  const legacy = createPixelPalette({ pixelArt: true });
  t.after(() => { smooth.dispose(); legacy.dispose(); });
  for (const kind of ['buildingAtlas', 'buildingRoles']) {
    const a = smooth.texture(kind), b = legacy.texture(kind);
    assert.equal(a.image.width, b.image.width, `${kind} native width unchanged`);
    assert.equal(a.image.height, b.image.height, `${kind} native height unchanged`);
    assert.deepEqual(a.image.data, b.image.data, `${kind} texel bytes untouched (0 resampling)`);
  }
  assert.equal(smooth.texture('buildingAtlas').image.width, 544);
  assert.equal(smooth.texture('buildingRoles').isDataArrayTexture, true);
  assert.equal(smooth.texture('buildingRoles').image.depth, 4);
});

test('WP-A r3: sharedSwatchLut and buildingRoles mask filtering remain untouched by pixelArt:false', t => {
  const lut = getFacadeSwatchLut();
  assert.equal(lut.type, THREE.FloatType);
  assert.equal(lut.minFilter, THREE.NearestFilter);
  assert.equal(lut.magFilter, THREE.NearestFilter);
  assert.equal(lut.generateMipmaps, false);
  assert.equal(lut.colorSpace, THREE.NoColorSpace);

  const facadeSource = src('building-facade.mjs');
  const lutStart = facadeSource.indexOf('export function getFacadeSwatchLut()');
  const lutEnd = facadeSource.indexOf('const FACADE_SWATCH_MAX_INDEX', lutStart);
  const lutBody = facadeSource.slice(lutStart, lutEnd);
  assert.match(lutBody, /new THREE\.DataTexture\(data,width,height,THREE\.RGBAFormat,THREE\.FloatType\)/);
  assert.match(lutBody, /texture\.minFilter=THREE\.NearestFilter/);
  assert.match(lutBody, /texture\.magFilter=THREE\.NearestFilter/);
  assert.match(facadeSource, /configureSharpFacadeTexture\(layers,\{maxAnisotropy,pixelArt:true\}\)/);

  const surfaces = createPixelPalette({ pixelArt: false, anisotropy: 8 });
  const palette = createBuildingMaterialPalette();
  const emissiveMap = new THREE.DataTexture(new Uint8Array(68 * 68 * 4), 68, 68, THREE.RGBAFormat);
  t.after(() => { emissiveMap.dispose(); palette.dispose(); surfaces.dispose(); });
  const material = useFacadeAtlas(createCityMaterial(0xffffff, { map: surfaces.texture('buildingAtlas'), vertexColors: true }), {
    layers: surfaces.texture('buildingRoles'), palette, emissiveMap, maxAnisotropy: 8,
  });
  const kit = createBuildingKit({ surfaces, facadeEmissive: emissiveMap });
  t.after(() => { kit.dispose(); material.dispose(); });
  const atlas = surfaces.texture('buildingAtlas'), roles = surfaces.texture('buildingRoles');
  assert.equal(atlas.magFilter, THREE.LinearFilter);
  assert.equal(atlas.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(atlas.anisotropy, 8);
  assert.equal(roles.magFilter, THREE.NearestFilter, 'role mask magnification stays NearestFilter (no step(0.51) bleed)');
  assert.equal(roles.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(configureSharpFacadeTexture(emissiveMap, { pixelArt: false, maxAnisotropy: 8 }).magFilter, THREE.LinearFilter);
});

test('WP-A r3: no Catmull-Rom / facadeScale atlas resampling code exists in shipped modules', () => {
  for (const name of ['pixel-surfaces.mjs', 'world.mjs', 'building-facade.mjs']) {
    const source = src(name);
    assert.doesNotMatch(source, /resampleFacadeAtlasPixels|catmullRomWeights|facadeScale|catmull-rom/i, `${name} must not upscale building atlases`);
    assert.doesNotMatch(source, /new\s+THREE\.PointLight|new\s+PointLight/, `${name} adds no PointLight`);
  }
});

test('WP-A r3: world.mjs keeps high.maxDpr=1.5, wires smooth palette, anisotropy 8 and resolveMobileMinDpr floor', () => {
  const source = src('world.mjs');
  const presetMatch = source.match(/const QUALITY_PRESETS = \{[\s\S]*?\n  \};/);
  assert.ok(presetMatch);
  assert.match(presetMatch[0], /high:\s*\{\s*maxDpr:\s*1\.5\b/, 'QUALITY_PRESETS.high.maxDpr must stay 1.5');
  assert.match(presetMatch[0], /ultra:\s*\{\s*maxDpr:\s*2\.0\b/);

  const anisoSlice = source.slice(source.indexOf('const surfaces=createPixelPalette('), source.indexOf('const farSkyline='));
  assert.ok(anisoSlice.includes('createPixelPalette({pixelArt:false,anisotropy:Math.min(8,renderer.capabilities.getMaxAnisotropy())})'));
  assert.doesNotMatch(anisoSlice, /Math\.min\(4,\s*renderer\.capabilities\.getMaxAnisotropy\(\)\)/);
  const anisoCalls = anisoSlice.match(/anisotropy:Math\.min\(8,renderer\.capabilities\.getMaxAnisotropy\(\)\)/g) || [];
  assert.ok(anisoCalls.length >= 3, 'palette, source models and nongeo props all receive anisotropy 8');
  assert.match(source, /anisotropy:Math\.min\(8,renderer\.capabilities\.getMaxAnisotropy\(\)\),surfaces/);

  assert.match(source, /hardwareConcurrency:\s*nav\?\.hardwareConcurrency/);
  const resizeStart = source.indexOf('function resize()');
  const resizeBody = source.slice(resizeStart, resizeStart + 1400);
  assert.match(resizeBody, /resolveMobileMinDpr\(mobileProfile\)/);
  assert.match(resizeBody, /Math\.max\(minDpr,Math\.sqrt\(mobileProfile\.maxPixels\/\(width\*height\)\)\)/);
});

test('WP-A r3: unknown-memory 8-core Android UA gets sharp normal profile capped at maxDpr 1.5 without extra keys', () => {
  const normal8 = detectMobileRenderProfile({
    isMobileUA: true, hardwareConcurrency: 8, coarsePointer: true, maxTouchPoints: 5, shortSidePx: 390,
  });
  assert.equal(normal8.mobile, true);
  assert.equal(normal8.weak, false);
  assert.equal(normal8.antialias, true);
  assert.equal(normal8.maxDpr, 1.5);
  assert.equal(normal8.maxPixels, 1_850_000);
  assert.equal(resolveMobileMinDpr(normal8), 0.95);

  // Exact enumerable shape contract: no minDpr or hardwareConcurrency fields added.
  const explicitRam = detectMobileRenderProfile({ isMobileUA: true, deviceMemoryGb: 8 });
  assert.deepEqual(Object.keys(normal8).sort(), Object.keys(explicitRam).sort());
  assert.deepEqual(detectMobileRenderProfile({ isMobileUA: true, deviceMemoryGb: 8 }), explicitRam);
  assert.equal(explicitRam.maxDpr, 2.0, 'legacy explicit-RAM profile.maxDpr stays 2.0');
  assert.equal(resolveMobileMinDpr(explicitRam), 0.95);

  const governor = createMobileMemoryGovernor(normal8);
  assert.equal(governor.getSnapshot().maxDpr, 1.5, 'governor honours profile.maxDpr 1.5 cap');
  assert.deepEqual(Object.keys(governor.getSnapshot()).sort(), ['maxDpr', 'stopPrefetch', 'tier']);
});

test('WP-A r3: <=4 core or <=4 GB unknown/low-RAM phones keep weak protection and 0.9 minDpr floor', () => {
  for (const cores of [1, 2, 4]) {
    const weakCore = detectMobileRenderProfile({
      isMobileUA: true, hardwareConcurrency: cores, coarsePointer: true, maxTouchPoints: 5, shortSidePx: 390,
    });
    assert.equal(weakCore.weak, true);
    assert.equal(weakCore.antialias, false);
    assert.equal(weakCore.maxDpr, 1);
    assert.equal(weakCore.maxPixels, 900_000);
    assert.equal(resolveMobileMinDpr(weakCore), 0.9);
  }
  const weakRamHighCore = detectMobileRenderProfile({
    isMobileUA: true, hardwareConcurrency: 8, deviceMemoryGb: 4, coarsePointer: true, maxTouchPoints: 5, shortSidePx: 390,
  });
  assert.equal(weakRamHighCore.weak, true);
  assert.equal(resolveMobileMinDpr(weakRamHighCore), 0.9);

  // Legacy conservative fallbacks retained: unknown cores + non-mobile UA tablet stays weak; Safari normal.
  const tablet = detectMobileRenderProfile({ isMobileUA: false, coarsePointer: true, maxTouchPoints: 5, shortSidePx: 820 });
  assert.equal(tablet.weak, true);
  const safari = detectMobileRenderProfile({ isMobileUA: true, isAppleMobile: true, maxTouchPoints: 5, shortSidePx: 390 });
  assert.equal(safari.weak, false);
  assert.deepEqual(safari, explicitRamSafariRef());
});

test('WP-A r3: iOS Safari reporting hardwareConcurrency=4 stays non-weak (antialias true, maxDpr 2)', () => {
  const safari4 = detectMobileRenderProfile({
    isMobileUA: true, isAppleMobile: true, hardwareConcurrency: 4, maxTouchPoints: 5, shortSidePx: 390,
  });
  assert.equal(safari4.mobile, true);
  assert.equal(safari4.weak, false);
  assert.equal(safari4.antialias, true);
  assert.equal(safari4.maxDpr, 2);
  assert.deepEqual(safari4, explicitRamSafariRef());

  // Android <=4 cores still stay on the weak tier.
  const android4 = detectMobileRenderProfile({
    isMobileUA: true, isAppleMobile: false, hardwareConcurrency: 4, maxTouchPoints: 5, shortSidePx: 390,
  });
  assert.equal(android4.weak, true);
  assert.equal(android4.antialias, false);
  assert.equal(android4.maxDpr, 1);
});

function explicitRamSafariRef() {
  return detectMobileRenderProfile({ isMobileUA: true, deviceMemoryGb: 8 });
}
