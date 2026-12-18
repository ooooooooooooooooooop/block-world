import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  createAudioEventBridge,
  DEFAULT_BRIDGE_LIMITS,
  FIREWORK_EVENT_CUES,
  UI_EVENT_CUES,
  VIGNETTE_EVENT_CUES,
  VALID_STALL_CUES,
  STALL_EVENT_CUE_MAP,
  resolveStallCue,
} from '../src/audio-event-bridge.mjs';
import { VIGNETTE_KINDS, evaluateOperatingIntensity } from '../src/old-street-vignettes.mjs';
import { STALL_CUES } from '../src/city-audio.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_SRC_PATH = path.resolve(__dirname, '../src/audio-event-bridge.mjs');

function makeHarness(limits = undefined) {
  let clockSec = 10.0;
  const played = [];
  const stalls = [];
  const bridge = createAudioEventBridge({
    play: (id, opts, whenSec) => {
      played.push({ id, opts, whenSec });
      return true;
    },
    playStall: (cue, opts) => {
      stalls.push({ cue, opts });
      return true;
    },
    now: () => clockSec,
    limits,
  });
  return {
    bridge,
    played,
    stalls,
    get now() { return clockSec; },
    setNow(t) { clockSec = t; },
    advance(dt) { clockSec += dt; },
  };
}

test('K3 frozen cue constants and guardrails (no rAF / PointLight / bench branches)', () => {
  assert.deepEqual(Object.values(FIREWORK_EVENT_CUES).sort(), [
    'firework-boom',
    'firework-crackle',
    'firework-whistle',
  ]);
  assert.deepEqual(Object.values(UI_EVENT_CUES).sort(), [
    'ui-chip',
    'ui-coin-in',
    'ui-coin-out',
    'ui-panel-close',
    'ui-panel-open',
  ]);
  assert.equal(Object.keys(VIGNETTE_EVENT_CUES).length, VIGNETTE_KINDS.length);
  for (const kind of VIGNETTE_KINDS) {
    assert.equal(VIGNETTE_EVENT_CUES[kind], `vignette-${kind}`);
  }
  assert.deepEqual([...VALID_STALL_CUES].sort(), Object.keys(STALL_CUES).sort());
  for (const mapped of Object.values(STALL_EVENT_CUE_MAP)) {
    assert.ok(Object.hasOwn(STALL_CUES, mapped), `mapped stall cue ${mapped} must be in STALL_CUES`);
  }

  const src = readFileSync(BRIDGE_SRC_PATH, 'utf8');
  assert.equal(src.includes('requestAnimationFrame'), false);
  assert.equal(src.includes('PointLight'), false);
  assert.equal(/isArtBenchContext|artBench|bench=/.test(src), false);
});

test('ingestFireworks schedules with physical delayS, computes pan, and deduplicates', () => {
  const h = makeHarness();
  const listener = { x: 0, y: 10, z: 0, yaw: 0 }; // facing -Z, right is +X

  const events = [
    { type: 'boom', at: 1.25, delayS: 1.5, gain: 0.9, position: { x: 300, y: 80, z: 0 } },
    { type: 'whistle', at: 1.30, delayS: 0.4, gain: 0.5, position: { x: -200, y: 40, z: 0 } },
    { type: 'crackle', at: 1.80, delayS: -0.5, gain: 0.35, position: { x: 0, y: 60, z: -200 } },
  ];

  const count1 = h.bridge.ingestFireworks(events, listener);
  assert.equal(count1, 3);
  assert.equal(h.played.length, 3);

  const byId = Object.fromEntries(h.played.map((c) => [c.id, c]));
  // Boom: delayS=1.5 -> when = 10 + 1.5 = 11.5; source at +X -> pan = +1
  assert.equal(byId['firework-boom'].whenSec, 11.5);
  assert.ok(byId['firework-boom'].opts.pan > 0.99);
  assert.ok(byId['firework-boom'].opts.gain > 0 && byId['firework-boom'].opts.gain <= 0.9);

  // Whistle: delayS=0.4 -> when = 10.4; source at -X -> pan = -1
  assert.equal(byId['firework-whistle'].whenSec, 10.4);
  assert.ok(byId['firework-whistle'].opts.pan < -0.99);

  // Crackle: negative delayS clamped to 0 -> never scheduled earlier than now
  assert.equal(byId['firework-crackle'].whenSec, 10.0);
  assert.ok(Math.abs(byId['firework-crackle'].opts.pan) < 1e-3);

  // Re-ingesting identical events must be deduplicated
  const count2 = h.bridge.ingestFireworks(events, listener);
  assert.equal(count2, 0);
  assert.equal(h.played.length, 3);
  assert.equal(h.bridge.stats().deduped, 3);
});

