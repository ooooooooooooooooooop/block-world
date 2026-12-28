import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorld } from '../src/world.mjs';
import { MOVE_SPEED, WALK_SPEED } from '../src/motion.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { VENUES } from '../src/venue-registry.mjs';
import { readFileSync } from 'node:fs';
import { streetPlayControls } from '../src/game-hud.mjs';
import { resolveUnifiedInteractionFrame } from '../src/actor-interaction.mjs';
import { crossedStaticDoor, doorCoordinates, evaluateThresholdExit, rearmStaticDoor } from '../src/walk-safety.mjs';

async function doorwayWorld(t, start, restoreStart = false) {
  const oldDocument = globalThis.document;
  const drawing = new Proxy({}, { get: (_, key) => key === 'measureText' ? () => ({width: 20})
    : () => ({ addColorStop() {} }) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => { globalThis.document = oldDocument; });
  const chunkSize = 1024;
  const key = Math.floor(start.x / chunkSize) + '_' + Math.floor(start.z / chunkSize);
  const chunks = {};
  for (const k of new Set(restoreStart ? ['-3_0', key] : [key])) {
    chunks[k] = JSON.parse(readFileSync(new URL('../data/chunks/' + k + '.json', import.meta.url)));
  }
  const {terrain, roadSections} = JSON.parse(readFileSync(new URL('../data/world-manifest.json', import.meta.url)));
  const manifest = { schemaVersion: 1, chunkSize, terrain, roadSections, start, chunks };
  const canvas = { style: {}, width: 800, height: 600,
    ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } } };
  const rendererFactory = () => ({
    shadowMap: {}, xr: { enabled: false }, capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } },
    getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    getClearColor: color => color.setHex(0), render() {},
    setRenderTarget() {}, clearDepth() {}, setPixelRatio() {}, setSize() {}, dispose() {},
  });
  const sourceModelFactory = options => createSourceModelKit({ ...options, loadModels: async () => ({
    catalog: { models: [], sites: [] }, dispose() {},
  }) });
  const world = await createWorld({ canvas, manifest, rendererFactory, sourceModelFactory,
    visualDetails: { renderPages: true } });
  t.after(world.dispose);
  // The Wuyi spawn override replaces manifest.start and loads -3_0 first.
  if (restoreStart) assert.ok(await world.restore(start));
  return world;
}

