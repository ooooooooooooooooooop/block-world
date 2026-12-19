import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createCityWater } from '../src/city-water.mjs';
import { createPlanarReflection } from '../src/planar-reflection.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

function compileLambert(material) {
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  material.onBeforeCompile(shader);
  return shader;
}

test('low-quality water shader compiles planar mirror sampling while keeping SSR excluded', (t) => {
  const cityWater = createCityWater({ material: new THREE.MeshLambertMaterial(), quality: 'low' });
  t.after(() => cityWater.dispose());

  const fs = compileLambert(cityWater.material).fragmentShader;
  assert.match(fs, /uniform sampler2D uPlanarTexture;/);
  assert.match(fs, /uniform mat4 uPlanarMatrix;/);
  assert.match(fs, /uniform float uPlanarEnabled, uPlanarHeight;/);
  assert.match(fs, /if \(uPlanarEnabled > 0\.0 && abs\(vWaterPosition\.y-uPlanarHeight\) < 0\.12\)/);
  assert.match(fs, /texture2D\(uPlanarTexture,mirrorUv\)/);
  assert.doesNotMatch(fs, /uniform float uWaterSSR;/);
  assert.doesNotMatch(fs, /1\.0 - uWaterSSR/);
});

test('planar reflection enables uPlanarEnabled immediately when direct pass finishes rendering', (t) => {
  const cityWater = createCityWater({ material: new THREE.MeshLambertMaterial(), quality: 'low' });
  const planar = createPlanarReflection({ uniforms: cityWater.uniforms });
  t.after(() => {
    planar.release();
    cityWater.dispose();
  });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(74, 390 / 844, 0.1, 1000);
  camera.position.set(0, 6, 8);
  camera.lookAt(0, 0, -12);
  camera.updateMatrixWorld();
  const building = new THREE.Mesh();
  building.userData.building = true;
  scene.add(building);

  let target = { id: 'main' };
  const renderer = {
    autoClear: false,
    shadowMap: { autoUpdate: true, needsUpdate: true },
    getRenderTarget: () => target,
    setRenderTarget: (value) => { target = value; },
    render() {},
  };
  const resolution = new THREE.Vector2(390, 844);

  // Frame 1 warms previousCoverage; Frame 2 renders mirror target and immediately flips uPlanarEnabled to 1.
  planar.prepare({ coverage: 0.25, quality: 'low', mobileWelcome: true, waterY: 0, originX: 0, originZ: 0 });
  planar.pass({ renderer, scene, camera, resolution });
  assert.equal(cityWater.uniforms.uPlanarEnabled.value, 0);

  planar.prepare({ coverage: 0.25, quality: 'low', mobileWelcome: true, waterY: 0, originX: 0, originZ: 0 });
  planar.pass({ renderer, scene, camera, resolution });
  assert.equal(cityWater.uniforms.uPlanarEnabled.value, 1);
});

test('portrait welcome camera frames both tall -4_0 tower and Dufu Pavilion inside 390x844', () => {
  const worldSource = readFileSync(join(rootDir, 'src', 'world.mjs'), 'utf8');
  const m = worldSource.match(
    /portrait:\s*\{\s*position:\s*\{\s*x:\s*(-?\d+(?:\.\d+)?),\s*y:\s*(-?\d+(?:\.\d+)?),\s*z:\s*(-?\d+(?:\.\d+)?)\s*\},\s*target:\s*\{\s*x:\s*(-?\d+(?:\.\d+)?),\s*y:\s*(-?\d+(?:\.\d+)?),\s*z:\s*(-?\d+(?:\.\d+)?)\s*\},\s*fov:\s*(-?\d+(?:\.\d+)?),?\s*\}/,
  );
  assert.ok(m, 'portrait shot must exist');
  const [px, py, pz, tx, ty, tz, fov] = m.slice(1).map(Number);

  const cam = new THREE.PerspectiveCamera(fov, 390 / 844, 0.5, 6000);
  cam.position.set(px, py, pz);
  cam.lookAt(tx, ty, tz);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  const project = (x, y, z) => {
    const v = new THREE.Vector3(x, y, z).project(cam);
    return { sx: (v.x + 1) / 2, sy: (1 - v.y) / 2 };
  };

  const tower1 = project(-3477.961, 306, 830.31);
  const dufu = project(-3578.444, 35.308, 1283.013);
  assert.ok(tower1.sx >= 0.05 && tower1.sx <= 0.45, `tower1 top sx out of left frame: ${tower1.sx}`);
  assert.ok(tower1.sy >= 0.05 && tower1.sy <= 0.45, `tower1 top sy out of top frame: ${tower1.sy}`);
  assert.ok(dufu.sx >= 0.55 && dufu.sx <= 0.90, `dufu.sx out of right frame: ${dufu.sx}`);
  assert.ok(dufu.sy >= 0.35 && dufu.sy <= 0.65, `dufu.sy out of vertical mid frame: ${dufu.sy}`);
});

test('app skips -3_0 idle prefetch on mobile welcome and gates desktop prefetch on welcomeHeroReady', () => {
  const appSource = readFileSync(join(rootDir, 'src', 'app.mjs'), 'utf8');
  assert.match(appSource, /coarsePointer.*shortSidePx<=1024/);
  assert.match(appSource, /function driveWelcomeIdlePrefetch\(snap\)\{\s*if\(isMobileDevice\)return;/);
  assert.match(appSource, /else if\(hasValidWelcomeNeighborhood && welcomeHeroReady && streamingStatus\?\.neighborhoodReady\)/);
});

test('world evictChunks keeps mobile welcome skyline chunk pinned while only welcome chunks are resident', () => {
  const worldSource = readFileSync(join(rootDir, 'src', 'world.mjs'), 'utf8');
  const matches = worldSource.match(/mobile&&welcomePreview&&canUseWelcomeDirector\(\)&&key===welcomeDirectorConfig\.mobileSkylineChunk&&entries\.size<=2/g);
  assert.ok(matches && matches.length >= 2, 'both memoryGovernor pins and fallback eviction loop must protect -4_0 on mobile welcome');
  assert.match(worldSource, /loadChunkKey\(skylineChunk,\s*true\)/);
  assert.match(worldSource, /\(lowMemory\s*&&\s*mobileWelcomeSkylineState\.status\s*!==\s*'inflight'\)/);
});
