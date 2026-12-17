import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  AMBIENCE_LAYERS,
  FISHING_CUES,
  STALL_CUES,
  createAmbienceGraph,
  createCityAudio,
  guideAudioPreferences,
} from '../src/city-audio.mjs';
import {
  rainSurfaceProfile,
  waterfrontWaveProfile,
  wuyiUndergroundSoundscape,
} from '../src/place-soundscapes.mjs';
import {
  createStreetOrders,
  describeOrderHeat,
  STREET_ORDER_COOK_DURATION_SECONDS,
  STREET_ORDER_HEAT_CUES,
  STREET_ORDER_REWARD_PROFILE,
} from '../src/street-orders.mjs';
import { createDeliveryProgress } from '../src/delivery.mjs';
import { deriveDeliverySettlementId } from '../src/delivery-contract.mjs';
import { advanceDelivery, beginDelivery, completeDelivery, createEconomyState } from '../src/economy-core.mjs';

function createMockAudioContext(initialState = 'running') {
  const context = new EventTarget();
  Object.assign(context, {
    sampleRate: 8000,
    currentTime: 1,
    state: initialState,
    destination: {},
    nodes: [],
    activeSources: [],
    buffers: 0,
  });
  function param() {
    return {
      value: 0,
      events: [],
      setTargetAtTime(value, time, fade) {
        this.value = value;
        this.events.push(['target', value, time, fade]);
      },
      setValueAtTime(value, time) {
        this.value = value;
        this.events.push(['set', value, time]);
      },
      linearRampToValueAtTime(value, time) {
        this.value = value;
        this.events.push(['ramp', value, time]);
      },
      cancelScheduledValues() {
        this.events = [];
      },
    };
  }
  function node(kind, properties = {}) {
    const value = {
      kind,
      connections: [],
      connected: false,
      ...properties,
      connect(target) {
        this.connected = true;
        this.connections.push(target);
        return target;
      },
      disconnect(target) {
        this.connections = target ? this.connections.filter((c) => c !== target) : [];
        this.connected = this.connections.length > 0;
      },
    };
    context.nodes.push(value);
    return value;
  }
  function source(kind, properties = {}) {
    return node(kind, {
      started: null,
      stopped: null,
      onended: null,
      start(time) {
        this.started = time ?? 0;
        context.activeSources.push(this);
      },
      stop(time) {
        this.stopped = time ?? 0;
      },
      finish() {
        const handler = this.onended;
        this.onended = null;
        handler?.();
      },
      ...properties,
    });
  }
  context.createGain = () => node('gain', { gain: param() });
  context.createBiquadFilter = () => node('filter', { frequency: param(), Q: param() });
  context.createBufferSource = () => source('buffer');
  context.createOscillator = () => source('oscillator', { type: 'sine', frequency: param() });
  context.createBuffer = (numberOfChannels, length) => {
    context.buffers += 1;
    const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    return { numberOfChannels, length, getChannelData: (index) => channels[index] };
  };
  context.setState = (state) => {
    context.state = state;
    context.dispatchEvent(new Event('statechange'));
  };
  context.resume = async () => context.setState('running');
  context.suspend = async () => context.setState('suspended');
  context.close = async () => context.setState('closed');
  return context;
}