test('ingestFireworks enforces maxPerSecond & maxEventVoices by dropping lowest-gain events', () => {
  const h = makeHarness({ maxEventVoices: 6, maxPerSecond: 4 });
  const listener = { x: 0, y: 0, z: 0 };

  // 8 distinct events with distinct gains 0.1..0.8 in one climax burst
  const burst = Array.from({ length: 8 }, (_, idx) => ({
    type: 'boom',
    at: 20 + idx * 0.05,
    delayS: 0.2,
    gain: Number(((idx + 1) * 0.1).toFixed(2)),
    position: { x: 100 + idx * 10, y: 60, z: -100 },
  }));

  const playedCount = h.bridge.ingestFireworks(burst, listener);
  assert.equal(playedCount, 4);
  assert.equal(h.played.length, 4);

  // Only the 4 highest-gain events (0.8, 0.7, 0.6, 0.5) should survive
  const keptIntensities = h.played.map((c) => c.opts.intensity).sort((a, b) => a - b);
  assert.deepEqual(keptIntensities, [0.5, 0.6, 0.7, 0.8]);

  const st = h.bridge.stats();
  assert.equal(st.dropped, 4);
  assert.equal(st.droppedByRate, 4);

  // Concurrency attenuation: later simultaneous voices are ducked relative to raw gain
  assert.ok(h.played[3].opts.gain < h.played[3].opts.intensity);

  // Advance past 1s rate window, but still inside 2.4s boom duration (4 voices active, cap=6 -> only 2 slots left)
  h.advance(1.1);
  const burst2 = Array.from({ length: 4 }, (_, idx) => ({
    type: 'boom',
    at: 30 + idx * 0.05,
    delayS: 0.1,
    gain: Number((0.2 + idx * 0.2).toFixed(2)), // 0.2, 0.4, 0.6, 0.8
    position: { x: 120 + idx * 5, y: 70, z: -80 },
  }));
  const playedCount2 = h.bridge.ingestFireworks(burst2, listener);
  assert.equal(playedCount2, 2);
  const keptSecond = h.played.slice(4).map((c) => c.opts.intensity).sort((a, b) => a - b);
  assert.deepEqual(keptSecond, [0.6, 0.8]);
  assert.equal(h.bridge.stats().droppedByVoice, 2);
});

test('ingestEcology passes thunder distanceM, delayS, and azimuth pan through', () => {
  const h = makeHarness();
  const thunderEvents = [
    {
      type: 'thunder',
      kind: 'cloud-to-ground',
      distanceM: 3430,
      delayS: 10.0,
      azimuthRad: Math.PI / 6,
      intensity: 0.85,
      timestampS: 42.5,
    },
  ];

  const count = h.bridge.ingestEcology(thunderEvents);
  assert.equal(count, 1);
  assert.equal(h.played.length, 1);
  const call = h.played[0];
  assert.equal(call.id, 'thunder-distant');
  assert.equal(call.whenSec, 20.0); // now(10) + delayS(10)
  assert.equal(call.opts.distanceM, 3430);
  assert.ok(Math.abs(call.opts.pan - 0.5) < 1e-3); // sin(pi/6) = 0.5
  assert.equal(call.opts.kind, 'cloud-to-ground');

  // Deduplicate same thunder event
  assert.equal(h.bridge.ingestEcology(thunderEvents), 0);
  assert.equal(h.bridge.stats().deduped, 1);
});

