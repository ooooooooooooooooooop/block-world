import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import streetLife from '../data/street-life.json' with { type: 'json' };
import { VENUES } from '../src/venue-registry.mjs';
import { createVenueInstance, createVenueTransitionController } from '../src/venue-runtime.mjs';
import { createVehicleModel } from '../src/vehicle-models.mjs';

function outside(venue, lateral = 0.35, forward = 1.8) {
  const { x, z, yaw } = venue.door;
  return { x: x + lateral * Math.cos(yaw) + forward * Math.sin(yaw), y: 10,
    z: z - lateral * Math.sin(yaw) + forward * Math.cos(yaw) };
}

function setupController(checkOutdoorSafe = () => true, options) {
  let now = 0;
  const controller = createVenueTransitionController({ checkOutdoorSafe, now: () => now, ...options });
  return {
    controller,
    advance: () => { now += 501; },
    enter(venue, instance, entry = outside(venue)) {
      const ticket = controller.beginEnter({ portalId: venue.portalId, position: entry, active: true });
      assert.ok(ticket);
      assert.equal(controller.state, 'preparing');
      assert.deepEqual(controller.completeEnter(ticket, instance, entry), instance.entrance);
      assert.equal(controller.state, 'inside');
    },
  };
}

function moveToStation(controller, station) {
  controller.moveIndoor({ x: 0, z: station.position.z - controller.position.z });
  controller.moveIndoor({ x: station.position.x - controller.position.x, z: 0 });
}

function moveToExit(controller) {
  const { entrance } = controller.instance;
  controller.moveIndoor({ x: -controller.position.x, z: 0 });
  controller.moveIndoor({ x: 0, z: entrance.z - controller.position.z });
}

test('registry covers five venue types and uses the existing anchors and authored offsets', () => {
  assert.deepEqual(VENUES.map(v => v.id), [
    'wuyi-fashion', 'xingcheng-barber', 'youlan-tea', 'pozi-noodles',
    'wuyi-dealership', 'xiangjiang-dealership', 'taiping-dealership',
  ]);
  assert.equal(new Set(VENUES.map(v => v.kind)).size, 5);
  assert.equal(new Set(VENUES.map(v => v.portalId)).size, 7);
  assert.equal(VENUES[0].anchorId, VENUES[2].anchorId);
  assert.ok(Math.hypot(VENUES[0].door.x - VENUES[2].door.x, VENUES[0].door.z - VENUES[2].door.z) > 5);
  for (const venue of VENUES) {
    const anchor = streetLife.spots.find(spot => spot.id === venue.anchorId);
    assert.ok(anchor);
    assert.equal(venue.estimated, true);
    assert.equal(venue.interiorSource, 'authored-local');
    assert.equal(venue.door.yaw, anchor.yaw);
    assert.equal(venue.door.y, undefined);
    assert.ok(Math.hypot(venue.door.x - anchor.x, venue.door.z - anchor.z) < 10);
    assert.ok(venue.outdoorReturnPoints.length >= 3);
    for (const p of venue.outdoorReturnPoints) {
      assert.ok((p.x - venue.door.x) * Math.sin(venue.door.yaw)
        + (p.z - venue.door.z) * Math.cos(venue.door.yaw) > 0);
    }
  }
});