const walkFrames = frames => Math.ceil(frames * MOVE_SPEED / WALK_SPEED);
const originalDoors = ['pozi-noodles', 'xiangjiang-dealership'];
for (const id of [...originalDoors, 'wuyi-fashion', 'youlan-tea']) {
  test(id + ': continuous street approach, release, enter, turn, exit and re-enter without a button', async t => {
    let now = 1000;
    t.mock.method(performance, 'now', () => now);
    const {door} = VENUES.find(v => v.id === id);
    const start = {
      x: door.x + 2 * Math.sin(door.yaw), z: door.z + 2 * Math.cos(door.yaw), yaw: -door.yaw,
    };
    const directReturn = !originalDoors.includes(id);
    const world = await doorwayWorld(t, start, directReturn);
    const pose = () => doorCoordinates(door, world.getTravelState());
    const snap = () => world.getVenueInteraction();
    let buttonFrames = 0;
    function step(input = {}) {
      now += 1000 / 60;
      world.update(1 / 60, input);
      const venue = snap();
      assert.equal(venue?.venue.id, id);
      if (venue.inside) return;
      const {candidates} = resolveUnifiedInteractionFrame({venue, from: world.getTravelState()});
      const {buttons} = streetPlayControls({venue});
      const hasEnter = item => item.action === 'venue-enter';
      if (candidates.some(hasEnter) || buttons.some(hasEnter)) buttonFrames++;
    }
    const approach = () => step({forward: 1, yawDelta: -door.yaw - world.getTravelState().yaw});
    function walkIn() {
      for (let i = 0; i < 60 && !snap().inside; i++) approach();
      assert.equal(snap().inside, true);
      assert.ok(pose().s <= -.20);
    }
    assert.ok(Math.abs(pose().s - 2) < 1e-6);
    for (let i = 0; i < walkFrames(60) && pose().s > .12; i++) approach();
    // Finish the last brisk-frame distance before releasing at the slower pace.
    for (let i = 1; i < Math.round(MOVE_SPEED / WALK_SPEED); i++) approach();
    // Release the key and let normal velocity damping settle.
    for (let i = 0; i < 15; i++) step();
    const stopped = pose();
    assert.ok(Math.abs(stopped.s) < .05, JSON.stringify(stopped));
    for (let i = 0; i < 60; i++) {
      step();
      assert.equal(snap().autoPortalReason, 'neutral');
      assert.deepEqual(pose(), stopped);
    }
    walkIn();
    step({yawDelta: -world.getVenueEntryDiagnostics().entryYaw});
    for (let i = 0; i < 45; i++) step({forward: 1});
    const indoor = {...snap().position};
    for (let i = 0; i < 60; i++) {
      step();
      assert.equal(snap().inside, true);
      assert.deepEqual(snap().position, indoor);
    }
    step({yawDelta: Math.PI});
    for (let i = 0; i < 120 && snap().inside; i++) step({forward: 1});
    const exit = pose();
    assert.ok(Math.abs(exit.s - .45) < 1e-6, JSON.stringify(exit));
    const exitedAt = now;
    let frames = 0;
    while (snap().autoPortalReason === 'cooldown' && frames < 80) {
      assert.equal(snap().autoPortalEligible, false);
      step();
      frames++;
    }
    assert.ok(now - exitedAt >= 1200 - 1e-6 && frames <= 73);
    assert.equal(buttonFrames, 0);
    if (directReturn) {
      for (let i = 0; i < 20; i++) step();
      assert.deepEqual(pose(), exit);
    } else {
      for (let i = 0; i < 12; i++) step({forward: -1, yawDelta: -door.yaw - world.getTravelState().yaw});
      assert.ok(pose().s > .45);
    }
    const ready = snap().autoPortalReason;
    for (let i = 0; i < 45 && !snap().inside && pose().s > -.25; i++) approach();
    t.diagnostic(JSON.stringify({id, exit, cooldownFrames: frames, ready, inside: snap().inside, buttonFrames, reentry: pose()}));
    assert.equal(ready, 'approach');
    assert.equal(snap().inside, true);
    assert.equal(buttonFrames, 0);
  });
}