test('ingestVignettes fades in/out by distance and stays silent outside operating hours', () => {
  const h = makeHarness({ ambienceRadiusM: 60, ambienceFadeInSec: 1.0, ambienceFadeOutSec: 1.0, ambienceLoopIntervalSec: 4.0 });
  const sites = [
    { id: 'noodle-1', kind: 'noodle-steam', position: { x: 10, y: 0, z: 0 } },
    { id: 'bbq-1', kind: 'bbq-charcoal', position: { x: 10, y: 0, z: 0 } },
  ];
  const nearListener = { x: 0, y: 0, z: 0 };
  const farListener = { x: 200, y: 0, z: 0 };

  // 08:00: noodle-steam is operating (breakfast peak), bbq-charcoal is closed (18:00-02:30)
  assert.ok(evaluateOperatingIntensity('noodle-steam', 8.0) > 0.8);
  assert.equal(evaluateOperatingIntensity('bbq-charcoal', 8.0), 0);

  h.bridge.ingestVignettes(sites, nearListener, 8.0);
  let st = h.bridge.stats();
  assert.ok(st.vignettes['noodle-steam'].targetGain > 0.5);
  assert.equal(st.vignettes['bbq-charcoal'].targetGain, 0);

  // Tick 0.5s -> noodle-steam fades in and triggers vignette-noodle-steam loop bed
  h.advance(0.5);
  const triggered = h.bridge.tick(0.5);
  assert.equal(triggered, 1);
  assert.equal(h.played.length, 1);
  assert.equal(h.played[0].id, 'vignette-noodle-steam');
  st = h.bridge.stats();
  assert.ok(st.vignettes['noodle-steam'].currentGain > 0.4);
  assert.equal(st.vignettes['noodle-steam'].active, true);
  assert.equal(st.vignettes['bbq-charcoal'].active, false);

  // Move outside radius -> targetGain drops to 0, fades out over ticks
  h.bridge.ingestVignettes(sites, farListener, 8.0);
  assert.equal(h.bridge.stats().vignettes['noodle-steam'].targetGain, 0);
  h.advance(1.2);
  h.bridge.tick(1.2);
  st = h.bridge.stats();
  assert.equal(st.vignettes['noodle-steam'].currentGain, 0);
  assert.equal(st.vignettes['noodle-steam'].active, false);

  // Outside operating hours (03:00): even right next to both sites, both remain silent
  h.bridge.ingestVignettes(sites, nearListener, 3.0);
  h.advance(0.5);
  assert.equal(h.bridge.tick(0.5), 0);
  assert.equal(h.bridge.stats().vignettes['noodle-steam'].targetGain, 0);
  assert.equal(h.bridge.stats().vignettes['bbq-charcoal'].targetGain, 0);
});