for (const venue of VENUES) {
  test(`${venue.id} builds an isolated room, slides at solids and issues a local service token`, t => {
    const room = createVenueInstance(THREE, { venueId: venue.id });
    t.after(room.dispose);
    assert.ok(room.scene.isScene);
    assert.equal(room.root.parent, room.scene);
    let lights = 0;
    room.scene.traverse(node => {
      assert.equal(node.userData.renderDomain, 'mutable-slot', node.name);
      if (node.isPointLight) lights++;
    });
    assert.equal(lights, 0);
    assert.equal(room.root.children.filter(node => node.name === 'clerk').length, 1);
    for (const kind of venue.displayKinds ?? []) assert.ok(room.root.getObjectByName(kind));
    const radius = 0.32;
    const slider = room.resolveIndoorMove(room.entrance, { x: 40, z: -0.22 }, radius);
    assert.ok(Math.abs(slider.x - (venue.interior.width / 2 - 0.08 - radius)) < 0.001);
    assert.ok(Math.abs(slider.z - (room.entrance.z - 0.22)) < 0.001);
    const blocked = room.resolveIndoorMove(room.entrance, { x: 0, z: -30 }, radius);
    assert.ok(Math.abs(blocked.z - (venue.interior.counterZ + 0.41 + radius)) < 0.001);
    const door = room.resolveIndoorMove(room.entrance, { x: 0, z: 20 }, radius);
    assert.ok(door.z < venue.interior.depth / 2 - radius);

    const fallback = venue.outdoorReturnPoints[0];
    const { controller, enter, advance } = setupController(p =>
      p.x === fallback.x && p.z === fallback.z ? { ...p, y: 11 } : false);
    t.after(controller.dispose);
    const entry = outside(venue);
    assert.equal(controller.beginEnter({ portalId: venue.portalId, position: entry }), null);
    assert.equal(controller.beginEnter({ portalId: venue.portalId, position: outside(venue, 0, -1), active: true }), null);
    enter(venue, room, entry);
    assert.equal(controller.issueServiceToken(), null);
    assert.equal(controller.exit({ active: true }), null, 'cooldown after entry');
    advance();
    assert.equal(controller.exit(), null, 'requires input edge for exit');
    const station = room.stations[0];
    moveToStation(controller, station);
    assert.equal(room.getStation(station.id), station);
    assert.equal(room.findStation(controller.position), station);
    assert.equal(controller.issueServiceToken('other-station'), null);
    const token = controller.issueServiceToken(station.id);
    assert.deepEqual(token, { venueId: venue.id, stationId: station.id, generation: 1 });
    assert.equal(controller.validateServiceToken({ ...token }), false);
    assert.equal(controller.validateServiceToken(token), true);
    assert.equal(controller.exit({ active: true }), null, 'exit is available at the door');
    moveToExit(controller);
    assert.equal(controller.validateServiceToken(token), false);
    moveToStation(controller, station);
    const nextToken = controller.issueServiceToken(station.id);
    assert.notEqual(nextToken, token);
    assert.equal(controller.validateServiceToken(token), false);
    moveToExit(controller);
    assert.deepEqual(controller.exit({ active: true }), { ...fallback, y: 11 });
    assert.equal(controller.state, 'outside');
    assert.equal(room.disposed, true);
    assert.equal(controller.beginEnter({ portalId: venue.portalId, position: entry, active: true }), null);
  });
}

test('oblique motion sweeps and slides along the rotated display plinth', t => {
  const room = createVenueInstance(THREE, { venueId: 'wuyi-dealership' });
  t.after(room.dispose);
  const box = room.colliders.find(item => item.id === 'showcase-plinth');
  const toRoom = (x, z) => ({ x: x * box.cos + z * box.sin, z: -x * box.sin + z * box.cos });
  const start = toRoom(box.halfX + 0.8, 0);
  const end = room.resolveIndoorMove({ x: box.x + start.x, z: box.z + start.z },
    toRoom(-3, 0.6), 0.32);
  const dx = end.x - box.x, dz = end.z - box.z;
  assert.ok(Math.abs(dx * box.cos - dz * box.sin - (box.halfX + 0.32)) < 0.001);
  assert.ok(Math.abs(dx * box.sin + dz * box.cos - 0.6) < 0.001);
});

test('clerk goes through gaze, serve, handoff and reset once for a held request', t => {
  const room = createVenueInstance(THREE, { venueId: 'youlan-tea' });
  t.after(room.dispose);
  const player = room.stations[0].position;
  const phases = [room.clerkState];
  for (let i = 0; i < 30; i++) {
    room.update(0.1, player, { serving: true });
    if (room.clerkState !== phases.at(-1)) phases.push(room.clerkState);
  }
  assert.deepEqual(phases, ['idle', 'gaze', 'serve', 'handoff', 'reset', 'gaze']);
  for (let i = 0; i < 5; i++) room.update(0.1, room.entrance);
  assert.equal(room.clerkState, 'idle');
});

test('exit rechecks the original location, same-side candidates and previously verified fallback', t => {
  const venue = VENUES[0];
  const verified = outside(venue, -0.64, 1.68);
  const attempts = [];
  let allowed = verified;
  const { controller, enter, advance } = setupController(point => {
    assert.equal(controller.state, 'returning');
    attempts.push(point);
    return allowed?.x === point.x && allowed?.z === point.z ? { ...point, y: 12 } : false;
  });
  t.after(controller.dispose);
  const build = () => createVenueInstance(THREE, { venueId: venue.id });
  enter(venue, build(), verified);
  advance();
  assert.deepEqual(controller.exit({ active: true }), { ...verified, y: 12 });
  assert.deepEqual(attempts.splice(0), [verified]);

  advance();
  const room = build();
  const original = outside(venue);
  enter(venue, room, original);
  advance();
  allowed = null;
  assert.equal(controller.exit({ active: true }), null);
  assert.equal(controller.state, 'inside');
  assert.equal(controller.instance, room);
  assert.equal(room.disposed, false);
  const { y, ...verifiedXZ } = verified;
  for (const [index, expected] of [original, ...venue.outdoorReturnPoints, { ...verifiedXZ, y: 12 }].entries()) {
    assert.deepEqual(attempts[index], expected);
  }
  assert.equal(attempts.length, 6);
  attempts.length = 0;
  allowed = verified;
  assert.deepEqual(controller.exit({ active: true }), { ...verified, y: 12 });
  assert.equal(attempts.length, 6);
  assert.equal(room.disposed, true);

  advance();
  enter(venue, build(), original);
  advance();
  attempts.length = 0;
  allowed = venue.outdoorReturnPoints[1];
  assert.deepEqual(controller.exit({ active: true }), { ...allowed, y: 12 });
  assert.deepEqual(attempts, [original, ...venue.outdoorReturnPoints.slice(0, 2)]);
});

