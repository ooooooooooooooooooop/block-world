import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createWorld, nearestRoadSurface, pruneDynamicBlockedZones } from '../src/world.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { ensureChangshaBuildingInteriors } from '../src/venue-registry.mjs';
import { computeBuildingEntrance } from '../src/world/retail-frontage.mjs';
import { streetPlayControls } from '../src/game-hud.mjs';
import { Mesh } from 'three';
import { doorCoordinates, outdoorVenueInteraction } from '../src/walk-safety.mjs';
import { gradeTerrainGrid } from '../src/terrain-grading.mjs';
import { wuyiGround } from '../src/wuyi-bounds.mjs';

for (const type of ['Array', 'Map']) {
  test(`R29 ${type}: permanent obstacles survive pruning alongside live vehicles only`, () => {
    const wall = { kind: 'static', expiresAt: Infinity };
    const live = { kind: 'vehicle', expiresAt: 11 };
    const entries = [wall, live, null, undefined, ...[9, 10, NaN, -Infinity, null, undefined, '11']
      .map(expiresAt => ({ kind: 'vehicle', expiresAt }))];
    const zones = type === 'Map' ? new Map(entries.entries()) : entries;
    assert.deepEqual(pruneDynamicBlockedZones(zones, 10), [wall, live]);
  });
}

test('R29 replan retains both directed static segments after vehicle expiry', () => {
  // Mirror recordBlockedSegment for unit-length, eastbound synthetic segments.
  function segment(x, kind, recordedAt) {
    const from = { x, y: 0, z: 0 };
    return {
      dirKey: `${2*x},0->${2*x+2},0`, from, to: { ...from, x: x + 1 },
      ux: 1, uz: 0, blockedAt: { ...from, x: x + 0.5 }, radius: kind === 'vehicle' ? 2 : 2.4,
      kind, segmentIndex: x, recordedAt, expiresAt: kind === 'vehicle' ? recordedAt + 10 : Infinity,
    };
  }
  const a = segment(0, 'static', 1), b = segment(2, 'static', 3);
  const live = segment(3, 'vehicle', 4);
  const mixed = [a, segment(1, 'vehicle', 2), b, live];
  assert.deepEqual(pruneDynamicBlockedZones(mixed, 12), [a, b, live]);
  assert.deepEqual(pruneDynamicBlockedZones(mixed, 14), [a, b]);
});

test('R29 blocked anchored doors stay button-free while unanchored venues retain manual entry', () => {
  const snap = source => outdoorVenueInteraction({}, source, { armed: true, cooldownUntilSec: 0 }, 1, { s: 1, u: 0 }, false);
  for (const source of [true, 'static-authored']) {
    assert.equal(snap(source).visible, false);
    assert.equal(snap(source).blockedReason, 'portal-blocked');
    assert.equal(snap(source).autoPortalEligible, false);
  }
  assert.equal(snap('osm-dynamic').visible, true);
});

// Loaded -3_0 map on 4a9bf751d980 + R29 R2, before the corridor penalty.
// Each row holds door x/z and outward normal x/z.
const baseline = {
  '273251507': [-2889.6739, 427.3911, 1, 0.0093],
  '640440493': [-2881.3941, 212.6887, 1, 0.0056],
  '527545435': [-2536.7907, 533.8922, 0.0173, 0.9998],
  '273260769': [-2673.9141, 181.72, 0.036, -0.9994],
  '645931098': [-2887.0763, 328.8614, 0.9843, 0.1766],
};

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const chunk = read('../data/chunks/-3_0.json');
const { terrain, roadSections } = read('../data/world-manifest.json');
// Match world chunk preparation before comparing road and player elevations.
const grid = { ...chunk.terrain, heights: chunk.terrain.heights.flat().map(Number) };
grid.heights = gradeTerrainGrid(grid, chunk.ix, chunk.iz, 1024,
  (x, z, y) => wuyiGround(x, z, y, terrain.grading ?? null), terrain.sourceResolution ?? 17);

