import assert from 'node:assert/strict';
import {test} from 'node:test';
import streetLife from '../data/street-life.json' with {type: 'json'};
import {PRODUCTS} from '../src/economy-catalog.mjs';
import {burstPhase, computeSurgeRecovery, createRiverPlay} from '../src/river-play.mjs';

const spot = streetLife.spots.find(s => s.id === 'dufu-fishing');

function hook(seed, castOptions = {}, play = null) {
  const instance = play ?? createRiverPlay({seed, ruleVersion: 2});
  instance.enter(spot);
  instance.act('cast', castOptions);
  for (let i = 0; i < 400 && instance.getState().phase !== 'biting'; i++) instance.update(.05);
  assert.equal(instance.act('hook').phase, 'fighting');
  return instance;
}

function fight(seed, read = false, dt = .05, castOptions = {}) {
  const play = hook(seed, castOptions);
  let state = play.getState();
  let reel = false, sinceWarning = Infinity;
  const trace = [];
  const stepCount = Math.max(1, Math.round(.05 / dt));
  for (let i = 0; i < 900 && state.phase === 'fighting'; i++) {
    trace.push(state.hudCue);
    const t = state.rod.tension;
    sinceWarning = state.telegraph ? 0 : sinceWarning + 1;
    if (read && sinceWarning < 4) reel = t < .32;
    else if (read && sinceWarning <= 14) reel = t < .395;
    else if (t <= .45) reel = true;
    else if (t >= .55) reel = false;
    play.act(reel ? 'reel-start' : 'reel-stop');
    for (let j = 0; j < stepCount; j++) state = play.update(dt);
    if (state.phase === 'fighting') {
      assert.ok(Number.isFinite(state.rod.tension) && state.rod.tension >= 0 && state.rod.tension <= 1);
      assert.ok(Number.isFinite(state.rod.stamina) && state.rod.stamina >= 0 && state.rod.stamina <= 1);
      assert.ok(Number.isFinite(state.rod.lineLengthM) && state.rod.lineLengthM >= 0.8 && state.rod.lineLengthM <= 24);
    }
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

test('large return-pattern fish (>=2kg) preserve fixed control and gain from reading surges', () => {
  const castOptions = {
    rodEffects: PRODUCTS['bamboo-rod'].effect,
    baitEffects: PRODUCTS['plain-bait-pack'].effect,
  };
  for (const seed of [123, 265, 287, 514]) {
    const fixed = fight(seed, false, .05, castOptions);
    const read = fight(seed, true, .05, castOptions);
    assert.equal(fixed.catch.fightPattern, 'return');
    assert.ok(fixed.catch.weightG >= 2000, `seed ${seed} weight ${fixed.catch.weightG}`);
    assert.deepEqual(read.catch, fixed.catch);
    assert.deepEqual(read.context, fixed.context);
    assert.ok(fixed.trace.some(cue => cue.telegraph));
    assert.ok(read.trace.length < fixed.trace.length, `seed ${seed} read should be faster`);
  }
});

test('burstPhase and computeSurgeRecovery guard burstTicks<=0 and non-finite inputs', () => {
  assert.equal(burstPhase(null, 100), 0);
  assert.equal(burstPhase({burstPeriod: 0, burstTicks: 30}, 100), 0);
  assert.equal(burstPhase({burstPeriod: -235, burstTicks: 30}, 100), 0);
  assert.equal(burstPhase({burstPeriod: 235, burstTicks: 0}, 70), 0);
  assert.equal(burstPhase({burstPeriod: 235, burstTicks: -10}, 75), 0);
  assert.equal(burstPhase({burstPeriod: 235, burstTicks: Number.NaN}, 75), 0);
  assert.equal(burstPhase({burstPeriod: Number.POSITIVE_INFINITY, burstTicks: 30}, 75), 0);
  assert.equal(burstPhase({burstPeriod: 235, burstTicks: 30}, Number.NaN), 0);
  assert.equal(burstPhase({burstPeriod: 235, burstTicks: 30}, 70), 0);
  assert.ok(burstPhase({burstPeriod: 235, burstTicks: 30}, 85) === 0.5);

  // Not reeling or phase out of (0, 1) yields zero recovery and preserves finite lineSpeed
  assert.deepEqual(computeSurgeRecovery({reeling: false, phase: 0.75, tension: 0.38, reelSpeed: 1, lineSpeed: -1}), {lineSpeed: -1, recovery: 0});
  assert.deepEqual(computeSurgeRecovery({reeling: true, phase: 0, tension: 0.38, reelSpeed: 1, lineSpeed: -1}), {lineSpeed: -1, recovery: 0});
  assert.deepEqual(computeSurgeRecovery({reeling: true, phase: 1, tension: 0.38, reelSpeed: 1, lineSpeed: -1}), {lineSpeed: -1, recovery: 0});
  assert.deepEqual(computeSurgeRecovery({reeling: true, phase: Number.NaN, tension: 0.38, reelSpeed: 1, lineSpeed: -1}), {lineSpeed: -1, recovery: 0});
  assert.deepEqual(computeSurgeRecovery({reeling: true, phase: Number.POSITIVE_INFINITY, tension: 0.38, reelSpeed: 1, lineSpeed: Number.NaN}), {lineSpeed: 0, recovery: 0});

  // Extreme / non-finite reelSpeed, tension, lineSpeed stay finite and bounded within recovery [0, 6]
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1e9, 1e9]) {
    const out = computeSurgeRecovery({reeling: true, phase: 0.75, tension: bad, reelSpeed: bad, lineSpeed: bad});
    assert.ok(Number.isFinite(out.lineSpeed));
    assert.ok(Number.isFinite(out.recovery) && out.recovery >= 0 && out.recovery <= 6);
  }
  const peak = computeSurgeRecovery({reeling: true, phase: 0.75, tension: 0.35, reelSpeed: 999, lineSpeed: -1});
  assert.ok(peak.recovery <= 6 && peak.recovery > 5.9);
  // Extreme reelSpeed must be clamped to multiplier max 2x -> max extra pull is 1.24 * 2 * 6 = 14.88
  assert.ok(peak.lineSpeed >= -1 - 1.24 * 2 * 6 - 1e-9);

  // End-to-end extreme non-finite rod/bait effects & NaN dt never corrupt state or stall
  const play = hook(3, {
    rodEffects: {surgeMultiplier: Number.NaN, reelSpeedMultiplier: Number.POSITIVE_INFINITY, lineControlMultiplier: -100},
    baitEffects: {waitMultiplier: Number.NaN, largeFishOddsMultiplier: Number.POSITIVE_INFINITY},
  });
  play.update(Number.NaN);
  play.update(-1);
  let state = play.getState();
  for (let i = 0; i < 600 && state.phase === 'fighting'; i++) {
    play.act(state.rod.tension <= 0.45 ? 'reel-start' : 'reel-stop');
    state = play.update(0.05);
    if (state.phase === 'fighting') {
      assert.ok(Number.isFinite(state.rod.tension) && state.rod.tension >= 0 && state.rod.tension <= 1);
      assert.ok(Number.isFinite(state.rod.stamina) && state.rod.stamina >= 0 && state.rod.stamina <= 1);
      assert.ok(Number.isFinite(state.rod.lineLengthM) && state.rod.lineLengthM >= 0.8 && state.rod.lineLengthM <= 24);
    }
  }
  assert.equal(state.phase, 'caught');
});