test('ingestPis chimes once for arriving/approaching and once for arrived per station', () => {
  const h = makeHarness();

  // Departing does not chime
  assert.equal(h.bridge.ingestPis({
    announcement: { phase: 'departing', lineId: 'line-2', currentStopId: 'stop-a', nextStopId: 'stop-b' },
  }), false);
  assert.equal(h.played.length, 0);

  // Approaching (= arriving) at stop-b chimes once
  assert.equal(h.bridge.ingestPis({
    announcement: { phase: 'approaching', lineId: 'line-2', currentStopId: 'stop-a', nextStopId: 'stop-b' },
  }), true);
  assert.equal(h.played.length, 1);
  assert.equal(h.played[0].id, 'pis-chime');
  assert.equal(h.played[0].opts.phase, 'arriving');

  // Repeated polling at same station+phase is deduped
  assert.equal(h.bridge.ingestPis({
    announcement: { phase: 'arriving', lineId: 'line-2', currentStopId: 'stop-a', nextStopId: 'stop-b' },
  }), false);
  assert.equal(h.played.length, 1);

  // Arrived at stop-b chimes once
  assert.equal(h.bridge.ingestPis({
    announcement: { phase: 'arrived', lineId: 'line-2', currentStopId: 'stop-b', nextStopId: 'stop-c' },
  }), true);
  assert.equal(h.played.length, 2);
  assert.equal(h.played[1].opts.phase, 'arrived');

  // Repeated arrived at stop-b is deduped
  assert.equal(h.bridge.ingestPis({
    announcement: { phase: 'arrived', lineId: 'line-2', currentStopId: 'stop-b', nextStopId: 'stop-c' },
  }), false);
  assert.equal(h.played.length, 2);

  // Next station stop-c approaching chimes again
  assert.equal(h.bridge.ingestPis({
    announcement: { phase: 'approaching', lineId: 'line-2', currentStopId: 'stop-b', nextStopId: 'stop-c' },
  }), true);
  assert.equal(h.played.length, 3);
});

test('ingestStall maps food-play, noodle-shop, and night-market events to the 4 STALL_CUES keys', () => {
  const h = makeHarness();

  // food-play start tofu -> tofu-sizzle
  assert.equal(h.bridge.ingestStall({ type: 'start', sound: 'tofu-sizzle', sensory: { sizzleCue: 'oil-sizzle-start' }, eventId: 'fp-1' }), true);
  // noodle-shop boil -> noodles-simmer
  assert.equal(h.bridge.ingestStall({ station: 'boil', feedback: { cue: 'boil-scoop' }, eventId: 'ns-1' }), true);
  // noodle-shop top -> ladle-clink
  assert.equal(h.bridge.ingestStall({ station: 'top', feedback: { cue: 'ladle-topping' }, eventId: 'ns-2' }), true);
  // night-market pickup -> plate-serve
  assert.equal(h.bridge.ingestStall({ action: 'pickup', ticket: { status: 'picked_up' }, operationId: 'nm-1' }), true);
  // unmapped order shout -> ignored
  assert.equal(h.bridge.ingestStall({ station: 'order', feedback: { cue: 'shout-order' } }), false);
  // duplicate eventId -> deduped
  assert.equal(h.bridge.ingestStall({ type: 'start', sound: 'tofu-sizzle', eventId: 'fp-1' }), false);

  assert.deepEqual(h.stalls.map((s) => s.cue), [
    'tofu-sizzle',
    'noodles-simmer',
    'ladle-clink',
    'plate-serve',
  ]);
  assert.equal(resolveStallCue({ type: 'serve' }), 'plate-serve');
  assert.equal(resolveStallCue({ type: 'ready', sensory: { sizzleCue: 'broth-lift-steam' } }), 'ladle-clink');
});

test('ingestUi deduplicates same kind within 80ms while allowing distinct kinds', () => {
  const h = makeHarness();

  assert.equal(h.bridge.ingestUi('coin-in'), true);
  assert.equal(h.played[0].id, 'ui-coin-in');

  // Within 80ms -> deduped
  h.advance(0.05);
  assert.equal(h.bridge.ingestUi('coin-in'), false);
  assert.equal(h.played.length, 1);

  // Distinct kind immediately allowed
  assert.equal(h.bridge.ingestUi('chip'), true);
  assert.equal(h.played[1].id, 'ui-chip');

  // After >= 80ms from first coin-in -> allowed again
  h.advance(0.04); // total 0.09s since first coin-in
  assert.equal(h.bridge.ingestUi('coin-in'), true);
  assert.equal(h.played[2].id, 'ui-coin-in');

  // Unknown UI kind rejected
  assert.equal(h.bridge.ingestUi('unknown-beep'), false);
});

