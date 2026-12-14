import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { prepareRoadSection, roadBandGeometry } from '../src/road-sections.mjs';
import { compileTrafficRoad, createTrafficSystem } from '../src/traffic-system.mjs';
import {poleSiteClear} from '../src/eye-level-streetscape.mjs';
import { createStreetscapeKit } from '../src/streetscape-details.mjs';
import { isDecorativeVisual, visibleObjectSubjects } from '../src/scene-subjects.mjs';
import { snapshotCameraOccluders } from '../src/camera-rig.mjs';
import { sweepActors, ACTOR_BODY } from '../src/actor-motion.mjs';
import { createWalkSurfaceIndex, walkSurface } from '../src/walk-spaces.mjs';
import { disposeTree, segmentHitsFurniture } from '../src/world.mjs';

const cameraWorld = { x: 4224, z: 4108 };
const kitFor = () => createStreetscapeKit({ surfaces: { texture: () => null },
  createMaterial: color => new THREE.MeshLambertMaterial({ color }) });

function tile(originX, sourceId = '51') {
  const entry = { key: String(originX), originX, originZ: 4096, terrain: { size: 128 },
    group: new THREE.Group(), roads: [], furniture: [] };
  entry.group.position.set(originX, 0, entry.originZ);
  const road = prepareRoadSection({ id: sourceId, kind: 'primary', width: 12, stations: [0, 256], sourceLength: 256,
    points: [{ x: 4096, y: 3, z: 4110 }, { x: 4352, y: 5.56, z: 4110 }] }, entry);
  entry.roads.push(road);
  const top = roadBandGeometry(road, road.crossSection.bands[0], entry);
  const record = compileTrafficRoad(entry, road, top);
  top.dispose();
  return { entry, record };
}

function bodyPositions(root, offset = [0, 0]) {
  root.updateMatrixWorld(true);
  const body = root.getObjectByName('traffic-body'), matrix = new THREE.Matrix4();
  return Array.from({ length: body.count }, (_, i) => {
    body.getMatrixAt(i, matrix);
    const point = new THREE.Vector3().setFromMatrixPosition(matrix).applyMatrix4(body.matrixWorld);
    return [point.x + offset[0], point.y, point.z + offset[1]];
  });
}

test('adjacent owned intervals hand off a moving vehicle independently of load order and floating origin', () => {
  const tiles = [tile(4096), tile(4224)];
  const make = order => {
    const root = new THREE.Group();
    const traffic = createTrafficSystem({ worldRoot: root, quality: 'high' });
    for (const i of order) traffic.register(tiles[i].entry.key, [tiles[i].record]);
    return { root, traffic };
  };
  const a = make([0, 1]), b = make([1, 0]);
  const offset = [4192, 4128];
  b.root.position.set(-offset[0], 0, -offset[1]);
  let crossed = false, last = [];
  for (let frame = 0; frame < 240; frame++) {
    a.traffic.sync({ cameraWorld, renderOriginX: 4096, renderOriginZ: 4096 });
    a.root.position.set(-4096, 0, -4096);
    b.traffic.sync({ cameraWorld, renderOriginX: offset[0], renderOriginZ: offset[1] });
    const positions = bodyPositions(a.root, [4096, 4096]);
    const relocated = bodyPositions(b.root, offset);
    assert.equal(positions.length, relocated.length);
    assert.ok(positions.length > 8);
    assert.equal(new Set(positions.map(p => p.join(','))).size, positions.length);
    positions.forEach((p, i) => p.forEach((value, j) => assert.ok(Math.abs(value - relocated[i][j]) < .00003)));
    for (const p of positions) if (p[0] >= 4224 && p[0] < 4224.2) {
      crossed ||= last.some(q => q[0] < 4224 && q[2] === p[2] && Math.abs(p[0] - q[0] - .18) < .00003);
    }
    last = positions;
    for (const world of [a, b]) world.traffic.update(.02);
  }
  assert.equal(crossed, true);
  for (const world of [a, b]) world.traffic.dispose();
});

test('traffic unregister clears the first frame and reuses instance buffers across 50 streaming cycles', () => {
  const root = new THREE.Group(), traffic = createTrafficSystem({ worldRoot: root, quality: 'low' });
  const batch = root.getObjectByName('traffic');
  const buffers = batch.children.map(m => m.instanceMatrix);
  const releases = new Map();
  for (const mesh of batch.children) for (const resource of [mesh, mesh.geometry, mesh.material]) {
    releases.set(resource, 0);
    resource.addEventListener('dispose', () => releases.set(resource, releases.get(resource) + 1));
  }
  const { entry, record } = tile(4096);
  for (let i = 0; i < 50; i++) {
    traffic.register(entry.key, [record]);
    for (const [mode, draws] of [['day', 2], ['sunset', 4], ['night', 4]]) {
      traffic.setTime(mode);
      traffic.sync({ cameraWorld });
      assert.equal(traffic.evidence().drawCalls, draws);
      assert.ok(traffic.evidence().vehicles > 0 && traffic.evidence().vehicles <= 24);
    }
    traffic.unregister(entry.key);
    assert.equal(traffic.evidence().vehicles, 0);
    assert.ok(batch.children.every(m => m.count === 0));
    traffic.sync({ cameraWorld });
    assert.equal(traffic.evidence().drawCalls, 0);
    assert.deepEqual(batch.children.map(m => m.instanceMatrix), buffers);
  }
  traffic.dispose();
  traffic.dispose();
  traffic.register(entry.key, [record]);
  assert.equal(root.children.length, 0);
  assert.equal(traffic.evidence().chunkCount, 0);
  assert.ok([...releases.values()].every(n => n === 1));
});