test('guideAudioPreferences defaults autoPlay=false and arrival updates never auto-play guides', async () => {
  assert.deepEqual(guideAudioPreferences(), { enabled: true, autoPlay: false, volume: 0.85 });
  assert.deepEqual(guideAudioPreferences(null), { enabled: true, autoPlay: false, volume: 0.85 });
  assert.deepEqual(guideAudioPreferences({ enabled: true }), { enabled: true, autoPlay: false, volume: 0.85 });
  assert.deepEqual(guideAudioPreferences({ autoPlay: 'yes' }), { enabled: true, autoPlay: false, volume: 0.85 });
  assert.deepEqual(guideAudioPreferences({ autoPlay: true }), { enabled: true, autoPlay: true, volume: 0.85 });

  let mediaCreated = 0;
  const context = createMockAudioContext('running');
  const audio = createCityAudio({
    preferences: { enabled: true, volume: 0.5, musicVolume: 0 },
    contextFactory: () => context,
    audioFactory: () => {
      mediaCreated += 1;
      return Object.assign(new EventTarget(), { play: async () => {}, pause() {} });
    },
  });
  await audio.setActive(true);
  assert.equal(audio.guidePreferences().autoPlay, false);
  audio.update({
    place: { placeId: 'taiping-street', weight: 1 },
    mix: { air: 0.2, road: 0.3, crowd: 0.6, water: 0, foliage: 0.1, room: 0 },
  });
  assert.equal(audio.guideState().status, 'idle');
  assert.equal(mediaCreated, 0);
  await audio.dispose();
});

test('rain surface layers differentiate hard pavement crispness vs foliage rustle without extra nodes', () => {
  // Defensive null / non-object / NaN handling
  assert.doesNotThrow(() => rainSurfaceProfile(null));
  assert.doesNotThrow(() => rainSurfaceProfile(undefined));
  assert.doesNotThrow(() => rainSurfaceProfile(42));
  assert.doesNotThrow(() => rainSurfaceProfile({ surface: null, foliageWeight: Number.NaN, enclosure: null }));
  const nullRain = rainSurfaceProfile(null);
  assert.equal(nullRain.surface, 'default');
  assert.ok(Number.isFinite(nullRain.bandpassHz) && Number.isFinite(nullRain.lowpassHz));

  const stone = rainSurfaceProfile({ surface: 'stone', foliageWeight: 0, enclosure: 'outdoor' });
  const grass = rainSurfaceProfile({ surface: 'grass', foliageWeight: 0.8, enclosure: 'outdoor' });
  const interior = rainSurfaceProfile({ surface: 'stone', foliageWeight: 0, enclosure: 'interior' });

  assert.ok(stone.lowpassHz > grass.lowpassHz, 'stone pavement has brighter rain high-frequency cutoff');
  assert.ok(stone.highFreqCrispness > grass.highFreqCrispness);
  assert.ok(grass.foliageRustleHz > stone.foliageRustleHz, 'foliage rain lifts foliage rustle band');
  assert.equal(interior.lowpassHz, 650);

  const context = createMockAudioContext('running');
  const graph = createAmbienceGraph(context);
  graph.setRunning(true);
  const baselineNodes = graph.evidence().soundscape.nodes;

  graph.update(
    { rain: 1, foliage: 0, air: 0.2, road: 0.2, water: 0, room: 0, crowd: 0.2 },
    { weather: 'rain', rainSurface: 'stone', enclosure: 'outdoor', weights: { green: 0 } },
  );
  assert.equal(graph.evidence().soundscape.rain.active, true);
  assert.equal(graph.evidence().soundscape.rain.cutoff, stone.lowpassHz);
  assert.equal(graph.evidence().soundscape.acoustics.rainSurface.surface, 'stone');
  assert.equal(graph.evidence().soundscape.nodes, baselineNodes + 4);

  graph.update(
    { rain: 1, foliage: 0.85, air: 0.2, road: 0.1, water: 0, room: 0, crowd: 0.1 },
    { weather: 'rain', rainSurface: 'foliage', foliageRain: 0.85, enclosure: 'outdoor', weights: { green: 0.85 } },
  );
  const foliageProfile = graph.evidence().soundscape.acoustics.rainSurface;
  assert.equal(foliageProfile.surface, 'foliage');
  assert.ok(foliageProfile.foliageRustleHz > AMBIENCE_LAYERS.foliage.frequency);
  assert.equal(graph.evidence().soundscape.nodes, baselineNodes + 4);

  // Stopping rain releases rain branch cleanly and resets surface acoustics
  graph.update({ rain: 0, foliage: 0.3 }, { weather: 'clear' });
  assert.equal(graph.evidence().soundscape.rain.active, false);
  assert.equal(graph.evidence().soundscape.acoustics.rainSurface, null);
  assert.equal(graph.evidence().soundscape.nodes, baselineNodes);

  graph.dispose();
  assert.ok(context.nodes.every((n) => !n.connected));
});

