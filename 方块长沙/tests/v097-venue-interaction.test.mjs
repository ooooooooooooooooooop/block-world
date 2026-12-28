import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorld } from '../src/world.mjs';
import { MOVE_SPEED, WALK_SPEED } from '../src/motion.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { VENUES } from '../src/venue-registry.mjs';
import { readFileSync } from 'node:fs';
import { streetPlayControls } from '../src/game-hud.mjs';
import { runInNewContext } from 'node:vm';
import { resolveUnifiedInteractionFrame } from '../src/actor-interaction.mjs';
import { crossedStaticDoor, doorCoordinates, outdoorVenueInteraction } from '../src/walk-safety.mjs';

const venue = VENUES.find(v => v.id === 'pozi-noodles');
const ready = {armed: true, cooldownUntilSec: 0};

test('A4: eight ordered states reach both actor and HUD consumers', () => {
  const cases = [
    ['non-static-source', 'osm-dynamic', false, false, 2, .45, 0],
    ['portal-blocked', 'static-authored', false, false, 2, .45, 0],
    ['cooldown', 'static-authored', true, false, 2, .45, 0, false],
    ['not-armed', 'static-authored', true, false, 1, 0, -1.05, false],
    ['cooldown', 'static-authored', true, false, 2, 2.80, 1.05, false],
    ['cooldown', 'static-authored', true, false, 2, 2.801, 0, false],
    ['cooldown', 'static-authored', true, false, 2, -.20, 0, false],
    ['not-armed', 'static-authored', true, false, 1, 0, -1.051, false],
    ['cooldown', 'static-authored', true, false, 2, -.3, 1.1, false],
    ['not-armed', 'static-authored', true, false, 1, -.3, 1.1, false],
    ['outside-lateral', 'static-authored', true, true, 1, -.3, 1.1, false],
    ['inside-threshold', 'static-authored', true, true, 1, -.2, 1.05, false],
    ['neutral', 'static-authored', true, true, 1, .25, 1.05, false],
    ['approach', 'static-authored', true, true, 1, .251, 0, false],
  ];
  for (const [reason, source, passable, armed, cooldownUntilSec, s, u, visible = true] of cases) {
    const snap = outdoorVenueInteraction(venue, source, {armed, cooldownUntilSec}, 1, {s, u}, passable);
    assert.equal(snap.autoPortalReason, reason);
    assert.equal(snap.autoPortalEligible, ['neutral', 'approach'].includes(reason));
    assert.equal(snap.visible, visible);
    const frame = resolveUnifiedInteractionFrame({venue: snap, from: {...venue.door, y: 10}});
    assert.equal(frame.candidates.some(c => c.action === 'venue-enter'), visible);
    const {buttons} = streetPlayControls({venue: snap, spot: {interactionKind: 'river-bench'}});
    assert.equal(buttons.some(b => b.action === 'venue-enter'), visible);
    assert.ok(!buttons.some(b => b.action === 'venue-exit'));
    if (!visible) assert.ok(buttons.some(b => b.action === 'interact'));
  }
});

test('A4: real tick bypasses throttle on eligibility, side or door change only', () => {
  const app = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const helper = app.slice(app.indexOf('let lastAutoPortalEligible'), app.indexOf('function syncStreetPlay()'));
  const tick = app.slice(app.indexOf('    const rawVenue=session.started&&explorationVisible()'),
    app.indexOf('      friendsPanel?.updateCarpoolControls();', app.indexOf('    const venuePortalKey=')));
  const sync = app.slice(app.indexOf('    const rawVenue=world.getVenueInteraction?.();', app.indexOf('function syncStreetPlay()')),
    app.indexOf('    state.venue=rawVenue', app.indexOf('function syncStreetPlay()')));
  const run = runInNewContext(`
    let lastVenuePortalKey='', lastStreetHud=0, count=0, current;
    const session={started:true}, explorationVisible=()=>true, walkStopped=false, activities=null;
    const world={getVenueInteraction:()=>current};
    ${helper}
    function syncStreetPlay(){ ${sync} count++; }
    (snap, now)=>{current=snap; ${tick} } return count; }
  `);
  const approach = {venue, inside: false, autoPortalEligible: true};
  assert.equal(run(approach, 1), 1);
  assert.equal(run(approach, 2), 1);
  assert.equal(run({...approach, autoPortalEligible: false}, 3), 2);
  assert.equal(run(approach, 4), 3);
  assert.equal(run({...approach, inside: true}, 5), 4);
  assert.equal(run({...approach, inside: true, venue: VENUES[0]}, 6), 5);
});

