import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { contactGrade, contactOpacity, createContactShadows } from '../src/contact-shadows.mjs';
import { prepareRoadSection, roadBandGeometry } from '../src/road-sections.mjs';
import { compileTrafficRoad, createTrafficSystem } from '../src/traffic-system.mjs';
import { createStreetscapeKit } from '../src/streetscape-details.mjs';
import { disposeTree } from '../src/world.mjs';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-4, `${actual} ≈ ${expected}`);
const instance = (mesh, index) => {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  return matrix;
};
const position = (matrix, x = 0, z = 0) => new THREE.Vector3(x, 0, z).applyMatrix4(matrix);
const tree = { x: 0, y: 2, z: 20, yaw: 0, width: 2, gradeX: .1, gradeZ: 0 };

function fixture() {
  const root = new THREE.Group(), playerRoot = new THREE.Object3D(), bikeRoot = new THREE.Object3D();
  const shadows = createContactShadows(root, 140);
  const frame = {
    npcs: [], player: { groundY: 16 }, playerRoot, bikeRoot, traffic: { forEachContact() {} },
    surfaceAt: (x, z, y) => y, time: 'day', weather: 'clear', sunIntensity: 2.1,
  };
  playerRoot.visible = false;
  bikeRoot.visible = false;
  return { root, frame, shadows, sync: () => shadows.sync(frame) };
}

test('shared batches follow visible actors, exact ground height, heading and rebased tree anchors', t => {
  const { root, frame, shadows, sync } = fixture();
  t.after(shadows.dispose);
  const npc = new THREE.Object3D();
  npc.position.set(0, 2, 20);
  frame.npcs = [{ root: npc }];
  frame.playerRoot.position.set(0, 17, 20);
  frame.playerRoot.visible = true;
  frame.playerRoot.rotation.y = Math.PI / 2;
  shadows.register('tile', new THREE.Group(), [tree]);
  // Deliberately hand back the other floor at one sample. It cannot tilt the card.
  frame.surfaceAt = (x, z, y) => x > 0 ? (y === 2 ? 16 : 2) : y;
  sync();
  const movers = root.getObjectByName('contact-shadow-movers');
  const trees = root.getObjectByName('contact-shadow-trees');
  assert.equal(movers.count, 2);
  assert.equal(trees.count, 1);
  assert.deepEqual(contactGrade(0, 2, 20, frame.surfaceAt), { gradeX: 0, gradeZ: 0 });
  near(position(instance(movers, 0), .5).y, 2.025);
  near(position(instance(movers, 1), .5).y, 16.025);
  near(position(instance(movers, 1), 0, .5).x, .65);
  near(position(instance(trees, 0), .5).y, 2.125);
  root.position.set(-2048, 0, 4096);
  root.updateMatrixWorld(true);
  for (const mesh of [trees, movers]) {
    const render = position(instance(mesh, 0)).applyMatrix4(mesh.matrixWorld);
    near(render.x, -2048);
    near(render.z, 4116);
  }
  npc.visible = false;
  frame.bikeRoot.visible = true;
  frame.bikeRoot.position.copy(frame.playerRoot.position);
  sync();
  assert.equal(movers.count, 1);
  near(position(instance(movers, 0), 0, .5).z, 21.375);
  frame.bikeRoot.visible = frame.playerRoot.visible = false;
  frame.npcs = [];
  sync();
  assert.equal(movers.count, 0);
  assert.equal(movers.visible, false);
});

test('real traffic shadows track rendered cars on stacked road grades and clear on eviction', t => {
  const { root, frame, shadows, sync } = fixture();
  const traffic = createTrafficSystem({ worldRoot: root });
  t.after(() => { traffic.dispose(); shadows.dispose(); });
  frame.traffic = traffic;
  const entry = { originX: 0, originZ: 0 };
  const road = prepareRoadSection({
    id: '5', kind: 'primary', width: 10, sourceTags: {}, sourceLength: 160, stations: [0, 160],
    points: [{ x: 0, y: 2, z: 0 }, { x: 0, y: 10, z: 160 }],
  }, entry);
  const band = road.crossSection.bands[0];
  const ground = roadBandGeometry(road, band, entry), deck = ground.clone().translate(0, 14, 0);
  t.after(() => { ground.dispose(); deck.dispose(); });
  traffic.register('bottom', [compileTrafficRoad(entry, road, ground)]);
  traffic.register('top', [compileTrafficRoad(entry, { ...road, id: '6', bridge: true }, deck)]);
  const advance = () => {
    traffic.sync({ cameraWorld: { x: 0, z: 80 }, renderOriginX: 1024, renderOriginZ: -1024 });
    sync();
  };
  const movers = root.getObjectByName('contact-shadow-movers'), body = root.getObjectByName('traffic-body');
  for (const elapsed of [0, 1.2]) {
    traffic.update(elapsed);
    advance();
    assert.equal(movers.count, body.count);
    const levels = new Set();
    for (let i = 0; i < movers.count; i++) {
      const shadow = instance(movers, i), car = instance(body, i);
      const p = position(shadow);
      const base = new THREE.Vector3(0, -.5, 0).applyMatrix4(car);
      near(p.x, base.x + 1024);
      near(p.z, base.z - 1024);
      near(p.y, base.y + .007);
      const deckHeight = p.y > 14 ? 14 : 0;
      levels.add(deckHeight);
      for (const end of [-.5, .5]) {
        const edge = position(shadow, 0, end);
        near(edge.y, 2 + .05 * edge.z + band.y + deckHeight + .025);
      }
    }
    assert.deepEqual([...levels].sort(), [0, 14]);
  }
  traffic.unregister('top');
  advance();
  assert.ok(movers.count > 0);
  for (let i = 0; i < movers.count; i++) assert.ok(position(instance(movers, i)).y < 14);
  traffic.unregister('bottom');
  advance();
  assert.equal(movers.count, 0);
});