test('Xiangjiang waterfront wave profile smoothly transitions with wind speed and distance', () => {
  // Defensive null / non-object / NaN handling
  assert.doesNotThrow(() => waterfrontWaveProfile(null));
  assert.doesNotThrow(() => waterfrontWaveProfile(undefined));
  assert.doesNotThrow(() => waterfrontWaveProfile('invalid'));
  assert.doesNotThrow(() => waterfrontWaveProfile({
    windSpeed: Number.NaN,
    distance: Number.NaN,
    maxDistance: Number.NaN,
    placeId: 123,
  }));
  const nullWave = waterfrontWaveProfile(null);
  assert.equal(nullWave.isWaterfront, false);
  assert.ok(Number.isFinite(nullWave.centerHz) && Number.isFinite(nullWave.filterQ) && Number.isFinite(nullWave.lfoHz));

  const calmFar = waterfrontWaveProfile({ windSpeed: 1, distance: 110, placeId: 'xiangjiang-waterfront' });
  const windyNear = waterfrontWaveProfile({ windSpeed: 12, distance: 5, placeId: 'xiangjiang-waterfront' });
  const mid = waterfrontWaveProfile({ windSpeed: 6, distance: 45, placeId: 'dufu-pavilion' });

  assert.equal(calmFar.isWaterfront, true);
  assert.equal(windyNear.isWaterfront, true);
  assert.ok(windyNear.centerHz < mid.centerHz && mid.centerHz < calmFar.centerHz);
  assert.ok(windyNear.lfoHz > mid.lfoHz && mid.lfoHz > calmFar.lfoHz);
  assert.ok(windyNear.lapDepth > calmFar.lapDepth);

  const context = createMockAudioContext('running');
  const graph = createAmbienceGraph(context);
  graph.setRunning(true);
  const waterFilter = context.nodes.find((n) => n.kind === 'filter' && n.frequency?.value === AMBIENCE_LAYERS.water.frequency);
  const lfo = context.nodes.find((n) => n.kind === 'oscillator');

  graph.update(
    { water: 0.8, air: 0.4, road: 0.2, foliage: 0.1, room: 0, crowd: 0.2 },
    { place: { placeId: 'xiangjiang-waterfront', weight: 1 }, waterfront: { windSpeed: 12, distance: 5 } },
  );
  assert.equal(graph.evidence().soundscape.acoustics.waterfront.centerHz, windyNear.centerHz);
  assert.equal(waterFilter.frequency.value, windyNear.centerHz);
  assert.equal(lfo.frequency.value, windyNear.lfoHz);

  // Leaving waterfront restores water filter and LFO smoothly
  graph.update(
    { water: 0.1, air: 0.3, road: 0.5, foliage: 0.1, room: 0, crowd: 0.4 },
    { place: { placeId: 'wuyi-square', weight: 1 } },
  );
  assert.equal(graph.evidence().soundscape.acoustics.waterfront, null);
  assert.equal(waterFilter.frequency.value, AMBIENCE_LAYERS.water.frequency);
  assert.equal(lfo.frequency.value, 0.18);

  graph.dispose();
  assert.ok(context.nodes.every((n) => !n.connected));
});

