import assert from 'node:assert/strict';
import {test} from 'node:test';
import streetLife from '../data/street-life.json' with {type: 'json'};
import {fishingPull, FISHING_CATCH_POOL} from '../src/fishing-catalog.mjs';
import {createRiverPlay} from '../src/river-play.mjs';

const spot = streetLife.spots.find(node => node.interactionKind === 'river-fishing');

function start(options, castOptions) {
  const play = createRiverPlay(options);
  play.enter(spot);
  play.act('cast', castOptions);
  return play;
}

function replay(frames) {
  const play = createRiverPlay({seed: 'xiangjiang-replay'});
  const trace = [play.enter(spot), play.act('charge-start')];
  function advance() {
    for (const frame of frames) play.update(frame);
    const state = play.getState();
    trace.push(state);
    return state;
  }
  for (let i = 0; i < 6; i++) advance();
  trace.push(play.act('cast'));

  let state = play.getState();
  for (let i = 0; i < 112 && state.phase !== 'biting'; i++) state = advance();
  assert.equal(state.phase, 'biting');
  trace.push(play.act('hook'));
  let reeling = false;
  for (let i = 0; i < 650; i++) {
    state = play.getState();
    if (state.phase !== 'fighting') break;
    if (state.rod.tension <= 0.42) reeling = true;
    if (state.rod.tension >= 0.58) reeling = false;
    trace.push(play.act(reeling ? 'reel-start' : 'reel-stop'));
    advance();
  }
  state = play.getState();
  assert.equal(state.phase, 'caught');
  assert.equal(state.rod.stamina, 0);
  assert.ok(state.rod.lineLengthM <= 0.8);
  assert.equal(state.catch.catchId, state.castId);
  return trace;
}

test('100 seeded full replays match every shared timestamp across frame partitions', () => {
  const baseline = replay([0.1]);
  const partitions = [
    [0.1],
    Array(6).fill(1 / 60),
    Array(12).fill(1 / 120),
    [0.009, 0.017, 0.034, 0.04],
  ];
  for (let round = 0; round < 100; round++) {
    assert.deepEqual(replay(partitions[round % partitions.length]), baseline, `round ${round + 1}`);
  }
});

test('the bite window closes on the same tick for a coarse frame and split frames', () => {
  const coarse = start({seed: 2, rng: () => 0});
  const fine = start({seed: 2, rng: () => 0});
  assert.equal(fine.update(3.7).phase, 'biting');
  assert.equal(fine.update(1.34).phase, 'biting');
  assert.equal(fine.update(0.009).phase, 'biting');
  assert.equal(fine.update(0.001).escapeReason, 'missed-bite');
  assert.deepEqual(coarse.update(5.05), fine.getState());
  assert.equal(coarse.act('hook').phase, 'escaped');
  assert.equal(coarse.getState().catch, null);
  assert.equal(coarse.act('cast').phase, 'casting');
});

for (const [action, reason, limit] of [
  ['reel-start', 'line-break', 'safeMax'],
  ['reel-stop', 'hook-slip', 'safeMin'],
]) {
  test(`${action} fails only after sustained unsafe tension (${reason})`, () => {
    const play = start({rng: () => 0});
    play.update(3.7);
    assert.equal(play.act('hook').phase, 'fighting');
    play.act(action);
    const unsafe = rod => action === 'reel-start' ? rod.tension > rod[limit] : rod.tension < rod[limit];
    let state = play.getState();
    for (let tick = 0; tick < 150 && !unsafe(state.rod); tick++) state = play.update(0.01);
    assert.ok(unsafe(state.rod));
    assert.equal(state.phase, 'fighting');
    assert.equal(play.update(0.83).phase, 'fighting');
    state = play.update(0.01);
    assert.equal(state.phase, 'escaped');
    assert.equal(state.escapeReason, reason);
    assert.equal(state.catch, null);
  });
}

test('brief unsafe tension can recover and the continuous failure counter resets', () => {
  const play = start({rng: () => 0});
  play.update(3.7);
  play.act('hook');
  for (let attempt = 0; attempt < 3; attempt++) {
    play.act('reel-start');
    let state = play.getState();
    for (let tick = 0; tick < 90 && state.rod.tension <= state.rod.safeMax; tick++) state = play.update(0.01);
    assert.ok(state.rod.tension > state.rod.safeMax);
    assert.equal(play.update(0.2).phase, 'fighting');
    play.act('reel-stop');
    state = play.update(0.7);
    assert.equal(state.phase, 'fighting');
    assert.ok(state.rod.tension < state.rod.safeMax && state.rod.tension > state.rod.safeMin);
  }
});

test('surges repeat in pairs, strong pull persists, and returning fish swim toward shore', () => {
  assert.ok(fishingPull('surge', 0.12) > 0.9);
  assert.ok(fishingPull('surge', 0.56) > 0.9);
  assert.ok(fishingPull('surge', 0.35) < 0.1);
  assert.ok(fishingPull('surge', 1.5) < 0.1);
  for (let i = 0; i < 60; i++) assert.ok(fishingPull('sustained', i / 10) > 0.5);
  assert.ok(fishingPull('return', 1.05) > 0.8);
  assert.ok(fishingPull('return', 3.15) < -0.5);
  assert.ok(fishingPull('return', 5.25) > 0.8);

  const total = FISHING_CATCH_POOL.reduce((sum, item) => sum + item.weight, 0);
  const tensions = ['surge', 'sustained', 'return'].map(pattern => {
    const index = FISHING_CATCH_POOL.findIndex(item => item.fightPattern === pattern);
    const precedingWeight = FISHING_CATCH_POOL.slice(0, index).reduce((sum, item) => sum + item.weight, 0);
    const samples = [0, (precedingWeight + 0.5) / total, 0.5];
    const play = start({rng: () => samples.shift()});
    play.update(3.7);
    play.act('hook');
    return play.update(0.4).rod.tension;
  });
  assert.equal(new Set(tensions).size, 3);
});

test('cast snapshots gear effects and RNG is sampled only at the cast event', () => {
  let samples = 0;
  const baitEffects = {waitMultiplier: 0.75};
  const rodEffects = {surgeMultiplier: 0.78, reelSpeedMultiplier: 0.9};
  const upgraded = start({rng: () => { samples++; return 0; }}, {castId: 'receipt-1', rodEffects, baitEffects});
  const basic = start({rng: () => 0});
  assert.equal(samples, 3);
  baitEffects.waitMultiplier = 2;
  rodEffects.surgeMultiplier = 2;
  assert.equal(upgraded.update(2.95).phase, 'biting');
  assert.equal(basic.update(2.95).phase, 'waiting');
  basic.update(0.75);
  for (const play of [basic, upgraded]) {
    play.act('hook');
    play.act('reel-start');
  }
  assert.ok(upgraded.update(0.25).rod.tension < basic.update(0.25).rod.tension);
  assert.equal(upgraded.getState().castId, 'receipt-1');
  assert.equal(samples, 3);
});
