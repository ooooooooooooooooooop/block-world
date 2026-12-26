import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolveUnifiedInteractionFrame as resolve } from '../src/actor-interaction.mjs';
import { resolvePrimary } from '../src/r17-primary-action.mjs';
import { findPlaceInteraction, loadedInteractionPlaces } from '../src/place-interactions.mjs';
import { SURFACE_METRO_EXITS } from '../src/wuyi-metro-exits.mjs';
import { VENUES, createOsmBuildingVenueSpec, ensureChangshaBuildingInteriors } from '../src/venue-registry.mjs';

// Real exit and venue identities, controlled local offsets (not surveyed adjacency).
const exit = SURFACE_METRO_EXITS[0];
const from = { x: exit.x + 1, y: 0, z: exit.z + 2 };
const spaceId = `metro:${exit.stationName}:${exit.id}`;
const record = { terminal: 'closed-modeled-run', spaceId, points: [{ x: exit.x, y: 0, z: exit.z }] };
const placeCandidate = findPlaceInteraction(from, loadedInteractionPlaces([{ walkConnections: [record] }], from, {}));
const door = { x: from.x + 1, z: from.z - 2 };
const fashion = VENUES.find(v => v.id === 'wuyi-fashion');
const venue = { inside: false, venue: { ...fashion, door } };
const base = { from, placeCandidate, venue };
const left = { x: -1, z: -2 }, right = { x: 1, z: -2 };
const metro = 'place:' + spaceId, shop = fashion.portalId;
const focus = (viewDir, previousTargetId, extra) => resolve({ ...base, viewDir, previousTargetId, ...extra });
await ensureChangshaBuildingInteriors();
const dynamic = archetypeId => createOsmBuildingVenueSpec({
  id: archetypeId, archetypeId, footprintWidthM: 14, footprintDepthM: 12, floorNumber: 1, doorWorld: door,
});

test('真实地铁地点与静态服装店、动态便利店双向切换，略远仍能选中，背面无奖励', () => {
  assert.equal(placeCandidate.place.exit, exit);
  for (const spec of [venue.venue, dynamic('shop-convenience-mart')]) {
    const pair = { venue: { venue: spec } };
    assert.equal(focus(left, spec.portalId, pair).primary.targetId, metro);
    assert.equal(focus(right, metro, pair).primary.targetId, spec.portalId);
    const farther = { ...pair, placeCandidate: { ...placeCandidate, distance: placeCandidate.distance + .6 } };
    assert.equal(focus(left, spec.portalId, farther).primary.targetId, metro);
    assert.equal(focus({ x: -1, z: 2 }, null, farther).primary.targetId, spec.portalId);
  }
});

test('临界角抖动保留任一已显示目标，转头可切换，差值达到 0.45 米释放', () => {
  for (const held of [metro, shop]) {
    for (const x of [-.02, .02, -.01, .01]) assert.equal(focus({ x, z: -1 }, held).primary.targetId, held);
    assert.notEqual(focus(held === metro ? right : left, held).primary.targetId, held);
  }
  for (const gap of [.449, .45]) {
    const pair = { venue: { ...venue, distance: 1 }, placeCandidate: { ...placeCandidate, distance: 1 + gap } };
    assert.equal(focus({ x: 0, z: 1 }, metro, pair).primary.targetId, gap < .45 ? metro : shop);
  }
});

test('无相机、非有限、近垂直、坐标缺失及跨层逐字段退回旧排序', () => {
  const legacy = resolve(base);
  assert.equal(legacy.primary.targetId, shop);
  for (const view of [undefined, null, { x: 0, z: 0 }, { x: NaN, z: -1 }, { x: Infinity, z: 0 },
    { ...left, y: NaN }, { x: -1e-8, y: 1, z: -2e-8 }]) {
    assert.deepEqual(focus(view, metro), legacy);
  }
  for (const extra of [
    { placeCandidate: { ...placeCandidate, anchor: {} } },
    { venue: { venue: { ...fashion, door: null } } },
    { placeCandidate: { ...placeCandidate, anchor: { ...placeCandidate.anchor, y: 2 } } },
    { venue: { venue: { ...fashion, door: { ...door, y: 2 } } } },
  ]) assert.deepEqual(focus(left, metro, extra), resolve({ ...base, ...extra }));
});

