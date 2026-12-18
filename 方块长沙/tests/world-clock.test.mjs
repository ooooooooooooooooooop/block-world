import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldClock } from '../src/world-clock.mjs';

function createHarness(overrides = {}) {
  const calls = {
    compile: 0,
    prepareFrame: 0,
    syncNpcPoses: 0,
    notifyState: 0,
  };
  const clockState = {
    photoMode: false,
    clock: { kind: 'realtime', hour: 12, playing: true },
    lastRealtimeFrame: undefined,
    clockSample: null,
    disposed: false,
    weather: 'clear',
    photoClock: null,
    clockTransition: null,
    timeMode: 'day',
    facadeGlowCurrent: 0,
    facadeGlowDuration: 0,
    facadeGlowFrom: 0,
    facadeGlowTarget: 0,
    facadeGlowElapsed: 0,
    shadowDirty: false,
    ...overrides.clockState,
  };
  const noopKit = { setTime() {}, setLightingSample() {}, setNightGlow() {} };
  const scene = { id: 'scene' };
  const camera = { id: 'camera' };
  const renderer = {
    compile(s, c) {
      calls.compile += 1;
      assert.equal(s, scene);
      assert.equal(c, camera);
    },
  };
  const PRESET_HOURS = { day: 12, sunset: 18, night: 22 };
  const api = createWorldClock({
    realtimeHourFromDate: () => 14,
    lighting: {
      setTime() {},
      setTimeOfDay(hour, weather) {
        return { hour, weather, time: 'day', phase: '午后', glow: { facade: 0.1 } };
      },
    },
    cityWater: noopKit,
    cityClouds: noopKit,
    traffic: noopKit,
    archLighting: noopKit,
    riverBoats: noopKit,
    heritageKit: noopKit,
    sourceModelKit: noopKit,
    streetscapeKit: noopKit,
    wuyiKit: noopKit,
    environmentKit: noopKit,
    streetLighting: noopKit,
    cityBuildingKit: noopKit,
    entries: new Map(),
    setLandmarkTime() {},
    syncNpcPoses() { calls.syncNpcPoses += 1; },
    prepareFrame() { calls.prepareFrame += 1; },
    renderer,
    scene,
    camera,
    notifyState() { calls.notifyState += 1; },
    wrapHour: (h) => ((h % 24) + 24) % 24,
    isWeatherMode: (w) => ['clear', 'rain', 'mist'].includes(w),
    syncShadowPolicy() {},
    readClock: ({ clockV1 }) => clockV1,
    PRESET_HOURS,
    refreshWeather() {},
    presetClock: (mode) => ({ kind: 'preset', hour: PRESET_HOURS[mode], playing: false }),
    clockState,
  });
  return { api, clockState, calls };
}

test('world-clock 默认在首次实时时钟同步时不调用全场景 renderer.compile', () => {
  const { api, clockState, calls } = createHarness();
  api.syncRealtimeClock(1);

  assert.equal(calls.compile, 0);
  assert.equal(clockState.shadowDirty, true);
  assert.equal(calls.syncNpcPoses, 1);
  assert.equal(calls.prepareFrame, 1);
  assert.ok(clockState.clockSample);
});

test('world-clock 在 warm=false 时不触发首帧预热与全场景 compile', () => {
  const { api, clockState, calls } = createHarness();
  api.syncRealtimeClock(undefined, false);

  assert.equal(calls.compile, 0);
  assert.equal(clockState.shadowDirty, false);
  assert.equal(calls.syncNpcPoses, 0);
  assert.equal(calls.prepareFrame, 0);
});

test('world-clock 仅在显式开启 compileOnActivate 时于首次激活调用 renderer.compile', () => {
  const { api, calls } = createHarness({ clockState: { compileOnActivate: true } });
  api.syncRealtimeClock(1);
  assert.equal(calls.compile, 1);

  api.setTime('night', false, false);
  api.setTimeOfDay(22);
  assert.equal(calls.compile, 2);
});
