import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import {
  HLOD_DAY_FLOOR_HEIGHT,
  HLOD_DAY_PATTERN,
  HLOD_FLOOR_LOD_FULL_PX,
  HLOD_FLOOR_LOD_MIN_PX,
  clampDayContrast,
  clampDayFloorHeight,
  computeHlodFloorLodFade,
  createHlodProxyManager,
  createWindowBandAtlas,
  evaluateHlodDayFactor,
} from '../src/hlod-proxy.mjs';
import { createFarSkyline } from '../src/far-skyline.mjs';

function compileHlodShader(material) {
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  material.onBeforeCompile(shader);
  return shader;
}

function compileFarShader(material) {
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.basic.vertexShader,
    fragmentShader: THREE.ShaderLib.basic.fragmentShader,
  };
  material.onBeforeCompile(shader);
  return shader;
}

function makeManager(options = {}) {
  const manager = createHlodProxyManager({
    chunkSize: 128,
    superChunkSpan: 2,
    hlodDistance: 850,
    hysteresis: 40,
    ...options,
  });
  manager.registerChunkBuildings('0_0', [
    { id: 'a', x: 40, z: 40, width: 16, depth: 14, height: 30 },
    { id: 'b', x: 90, z: 60, width: 20, depth: 18, height: 72 },
  ]);
  return manager;
}

const SAMPLE_BUILDINGS = {
  chunkSize: 100,
  buildings: [
    ['way/1', 96, 50, 0, 20, 20, 40, 0],
    ['way/2', 230, 50, 0, 20, 20, 40, 0],
  ],
};

test('dayContrast defaults reproduce HEAD pixels, uniforms, and shader branch guard', () => {
  const headAtlas = createWindowBandAtlas({ bandCount: 8, width: 32, height: 32 });
  const zeroAtlas = createWindowBandAtlas({ bandCount: 8, width: 32, height: 32, dayContrast: 0 });
  assert.deepEqual(Array.from(zeroAtlas.image.data), Array.from(headAtlas.image.data));
  assert.equal(headAtlas.userData.dayContrast, 0);
  assert.equal(headAtlas.userData.evidence.dayContrast, 0);

  const manager = makeManager();
  assert.equal(manager.config.dayContrast, 0);
  const material = manager.getSuperChunks()[0].mesh.material;
  const uniforms = material.userData.uniforms;
  assert.equal(uniforms.uDayContrast.value, 0);
  assert.equal(uniforms.uDayFloorHeight.value, HLOD_DAY_FLOOR_HEIGHT.defaultMeters);

  const shader = compileHlodShader(material);
  assert.ok(shader.fragmentShader.includes('if (uDayContrast > 0.0 && vRoofMask < 0.5) {'),
    'day detail must sit behind a zero-cost uniform guard');
  assert.ok(shader.fragmentShader.includes('if (vRoofMask > 0.5) {\n  diffuseColor.rgb *= vRoofShade;\n}'));
  assert.ok(shader.vertexShader.includes('vHlodLocalYMeters = position.y * hlodInstH;'));

  // The pure-JS mirror is an exact identity when day contrast is off.
  for (const sample of [
    { localYMeters: 1.2, horizontalMeters: 0.4 },
    { localYMeters: 17.9, horizontalMeters: 9.1, floorPixels: 20 },
    { localYMeters: 500, horizontalMeters: 0, dayContrast: 1 },
    { localYMeters: 5, horizontalMeters: 1, roofMask: 1 },
  ]) {
    assert.equal(evaluateHlodDayFactor({ ...sample, dayContrast: 0 }), 1);
  }

  const scene = new THREE.Scene();
  const skyline = createFarSkyline(scene, SAMPLE_BUILDINGS);
  assert.equal(skyline.getDayContrast(), 0);
  assert.equal(skyline.mesh.material.userData.dayUniforms.uDayContrast.value, 0);
  const farShader = compileFarShader(skyline.mesh.material);
  assert.ok(farShader.fragmentShader.includes('if (uDayContrast > 0.0 && vFarRoofMask < 0.5) {'));
  assert.ok(farShader.vertexShader.includes('vFarLocalYMeters = (position.y + 0.5) * farInstH;'));

  manager.dispose();
  skyline.dispose();
});