test('wuyiUndergroundSoundscape provides enter/exit reverb decay and damping transitions', () => {
  assert.equal(wuyiUndergroundSoundscape(null, null, null), null);
  assert.equal(wuyiUndergroundSoundscape({ y: Number.NaN }, { spaceId: 'wuyi-station-ne', y: 56, acoustics: { enclosure: 'interior' } }, null), null);

  const stationSupport = { spaceId: 'wuyi-station-ne', y: 56, acoustics: { enclosure: 'interior' } };
  const portalSupport = { spaceId: 'wuyi-portal-6C', y: 56, acoustics: { enclosure: 'interior' } };

  const deepStation = wuyiUndergroundSoundscape({ y: 56 }, stationSupport);
  const nearExitPortal = wuyiUndergroundSoundscape({ y: 56 }, portalSupport, { portalProximity: 0.85 });

  assert.equal(deepStation.profile, 'wuyi-underground');
  assert.equal(deepStation.weight, 1);
  assert.ok(deepStation.reverb.decaySeconds > nearExitPortal.reverb.decaySeconds);
  assert.ok(deepStation.reverb.dampingHz < nearExitPortal.reverb.dampingHz);
  assert.ok(deepStation.reverb.wetness > nearExitPortal.reverb.wetness);
  assert.ok(deepStation.reverb.exitFadeSeconds > deepStation.reverb.enterFadeSeconds);
  assert.equal(wuyiUndergroundSoundscape({ y: 58 }, stationSupport), null);

  const context = createMockAudioContext('running');
  const graph = createAmbienceGraph(context);
  graph.setRunning(true);
  const baselineNodes = graph.evidence().soundscape.nodes;
  const roomFilter = context.nodes.find((n) => n.kind === 'filter' && n.frequency?.value === AMBIENCE_LAYERS.room.frequency);
  const roomGain = roomFilter.connections[0].connections[0];

  // Enter deep underground station: dampingHz, decay-driven Q, wetness-scaled room gain, and enterFadeSeconds all drive room nodes
  graph.update(deepStation.mix, { enclosure: 'interior', legacyRoad: 0, ...deepStation });
  assert.equal(graph.evidence().soundscape.acoustics.underground.active, true);
  assert.equal(graph.evidence().soundscape.acoustics.underground.dampingHz, deepStation.reverb.dampingHz);
  assert.equal(graph.evidence().soundscape.nodes, baselineNodes);
  assert.equal(roomFilter.frequency.value, deepStation.reverb.dampingHz);
  assert.equal(roomFilter.frequency.events.at(-1)[3], deepStation.reverb.enterFadeSeconds);
  const deepQ = roomFilter.Q.value;
  assert.ok(deepQ > AMBIENCE_LAYERS.room.Q, 'decaySeconds raises room filter resonance Q');
  assert.equal(roomFilter.Q.events.at(-1)[3], deepStation.reverb.enterFadeSeconds);
  const expectedDeepGain = deepStation.mix.room * AMBIENCE_LAYERS.room.gain * deepStation.reverb.wetness;
  assert.ok(Math.abs(roomGain.gain.value - expectedDeepGain) < 1e-9);
  assert.equal(roomGain.gain.events.at(-1)[3], deepStation.reverb.enterFadeSeconds);

  // Move toward exit portal (mix.room unchanged at 0.86, but wetness/dampingHz/decaySeconds change): room filter & gain smoothly adjust
  graph.update(nearExitPortal.mix, { enclosure: 'interior', legacyRoad: 0, ...nearExitPortal });
  assert.equal(roomFilter.frequency.value, nearExitPortal.reverb.dampingHz);
  assert.equal(roomFilter.frequency.events.at(-1)[3], nearExitPortal.reverb.enterFadeSeconds);
  assert.ok(roomFilter.Q.value < deepQ && roomFilter.Q.value > AMBIENCE_LAYERS.room.Q);
  const expectedPortalGain = nearExitPortal.mix.room * AMBIENCE_LAYERS.room.gain * nearExitPortal.reverb.wetness;
  assert.ok(expectedPortalGain < expectedDeepGain);
  assert.ok(Math.abs(roomGain.gain.value - expectedPortalGain) < 1e-9);
  assert.equal(roomGain.gain.events.at(-1)[3], nearExitPortal.reverb.enterFadeSeconds);

  // Exit to surface: room decays with exitFadeSeconds tail and restores filter frequency & Q
  graph.update(
    { air: 0.3, room: 0, road: 0.5, crowd: 0.6, water: 0, foliage: 0.1 },
    { enclosure: 'outdoor', place: { placeId: 'wuyi-square', weight: 1 } },
  );
  assert.equal(graph.evidence().soundscape.acoustics.underground.active, false);
  assert.equal(graph.evidence().targets.room, 0);
  assert.equal(roomGain.gain.value, 0);
  assert.equal(roomGain.gain.events.at(-1)[3], nearExitPortal.reverb.exitFadeSeconds);
  assert.equal(roomFilter.frequency.value, AMBIENCE_LAYERS.room.frequency);
  assert.equal(roomFilter.frequency.events.at(-1)[3], nearExitPortal.reverb.exitFadeSeconds);
  assert.equal(roomFilter.Q.value, AMBIENCE_LAYERS.room.Q);
  assert.equal(roomFilter.Q.events.at(-1)[3], nearExitPortal.reverb.exitFadeSeconds);
  assert.equal(graph.evidence().soundscape.nodes, baselineNodes);

  graph.dispose();
  assert.ok(context.nodes.every((n) => !n.connected));
});

