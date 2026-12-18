import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {createRiverPlay, RIVER_CATCH_POOL, RIVER_FISHING_RANGE_M, riverBenchView} from '../src/river-play.mjs';
import {FISHING_SPECIES} from '../src/fishing-catalog.mjs';

const {spots} = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));
const fishing = spots.find(spot => spot.interactionKind === 'river-fishing');
const bench = spots.find(spot => spot.interactionKind === 'river-bench');
const nonRiver = spots.find(spot => spot.kind !== 'river');

function catchWith(play) {
  play.enter(fishing);
  play.act('cast');
  for (let i = 0; i < 112 && play.getState().phase !== 'biting'; i++) play.update(0.1);
  let state = play.act('hook');
  let reeling = false;
  for (let i = 0; i < 600 && state.phase === 'fighting'; i++) {
    if (state.rod.tension <= 0.43) reeling = true;
    if (state.rod.tension >= 0.58) reeling = false;
    play.act(reeling ? 'reel-start' : 'reel-stop');
    state = play.update(0.1);
  }
  assert.equal(state.phase, 'caught');
  return state;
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

test('fishing advances through the cast, wave motion, splash and hook window', () => {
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
  assert.equal(play.act('hook').phase, 'waiting');
  assert.equal(play.update(1.99).phase, 'waiting');
  const bite = play.update(0.02);
  assert.equal(bite.phase, 'biting');
  assert.equal(bite.rod.bobber.submerged, true);
  assert.ok(bite.rod.bobber.heightOffsetM < -0.08);
  assert.ok(bite.rod.bobber.splash > 0);
  assert.equal(play.act('hook').phase, 'fighting');
  assert.equal(play.getState().catch, null);
  assert.equal(play.getState().rod.tension, 0.5);
});

test('tap, short hold and full hold cast progressively farther at the same spot', () => {
  const play = createRiverPlay({seed: 7});
  play.enter(fishing);
  const tap = play.act('cast');
  play.exit();
  play.enter(fishing);
  assert.equal(play.act('charge-start').phase, 'charging');
  assert.equal(play.update(0.625).rod.charge, 0.496);
  const short = play.act('cast');
  play.exit();
  play.enter(fishing);
  play.act('charge-start');
  assert.equal(play.update(10).rod.charge, 1);
  const full = play.act('cast');
  assert.ok(tap.rod.lineLengthM < short.rod.lineLengthM);
  assert.ok(short.rod.lineLengthM < full.rod.lineLengthM);
  assert.equal(tap.rod.charge, 0);
});

test('RNG can reproduce every catch and the market species catalog excludes nonfish', () => {
  assert.equal(FISHING_SPECIES.length, 8);
  assert.ok(FISHING_SPECIES.every(item => item.kind === 'fish'));
  let lower = 0;
  const total = RIVER_CATCH_POOL.reduce((sum, item) => sum + item.weight, 0);
  const visuals = new Set();
  for (const item of RIVER_CATCH_POOL) {
    const samples = [0, (lower + item.weight / 2) / total, 0.5];
    const play = createRiverPlay({rng: () => samples.shift()});
    const {catch: caught, castId} = catchWith(play);
    assert.equal(caught.id, item.id);
    assert.equal(caught.catchId, castId);
    assert.ok(caught.weightG >= item.weightG[0] && caught.weightG <= item.weightG[1]);
    assert.ok(caught.lengthCm >= item.lengthCm[0] && caught.lengthCm <= item.lengthCm[1]);
    assert.equal(samples.length, 0);
    assert.ok(item.name && item.nameEn && item.rarity && item.heldVisual);
    if (item.kind === 'crustacean') assert.equal(play.act('keep').catch, null);
    visuals.add(item.heldVisual);
    lower += item.weight;
  }
  assert.equal(visuals.size, RIVER_CATCH_POOL.length);
});

test('holding exposes the prop for photos after leaving and stow clears it', () => {
  const play = createRiverPlay({rng: () => 0.999});
  const {catch: souvenir} = catchWith(play);
  assert.equal(souvenir.id, 'bottled-night-breeze');
  assert.equal(play.act('keep').catch, souvenir);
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
  const second = catchWith(play);
  assert.equal(second.catch.id, first.catch.id);
  assert.notEqual(second.catch.catchId, first.catch.catchId);
  assert.equal(play.act('keep').catch, null);
  assert.equal(play.act('keep').phase, 'idle');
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
  for (const phase of ['idle', 'charging', 'casting', 'waiting', 'biting', 'fighting', 'caught', 'escaped']) {
    play.enter(fishing);
    if (phase === 'charging') play.act('charge-start');
    if (!['idle', 'charging', 'caught'].includes(phase)) play.act('cast');
    if (phase === 'waiting') play.update(1);
    if (phase === 'biting' || phase === 'fighting') play.update(4);
    if (phase === 'fighting') play.act('hook');
    if (phase === 'caught') catchWith(play);
    if (phase === 'escaped') play.update(8);
    assert.equal(play.getState().phase, phase);
    const state = play.update(0, {exit: true});
    assert.deepEqual(state, {
      spot: null, phase: 'idle', rod: null, bench: null, catch: null, held: null,
      quip: null, castId: null, escapeReason: null,
    });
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

test('v2 casts reject keeping non-fish catches such as crayfish while still allowing hold and release', () => {
  let caughtCrayfish = null;
  let play = null;
  for (let seed = 0; seed < 500; seed++) {
    const candidatePlay = createRiverPlay({seed, ruleVersion: 2});
    candidatePlay.enter(fishing);
    candidatePlay.act('cast');
    for (let i = 0; i < 140 && candidatePlay.getState().phase !== 'biting'; i++) candidatePlay.update(0.1);
    let state = candidatePlay.act('hook');
    let reeling = false;
    for (let i = 0; i < 600 && state.phase === 'fighting'; i++) {
      if (state.rod.tension <= 0.42) reeling = true;
      if (state.rod.tension >= (state.telegraph ? 0.49 : 0.58)) reeling = false;
      candidatePlay.act(reeling ? 'reel-start' : 'reel-stop');
      state = candidatePlay.update(0.1);
    }
    if (state.phase === 'caught' && state.catch?.id === 'crayfish') {
      play = candidatePlay;
      caughtCrayfish = state.catch;
      break;
    }
  }
  assert.ok(caughtCrayfish, 'expected a v2 seed to land crayfish');
  assert.equal(caughtCrayfish.ruleVersion, 2);
  const kept = play.act('keep');
  assert.equal(kept.phase, 'caught');
  assert.equal(kept.catch, caughtCrayfish);
  const held = play.act('hold');
  assert.equal(held.phase, 'idle');
  assert.equal(held.catch, null);
  assert.equal(held.held, caughtCrayfish);
});