async function fixtureWorld(t, start, buildings, venueSessionOptions) {
  const oldDocument = globalThis.document;
  const drawing = new Proxy({}, { get: (_, key) => key === 'measureText' ? () => ({width: 20})
    : () => ({ addColorStop() {} }) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => { globalThis.document = oldDocument; });
  const chunkSize = 128;
  const ix = Math.floor(start.x / chunkSize), iz = Math.floor(start.z / chunkSize);
  const key = ix + '_' + iz;
  const terrain = {size: chunkSize, resolution: 17, heights: Array(289).fill(10)};
  const manifest = {schemaVersion: 1, chunkSize, start, chunks: {[key]: {key, ix, iz, terrain, buildings}}};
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
  const world = await createWorld({ canvas, manifest, venueSessionOptions, rendererFactory, sourceModelFactory,
    visualDetails: { renderPages: true } });
  t.after(world.dispose);
  return world;
}

test('OSM dynamic door remains manual across a physical crossing', async t => {
  const door = {x: 42, z: 64, yaw: 0};
  const dynamic = {...venue, id: 'osm-fixture', portalId: 'venue:osm-fixture', door};
  const world = await fixtureWorld(t, {...door, z: 64.25}, [], {
    queryNearbyBuildings: () => [{id: 'fixture', x: 42, z: 64}],
    resolveArchetype: () => 'shop-fashion',
    buildDynamicVenueSpec: () => dynamic,
  });
  const snap = world.getVenueInteraction();
  assert.equal(snap.doorSource, 'osm-dynamic');
  assert.equal(streetPlayControls({venue: snap}).buttons[0].action, 'venue-enter');
  assert.equal(crossedStaticDoor(snap.doorSource, ready, 1, 0, {s: -.21, u: 0}, .1), false);
  for (let i = 0; i < Math.ceil(15 * MOVE_SPEED / WALK_SPEED); i++) world.update(1/60, {forward: 1, yawDelta: -world.getTravelState().yaw});
  assert.ok(doorCoordinates(door, world.getTravelState()).s < -.2);
  assert.equal(world.getVenueInteraction().inside, false);
  for (let i = 0; i < Math.ceil(20 * MOVE_SPEED / WALK_SPEED); i++) world.update(1/60, {forward: -1});
  assert.equal(world.enterVenue(dynamic.portalId), true);
});

test('blocked authored doorway remains discoverable but cannot bypass a wall', async t => {
  const {x, z, yaw} = venue.door;
  const point = (s, u) => [x + s*Math.sin(yaw) + u*Math.cos(yaw), z + s*Math.cos(yaw) - u*Math.sin(yaw)];
  const polygon = [point(.7,-2), point(.7,2), point(.9,2), point(.9,-2), point(.7,-2)];
  const [px, pz] = point(1.65, 0);
  const world = await fixtureWorld(t, {x: px, z: pz}, [{id: 7354, height: 10, polygon}]);
  assert.equal(world.getVenueInteraction()?.autoPortalReason, 'portal-blocked');
  assert.equal(world.enterVenue(venue.portalId), false);
  for (let i = 0; i < 25; i++) world.update(1/60, {forward: 1, yawDelta: -yaw-world.getTravelState().yaw});
  assert.ok(doorCoordinates(venue.door, world.getTravelState()).s > .9);
  assert.equal(world.getVenueInteraction().inside, false);
});
