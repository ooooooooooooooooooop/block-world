import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {createRiverPlay, RIVER_CATCH_POOL, RIVER_FISHING_RANGE_M, riverBenchView} from '../src/river-play.mjs';

const {spots} = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));
const fishing = spots.find(spot => spot.interactionKind === 'river-fishing');
const bench = spots.find(spot => spot.interactionKind === 'river-bench');
const nonRiver = spots.find(spot => spot.kind !== 'river');

function catchWith(play) {
  play.enter(fishing);
  play.act('cast');
  play.update(11);
  return play.act('reel');
}

test('accepts the two catalog river interactions and rejects invalid or distant nodes', () => {
  const play = createRiverPlay();
  assert.equal(play.enter(nonRiver).spot, null);
  assert.equal(play.enter(null).spot, null);
  assert.equal(play.enter({...fishing, yaw: NaN}).spot, null);
  assert.equal(play.enter(fishing, {x: fishing.x + 5.01, z: fishing.z}).spot, null);
  assert.deepEqual(play.enter(fishing, {x: fishing.x + 5, z: fishing.z}).spot, fishing);
  assert.equal(play.getState().phase, 'idle');
  assert.equal(play.enter({...bench, y: 24}).spot.y, 24);
  assert.equal(play.getState().phase, 'seated');
});

test('invalid or mismatched catalog IDs preserve an active cast', () => {
  const play = createRiverPlay();
  play.enter(fishing);
  const casting = play.act('cast');
  for (const id of [undefined, null, 1, '', ' ', 'unknown', nonRiver.id, bench.id]) {
    assert.deepEqual(play.enter({...fishing, id}), casting);
  }
});

test('fishing advances through the cast, wave motion, splash and manual reel', () => {
  const play = createRiverPlay({rng: () => 0});
  play.enter(fishing);
  assert.equal(play.act('cast').phase, 'casting');
  assert.equal(play.update(0.35).rod.castProgress, 0.5);
  assert.equal(play.enter(fishing).rod.castProgress, 0.5);
  assert.equal(play.update(0.35).phase, 'waiting');
  const still = play.getState().rod.bobber;
  const wave = play.update(1).rod.bobber;
  assert.notEqual(wave.lateralOffsetM, still.lateralOffsetM);
  assert.notEqual(wave.heightOffsetM, still.heightOffsetM);
  assert.equal(wave.splash, 0);
  assert.equal(play.act('reel').phase, 'waiting');
  assert.equal(play.update(1.99).phase, 'waiting');
  const bite = play.update(0.02);
  assert.equal(bite.phase, 'biting');
  assert.equal(bite.rod.bobber.submerged, true);
  assert.ok(bite.rod.bobber.heightOffsetM < -0.08);
  assert.ok(bite.rod.bobber.splash > 0);
  assert.equal(play.update(120).phase, 'biting');
  const landed = play.act('reel');
  assert.equal(landed.phase, 'caught');
  assert.equal(landed.rod.bobber, null);
  assert.equal(landed.catch.id, 'topmouth-culter');
  assert.equal(landed.quip, landed.catch.quip);
});

test('seeded timing yields the same bobber state across frame sizes', () => {
  const coarse = createRiverPlay({rng: () => 0.5});
  const fine = createRiverPlay({rng: () => 0.5});
  for (const play of [coarse, fine]) {
    play.enter(fishing);
    play.act('cast');
  }
  assert.equal(fine.update(7.19).phase, 'waiting');
  const bite = fine.update(0.21);
  const single = coarse.update(7.4);
  assert.equal(single.phase, 'biting');
  assert.equal(bite.phase, single.phase);
  assert.ok(Math.abs(bite.rod.bobber.splash - single.rod.bobber.splash) < 1e-12);
});

test('RNG can reproduce every catch and each has usable photo metadata', () => {
  let lower = 0;
  const total = RIVER_CATCH_POOL.reduce((sum, item) => sum + item.weight, 0);
  const visuals = new Set();
  for (const item of RIVER_CATCH_POOL) {
    const samples = [0, (lower + item.weight / 2) / total];
    const play = createRiverPlay({rng: () => samples.shift()});
    assert.equal(catchWith(play).catch, item);
    assert.equal(samples.length, 0);
    assert.ok(item.name && item.nameEn && item.quip && item.rarity && item.heldVisual);
    assert.ok(item.lengthCm > 0 && item.weightG > 0);
    visuals.add(item.heldVisual);
    lower += item.weight;
  }
  assert.equal(visuals.size, RIVER_CATCH_POOL.length);
});