test('医院、静态和动态茶店、办公楼、普通地点及失效候选不读取相机', () => {
  const never = () => assert.fail('non-competing frame read camera');
  for (const spec of [dynamic('hospital-lobby'), dynamic('shop-milktea-bar'), dynamic('office-tower-lobby'),
    VENUES.find(v => v.kind === 'tea')]) {
    const extra = { venue: { venue: { ...spec, door } } };
    assert.deepEqual(focus(never, metro, extra), resolve({ ...base, ...extra }));
  }
  for (const extra of [{ venue: null }, { placeCandidate: null }, { venue: { ...venue, visible: false } },
    { placeCandidate: { ...placeCandidate, available: false } },
    { placeCandidate: { ...placeCandidate, place: { ...placeCandidate.place, kind: 'foyer' } } }]) {
    assert.deepEqual(focus(never, metro, extra), resolve({ ...base, ...extra }));
  }
});

test('配送、出租、钓鱼、柜台和独立退出保持优先级，显式选择可越过视向', () => {
  for (const [extra, action] of [
    [{ delivery: { consume: true, action: 'complete' } }, 'delivery-complete'],
    [{ taxi: { status: 'boarding' } }, 'taxi-board'],
    [{ fishing: { active: true } }, 'fishing-cast'],
    [{ explicitSelection: { targetId: shop, expiresAtSec: 1 } }, 'venue-enter'],
  ]) {
    const frame = focus(left, metro, extra);
    assert.equal(frame.primary.action, action);
    assert.equal(frame.entranceOrigin, undefined);
  }
  const inside = { ...venue, inside: true, allowIndependentExit: true };
  const counter = focus(left, metro, { venue: { ...inside, station: fashion.stations[0] } });
  assert.deepEqual(counter.candidates.map(c => c.action), ['venue-service', 'venue-exit']);
  const frame = focus(left, metro, { venue: inside });
  assert.equal(frame.primary, null);
  assert.equal(resolvePrimary(frame, { source: 'button', expected: frame.candidates[0] }).action, 'venue-exit');
});

test('应用显示和按键复核共用上帧，复核不写历史，传送、跨层、离池和 NPC 释放', () => {
  const src = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('function interactionFrame('), src.indexOf('function verifyInteraction('));
  let pose = from, view = left, npc = null, place = placeCandidate;
  const world = {
    getTravelState: () => pose, getVenueInteraction: () => venue, getPlaceInteractionCandidate: () => place,
    getInteractionCandidate: () => npc, getStreetPlayState: Object.assign(() => ({}), { viewDirection: () => view }),
  };
  const run = Function('world', 'resolveUnifiedInteractionFrame', 'lastUnifiedInteractionFrame',
    'monotonicNowMs', 'taxiSession', 'resolvePrimaryDeliveryInteractForCurrentFrame',
    body + '\nreturn interactionFrame();');
  const read = previous => run(world, resolve, previous, () => 0, null, () => null);
  const displayed = read(null);
  assert.equal(displayed.primary.targetId, metro);
  view = right;
  assert.equal(resolvePrimary(read(displayed), { expected: displayed.primary }).action, null);
  view = { x: .01, z: -1 };
  assert.equal(read(displayed).primary.targetId, metro);
  for (const move of [{ x: 4 }, { y: 2 }]) {
    pose = { ...from, ...move };
    assert.deepEqual(read(displayed), read(null));
  }
  pose = from;
  place = null;
  const absent = read(displayed);
  place = placeCandidate;
  assert.equal(read(absent).primary.targetId, shop);
  npc = { id: 'resident', ...from };
  assert.ok(!read(displayed).candidates.some(c => c.action === 'place-interact'));
});
