import assert from 'node:assert/strict';
import {test} from 'node:test';
import streetLife from '../data/street-life.json' with {type: 'json'};
import {FISHING_CATCH_POOL_V2} from '../src/fishing-catalog.mjs';
import {quoteCatch, quoteFishMarketV2} from '../src/fish-market.mjs';
import {createRiverPlay} from '../src/river-play.mjs';

const spot = streetLife.spots.find(node => node.interactionKind === 'river-fishing');
const fpsList = [30, 60, 120];
const policies = ['hold', 'release', 'rhythm'];

function castV2(seed, options = {}) {
  const play = createRiverPlay({seed, clockHour: options.clockHour ?? 12});
  play.enter(spot);
  play.act('cast', {ruleVersion: 2, ...options});
  return play;
}

function replay(seed, fps, policy) {
  const play = castV2(seed, {clockHour: [6, 12, 18, 22][seed % 4]});
  const trace = [play.getState()];
  // A common input clock reproduces the same press/release timestamps on every renderer.
  function frameBlock() {
    for (let i = 0; i < fps / 10; i++) play.update(1 / fps);
    trace.push(play.getState());
  }
  while (['casting', 'waiting'].includes(trace.at(-1).phase)) frameBlock();
  trace.push(play.act('hook'));
  let holding = policy === 'hold';
  for (let i = 0; i < 500 && trace.at(-1).phase === 'fighting'; i++) {
    if (policy === 'rhythm') {
      const {tension, telegraph} = trace.at(-1).hudCue;
      if (tension <= 0.42) holding = true;
      if (tension >= (telegraph ? 0.49 : 0.58)) holding = false;
    }
    play.act(holding ? 'reel-start' : 'reel-stop');
    frameBlock();
  }
  return trace;
}

test('100 seeds replay identical traces at 30, 60 and 120 FPS for all three input rhythms', () => {
  const landedSpecies = new Set();
  let largestBlackCarp = 0;
  for (let seed = 0; seed < 100; seed++) {
    for (const policy of policies) {
      const trace = replay(seed, fpsList[0], policy);
      for (const fps of fpsList.slice(1)) {
        assert.deepEqual(replay(seed, fps, policy), trace, `${seed}, ${policy}, ${fps} FPS`);
      }
      const end = trace.at(-1);
      if (policy === 'rhythm') {
        assert.equal(end.phase, 'caught', `seed ${seed}`);
        assert.equal(end.rod.stamina, 0);
        assert.equal(end.rod.lineLengthM, 0.8);
        assert.equal(end.catch.ruleVersion, 2);
        if (end.catch.kind === 'fish') landedSpecies.add(end.catch.id);
        if (end.catch.id === 'black-carp') largestBlackCarp = Math.max(largestBlackCarp, end.catch.weightG);
      } else {
        assert.equal(end.phase, 'escaped');
        assert.equal(end.escapeReason, policy === 'hold' ? 'line-snap' : 'hook-slip');
        assert.equal(end.catch, null);
      }
    }
  }
  assert.ok(landedSpecies.size >= 8);
  assert.ok(largestBlackCarp >= 6000, `largest black carp: ${largestBlackCarp} g`);
});

test('cast conditions stay frozen and the visual windup lasts exactly 30 simulation ticks', () => {
  const play = castV2(0, {clockHour: 18, waterBodyId: 'xiangjiang:main'});
  const context = play.getState().castContext;
  assert.equal(context.timeBand, 'sunset');
  assert.equal(context.waterBodyId, 'xiangjiang:main');
  assert.equal(context.ruleVersion, 2);
  assert.ok(Object.isFrozen(context));
  const control = castV2(0, {clockHour: 18, waterBodyId: 'xiangjiang:main'});
  let state;
  do {
    state = play.update(0.1, {clockHour: 2});
    assert.deepEqual(state, control.update(0.1));
  } while (state.phase !== 'biting');
  assert.deepEqual(state.castContext, context);
  play.act('hook');
  control.act('hook');
  let reeling = false;
  const warnings = [];
  for (let tick = 0; tick < 5000 && state.phase !== 'caught'; tick++) {
    state = play.getState();
    if (tick < 100 && state.telegraph) warnings.push(tick);
    if (state.phase !== 'fighting') break;
    if (state.rod.tension <= 0.42) reeling = true;
    if (state.rod.tension >= 0.56) reeling = false;
    const action = reeling ? 'reel-start' : 'reel-stop';
    play.act(action);
    control.act(action);
    assert.deepEqual(play.update(0.01), control.update(0.01));
  }
  assert.deepEqual(warnings, Array.from({length: 30}, (_, i) => 40 + i));
  assert.equal(state.phase, 'caught');
});