test('stall audio cues coexist with FISHING_CUES, enforce cooldown/eventId dedupe and dispose cleanly', async () => {
  assert.deepEqual(Object.keys(STALL_CUES), ['tofu-sizzle', 'noodles-simmer', 'ladle-clink', 'plate-serve']);
  assert.deepEqual(Object.keys(FISHING_CUES), ['cast', 'splash', 'bite', 'reel', 'snap', 'catch']);

  const context = createMockAudioContext('running');
  const audio = createCityAudio({
    preferences: { enabled: true, volume: 0.6, musicVolume: 0 },
    contextFactory: () => context,
  });
  await audio.setActive(true);
  const baselineNodes = audio.evidence().graph.soundscape.nodes;

  // Trigger stall cue and fishing cue simultaneously without interfering with each other
  assert.equal(audio.playStallCue('tofu-sizzle', { heat: 0.95, eventId: 'order-1:sizzle' }), true);
  assert.equal(audio.playFishingCue('cast', { eventId: 'fish-1:cast' }), true);
  assert.equal(audio.evidence().graph.soundscape.stall.active, 1);
  assert.equal(audio.evidence().graph.soundscape.fishing.active, 1);

  // Cooldown & eventId deduplication
  assert.equal(audio.playStallCue('tofu-sizzle', { eventId: 'order-1:sizzle' }), false);
  assert.equal(audio.playStallCue('tofu-sizzle'), false, 'within cooldown window');
  assert.equal(audio.playStallCue('simmer', { heat: 0.9, eventId: 'order-2:simmer' }), true, 'alias resolves to noodles-simmer');
  assert.equal(audio.evidence().graph.soundscape.stall.lastCue, 'noodles-simmer');

  // After cooldown, same eventId stays blocked while new eventId plays
  context.currentTime += 1.0;
  assert.equal(audio.playStallCue('tofu-sizzle', { eventId: 'order-1:sizzle' }), false);
  assert.equal(audio.playStallCue('tofu-sizzle', { eventId: 'order-3:sizzle' }), true);

  // Finish all active transient sources -> node count returns strictly to baseline
  for (const src of context.activeSources.splice(0)) src.finish();
  assert.equal(audio.evidence().graph.soundscape.stall.active, 0);
  assert.equal(audio.evidence().graph.soundscape.fishing.active, 0);
  assert.equal(audio.evidence().graph.soundscape.nodes, baselineNodes);

  // Active stall cue is released immediately on dispose with zero dangling nodes
  context.currentTime += 1.0;
  assert.equal(audio.playStallCue('plate-serve'), true);
  assert.equal(audio.evidence().graph.soundscape.stall.active, 1);
  await audio.dispose();
  assert.equal(audio.playStallCue('tofu-sizzle'), false);
  assert.equal(context.state, 'closed');
  assert.ok(context.nodes.every((n) => !n.connected));
});

