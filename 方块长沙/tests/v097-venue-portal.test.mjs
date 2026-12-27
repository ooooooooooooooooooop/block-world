import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorld } from '../src/world.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { VENUES } from '../src/venue-registry.mjs';
import { readFileSync } from 'node:fs';
import { streetPlayControls } from '../src/game-hud.mjs';
import { crossedStaticDoor, doorCoordinates, evaluateThresholdExit, rearmStaticDoor } from '../src/walk-safety.mjs';

async function doorwayWorld(t, start) {
  const oldDocument = globalThis.document;
  const drawing = new Proxy({}, { get: (_, key) => key === 'measureText' ? () => ({width: 20})
    : () => ({ addColorStop() {} }) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => { globalThis.document = oldDocument; });
  const chunkSize = 1024;
  const key = Math.floor(start.x / chunkSize) + '_' + Math.floor(start.z / chunkSize);
  const chunk = JSON.parse(readFileSync(new URL('../data/chunks/' + key + '.json', import.meta.url)));
  const {terrain, roadSections} = JSON.parse(readFileSync(new URL('../data/world-manifest.json', import.meta.url)));
  const manifest = { schemaVersion: 1, chunkSize, terrain, roadSections, start, chunks: { [key]: chunk } };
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
  return world;
}

for (const id of ['pozi-noodles', 'xiangjiang-dealership']) {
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
    for (let i = 0; i < 9; i++) step({forward: 1});
    world.stopMovement();
    now += 1200;
    step();
    assert.equal(snap()?.autoPortalReason, 'not-armed');
    for (let i = 0; i < 45 && pose().u <= 1.35; i++) step({right: 1});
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

test('A2: single plane, direction, speed, time and lateral limits', () => {
  for (const fps of [10, 30, 60, 120, 144]) {
    const dt = 1 / fps;
    const hit = (prevS, s, u = 0, elapsed = dt, armed = true, now = 2) =>
      crossedStaticDoor('static-authored', {armed, cooldownUntilSec: 2}, now, prevS, {s, u}, elapsed);
    assert.ok(hit(-.20 + .151 * dt, -.20, 1.05));
    assert.ok(!hit(-.20 + .15 * dt, -.20));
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
  assert.ok(rearmStaticDoor(state, {s: .45, u: 0}, 1.2));
  const door = {x: 0, z: 0};
  for (let i = 0; i < 60; i++) {
    assert.ok(!evaluateThresholdExit({armed: true}, door, door, null).shouldExit);
  }
});