// Same CPU-only world path as venue-natural-door-and-camera.test.mjs.
async function makeWorld(t, start) {
  await ensureChangshaBuildingInteriors();
  let now = 20000;
  t.mock.method(performance, 'now', () => now);
  const old = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const drawing = new Proxy({}, { get: (_, key) => key === 'measureText'
    ? () => ({ width: 20 }) : () => ({ addColorStop() {} }) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'document', old);
    else delete globalThis.document;
  });
  const world = await createWorld({
    canvas: { style: {}, width: 800, height: 600, ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } } },
    manifest: { schemaVersion: 1, chunkSize: 1024, terrain, roadSections, start, chunks: { '-3_0': chunk } },
    rendererFactory: () => ({
      shadowMap: {}, xr: { enabled: false }, capabilities: { getMaxAnisotropy: () => 1 },
      state: { buffers: { depth: { getReversed: () => false } } },
      getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
      getClearColor: color => color.setHex(0),
      render() {}, setRenderTarget() {}, clearDepth() {}, setPixelRatio() {}, setSize() {}, dispose() {},
    }),
    sourceModelFactory: options => createSourceModelKit({
      ...options, loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
    }),
    visualDetails: { renderPages: true },
  });
  t.after(() => world.dispose());
  return { world, step(input = {}) { now += 1000 / 60; world.update(1 / 60, input); } };
}

function noButton(snap, action) {
  assert.equal(streetPlayControls({ venue: snap }).buttons.some(b => b.action === action), false);
}

function coordinates({ x, y, z, yaw }) { return { x, y, z, yaw }; }

async function walkSequence(t, ids) {
  const origin = { x: -2910, z: 245, yaw: 0 };
  const { world, step } = await makeWorld(t, origin);
  const initialized = await world.restore(origin);
  t.diagnostic(JSON.stringify({ origin, initialized, position: coordinates(world.getTravelState()) }));
  const local = world.getLocalMap();
  for (const id of ids) {
    const building = local.buildings.find(b => String(b.id) === id);
    assert.ok(building, id);
    await t.test(building.name, async sub => {
      const { doorCenter, outwardNormal: n } = computeBuildingEntrance(building, local);
      if (baseline[id]) {
        const [x, z, nx, nz] = baseline[id];
        assert.deepEqual(doorCenter, { x, y: null, z });
        assert.deepEqual(n, { x: nx, z: nz });
      } else if (id === '52072595') {
        // Model detailing adds a recess. Its rear-facing side must not steal the street door.
        const raw = computeBuildingEntrance(chunk.buildings.find(b => String(b.id) === id), chunk);
        assert.equal(doorCenter.x, raw.doorCenter.x);
        assert.equal(doorCenter.z, raw.doorCenter.z);
        assert.deepEqual(n, raw.outwardNormal);
      }
      const yaw = Math.atan2(-n.x, n.z);
      const start = { x: doorCenter.x + 2.45 * n.x, z: doorCenter.z + 2.45 * n.z, yaw };
      const before = coordinates(world.getTravelState());
      const restored = await world.restore(start);
      const after = coordinates(world.getTravelState());
      sub.diagnostic(JSON.stringify({ id, doorCenter, n, start, before, restored, after }));
      assert.ok([before.x, before.y, before.z].every(Number.isFinite));
      assert.equal(restored, true, 'restore must not silently reuse the previous venue position');
      assert.deepEqual({ x: after.x, z: after.z, yaw: after.yaw }, start);
      assert.ok(Number.isFinite(after.y));
      for (let i = 0; i < 90; i++) step();
      const outside = world.getVenueInteraction();
      assert.equal(outside?.doorSource, 'osm-dynamic');
      assert.equal(String(outside.building.id), id);
      assert.equal(world.debug.getState().cameraMode, 'third');
      for (let i = 0; i < 130 && !world.insideVenue; i++) {
        const snap = world.getVenueInteraction();
        if (snap) {
          assert.equal(snap.visible, false);
          noButton(snap, 'venue-enter');
        }
        step({ forward: 1, yawDelta: yaw - world.getTravelState().yaw });
      }
      assert.equal(world.insideVenue, true);
      const inside = world.getVenueInteraction();
      assert.equal(inside.venue.id, outside.venue.id);
      assert.equal(world.debug.getState().cameraMode, 'third');
      const exit = inside.entryDiagnostics.entrance;
      let heading = inside.entryDiagnostics.entryYaw;
      for (let i = 0; i < 20; i++) step({ forward: 1 });
      for (let i = 0; i < 450 && world.insideVenue; i++) {
        const snap = world.getVenueInteraction();
        noButton(snap, 'venue-exit');
        const target = Math.atan2(exit.x - snap.position.x, snap.position.z - exit.z);
        const delta = target - heading;
        step({ forward: 1, yawDelta: Math.atan2(Math.sin(delta), Math.cos(delta)) });
        heading = target;
      }
      assert.equal(world.insideVenue, false);
      const p = world.getTravelState();
      const state = world.debug.getState();
      const dot = (Math.sin(p.yaw) * n.x - Math.cos(p.yaw) * n.z) / Math.hypot(n.x, n.z);
      const camera = world.getThirdPersonCameraEvidence();
      const roads = world.getLocalMap().roads;
      assert.ok(roads.length);
      const ground = world.getWalkingSurfaceAt(p);
      const road = nearestRoadSurface({ terrain: grid, originX: chunk.ix * 1024, originZ: chunk.iz * 1024, roads }, p.x, p.z, ground);
      const { s } = doorCoordinates(outside.venue.door, p);
      sub.diagnostic(JSON.stringify({ x: p.x, z: p.z, dot, s, road: road?.role ?? 'offroad',
        ground, roadY: road?.y, roadId: road?.id, distance: camera.planarDistance, rays: camera.hitRays, hidden: camera.hideAvatar,
        hits: camera.finalCornerHits, visible: camera.headAndFeetVisible }));
      assert.equal(state.cameraMode, 'third');
      assert.ok(dot > 0.9);
      assert.ok(Math.abs(Math.atan2(Math.sin(state.bodyYaw + p.yaw), Math.cos(state.bodyYaw + p.yaw))) < 1e-6);
      for (let i = 0; i < 40; i++) {
        step({ forward: 1, yawDelta: yaw - world.getTravelState().yaw });
        assert.equal(world.insideVenue, false, 'no bounce during cooldown');
      }
      assert.ok(Number.isFinite(ground));
      assert.ok(road?.role !== 'carriageway' || Math.abs(road.y - ground) >= 0.6, 'exit on same-level carriageway');
      if (['273251507', '640440493', '527545435', '273260769'].includes(id)) {
        assert.ok(s >= 2 && camera.planarDistance >= 2, 'R29 first outdoor frame has two metres of room');
      }
      assert.ok(camera.planarDistance >= 1.8);
      assert.equal(camera.hideAvatar, false);
      assert.equal(camera.finalCornerHits, 0);
      assert.equal(camera.headAndFeetVisible, true);
    });
  }
}