test('street-orders exposes sensory heat feedback labels without altering reward formula', () => {
  const { spots } = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));
  const tofu = spots.find((spot) => spot.interactionKind === 'food-stinky-tofu');
  const noodles = spots.find((spot) => spot.interactionKind === 'food-noodles');
  const at = (spot) => ({ x: spot.x, z: spot.z });

  assert.equal(STREET_ORDER_HEAT_CUES.undercooked.label, '火候偏生');
  assert.equal(STREET_ORDER_HEAT_CUES.prime.label, '火候正旺');
  assert.equal(STREET_ORDER_HEAT_CUES.scorched.label, '微焦');
  assert.equal(describeOrderHeat(0.5, undefined, { phase: 'idle' }), null);

  const orders = createStreetOrders();
  assert.equal(orders.getState().heatFeedback, null);
  assert.equal(orders.accept(tofu, at(tofu), { requiredSelections: ['garlic-water', 'chili'] }), true);
  orders.select('garlic-water');
  orders.select('chili');

  // 刚下锅
  assert.equal(orders.getState().heatStage, 'warming');
  assert.equal(orders.getState().heatLabel, '刚下锅');
  assert.equal(orders.getState().heatFeedback.canPlate, false);

  // 火候偏生 (6s / 12s = 0.5)
  orders.update(6, at(tofu));
  assert.equal(orders.getState().heatStage, 'undercooked');
  assert.equal(orders.getState().heatLabel, '火候偏生');
  assert.equal(orders.getState().heatFeedback.canPlate, false);

  // 渐入佳境 (9.84s / 12s = 0.82)
  orders.update(3.84, at(tofu));
  assert.equal(orders.getState().heatStage, 'almost');
  assert.equal(orders.getState().heatLabel, '渐入佳境');
  assert.equal(orders.getState().heatFeedback.canPlate, true);

  // 火候正旺 (11.4s / 12s = 0.95)
  orders.update(1.56, at(tofu));
  assert.equal(orders.getState().heatStage, 'prime');
  assert.equal(orders.getState().heatLabel, '火候正旺');
  assert.ok(orders.getState().heatFeedback.sensoryHint.includes('外焦里嫩'));
  assert.throws(() => { orders.getState().heatFeedback.label = 'forged'; }, TypeError);

  assert.equal(orders.plate().ok, true);
  assert.equal(orders.getState().heatStage, 'prime');
  const idealResult = orders.deliver(at(tofu));
  assert.equal(idealResult.ok, true);
  assert.equal(idealResult.completedActivity.suggestedReward, STREET_ORDER_REWARD_PROFILE.maxReward);

  // Overcooked noodles -> 微焦, standard reward preserved
  assert.equal(orders.accept(noodles, at(noodles), {
    requiredNoodleStyle: 'round',
    noodleStyle: 'round',
    requiredSelections: ['chili-pork'],
  }), true);
  orders.select('chili-pork');
  orders.update(STREET_ORDER_COOK_DURATION_SECONDS * 1.2, at(noodles));
  assert.equal(orders.getState().heatStage, 'scorched');
  assert.equal(orders.getState().heatLabel, '微焦');
  assert.equal(orders.plate().ok, true);
  const scorchedResult = orders.deliver(at(noodles));
  assert.equal(scorchedResult.ok, true);
  assert.equal(scorchedResult.completedActivity.outcome, 'standard');
  assert.equal(scorchedResult.completedActivity.suggestedReward, STREET_ORDER_REWARD_PROFILE.minReward);
});