test('30 consecutive casts on one instance leak zero state across casts', () => {
  const play = createRiverPlay({seed: 7, clockHour: 12, weather: 'clear', ruleVersion: 2});
  play.enter(spot);
  const castOptions = {
    rodEffects: PRODUCTS['carbon-rod'].effect,
    baitEffects: PRODUCTS['plain-bait-pack'].effect,
  };
  const seenCastIds = new Set();
  for (let round = 0; round < 30; round++) {
    hook(7, castOptions, play);
    let state = play.getState();
    assert.ok(!seenCastIds.has(state.castId));
    seenCastIds.add(state.castId);
    assert.equal(state.rod.stamina, 1);
    assert.equal(state.rod.tension, 0.5);
    let reel = false, sinceWarning = Infinity;
    for (let i = 0; i < 900 && state.phase === 'fighting'; i++) {
      const t = state.rod.tension;
      sinceWarning = state.telegraph ? 0 : sinceWarning + 1;
      if (sinceWarning < 4) reel = t < .32;
      else if (sinceWarning <= 14) reel = t < .395;
      else if (t <= .45) reel = true;
      else if (t >= .55) reel = false;
      play.act(reel ? 'reel-start' : 'reel-stop');
      state = play.update(.05);
    }
    assert.equal(state.phase, 'caught', `round ${round}`);
    const afterRelease = play.act('release');
    assert.equal(afterRelease.phase, 'idle');
    assert.equal(afterRelease.catch, null);
    assert.equal(afterRelease.castId, null);
    assert.equal(afterRelease.escapeReason, null);
  }
  assert.equal(seenCastIds.size, 30);
});

