import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import * as THREE from 'three';
import { deriveFarSkyline, footprintBox } from '../scripts/build-far-skyline.mjs';
import { createFarAtmospherePass, createFarSkyline } from '../src/far-skyline.mjs';

test('the production skyline reproduces the evidence hashes and fits all three budgets', async () => {
  const bytes = await readFile(new URL('../data/far-skyline.json', import.meta.url));
  const data = await deriveFarSkyline(process.cwd());
  assert.equal(bytes.toString(), JSON.stringify(data) + '\n');
  assert.match(data.derivedFrom.sourceSha256, /^[a-f0-9]{64}$/);
  assert.match(data.derivedFrom.chunksSha256, /^[a-f0-9]{64}$/);
  assert.ok(data.derivedFrom.chunkCount > 0);
  assert.ok(gzipSync(bytes, {level:9}).length <= 4_000_000);
  const scene = new THREE.Scene();
  const skyline = createFarSkyline(scene, data);
  assert.deepEqual(skyline.mesh.userData.derivedFrom, data.derivedFrom);
  assert.equal(skyline.mesh.count, data.buildings.length);
  assert.ok(skyline.mesh.count > 0);
  assert.equal(scene.children.length, 1);
  assert.equal(skyline.mesh.material.transparent, false);
  assert.ok(skyline.mesh.geometry.index.count / 3 * skyline.mesh.count <= 400_000);
  skyline.dispose();
});

test('a rotated footprint produces the corresponding minimum-area rectangle', () => {
  const angle = .41, c = Math.cos(angle), s = Math.sin(angle);
  const points = [[-6,-2],[6,-2],[6,2],[-6,2],[-6,-2]].map(([x,z])=>[80+x*c-z*s,90+x*s+z*c]);
  const box = footprintBox(points);
  assert.ok(Math.abs(box.width * box.depth - 48) < 1e-9);
  assert.ok(Math.hypot(box.x - 80, box.z - 90) < 1e-9);
  assert.ok(Math.abs(Math.sin(2 * (box.angle - angle))) < 1e-9);
});

test('visible chunk coverage hides intersecting OBBs, restores culled chunks and survives rebasing', () => {
  const scene = new THREE.Scene();
  const skyline = createFarSkyline(scene, {chunkSize:100,buildings:[
    ['way/1', 96, 50, 0, 20, 20, 40, Math.PI/4],
    ['way/2', 230, 50, 0, 20, 20, 40, 0],
  ]});
  const horizon = new THREE.Color(0x88badb);
  const streamed = {key:'1_0',group:{visible:true}};
  skyline.sync(100, 50, [streamed], horizon, 0);
  assert.equal(skyline.mesh.count, 1);
  const matrix = new THREE.Matrix4();
  skyline.mesh.getMatrixAt(0, matrix);
  assert.equal(matrix.elements[12], 230);
  assert.deepEqual(skyline.mesh.position.toArray(), [-100, 0, -50]);
  const ray = new THREE.Raycaster(new THREE.Vector3(130,20,80),new THREE.Vector3(0,0,-1));
  scene.updateMatrixWorld();
  assert.deepEqual(ray.intersectObject(skyline.mesh), []);
  streamed.worldBounds = new THREE.Box3(new THREE.Vector3(100,0,0),new THREE.Vector3(235,80,104));
  skyline.sync(100, 50, [streamed], horizon, 0);
  assert.equal(skyline.mesh.count, 0);
  streamed.group.visible = false;
  skyline.sync(100, 50, [streamed], horizon, 0);
  assert.equal(skyline.mesh.count, 2);
  skyline.dispose();
});

test('the far pass keeps the current target and tone mapping and clears depth before the independent main camera', () => {
  const scene = new THREE.Scene(), sky = new THREE.Object3D();
  scene.background = new THREE.Color(0x234567);
  const background = scene.background;
  scene.add(sky);
  const main = new THREE.PerspectiveCamera(51, 1.42, .1, 2600);
  main.position.set(13, 27, 30);
  main.setViewOffset(1200, 800, 120, 90, 960, 620);
  const pass = createFarAtmospherePass(scene, main, sky);
  const decor = new THREE.Object3D();
  pass.add(decor);
  let farCount = 0;
  for (const target of [null, {name:'linear HDR'}]) {
    const log = [];
    let resets = 0;
    const renderer = {
      autoClear: true, shadowMap: {autoUpdate:true,needsUpdate:true}, toneMapping: 6, target,
      info: {autoReset:!target,reset(){resets++;}},
      clearDepth() { log.push('depth'); },
      render(renderScene, camera) {
        if (renderScene === pass.scene) {
          farCount++;
          assert.equal(this.target, target);
          assert.equal(this.toneMapping, 6);
          assert.equal(this.shadowMap.needsUpdate, false);
          assert.equal(this.info.autoReset, false);
          assert.equal(camera.near, 600);
          assert.equal(camera.far, 12000);
          assert.deepEqual(camera.position.toArray(), main.position.toArray());
          assert.deepEqual(camera.view, main.view);
          assert.equal(sky.parent, pass.scene);
          assert.ok(camera.layers.test(decor.layers));
          assert.ok(!main.layers.test(decor.layers));
          log.push('far');
          return;
        }
        renderScene.onBeforeRender(this, renderScene, camera, target);
        if (camera === main && log.length === 2) {
          assert.equal(renderScene.background, null);
          assert.equal(this.autoClear, false);
        }
        log.push('main');
        renderScene.onAfterRender(this, renderScene, camera);
      },
    };
    pass.draw(() => {
      renderer.render(scene, main);
      renderer.render(scene, main); // Later HDR passes must not redraw the far pass.
    });
    assert.deepEqual(log, ['far','depth','main','main']);
    assert.equal(renderer.autoClear, true);
    assert.equal(renderer.info.autoReset, !target);
    assert.equal(resets, target ? 0 : 1);
    assert.equal(renderer.shadowMap.needsUpdate, true);
    assert.equal(scene.background, background);
    assert.equal(sky.parent, scene);
    assert.equal(main.near, .1);
    assert.equal(main.far, 2600);
  }
  assert.equal(farCount, 2);
  pass.dispose();
});

test('day contrast defaults to HEAD, accepts setDayContrast, and declares authored-default evidence', () => {
  const scene = new THREE.Scene();
  const data = {chunkSize:100,buildings:[['way/1',30,30,0,20,20,40,0]]};
  const skyline = createFarSkyline(scene, data);
  assert.equal(skyline.getDayContrast(), 0);
  assert.equal(skyline.setDayContrast(2), 1);
  assert.equal(skyline.setDayContrast(0.4), 0.4);
  assert.equal(skyline.getDayContrast(), 0.4);
  const evidence = skyline.mesh.userData.evidence;
  assert.equal(evidence.colourSource, 'authored-default');
  assert.equal(evidence.addedBytes, 0);
  assert.equal(skyline.mesh.geometry.getAttribute('position').count, 24);
  assert.equal(skyline.mesh.geometry.index.count, 36);
  assert.equal(skyline.mesh.userData.derivedFrom, undefined);
  skyline.dispose();
});