test('floor-line LOD fades to average below 2.5 px per floor and reaches full detail at 4.5 px', () => {
  assert.equal(HLOD_FLOOR_LOD_MIN_PX, 2.5);
  assert.equal(HLOD_FLOOR_LOD_FULL_PX, 4.5);
  assert.equal(computeHlodFloorLodFade(0), 0);
  assert.equal(computeHlodFloorLodFade(2.49), 0);
  assert.equal(computeHlodFloorLodFade(2.5), 0);
  assert.ok(computeHlodFloorLodFade(3) > 0 && computeHlodFloorLodFade(3) < 1);
  assert.ok(computeHlodFloorLodFade(4) > computeHlodFloorLodFade(3));
  assert.equal(computeHlodFloorLodFade(4.5), 1);
  assert.equal(computeHlodFloorLodFade(50), 1);

  const windowCell = { localYMeters: 0.5 * HLOD_DAY_FLOOR_HEIGHT.defaultMeters, horizontalMeters: 0.5 * HLOD_DAY_PATTERN.bayWidthMeters };
  assert.ok(Math.abs(evaluateHlodDayFactor({ ...windowCell, floorPixels: 2.4 }) - HLOD_DAY_PATTERN.averageShade) < 1e-12);
  assert.ok(Math.abs(evaluateHlodDayFactor({ ...windowCell, floorPixels: 10 }) - HLOD_DAY_PATTERN.windowBandShade) < 1e-12);

  const manager = makeManager({ dayContrast: 1 });
  const shader = compileHlodShader(manager.getSuperChunks()[0].mesh.material);
  assert.ok(shader.fragmentShader.includes('smoothstep(2.5, 4.5, hlodFloorPx)'));
  manager.dispose();

  const scene = new THREE.Scene();
  const skyline = createFarSkyline(scene, SAMPLE_BUILDINGS);
  const farShader = compileFarShader(skyline.mesh.material);
  assert.ok(farShader.fragmentShader.includes('smoothstep(2.5, 4.5, farFloorPx)'));
  skyline.dispose();
});

test('three-level floor rhythm is neutral, non-whitening, skips roofs, and is authored-default', () => {
  const p = HLOD_DAY_PATTERN;
  assert.ok(p.windowBandShade < p.floorLineShade, 'window band is darkest');
  assert.ok(p.floorLineShade < p.pierShade, 'pier wall is lightest');

  const fh = HLOD_DAY_FLOOR_HEIGHT.defaultMeters;
  const bay = p.bayWidthMeters;
  const win = evaluateHlodDayFactor({ localYMeters: 0.5 * fh, horizontalMeters: 0.5 * bay, floorPixels: 20, dayContrast: 1 });
  const line = evaluateHlodDayFactor({ localYMeters: 0.02 * fh, horizontalMeters: 0.5 * bay, floorPixels: 20, dayContrast: 1 });
  const pier = evaluateHlodDayFactor({ localYMeters: 0.15 * fh, horizontalMeters: 0.5 * bay, floorPixels: 20, dayContrast: 1 });
  assert.ok(Math.abs(win - p.windowBandShade) < 1e-12);
  assert.ok(Math.abs(line - p.floorLineShade) < 1e-12);
  assert.ok(Math.abs(pier - p.pierShade) < 1e-12);
  assert.ok(win < line && line < pier);

  // Average stays ~1.002 so daytime massing neither whitens nor washes blue.
  assert.ok(Math.abs(p.averageShade - 1) < 0.01, `average shade ${p.averageShade} must stay near 1`);
  const farFaded = evaluateHlodDayFactor({ localYMeters: 0.5 * fh, horizontalMeters: 0.5 * bay, floorPixels: 0, dayContrast: 1 });
  assert.ok(Math.abs(farFaded - p.averageShade) < 1e-12);
  assert.equal(evaluateHlodDayFactor({ localYMeters: 1, horizontalMeters: 1, floorPixels: 20, dayContrast: 1, roofMask: 1 }), 1);

  const manager = makeManager({ dayContrast: 1 });
  const material = manager.getSuperChunks()[0].mesh.material;
  const shader = compileHlodShader(material);
  const dayStart = shader.fragmentShader.indexOf('if (uDayContrast > 0.0 && vRoofMask < 0.5) {');
  const dayEnd = shader.fragmentShader.indexOf('diffuseColor.rgb *= hlodShade;', dayStart);
  assert.ok(dayStart >= 0 && dayEnd > dayStart);
  const dayBlock = shader.fragmentShader.slice(dayStart, dayEnd + 'diffuseColor.rgb *= hlodShade;'.length);
  assert.ok(dayBlock.includes('diffuseColor.rgb *= hlodShade;'));
  assert.ok(!dayBlock.includes('vec3('), 'day pattern must be a neutral scalar multiplier (no blue tint)');
  assert.ok(dayBlock.includes('mix(1.2, 0.66, hlodWin)'));
  assert.ok(dayBlock.includes('hlodDetail = mix(hlodDetail, 0.92, hlodLine);'));
  assert.equal(material.userData.evidence.colourSource, 'authored-default');
  assert.equal(manager.getWindowDetailEvidence().colourSource, 'authored-default');
  assert.equal(manager.root.userData.colourSource, 'authored-default');
  assert.equal(manager.getSuperChunks()[0].mesh.userData.colourSource, 'authored-default');
  manager.dispose();

  const scene = new THREE.Scene();
  const skyline = createFarSkyline(scene, SAMPLE_BUILDINGS, { dayContrast: 1 });
  const farShader = compileFarShader(skyline.mesh.material);
  const farStart = farShader.fragmentShader.indexOf('if (uDayContrast > 0.0 && vFarRoofMask < 0.5) {');
  const farEnd = farShader.fragmentShader.indexOf('diffuseColor.rgb *= farShade;', farStart);
  assert.ok(farStart >= 0 && farEnd > farStart);
  const farBlock = farShader.fragmentShader.slice(farStart, farEnd + 'diffuseColor.rgb *= farShade;'.length);
  assert.ok(farBlock.includes('diffuseColor.rgb *= farShade;'));
  assert.ok(!farBlock.includes('vec3('), 'far skyline day pattern must stay neutral (no blue tint)');
  assert.ok(farBlock.includes('farCellHash'), 'far skyline uses a deterministic fragment hash');
  assert.equal(skyline.mesh.userData.colourSource, 'authored-default');
  assert.equal(skyline.mesh.userData.evidence.colourSource, 'authored-default');
  assert.equal(skyline.getWindowDetailEvidence().colourSource, 'authored-default');
  skyline.dispose();
});