test('R29/R31 real -3_0: escape the carriageway and preserve five storefronts', t =>
  walkSequence(t, ['52072595', ...Object.keys(baseline)]));

test('R29 IFS Tower T1 in isolation', t => walkSequence(t, ['527545453']));
test('R29 IFS Tower T1 immediately after Hongsheng', t => walkSequence(t, ['645947004', '527545453']));

test('R29 real -3_0 government dormitory 2: expose invalid walking solids', async t => {
  // The validator throws after traversal without attaching the offending mesh.
  // Observe its inputs without changing geometry, metadata or exception handling.
  const invalid = new Map();
  const original = Mesh.prototype.traverse;
  const descriptor = Object.getOwnPropertyDescriptor(Mesh.prototype, 'traverse');
  Mesh.prototype.traverse = function (visit) {
    const { walkSolid, walkSurface, visibleSurfaceResolution } = this.userData;
    const solid = walkSolid ?? (walkSurface?.solid ? walkSurface : null);
    const geometryType = this.geometry?.type;
    if (solid && solid.mode !== 'profiled-solid' && geometryType !== 'BoxGeometry' &&
        !(geometryType === 'ExtrudeGeometry' && this.geometry.parameters?.options?.bevelEnabled === false)) {
      invalid.set(this.uuid, { solidId: solid.id ?? null, geometryType, meshName: this.name,
        visibleSurfaceResolution: visibleSurfaceResolution ?? null });
    }
    return original.call(this, visit);
  };
  try {
    await walkSequence(t, ['645946995']);
  } finally {
    if (descriptor) Object.defineProperty(Mesh.prototype, 'traverse', descriptor);
    else delete Mesh.prototype.traverse;
    t.diagnostic(JSON.stringify({ chunk: '-3_0', buildingId: '645946995', invalidSolids: [...invalid.values()] }));
  }
});