test('dispose stops all subsequent play and playStall calls', () => {
  const h = makeHarness();
  h.bridge.dispose();

  assert.equal(h.bridge.stats().disposed, true);
  assert.equal(h.bridge.ingestFireworks([{ type: 'boom', at: 1, delayS: 0, gain: 0.8, position: { x: 10, y: 10, z: 0 } }], { x: 0, y: 0, z: 0 }), 0);
  assert.equal(h.bridge.ingestEcology([{ type: 'thunder', distanceM: 1000, delayS: 2, azimuthRad: 0, intensity: 0.8, timestampS: 1 }]), 0);
  assert.equal(h.bridge.ingestWeather({ weather: 'storm', distanceM: 1029 }, { x: 0, y: 0, z: 0 }), 0);
  assert.equal(h.bridge.ingestVignettes([{ kind: 'noodle-steam', position: { x: 1, y: 0, z: 0 } }], { x: 0, y: 0, z: 0 }, 8), 0);
  assert.equal(h.bridge.ingestPis({ announcement: { phase: 'arrived', currentStopId: 's1' } }), false);
  assert.equal(h.bridge.ingestStall({ type: 'serve' }), false);
  assert.equal(h.bridge.ingestUi('panel-open'), false);
  assert.equal(h.bridge.tick(1.0), 0);

  assert.equal(h.played.length, 0);
  assert.equal(h.stalls.length, 0);
});

test('DEFAULT_BRIDGE_LIMITS matches K3/WP-C2 defaults', () => {
  assert.equal(DEFAULT_BRIDGE_LIMITS.maxEventVoices, 8);
  assert.equal(DEFAULT_BRIDGE_LIMITS.maxPerSecond, 12);
  assert.equal(DEFAULT_BRIDGE_LIMITS.ambienceRadiusM, 60);
  assert.equal(DEFAULT_BRIDGE_LIMITS.uiDedupeMs, 80);
});

test('ingestWeather triggers thunder-distant with physical speed-of-sound delay only in storm/thunderstorm', () => {
  const h = makeHarness({ thunderIntervalSec: 5.0, maxThunderDelayS: 12.0, maxEventVoices: 2 });
  const listener = { x: 0, y: 0, z: 0, yaw: 0 };

  // Clear / overcast / light rain must trigger zero thunder events
  assert.equal(h.bridge.ingestWeather('clear', listener), 0);
  assert.equal(h.bridge.ingestWeather({ weather: 'overcast' }, listener), 0);
  assert.equal(h.bridge.ingestWeather({ kind: 'rain' }, listener), 0);
  assert.equal(h.bridge.ingestWeather({ state: 'light-rain' }, listener), 0);
  assert.equal(h.played.length, 0);

  // Storm with lightning 1029m to the right (+X) -> delayS = 1029 / 343 = 3.0s, pan = +1
  const c1 = h.bridge.ingestWeather({
    weather: 'storm',
    lightningPosition: { x: 1029, y: 0, z: 0 },
    intensity: 0.85,
  }, listener);
  assert.equal(c1, 1);
  assert.equal(h.played.length, 1);
  assert.equal(h.played[0].id, 'thunder-distant');
  assert.equal(h.played[0].opts.distanceM, 1029);
  assert.ok(Math.abs(h.played[0].opts.delayS - 3.0) < 1e-3);
  assert.equal(h.played[0].whenSec, 13.0);
  assert.ok(h.played[0].opts.pan > 0.99);

  // Polling within deterministic intervalSec (5.0s) is gated
  h.advance(2.0); // now = 12.0
  assert.equal(h.bridge.ingestWeather('thunderstorm', listener), 0);
  assert.equal(h.played.length, 1);

  // Advance past intervalSec -> second strike at huge distance (10000m) is capped at maxThunderDelayS (12.0s)
  h.advance(3.5); // now = 15.5
  const c2 = h.bridge.ingestWeather({
    kind: 'thunderstorm',
    distanceM: 10000,
    azimuthRad: -Math.PI / 6,
  }, listener);
  assert.equal(c2, 1);
  assert.equal(h.played.length, 2);
  assert.equal(h.played[1].opts.delayS, 12.0);
  assert.equal(h.played[1].whenSec, 27.5);
  assert.ok(Math.abs(h.played[1].opts.pan - (-0.5)) < 1e-3);

  // Voice limit enforcement: 2 overlapping thunder voices (13..19 and 27.5..33.5);
  // advance 5.5s -> now = 21.0, schedule at delay 7.0s (when=28.0, overlaps 27.5..33.5 only = 1),
  // then advance 5.5s -> now = 26.5, schedule at delay 2.0s (when=28.5, overlaps both 27.5..33.5 and 28..34 -> 2 >= maxEventVoices=2 -> dropped!)
  h.advance(5.5); // now = 21.0
  assert.equal(h.bridge.ingestWeather({ weather: 'storm', distanceM: 2401 }, listener), 1); // when = 28.0
  h.advance(5.5); // now = 26.5
  assert.equal(h.bridge.ingestWeather({ weather: 'storm', distanceM: 686 }, listener), 0); // when = 28.5 -> droppedByVoice
  assert.equal(h.bridge.stats().droppedByVoice, 1);
});