test('floor height follows the 3.0-3.6 m building-assets convention and is clamped', () => {
  assert.equal(HLOD_DAY_FLOOR_HEIGHT.minMeters, 3.0);
  assert.equal(HLOD_DAY_FLOOR_HEIGHT.maxMeters, 3.6);
  assert.ok(HLOD_DAY_FLOOR_HEIGHT.defaultMeters >= 3.0 && HLOD_DAY_FLOOR_HEIGHT.defaultMeters <= 3.6);
  assert.equal(clampDayFloorHeight(1), 3.0);
  assert.equal(clampDayFloorHeight(99), 3.6);
  assert.equal(clampDayFloorHeight(3.45), 3.45);
  assert.equal(clampDayFloorHeight(undefined), HLOD_DAY_FLOOR_HEIGHT.defaultMeters);
  assert.equal(clampDayContrast(-1), 0);
  assert.equal(clampDayContrast(3), 1);

  const low = makeManager({ dayFloorHeight: 1.5 });
  assert.equal(low.getSuperChunks()[0].mesh.material.userData.uniforms.uDayFloorHeight.value, 3.0);
  assert.deepEqual(low.getWindowDetailEvidence().floorHeightRangeMeters, [3.0, 3.6]);
  low.dispose();
  const high = makeManager({ dayFloorHeight: 12 });
  assert.equal(high.getSuperChunks()[0].mesh.material.userData.uniforms.uDayFloorHeight.value, 3.6);
  high.dispose();

  const scene = new THREE.Scene();
  const skyline = createFarSkyline(scene, SAMPLE_BUILDINGS, { dayFloorHeight: 20 });
  assert.equal(skyline.getDayUniforms().uDayFloorHeight.value, 3.6);
  skyline.dispose();
});

test('texture bytes stay within 256 KiB with zero added GPU bytes and no new textures', () => {
  const LIMIT = 256 * 1024;
  const atlas = createWindowBandAtlas({});
  assert.equal(atlas.image.width, 64);
  assert.equal(atlas.image.height, 64);
  assert.equal(atlas.userData.evidence.textureBytes, 64 * 64 * 4);
  assert.equal(atlas.userData.evidence.textureBytes, 16384);
  assert.ok(atlas.userData.evidence.textureBytes <= LIMIT);
  assert.equal(atlas.userData.evidence.addedBytes, 0);
  atlas.dispose();

  const manager = makeManager({ dayContrast: 1 });
  const material = manager.getSuperChunks()[0].mesh.material;
  const evidence = manager.getWindowDetailEvidence();
  assert.equal(evidence.colourSource, 'authored-default');
  assert.equal(evidence.addedBytes, 0);
  assert.equal(evidence.addedDrawCalls, 0);
  assert.equal(evidence.addedTriangles, 0);
  assert.equal(evidence.lodMinPx, 2.5);
  assert.equal(evidence.lodFullPx, 4.5);
  const textureUniforms = Object.entries(material.userData.uniforms)
    .filter(([, u]) => u?.value?.isTexture)
    .map(([name]) => name);
  assert.deepEqual(textureUniforms, ['uWindowAtlas']);
  assert.equal(material.map, null);
  assert.equal(material.emissiveMap, material.userData.uniforms.uWindowAtlas.value);
  manager.dispose();

  const scene = new THREE.Scene();
  const skyline = createFarSkyline(scene, SAMPLE_BUILDINGS, { dayContrast: 1 });
  const farEvidence = skyline.getWindowDetailEvidence();
  assert.equal(farEvidence.colourSource, 'authored-default');
  assert.equal(farEvidence.addedBytes, 0);
  assert.equal(farEvidence.addedTextures, 0);
  assert.equal(farEvidence.addedDrawCalls, 0);
  assert.equal(farEvidence.addedTriangles, 0);
  assert.equal(skyline.mesh.material.map, null);
  skyline.dispose();
});

