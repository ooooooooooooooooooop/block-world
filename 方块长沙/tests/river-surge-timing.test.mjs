import assert from 'node:assert/strict';
import {test} from 'node:test';
import streetLife from '../data/street-life.json' with {type: 'json'};
import {createRiverPlay} from '../src/river-play.mjs';

const spot = streetLife.spots.find(s => s.id === 'dufu-fishing');

function hook(seed) {
  const play = createRiverPlay({seed, ruleVersion: 2});
  play.enter(spot);
  play.act('cast');
  for (let i = 0; i < 240 && play.getState().phase !== 'biting'; i++) play.update(.05);
  assert.equal(play.act('hook').phase, 'fighting');
  return play;
}

function fight(seed, read = false, dt = .05) {
  const play = hook(seed);
  let state = play.getState();
  let reel = false, sinceWarning = Infinity;
  const trace = [];
  for (let i = 0; i < 900 && state.phase === 'fighting'; i++) {
    trace.push(state.hudCue);
    const t = state.rod.tension;
    sinceWarning = state.telegraph ? 0 : sinceWarning + 1;
    if (read && sinceWarning < 4) reel = t < .32;
    else if (read && sinceWarning <= 14) reel = t < .395;
    else if (t <= .45) reel = true;
    else if (t >= .55) reel = false;
    play.act(reel ? 'reel-start' : 'reel-stop');
    for (let j = 0; j < Math.round(.05 / dt); j++) state = play.update(dt);
  }
  assert.equal(state.phase, 'caught');
  return {trace, catch: state.catch, context: state.castContext};
}

test('V2 quiet fish retain their original landing time and never signal a surge', () => {
  const fixed = fight(5);
  assert.equal(fixed.catch.id, 'yellow-catfish');
  assert.equal(fixed.trace.length, 373);
  assert.ok(fixed.trace.every(cue => !cue.telegraph));
  assert.deepEqual(fight(5, true), fixed);
});

test('tight winding stalls smoothly on the rising pulse without paying out extra line', () => {
  const wound = hook(3);
  const loose = hook(3);
  for (const play of [wound, loose]) {
    for (let i = 0; i < 80; i++) {
      play.act(play.getState().rod.tension < .56 ? 'reel-start' : 'reel-stop');
      play.update(.01);
    }
  }
  wound.act('reel-start');
  const start = wound.getState().rod;
  assert.ok(start.tension > .45 && start.tension < start.safeMax);
  loose.act('reel-stop');
  const drift = loose.update(.01).rod.lineLengthM - start.lineLengthM;
  const unrestricted = 1.24 * .01 - drift * .35 / .48;
  const actual = start.lineLengthM - wound.update(.01).rod.lineLengthM;
  assert.ok(actual > 0 && actual < unrestricted - 1e-6);
});

test('reading the warning improves paired fight times while ordinary control still lands each fish', () => {
  const gains = [];
  for (let seed = 1; seed <= 60; seed++) {
    const fixed = fight(seed);
    const read = fight(seed, true);
    assert.deepEqual(read.catch, fixed.catch);
    if (fixed.trace.some(cue => cue.telegraph)) gains.push(1 - read.trace.length / fixed.trace.length);
    else assert.deepEqual(read.trace, fixed.trace);
  }
  assert.ok(gains.length >= 20);
  assert.ok(gains.reduce((sum, gain) => sum + gain, 0) / gains.length > .10);
});

test('V2 unloading through the peak and reeling on the downslope saves time without changing the catch', () => {
  for (const seed of [1, 2, 3, 6]) {
    const fixed = fight(seed);
    const read = fight(seed, true);
    assert.deepEqual(read.context, fixed.context);
    assert.deepEqual(read.catch, fixed.catch);
    assert.deepEqual(read.trace.slice(0, 9), fixed.trace.slice(0, 9));
    assert.deepEqual(read.trace.slice(8, 14).map(cue => cue.surgeWarningTicks), [30, 25, 20, 15, 10, 5]);
    assert.ok(read.trace.length < fixed.trace.length, String(seed));
    assert.deepEqual(fight(seed, true, .01), read);
  }
});