test('extreme rod modifiers preserve both tension directions and a safe-zone return resets escape timers', () => {
  for (const seed of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    const play = castV2(seed, {rodEffects: {surgeMultiplier: 2, lineControlMultiplier: 0.5}});
    while (['casting', 'waiting'].includes(play.getState().phase)) play.update(0.1);
    let state = play.act('hook');
    let holding = true;
    for (let tick = 0; tick < 600; tick++) {
      if (state.rod.tension >= 0.59) holding = false;
      if (state.rod.tension <= 0.41) holding = true;
      play.act(holding ? 'reel-start' : 'reel-stop');
      const next = play.update(0.01);
      const delta = next.rod.tension - state.rod.tension;
      assert.ok((holding ? delta : -delta) >= 0.0009 - 1e-12);
      state = next;
    }
    for (const [action, recover, zone] of [
      ['reel-start', 'reel-stop', 'tight'], ['reel-stop', 'reel-start', 'slack'],
    ]) {
      for (let trial = 0; trial < 2; trial++) {
        play.act(action);
        for (let tick = 0; tick < 500 && state.hudCue.tensionZone !== zone; tick++) state = play.update(0.01);
        assert.equal(state.hudCue.tensionZone, zone);
        assert.equal(play.update(0.1).phase, 'fighting');
        state = play.act(recover);
        for (let tick = 0; tick < 84 && state.hudCue.tensionZone !== 'safe'; tick++) state = play.update(0.01);
        assert.equal(state.phase, 'fighting');
        assert.equal(state.hudCue.tensionZone, 'safe');
      }
    }
  }
});

test('ten Xiang River fish are available all day and are quoted at the recorded price per jin', () => {
  const rates = new Map([
    ['topmouth-culter', 7.65], ['mandarin-fish', 54.335], ['grass-carp', 7.25],
    ['crucian-carp', 7.5], ['common-carp', 7], ['silver-carp', 3.75], ['bighead-carp', 8.5],
    ['catfish', 6], ['yellow-catfish', 13.75], ['black-carp', 9.25],
  ]);
  const fish = FISHING_CATCH_POOL_V2.filter(({kind}) => kind === 'fish');
  assert.equal(fish.length, rates.size);
  const bands = ['dawn', 'day', 'sunset', 'night'];
  for (const item of fish) {
    assert.ok(item.weightG[0] > 0 && item.weightG[1] > item.weightG[0]);
    assert.ok(['return', 'sustained', 'surge'].includes(item.fightPattern));
    assert.ok(bands.every(band => item.encounterWeights[band] > 0));
    assert.ok(new Set(Object.values(item.encounterWeights)).size > 1);
    for (const weightGrams of item.weightG) {
      assert.equal(quoteFishMarketV2({speciesId: item.id, weightGrams}),
        Math.max(1, Math.round(weightGrams * rates.get(item.id) / 500)));
    }
  }
  assert.equal(quoteFishMarketV2({id: 'crucian-carp', weightG: 90}), 1);
  assert.equal(quoteFishMarketV2({id: 'silver-carp', weightG: 1}), 1);
  assert.equal(quoteFishMarketV2({id: 'silver-carp', weightG: Infinity}), null);
  for (const item of FISHING_CATCH_POOL_V2.filter(({kind}) => kind !== 'fish')) {
    assert.equal(quoteFishMarketV2({id: item.id, weightG: item.weightG[0]}), null);
  }
  assert.equal(quoteCatch({speciesId: 'crucian-carp', weightG: 90, lengthCm: 12}), 5);
});