for (const id of originalDoors) {
  test(id + ' A1-A3: stand, walk in, walk out and rearm', async t => {
    let now = 1000;
    t.mock.method(performance, 'now', () => now);
    const venue = VENUES.find(v => v.id === id);
    const { door } = venue;
    const world = await doorwayWorld(t, door);
    const pose = () => doorCoordinates(door, world.getTravelState());
    const snap = () => world.getVenueInteraction();
    const step = (input = {}) => { now += 1000 / 60; world.update(1 / 60, input); };
    for (let i = 0; i < 60; i++) {
      step();
      assert.equal(snap()?.autoPortalReason, 'neutral', JSON.stringify({pose: pose(), reason: snap()?.autoPortalReason, blocked: world.getTravelState().blocked}));
      assert.equal(Math.hypot(pose().s, pose().u), 0);
      assert.ok(!streetPlayControls({venue: snap()}).buttons.some(b => b.action === 'venue-enter'));
    }
    const walkIn = () => {
      for (let i = 0; i < 40 && !snap()?.inside; i++) {
        const before = pose();
        step({forward: 1, yawDelta: -door.yaw - world.getTravelState().yaw});
        if (snap()?.inside) {
          assert.ok(before.s > -.20 && pose().s <= -.20);
          assert.equal(snap().venue.id, id);
          t.diagnostic(JSON.stringify({id, before, after: pose()}));
          return;
        }
      }
      assert.fail(JSON.stringify({pose: pose(), blocked: world.getTravelState().blocked}));
    };
    walkIn();
    const yaw = world.getVenueEntryDiagnostics().entryYaw;
    step({yawDelta: -yaw});
    for (let i = 0; i < 60; i++) step();
    assert.equal(snap().inside, true);
    for (let i = 0; i < 45; i++) step({forward: 1});
    for (let i = 0; i < 120 && snap()?.inside; i++) {
      const {x, z} = snap().position;
      step({forward: z - venue.interior.entrance.z, right: -x});
    }
    assert.equal(snap()?.autoPortalReason, 'cooldown');
    for (let i = 0; i < 10; i++) step({forward: -1});
    world.stopMovement();
    assert.ok(pose().s >= .45);
    assert.equal(snap()?.autoPortalReason, 'cooldown');
    now += 1200;
    step();
    assert.equal(snap()?.autoPortalReason, 'approach');
    walkIn();
    assert.equal(world.insideVenue, true);
    assert.equal(world.exitVenue({explicit: true}), true);
    assert.equal(world.insideVenue, false);
    // Move into the neutral strip during cooldown, then leave the candidate
    // laterally. Re-entering at the same s must now be armed.
    for (let i = 0; i < walkFrames(9); i++) step({forward: 1});
    world.stopMovement();
    now += 1200;
    step();
    assert.equal(snap()?.autoPortalReason, 'not-armed');
    assert.equal(snap().visible, false);
    assert.equal(snap().autoPortalEligible, false);
    for (let i = 0; i < walkFrames(45) && pose().u <= 1.35; i++) step({right: 1});
    assert.ok(pose().u > 1.35);
    const lateral = snap();
    if (lateral) {
      assert.equal(lateral.doorSource, 'osm-dynamic');
      assert.equal(lateral.visible, true);
    }
    world.stopMovement();
    for (let i = 0; i < 30 && pose().u > 1; i++) step({right: -1});
    assert.equal(snap()?.autoPortalReason, 'neutral');
  });
}

test('A2: single plane, direction, displacement, time and lateral limits', () => {
  for (const fps of [10, 30, 60, 120, 144]) {
    const dt = 1 / fps;
    const hit = (prevS, s, u = 0, elapsed = dt, armed = true, now = 2) =>
      crossedStaticDoor('static-authored', {armed, cooldownUntilSec: 2}, now, prevS, {s, u}, elapsed);
    assert.ok(hit(-.20 + .151 * dt, -.20, 1.05));
    assert.ok(hit(-.20 + .10 * dt, -.20));
    assert.ok(!hit(-.20 + .00005, -.20));
    assert.ok(!hit(-.20, -.21));
    assert.ok(!hit(-.21, -.19));
    assert.ok(!hit(0, -.19));
    assert.ok(!hit(0, -.20, -1.051));
    assert.ok(!hit(0, -.20, 0, 1e-4));
    assert.ok(!hit(0, -.20, 0, dt, false));
    assert.ok(!hit(0, -.20, 0, dt, true, 1.999));
  }
});

test('A3: rearm beyond candidate window and stationary indoor threshold', () => {
  const state = {armed: false, cooldownUntilSec: 1.2};
  for (const u of [-1.351, 1.351]) {
    assert.ok(!rearmStaticDoor(state, {s: 0, u}, 1.199));
    assert.ok(rearmStaticDoor(state, {s: 0, u}, 1.2));
  }
  assert.ok(!rearmStaticDoor(state, {s: .449, u: 1.35}, 1.2));
  assert.ok(!rearmStaticDoor(state, {s: .45 - 1e-12, u: 0}, 1.199));
  assert.ok(rearmStaticDoor(state, {s: .45 - 1e-12, u: 0}, 1.2));
  assert.ok(rearmStaticDoor(state, {s: .45, u: 0}, 1.2));
  const door = {x: 0, z: 0};
  for (let i = 0; i < 60; i++) {
    assert.ok(!evaluateThresholdExit({armed: true}, door, door, null).shouldExit);
  }
});