test('draw calls, triangles, and geometry attributes are identical with day detail enabled', () => {
  const head = makeManager();
  const detailed = makeManager({ dayContrast: 1 });
  const a = head.getStats();
  const b = detailed.getStats();
  assert.equal(b.hlodDrawCalls, a.hlodDrawCalls);
  assert.equal(b.hlodTriangles, a.hlodTriangles);
  assert.equal(b.hlodTriangles, 2 * 10, '5-face voxel prism stays at 10 triangles per building');
  assert.equal(b.visibleDrawCalls, a.visibleDrawCalls);
  assert.equal(b.visibleTriangles, a.visibleTriangles);

  const mesh = detailed.getSuperChunks()[0].mesh;
  assert.equal(mesh.geometry.index.count / 3, 10);
  assert.deepEqual(
    Object.keys(mesh.geometry.attributes).sort(),
    ['aRoofShade', 'aWindowBand', 'aRoofMask', 'color', 'normal', 'position', 'uv'].sort(),
  );
  head.dispose();
  detailed.dispose();

  const scene = new THREE.Scene();
  const skyline = createFarSkyline(scene, SAMPLE_BUILDINGS, { dayContrast: 1 });
  assert.equal(skyline.mesh.geometry.getAttribute('position').count, 24);
  assert.equal(skyline.mesh.geometry.index.count, 36);
  assert.equal(skyline.mesh.count, SAMPLE_BUILDINGS.buildings.length);
  assert.ok(!Array.isArray(skyline.mesh.material));
  assert.equal(skyline.mesh.geometry.index.count / 3 * skyline.mesh.count, 24);
  skyline.dispose();
});

test('night window lights and far skyline night sync are unchanged by day contrast', () => {
  const manager = makeManager();
  const material = manager.getSuperChunks()[0].mesh.material;
  const shader = compileHlodShader(material);
  assert.ok(shader.fragmentShader.includes(
    'totalEmissiveRadiance *= emissiveColor.rgb * (1.0 - vRoofMask) * vWindowBand.y * uNightFactor;'
  ));
  assert.ok(shader.fragmentShader.includes('#ifdef USE_EMISSIVEMAP'));
  assert.equal(manager.setNightFactor(0.85), 0.85);
  assert.equal(material.emissiveIntensity, 0.85);
  assert.equal(material.userData.uniforms.uNightFactor.value, 0.85);
  assert.equal(manager.setDayContrast(1), 1);
  assert.equal(material.userData.uniforms.uNightFactor.value, 0.85);
  assert.equal(manager.setDayContrast(5), 1);
  assert.equal(manager.setDayContrast(-2), 0);
  assert.equal(manager.getWindowDetailEvidence().dayContrast, 0);
  manager.dispose();
  assert.equal(manager.setDayContrast(1), 0, 'disposed manager is inert');

  const sceneA = new THREE.Scene();
  const sceneB = new THREE.Scene();
  const head = createFarSkyline(sceneA, SAMPLE_BUILDINGS);
  const detailed = createFarSkyline(sceneB, SAMPLE_BUILDINGS, { dayContrast: 1 });
  assert.equal(detailed.setDayContrast(0.6), 0.6);
  assert.equal(detailed.setDayContrast(2), 1);
  assert.equal(detailed.setDayContrast(-1), 0);
  assert.equal(detailed.setDayContrast(0.5), 0.5);
  assert.equal(detailed.getDayUniforms().uDayContrast.value, 0.5);
  assert.equal(detailed.getWindowDetailEvidence().dayContrast, 0.5);

  const entries = [];
  const horizon = new THREE.Color(0x88badb);
  for (const night of [0, 0.35, 1]) {
    head.sync(10, 20, entries, horizon, night);
    detailed.sync(10, 20, entries, horizon, night);
    assert.deepEqual(detailed.mesh.material.color.toArray(), head.mesh.material.color.toArray());
    assert.deepEqual(detailed.mesh.position.toArray(), head.mesh.position.toArray());
    assert.equal(detailed.mesh.count, head.mesh.count);
  }
  head.dispose();
  detailed.dispose();
});

test('source files contain none of the forbidden Wave 7A constructs', async () => {
  for (const file of ['../src/hlod-proxy.mjs', '../src/far-skyline.mjs']) {
    const text = await readFile(new URL(file, import.meta.url), 'utf8');
    for (const token of ['requestAnimationFrame', 'PointLight', 'isArtBenchContext', 'artBench']) {
      assert.ok(!text.includes(token), `${file} must not mention ${token}`);
    }
  }
});