test('anti-cheat (hold, idle, spam), low-FPS (12 FPS), and carbon-rod boundaries hold', () => {
  // Continuous hold always snaps; idle always slips
  for (const seed of [1, 3, 123]) {
    const holdPlay = hook(seed);
    holdPlay.act('reel-start');
    let s = holdPlay.getState();
    for (let i = 0; i < 400 && s.phase === 'fighting'; i++) s = holdPlay.update(0.05);
    assert.equal(s.phase, 'escaped');
    assert.equal(s.escapeReason, 'line-snap');

    const idlePlay = hook(seed);
    idlePlay.act('reel-stop');
    s = idlePlay.getState();
    for (let i = 0; i < 400 && s.phase === 'fighting'; i++) s = idlePlay.update(0.05);
    assert.equal(s.phase, 'escaped');
    assert.equal(s.escapeReason, 'hook-slip');
  }

  // 50ms spam toggling cannot bypass line-snap on surge fish (seed 3 snaps under spam)
  const spamPlay = hook(3);
  let spamState = spamPlay.getState();
  let spamReel = false;
  for (let i = 0; i < 900 && spamState.phase === 'fighting'; i++) {
    spamReel = !spamReel;
    spamPlay.act(spamReel ? 'reel-start' : 'reel-stop');
    spamState = spamPlay.update(0.05);
  }
  assert.equal(spamState.phase, 'escaped');
  assert.equal(spamState.escapeReason, 'line-snap');

  // Low-FPS (12 FPS = 1/12 s step) lands cleanly with finite bounded physics
  for (const seed of [1, 3, 123]) {
    const lowPlay = hook(seed);
    let lowState = lowPlay.getState();
    let reel = false;
    for (let i = 0; i < 800 && lowState.phase === 'fighting'; i++) {
      const t = lowState.rod.tension;
      if (t <= 0.45) reel = true;
      else if (t >= 0.55) reel = false;
      lowPlay.act(reel ? 'reel-start' : 'reel-stop');
      lowState = lowPlay.update(1 / 12);
      if (lowState.phase === 'fighting') {
        assert.ok(Number.isFinite(lowState.rod.lineLengthM) && lowState.rod.lineLengthM >= 0.8 && lowState.rod.lineLengthM <= 24);
        assert.ok(Number.isFinite(lowState.rod.stamina) && lowState.rod.stamina >= 0 && lowState.rod.stamina <= 1);
      }
    }
    assert.equal(lowState.phase, 'caught', `low-fps seed ${seed}`);
  }

  // Carbon-rod rich-tier boundary: bounded physics + clear surge-reading gain
  const carbonOptions = {
    rodEffects: PRODUCTS['carbon-rod'].effect,
    baitEffects: PRODUCTS['surge-fish-bait'].effect,
  };
  for (const seed of [1, 3, 6, 123]) {
    const fixed = fight(seed, false, .05, carbonOptions);
    const read = fight(seed, true, .05, carbonOptions);
    assert.deepEqual(read.catch, fixed.catch);
    if (fixed.trace.some(cue => cue.telegraph)) {
      assert.ok(read.trace.length < fixed.trace.length, `carbon-rod seed ${seed}`);
    }
  }
});