test('ingestPis triggers on etaSec <= 20 and station switch, with platform+line cooldown', () => {
  const h = makeHarness({ pisCooldownSec: 15.0 });

  // Enroute with etaSec > 20 does not chime
  assert.equal(h.bridge.ingestPis({
    lineId: 'line-1',
    platformId: 'plat-a',
    stationName: '五一广场',
    phase: 'enroute',
    etaSec: 25,
  }), false);
  assert.equal(h.played.length, 0);

  // Enroute entering etaSec <= 20 triggers pis-chime
  assert.equal(h.bridge.ingestPis({
    lineId: 'line-1',
    platformId: 'plat-a',
    stationName: '五一广场',
    phase: 'enroute',
    etaSec: 18,
  }), true);
  assert.equal(h.played.length, 1);
  assert.equal(h.played[0].id, 'pis-chime');
  assert.equal(h.played[0].opts.platformId, 'plat-a');

  // Station switch triggers pis-chime even without etaSec
  h.advance(2.0); // now = 12.0
  assert.equal(h.bridge.ingestPis({
    lineId: 'line-1',
    platformId: 'plat-a',
    stationName: '橘子洲',
  }), true);
  assert.equal(h.played.length, 2);

  // Switching back to 五一广场 within 15s cooldown is suppressed
  h.advance(3.0); // now = 15.0 (only 5s since 五一广场 chimed at 10.0)
  assert.equal(h.bridge.ingestPis({
    lineId: 'line-1',
    platformId: 'plat-a',
    stationName: '五一广场',
    etaSec: 12,
  }), false);
  assert.equal(h.played.length, 2);
  assert.ok(h.bridge.stats().deduped >= 1);

  // After cooldown expires (>= 15s since 10.0 -> now = 26.0), 五一广场 chimes again
  h.advance(11.0); // now = 26.0
  assert.equal(h.bridge.ingestPis({
    lineId: 'line-1',
    platformId: 'plat-a',
    stationName: '五一广场',
    etaSec: 12,
  }), true);
  assert.equal(h.played.length, 3);
});

test('ingestWeather does not lock thunder dedupe on weather state id="storm" across intervals', () => {
  const h = makeHarness();
  assert.equal(h.bridge.ingestWeather({ id: 'storm' }, { x: 0, y: 0, z: 0 }), 1);
  h.advance(10.0);
  assert.equal(h.bridge.ingestWeather({ id: 'storm' }, { x: 0, y: 0, z: 0 }), 1);
  h.advance(10.0);
  assert.equal(h.bridge.ingestWeather({ id: 'storm' }, { x: 0, y: 0, z: 0 }), 1);
  assert.equal(h.played.filter((p) => p.id === 'thunder-distant').length, 3);
});