test('street tree shadows sit on the planter top and stay within its footprint', t => {
  const { root, shadows, sync } = fixture();
  const kit = createStreetscapeKit({
    surfaces: { texture: () => null },
    createMaterial: color => new THREE.MeshLambertMaterial({ color }),
  });
  const entry = { key: 'verge', terrain: { size: 200 }, originX: 100, originZ: -100, group: new THREE.Group() };
  entry.roads = [prepareRoadSection({
    id: '1', kind: 'primary', width: 8, sourceLength: 170, stations: [0, 170],
    points: [{ x: 110, z: -40, y: 10 }, { x: 280, z: -40, y: 10 }],
  }, entry)];
  t.after(() => { disposeTree(entry.group); kit.dispose(); shadows.dispose(); });
  const street = kit.buildChunkDetails(entry, { heightAt: () => 10 });
  const trunks = street.group.getObjectByName('streetscape-trunk');
  assert.ok(trunks.count > 0);
  shadows.register(entry.key, entry.group, street.treeContacts);
  sync();
  const trees = root.getObjectByName('contact-shadow-trees');
  assert.equal(trees.count, trunks.count);
  for (let i = 0; i < trees.count; i++) {
    const trunkBase = new THREE.Vector3(0, -.5, 0).applyMatrix4(instance(trunks, i));
    const shadow = instance(trees, i), center = position(shadow);
    near(center.x, trunkBase.x + entry.originX);
    near(center.z, trunkBase.z + entry.originZ);
    near(center.y, 10.345);
    near(center.y, trunkBase.y + .025);
    assert.ok(position(shadow, .5).distanceTo(center) < 1.35 / 2);
  }
});

test('daylight, weather and directional coverage modulate opacity without extra lights or passes', () => {
  const { root, frame, shadows, sync } = fixture();
  frame.playerRoot.visible = true;
  shadows.register('tile', new THREE.Group(), [tree]);
  sync();
  const meshes = root.children.filter(mesh => mesh.visible);
  assert.equal(meshes.length, 2);
  assert.equal(root.children.filter(o => o.isPointLight).length, 0);
  const [movers, trees] = meshes;
  assert.equal(movers.material, trees.material);
  assert.ok(meshes.every(m => m.frustumCulled && !m.castShadow && !m.receiveShadow && m.userData.decorativeVisual));
  assert.equal(new THREE.Raycaster().intersectObject(root, true).length, 0);
  const { strength, shadowWeight } = movers.material.uniforms;
  const day = strength.value;
  assert.equal(shadowWeight.value, 0);
  frame.directionalMatrix = new THREE.Matrix4();
  frame.weather = 'rain'; sync();
  assert.ok(shadowWeight.value > 0 && strength.value < day);
  frame.time = 'night'; frame.weather = 'clear'; frame.sunIntensity = .26; sync();
  assert.ok(strength.value > 0 && strength.value < day * .5);
  assert.ok(contactOpacity('sunset', 'clear', 1.8) > strength.value);
  assert.ok(contactOpacity('day', 'mist', 2.1) < day);
  const blend = { a: 'night', b: 'sunset', weight: .5 };
  const transition = contactOpacity('night', 'clear', 1, blend);
  assert.equal(transition, contactOpacity('sunset', 'clear', 1, blend));
  assert.ok(contactOpacity('night', 'clear', 1) < transition && transition < contactOpacity('sunset', 'clear', 1));
  shadows.dispose();
});

test('ten chunk reloads release instance buffers and ten world disposals release shared resources once', () => {
  for (let world = 0; world < 10; world++) {
    const { root, frame, shadows, sync } = fixture();
    const mover = root.getObjectByName('contact-shadow-movers');
    let geometryDisposals = 0, materialDisposals = 0, meshDisposals = 0;
    mover.geometry.addEventListener('dispose', () => geometryDisposals++);
    mover.material.addEventListener('dispose', () => materialDisposals++);
    mover.addEventListener('dispose', () => meshDisposals++);
    for (let tile = 0; tile < 10; tile++) {
      const group = new THREE.Group();
      shadows.register('tile', group, [tree]); sync();
      const batch = root.getObjectByName('contact-shadow-trees');
      batch.addEventListener('dispose', () => meshDisposals++);
      group.visible = false; sync();
      shadows.unregister('tile'); sync();
      assert.equal(root.getObjectByName('contact-shadow-trees'), undefined);
      assert.equal(meshDisposals, tile + 1);
    }
    frame.bikeRoot.visible = true;
    sync();
    shadows.dispose(); shadows.dispose();
    assert.equal(root.children.length, 0);
    assert.deepEqual([geometryDisposals, materialDisposals, meshDisposals], [1, 1, 11]);
  }
});