test('decorations leave walking, actor sweeps, camera occluders and photo subjects unchanged', () => {
  function snapshot(enabled) {
    const root = new THREE.Group();
    const { entry, record } = tile(4096);
    root.add(entry.group);
    const subject = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), new THREE.MeshBasicMaterial());
    subject.position.set(48, 4, 36);
    entry.group.add(subject);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(128, 128), new THREE.MeshBasicMaterial());
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(64, 3, 64);
    walkSurface(floor, { id: 'floor', public: true });
    entry.group.add(floor);
    const occluders = snapshotCameraOccluders(entry.group);
    const kit = kitFor();
    entry.streetscape = kit.buildChunkDetails(entry, { heightAt: () => 3, ecologyEnabled: enabled });
    kit.syncEcology([entry], { quality: 'high', cameraWorld, enabled });
    const traffic = createTrafficSystem({ worldRoot: root, enabled });
    traffic.register(entry.key, [record]);
    traffic.setTime('night');
    traffic.sync({ cameraWorld });
    root.updateMatrixWorld(true);
    const camera = new THREE.PerspectiveCamera(65, 1, .1, 200);
    camera.position.set(4144, 5, 4097);
    camera.lookAt(4144, 4, 4132);
    const photo = visibleObjectSubjects([{ objectId: 'building', roots: [subject] }], camera, root);
    assert.equal(photo.length, 1);
    const ray = new THREE.Raycaster(), matrix = new THREE.Matrix4();
    let visibleBatches = 0;
    root.traverse(mesh => {
      if (!mesh.name.startsWith('traffic-') && mesh.name !== 'streetscape-ecology') return;
      assert.ok(isDecorativeVisual(mesh) && mesh.userData.estimated);
      assert.ok(mesh.count > 0);
      visibleBatches++;
      mesh.getMatrixAt(0, matrix);
      const p = new THREE.Vector3().setFromMatrixPosition(matrix).applyMatrix4(mesh.matrixWorld);
      ray.set(p.add(new THREE.Vector3(0, 10, 0)), new THREE.Vector3(0, -1, 0));
      assert.equal(ray.intersectObject(mesh).length, 0);
    });
    assert.equal(visibleBatches, enabled ? 5 : 0);
    const walk = createWalkSurfaceIndex(entry.group);
    const from = { x: 4130, y: 3, z: 4105 }, to = { x: 4150, y: 3, z: 4105 };
    const npc = { ...ACTOR_BODY, id: 'npc', x: 4140, y: 3, z: 4105 };
    const result = { photo, occluders: occluders.map(o => o.mesh.uuid === subject.uuid ? 'subject' : 'floor'),
      walking: walk.evidence(), furniture: segmentHitsFurniture(entry, from, to),
      actorTrace: sweepActors(from, to, [npc]) };
    walk.dispose();
    traffic.dispose();
    disposeTree(entry.group);
    kit.dispose();
    return result;
  }
  assert.deepEqual(snapshot(true), snapshot(false));
});

test('pole cylinder clears deck underside and stays outside vehicle bands',()=>{
  const {entry}=tile(4096),road=entry.roads[0];
  assert.equal(poleSiteClear(entry,4120,4116.1,3,.2,5),false);
  assert.equal(poleSiteClear(entry,4120,4117,3,.2,5),true);
  road.bridge=true;
  assert.equal(poleSiteClear(entry,4120,4110,0,.2,5),false);
  assert.equal(poleSiteClear(entry,4120,4110,-6,.2,5),true);
});

test('estimated bridge edges follow the deck and piers reach clear ground',()=>{
  const {entry}=tile(4096),road=entry.roads[0],kit=kitFor();
  road.bridge=true;road.stations=[10,110];road.sourceLength=120;
  road.points[1].x=4196;
  const details=kit.buildChunkDetails(entry,{heightAt:()=>-3,eyeLevelStreetscape:false});
  const mesh=details.group.getObjectByName('streetscape-planter');
  assert.ok(mesh && mesh.count-mesh.userData.bridgeInstanceStart>=3);
  const matrix=new THREE.Matrix4();
  mesh.getMatrixAt(mesh.userData.bridgeInstanceStart,matrix);
  assert.ok(Math.abs(matrix.elements[9]-2.56)<1e-5);
  assert.ok(matrix.elements[5]>.75);
  mesh.getMatrixAt(mesh.userData.bridgeInstanceStart+2,matrix);
  assert.ok(Math.abs(matrix.elements[13]-matrix.elements[5]/2+3)<1e-5);
  disposeTree(entry.group);kit.dispose();
});

test('tagged arterial dashes follow the carriageway slope within the marking budget',()=>{
  const {entry}=tile(4096),road=entry.roads[0],kit=kitFor();
  road.sourceTags={lanes:'2',oneway:'yes'};
  const details=kit.buildChunkDetails(entry,{heightAt:()=>3,roadHeight:(r,x)=>3+(x-4096)*.01});
  const marks=details.group.getObjectByName('streetscape-crosswalk'),matrix=new THREE.Matrix4();
  assert.ok(marks && marks.count<=420);
  const dash=Array.from({length:marks.count},(_,i)=>{
    marks.getMatrixAt(i,matrix);return matrix.elements.slice();
  }).find(e=>Math.abs(e[9]-.03)<1e-5);
  assert.ok(dash);
  assert.ok(Math.abs(dash[13]-(3+dash[12]*.01+.025))<1e-5);
  disposeTree(entry.group);kit.dispose();
});