test('delivery getProgress adds readonly parkStability/nextCheckpointDistance while preserving settlement contracts', () => {
  const fixtureRoute = {
    routeId: 'wave2-route',
    version: 1,
    minRideMs: 1200,
    minRideDistance: 8,
    reward: 52,
    pickup: { x: 0, y: 0, z: 0, radius: 0.5, verticalTolerance: 0.4 },
    checkpoints: [
      { id: 'mid', x: 4, y: 0, z: 0, radius: 0.5, verticalTolerance: 0.4 },
      { id: 'end', x: 8, y: 0, z: 0, radius: 0.5, verticalTolerance: 0.4 },
    ],
  };
  const pose = (x, distanceRidden, speed = 4) => ({
    x,
    y: 0,
    z: 0,
    mobility: { mode: 'ride', speed, stopReason: null, distanceRidden },
  });

  const ledger = { getRoute: () => fixtureRoute };
  let state = beginDelivery(createEconomyState(), { operationId: 'wave2-run-1', routeId: fixtureRoute.routeId }, ledger);
  assert.equal(state.ok, true);

  const progress = createDeliveryProgress(fixtureRoute, state.snapshot.delivery);
  Object.assign(ledger, { verifyCheckpoint: progress.verifyCheckpoint, canComplete: progress.canComplete });

  // Before any samples: legacy shape preserved + readonly helper defaults
  const initial = progress.getProgress();
  assert.deepEqual(initial, { nextCheckpoint: 0, activeRideMs: 0, riddenDistance: 0, parked: false });
  assert.equal(initial.parkStability, 0);
  assert.equal(initial.nextCheckpointDistance, null);
  assert.equal(initial.nextCheckpointId, 'mid');
  assert.equal(initial.inFinalZone, false);
  assert.throws(() => { initial.parkStability = 1; }, TypeError);

  // Ride toward first checkpoint and verify distance decreases smoothly
  let x = 0;
  let dist = 0;
  progress.sample(pose(x, dist), 100);
  assert.equal(progress.getProgress().nextCheckpointDistance, 4);

  for (let i = 0; i < 10; i += 1) {
    x += 0.4;
    dist += 0.4;
    progress.sample(pose(x, dist), 100);
  }
  assert.equal(progress.getProgress().nextCheckpointDistance, 0);
  const firstAdvance = progress.getAdvanceInput();
  assert.equal(firstAdvance?.checkpointId, 'mid');
  state = advanceDelivery(state.snapshot, firstAdvance, ledger);
  assert.equal(state.ok, true);
  assert.equal(progress.acknowledge(state.snapshot.delivery), true);
  assert.equal(progress.acknowledge(state.snapshot.delivery), false, 'duplicate acknowledge rejected');

  // Next checkpoint is now 'end' at x=8 -> distance 4
  assert.equal(progress.getProgress().nextCheckpointId, 'end');
  assert.equal(progress.getProgress().nextCheckpointDistance, 4);

  // Ride to final zone
  for (let i = 0; i < 10; i += 1) {
    x += 0.4;
    dist += 0.4;
    progress.sample(pose(x, dist), 100);
  }
  const finalAdvance = progress.getAdvanceInput();
  assert.equal(finalAdvance?.checkpointId, 'end');
  state = advanceDelivery(state.snapshot, finalAdvance, ledger);
  assert.equal(state.ok, true);
  assert.equal(progress.acknowledge(state.snapshot.delivery), true);

  // Park stability climbs linearly to 1.0 over 600ms; completion unlocks only once fully parked
  assert.equal(progress.getCompleteInput(), null);
  for (let tick = 1; tick <= 5; tick += 1) {
    progress.sample(pose(x, dist, 0), 100);
    const snap = progress.getProgress();
    assert.equal(snap.inFinalZone, true);
    assert.equal(snap.parked, false);
    assert.ok(Math.abs(snap.parkStability - tick / 6) < 0.001);
    assert.equal(progress.getCompleteInput(), null);
  }
  progress.sample(pose(x, dist, 0), 100);
  const parkedSnap = progress.getProgress();
  assert.equal(parkedSnap.parked, true);
  assert.equal(parkedSnap.parkStability, 1);

  const completeInput = progress.getCompleteInput();
  assert.deepEqual(completeInput, {
    runId: 'wave2-run-1',
    settlementId: deriveDeliverySettlementId('wave2-run-1'),
  });
  const paid = completeDelivery(state.snapshot, completeInput, ledger);
  assert.equal(paid.ok, true);
  assert.equal(paid.snapshot.balance, fixtureRoute.reward);
  assert.equal(completeDelivery(paid.snapshot, completeInput, ledger).ok, false, 'single settlement enforced');
});