test('cancelled and stale preparations dispose late rooms without replacing a newer venue', t => {
  const [first, second] = VENUES;
  const { controller, enter, advance } = setupController();
  t.after(controller.dispose);
  const entry = outside(first);
  const pending = () => controller.beginEnter({ portalId: first.portalId, position: entry, active: true });
  const build = () => createVenueInstance(THREE, { venueId: first.id });
  const stale = pending();
  assert.equal(controller.cancelEnter(stale), true);
  const ticket = pending();
  const walkedAway = build();
  assert.equal(controller.completeEnter(ticket, walkedAway, outside(first, 0, 5)), null);
  assert.equal(walkedAway.disposed, true);
  const third = pending();
  const originalRoom = build();
  controller.completeEnter(third, originalRoom, entry);
  moveToStation(controller, originalRoom.stations[0]);
  const token = controller.issueServiceToken(originalRoom.stations[0].id);
  assert.equal(controller.validateServiceToken(token), true);
  moveToExit(controller);
  advance();
  controller.exit({ active: true });
  advance();
  const next = createVenueInstance(THREE, { venueId: second.id });
  enter(second, next);
  const late = build();
  assert.equal(controller.completeEnter(stale, late, entry), null);
  assert.equal(late.disposed, true);
  assert.equal(controller.instance, next);
  assert.equal(controller.validateServiceToken(token), false);
});

test('a failing second vehicle build releases the first model and the room fixtures', () => {
  let modelDisposals = 0, modelCalls = 0;
  const modelGeometry = new THREE.BoxGeometry();
  const modelMaterial = new THREE.MeshBasicMaterial();
  const mesh = new THREE.Mesh(modelGeometry, modelMaterial);
  const owned = [];
  const track = Base => class extends Base {
    constructor(...args) {
      super(...args);
      const entry = { disposed: 0 };
      this.addEventListener('dispose', () => entry.disposed++);
      owned.push(entry);
    }
  };
  const three = {
    ...THREE,
    BoxGeometry: track(THREE.BoxGeometry),
    MeshBasicMaterial: track(THREE.MeshBasicMaterial),
    MeshStandardMaterial: track(THREE.MeshStandardMaterial),
  };
  assert.throws(() => createVenueInstance(three, {
    venueId: 'wuyi-dealership',
    createVehicleModel() {
      if (++modelCalls === 2) throw new Error('second model failed');
      return { root: mesh, dispose() {
        modelDisposals++;
        modelGeometry.dispose();
        modelMaterial.dispose();
      } };
    },
  }), /second model failed/);
  assert.equal(modelDisposals, 1);
  assert.equal(mesh.parent, null);
  assert.ok(owned.length > 1);
  assert.ok(owned.every(entry => entry.disposed === 1));
});

test('30 complete visits release all owned geometry, materials and real vehicle models exactly once', t => {
  const { controller, enter, advance } = setupController();
  t.after(controller.dispose);
  const total = { geometry: 0, material: 0, model: 0 };
  const released = { ...total };
  function watch(item, kind) {
    total[kind]++;
    item.addEventListener('dispose', () => released[kind]++);
  }
  function createModel(kind) {
    const model = createVehicleModel(kind);
    total.model++;
    return { root: model.root, dispose() { released.model++; model.dispose(); } };
  }
  for (let i = 0; i < 30; i++) {
    const venue = VENUES[i % VENUES.length];
    const room = createVenueInstance(THREE, { venueId: venue.id, createVehicleModel: createModel });
    const geometries = new Set(), materials = new Set();
    room.scene.traverse(node => {
      if (node.geometry) geometries.add(node.geometry);
      for (const material of [node.material].flat()) if (material) materials.add(material);
    });
    for (const item of geometries) watch(item, 'geometry');
    for (const item of materials) watch(item, 'material');
    enter(venue, room);
    advance();
    assert.ok(controller.exit({ active: true }));
    room.dispose();
    room.dispose();
    assert.deepEqual(released, total, `leak or double disposal on visit ${i + 1}`);
    assert.equal(room.scene.children.length, 0);
    assert.equal(room.root.children.length, 0);
    advance();
  }
  assert.ok(total.geometry >= 60 && total.material > 0 && total.model > 0);
});