test('holding exposes the prop for photos after leaving and stow clears it', () => {
  const play = createRiverPlay({rng: () => 0.999});
  const {catch: souvenir} = catchWith(play);
  assert.equal(souvenir.id, 'bottled-night-breeze');
  const held = play.act('hold');
  assert.equal(held.phase, 'idle');
  assert.equal(held.catch, null);
  assert.equal(held.held.heldVisual, souvenir.heldVisual);
  const departing = play.update(0, {position: {x: fishing.x, z: fishing.z + 6}});
  assert.equal(departing.spot, null);
  assert.equal(departing.held, souvenir);
  assert.equal(play.enter(bench).held, souvenir);
  assert.equal(play.act('stow').held, null);
});

test('releasing clears the catch, adds a quip and permits a fresh cast', () => {
  const play = createRiverPlay({rng: () => 0});
  const first = catchWith(play);
  const released = play.act('release');
  assert.equal(released.phase, 'idle');
  assert.equal(released.catch, null);
  assert.equal(released.held, null);
  assert.match(released.quip, /回了湘江/);
  assert.notEqual(released.quip, first.quip);
  assert.equal(play.act('cast').quip, null);
  play.update(4);
  assert.equal(play.act('reel').catch, first.catch);
});

test('fishing stays active at exactly five horizontal metres and exits beyond five', () => {
  const play = createRiverPlay({rng: () => 0});
  play.enter(fishing);
  play.act('cast');
  const edge = {x: fishing.x + 3, z: fishing.z + 4, y: 100};
  assert.equal(RIVER_FISHING_RANGE_M, 5);
  assert.equal(play.update(0, {position: edge, forward: 1}).phase, 'casting');
  const left = play.update(10, {position: {...edge, z: edge.z + 0.01}});
  assert.equal(left.phase, 'idle');
  assert.equal(left.spot, null);
  assert.equal(left.rod, null);
  assert.equal(play.act('cast').phase, 'idle');
});

test('exit immediately clears any transient fishing phase and allows a new visit', () => {
  const play = createRiverPlay({rng: () => 0});
  for (const phase of ['idle', 'casting', 'waiting', 'biting', 'caught']) {
    play.enter(fishing);
    if (phase !== 'idle') play.act('cast');
    if (phase === 'waiting') play.update(1);
    if (phase === 'biting' || phase === 'caught') play.update(4);
    if (phase === 'caught') play.act('reel');
    assert.equal(play.getState().phase, phase);
    const state = play.update(0, {exit: true});
    assert.deepEqual(state, {spot: null, phase: 'idle', rod: null, bench: null, catch: null, held: null, quip: null});
  }
});

test('bench suggests a gentle riverside camera and follows the supplied world clock', () => {
  const play = createRiverPlay({rng: () => assert.fail('sitting should not sample RNG')});
  const seated = play.enter(bench);
  assert.equal(seated.phase, 'seated');
  assert.equal(seated.bench.phase, 'day');
  assert.ok(seated.bench.camera.facing.x < -0.99);
  assert.ok(Math.abs(seated.bench.camera.yawOffset) < 0.2);
  assert.ok(Math.abs(seated.bench.camera.pitchOffset) < 0.2);
  assert.ok(seated.bench.camera.easeSeconds > 0);
  assert.match(seated.bench.wind, /江风/);
  const views = [5, 8, 17, 19].map(clockHour => play.update(0, {clockHour}).bench);
  assert.deepEqual(views.map(view => view.phase), ['dawn', 'day', 'sunset', 'night']);
  assert.equal(new Set(views.map(view => view.line)).size, 4);
  assert.equal(riverBenchView(24).phase, 'night');
  assert.equal(riverBenchView(-7).phase, 'sunset');
});

test('bench clock advances one day in 24 real minutes and never forces standing', () => {
  const play = createRiverPlay({clockHour: 17});
  assert.equal(play.enter(bench).bench.phase, 'sunset');
  assert.equal(play.update(120).bench.phase, 'night');
  const nextDay = play.update(22 * 60);
  assert.equal(nextDay.bench.phase, 'sunset');
  assert.equal(nextDay.phase, 'seated');
});

test('either movement axis or exit makes the player stand immediately', () => {
  const play = createRiverPlay();
  for (const input of [{forward: -1}, {right: 1}, {exit: true}]) {
    play.enter(bench);
    const standing = play.update(0, input);
    assert.equal(standing.phase, 'idle');
    assert.equal(standing.bench, null);
    assert.equal(standing.spot, null);
  }
  play.enter(bench);
  assert.equal(play.act('exit').phase, 'idle');
});
