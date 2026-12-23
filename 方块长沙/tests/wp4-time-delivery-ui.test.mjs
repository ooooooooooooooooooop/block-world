import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Color, MathUtils } from 'three';
import { formatClockHour, sampleTimeOfDay } from '../src/time-of-day.mjs';
import { resolveCityLighting } from '../src/city-lighting.mjs';
import { createWorldClock } from '../src/world-clock.mjs';
import { createRideHud } from '../src/game-hud.mjs';
import { DELIVERY_ROUTES } from '../src/delivery-routes.mjs';
import { ECONOMY_CODES } from '../src/economy-core.mjs';
import { formatEconomyError } from '../src/economy-ui.mjs';
import { appBody } from './helpers/app-vm.mjs';

const close = (a, b, epsilon = 1e-9) => assert.ok(Math.abs(a - b) < epsilon, `${a} vs ${b}`);
const smooth = t => t * t * (3 - 2 * t);

test('time-of-day and world-clock show 下午 for 14:00-17:29 and 黄昏 from 17:30 without altering lighting interpolation', () => {
  const clockState = {
    photoMode: false,
    clock: { kind: 'clock', hour: 12, playing: false },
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
  };
  const noopKit = { setTime() {}, setLightingSample() {}, setNightGlow() {} };
  const worldClock = createWorldClock({
    realtimeHourFromDate: () => 15.4,
    lighting: {
      setTime() {},
      setTimeOfDay(hour, weather) {
        return sampleTimeOfDay(hour, weather, resolveCityLighting);
      },
    },
    cityWater: noopKit, cityClouds: noopKit, traffic: noopKit, archLighting: noopKit,
    riverBoats: noopKit, heritageKit: noopKit, sourceModelKit: noopKit, nonGeoPropKit: noopKit,
    streetscapeKit: noopKit, wuyiKit: noopKit, environmentKit: noopKit, streetLighting: noopKit,
    cityBuildingKit: noopKit,
    entries: new Map(), setLandmarkTime() {}, syncNpcPoses() {}, prepareFrame() {},
    renderer: {}, scene: {}, camera: {}, notifyState() {},
    wrapHour: h => ((h % 24) + 24) % 24,
    isWeatherMode: w => ['clear', 'rain', 'mist'].includes(w),
    syncShadowPolicy() {}, readClock: ({ clockV1 }) => clockV1,
    PRESET_HOURS: { day: 12, sunset: 17.5, night: 21 },
    refreshWeather() {}, presetClock: mode => ({ kind: 'preset', hour: mode === 'day' ? 12 : 17.5, playing: false }),
    clockState,
  });

  const boundaries = [
    [13 + 59 / 60, '正午', 'day'],
    [14, '下午', 'day'],
    [15 + 24 / 60, '下午', 'day'],
    [16 + 59 / 60, '下午', 'day'],
    [17, '下午', 'sunset'],
    [17 + 29 / 60, '下午', 'sunset'],
    [17.5, '黄昏', 'sunset'],
    [18 + 29 / 60, '黄昏', 'sunset'],
    [19, '蓝调时分', 'night'],
  ];

  for (const [hour, expectedPhase, expectedTime] of boundaries) {
    const sample = sampleTimeOfDay(hour, 'clear', resolveCityLighting);
    assert.equal(sample.phase, expectedPhase, `sampleTimeOfDay(${formatClockHour(hour)}).phase`);
    assert.equal(sample.time, expectedTime, `sampleTimeOfDay(${formatClockHour(hour)}).time`);

    worldClock.setTimeOfDay(hour);
    const state = worldClock.getClockState();
    assert.equal(state.phase, expectedPhase, `worldClock(${formatClockHour(hour)}).phase`);
    assert.equal(state.time, expectedTime, `worldClock(${formatClockHour(hour)}).time`);
  }

  // Verify 12.5 -> 17.5 lighting interpolation (palette, azimuth, elevation, keyScale, window glow) is unchanged.
  const dayLight = resolveCityLighting('day', 'clear');
  const sunsetLight = resolveCityLighting('sunset', 'clear');
  for (const hour of [14, 15.5, 16 + 59 / 60, 17, 17 + 29 / 60]) {
    const sample = sampleTimeOfDay(hour, 'clear', resolveCityLighting);
    const weight = smooth((hour - 12.5) / (17.5 - 12.5));
    const expectedTop = new Color(dayLight.top).lerp(new Color(sunsetLight.top), weight);
    close(sample.palette.top.r, expectedTop.r);
    close(sample.palette.top.g, expectedTop.g);
    close(sample.palette.top.b, expectedTop.b);
    close(sample.palette.azimuthDeg, MathUtils.lerp(175, 255, weight));
    close(sample.palette.elevationDeg, MathUtils.lerp(70, 18, weight));
    close(sample.keyScale, 1);
    close(sample.glow.facade, MathUtils.lerp(0, 0.35, weight));
    assert.deepEqual(sample.pmrem, { a: 'day', b: 'sunset', weight });
  }
});

test('syncPhoneStatus always matches world clock time in realtime, clock, and preset modes', () => {
  const src = appBody();
  const fnStart = src.indexOf('function syncPhoneStatus(){');
  const fnEnd = src.indexOf('\nfunction ', fnStart + 1);
  const fnSrc = src.slice(fnStart, fnEnd);

  const nodes = {
    'smartphone-shell': { dataset: {} },
    'phone-time': { textContent: '' },
    'phone-weather': { textContent: '' },
    'phone-signal': { dataset: {} },
  };
  let currentClock = { kind: 'realtime', hour: 15 + 53 / 60, weather: 'clear' };
  const phoneOS = {
    updateStatus() {},
    getState: () => ({
      phone: { frameStyle: 'classic', screenShape: 'rounded' },
      statusBar: { time: '00:39', weather: 'clear', signalBars: 4 },
    }),
  };
  const syncPhoneStatus = runInNewContext(`${fnSrc}; syncPhoneStatus;`, {
    $: id => nodes[id] ?? null,
    phoneOS,
    world: { getClockState: () => currentClock },
    isWeatherMode: w => ['clear', 'mist', 'rain'].includes(w),
    formatClockHour,
    t: s => s,
  });

  // Realtime mode: must display game world time (15:53), never wall-clock statusBar.time (00:39).
  syncPhoneStatus();
  assert.equal(nodes['phone-time'].textContent, '15:53');

  // Clock mode & preset mode: consistent with formatClockHour.
  currentClock = { kind: 'clock', hour: 17 + 29 / 60, weather: 'mist' };
  syncPhoneStatus();
  assert.equal(nodes['phone-time'].textContent, '17:29');

  // Missing/invalid clock hour: gracefully falls back to statusBar.time.
  currentClock = { kind: 'realtime', hour: Number.NaN, weather: 'clear' };
  syncPhoneStatus();
  assert.equal(nodes['phone-time'].textContent, '00:39');
});

function createHudDoc() {
  const nodes = new Map();
  return {
    getElementById(id) {
      if (!nodes.has(id)) {
        const attrs = new Map();
        const listeners = new Map();
        nodes.set(id, {
          id,
          hidden: true,
          innerHTML: '',
          textContent: '',
          parentElement: id === 'delivery-board' ? { id: 'phone-app-content' } : null,
          setAttribute: (name, value) => attrs.set(name, value),
          getAttribute: name => attrs.get(name),
          toggleAttribute() {},
          addEventListener(type, fn, { signal }) {
            listeners.set(type, fn);
            signal.addEventListener('abort', () => listeners.delete(type));
          },
          click: (target = null) => listeners.get('click')?.({ target }),
        });
      }
      return nodes.get(id);
    },
  };
}

test('delivery HUD shows pending, failure, and success feedback states without silently swallowing clicks', async () => {
  const doc = createHudDoc();
  const route = DELIVERY_ROUTES[0];
  let delivery = { offers: [{ ...route, canPickup: false }] };
  let resolveBegin;
  const calls = [];
  const hud = createRideHud({
    doc,
    getDeliveryState: () => delivery,
    onDeliveryAction(action, value) {
      calls.push([action, value]);
      return new Promise(resolve => { resolveBegin = resolve; });
    },
  });
  const get = id => doc.getElementById(id);

  // Far from pickup: button is still clickable (not hard-disabled) so player receives clear feedback.
  hud.update(route.pickup);
  assert.doesNotMatch(get('delivery-offers').innerHTML, /\bdisabled\b/);
  assert.match(get('delivery-offers').innerHTML, /data-delivery-pickup="far"/);

  // Click -> enters pending state immediately and blocks duplicate submits.
  get('delivery-offers').click({ closest: () => ({ dataset: { deliveryRoute: route.routeId }, disabled: false }) });
  assert.equal(get('delivery-feedback').hidden, false);
  assert.equal(get('delivery-feedback').textContent, '正在接单…');
  assert.equal(get('delivery-feedback').getAttribute('data-delivery-feedback-state'), 'pending');
  assert.match(get('delivery-offers').innerHTML, /aria-busy="true"/);
  assert.match(get('delivery-offers').innerHTML, /\bdisabled\b/);

  // Duplicate click while pending is ignored.
  get('delivery-offers').click({ closest: () => ({ dataset: { deliveryRoute: route.routeId }, disabled: false }) });
  assert.equal(calls.length, 1);

  // Failure response -> shows localized error and re-enables offer button.
  resolveBegin({ ok: false, code: ECONOMY_CODES.INVALID_DELIVERY_ENDPOINT });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(get('delivery-feedback').hidden, false);
  assert.equal(get('delivery-feedback').textContent, formatEconomyError(ECONOMY_CODES.INVALID_DELIVERY_ENDPOINT));
  assert.equal(get('delivery-feedback').getAttribute('data-delivery-feedback-state'), 'error');
  assert.doesNotMatch(get('delivery-offers').innerHTML, /\bdisabled\b/);

  // Success response -> transitions to active run view with clear confirmation.
  delivery = { offers: [{ ...route, canPickup: true }] };
  hud.update(route.pickup);
  get('delivery-offers').click({ closest: () => ({ dataset: { deliveryRoute: route.routeId }, disabled: false }) });
  delivery = { run: { status: 'active', routeId: route.routeId, runId: 'run-42', nextCheckpoint: 0 } };
  resolveBegin({ ok: true, code: ECONOMY_CODES.OK });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(get('delivery-feedback').hidden, false);
  assert.match(get('delivery-feedback').textContent, /已接单：福庆街/);
  assert.equal(get('delivery-feedback').getAttribute('data-delivery-feedback-state'), 'success');
  assert.equal(get('delivery-cancel').hidden, false);
  assert.equal(get('delivery-offers').innerHTML, '');
  hud.dispose();
});

test('delivery HUD clears accepted-order feedback on completion, cancellation, and order switch', async () => {
  const doc = createHudDoc();
  const routeA = DELIVERY_ROUTES[0];
  const routeB = DELIVERY_ROUTES[1] ?? DELIVERY_ROUTES[0];
  let delivery = { offers: [{ ...routeA, canPickup: true }] };
  let resolveBegin;
  const actions = [];
  const hud = createRideHud({
    doc,
    getDeliveryState: () => delivery,
    onDeliveryAction(action, value) {
      actions.push([action, value]);
      if (action === 'begin') return new Promise(resolve => { resolveBegin = resolve; });
      if (action === 'cancel') {
        delivery = { offers: [{ ...routeA, canPickup: true }] };
        return Promise.resolve({ ok: true });
      }
      return Promise.resolve({ ok: true });
    },
  });
  const get = id => doc.getElementById(id);

  // 1) Accept -> active -> completed settlement must clear "已接单" feedback
  hud.update(routeA.pickup);
  get('delivery-offers').click({ closest: () => ({ dataset: { deliveryRoute: routeA.routeId }, disabled: false }) });
  delivery = { run: { status: 'active', routeId: routeA.routeId, runId: 'run-101', nextCheckpoint: 0 } };
  resolveBegin({ ok: true, code: ECONOMY_CODES.OK });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(get('delivery-feedback').hidden, false);
  assert.match(get('delivery-feedback').textContent, /已接单/);

  // Still active -> feedback remains for this run
  hud.update(routeA.pickup);
  assert.equal(get('delivery-feedback').hidden, false);
  assert.match(get('delivery-feedback').textContent, /已接单/);

  // Completed settlement -> status shows reward, accepted feedback must not linger
  delivery = {
    run: { status: 'completed', routeId: routeA.routeId, runId: 'run-101' },
    completed: { reward: 12 },
    offers: [{ ...routeA, canPickup: true }],
  };
  hud.update(routeA.pickup);
  assert.match(get('delivery-status').textContent, /配送完成，获得 12/);
  assert.equal(get('delivery-feedback').hidden, true);
  assert.equal(get('delivery-feedback').textContent, '');
  assert.equal(get('delivery-feedback').getAttribute('data-delivery-feedback-state'), '');

  // 2) Accept -> active -> cancel clears accepted feedback
  delivery = { offers: [{ ...routeA, canPickup: true }] };
  hud.update(routeA.pickup);
  get('delivery-offers').click({ closest: () => ({ dataset: { deliveryRoute: routeA.routeId }, disabled: false }) });
  delivery = { run: { status: 'active', routeId: routeA.routeId, runId: 'run-102', nextCheckpoint: 0 } };
  resolveBegin({ ok: true, code: ECONOMY_CODES.OK });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(get('delivery-feedback').hidden, false);
  assert.match(get('delivery-feedback').textContent, /已接单/);

  get('delivery-cancel').click();
  hud.update(routeA.pickup);
  assert.deepEqual(actions.at(-1), ['cancel', 'run-102']);
  assert.equal(get('delivery-feedback').hidden, true);
  assert.equal(get('delivery-feedback').textContent, '');

  // 3) Switching directly to another active run clears prior run's accepted feedback
  get('delivery-offers').click({ closest: () => ({ dataset: { deliveryRoute: routeA.routeId }, disabled: false }) });
  delivery = { run: { status: 'active', routeId: routeA.routeId, runId: 'run-103', nextCheckpoint: 0 } };
  resolveBegin({ ok: true, code: ECONOMY_CODES.OK });
  await Promise.resolve();
  await Promise.resolve();
  assert.match(get('delivery-feedback').textContent, /已接单/);

  delivery = { run: { status: 'active', routeId: routeB.routeId, runId: 'run-104', nextCheckpoint: 0 } };
  hud.update(routeB.pickup);
  assert.equal(get('delivery-feedback').hidden, true);
  assert.equal(get('delivery-feedback').textContent, '');
  hud.dispose();
});

test('delivery HUD locates far offers without sending begin, sorts nearest first, and handles loading state', () => {
  const doc = createHudDoc();
  const routeNear = DELIVERY_ROUTES[0]; // 福庆街
  const routeFar = DELIVERY_ROUTES[2]; // 学堂坡路
  const actions = [];
  let delivery = {
    loading: true,
    offers: [
      { ...routeFar, pickupDistance: 1850, canPickup: false, pickupState: 'loading' },
      { ...routeNear, pickupDistance: 240, canPickup: false, pickupState: 'loading' },
    ],
  };
  const hud = createRideHud({
    doc,
    getDeliveryState: () => delivery,
    onDeliveryAction(action, value) {
      actions.push([action, value]);
      return Promise.resolve({ ok: true, action, routeId: value });
    },
  });
  const get = id => doc.getElementById(id);

  // 1) Loading state: buttons show loading and aria-busy, clicking does not dispatch begin
  hud.update({ x: -3100, y: 45, z: -700, yaw: 0 });
  assert.match(get('delivery-offers').innerHTML, /data-delivery-pickup="loading"/);
  assert.match(get('delivery-offers').innerHTML, /aria-busy="true"/);
  get('delivery-offers').click({ closest: () => ({ dataset: { deliveryRoute: routeNear.routeId, deliveryPickup: 'loading' }, disabled: false }) });
  assert.equal(actions.length, 0);
  assert.match(get('delivery-feedback').textContent, /加载中/);

  // 2) Loaded far offers: sorted nearest first (fuqing before xuetangpo), clicking far dispatches 'locate', NOT 'begin'
  delivery = {
    loading: false,
    offers: [
      { ...routeFar, pickupDistance: 1850, canPickup: false, pickupState: 'far' },
      { ...routeNear, pickupDistance: 240, canPickup: false, pickupState: 'far' },
    ],
  };
  hud.update({ x: -3100, y: 45, z: -700, yaw: 0 });
  const html = get('delivery-offers').innerHTML;
  assert.ok(html.indexOf(routeNear.routeId) < html.indexOf(routeFar.routeId), 'nearest offer must appear first');
  assert.match(html, /导航到取货点，到达后接单/);
  assert.match(html, /data-delivery-pickup="far"/);

  get('delivery-offers').click({ closest: () => ({ dataset: { deliveryRoute: routeNear.routeId, deliveryPickup: 'far' }, disabled: false }) });
  assert.deepEqual(actions, [['locate', routeNear.routeId]]);
  assert.equal(get('delivery-feedback').getAttribute('data-delivery-feedback-state'), 'located');
  assert.match(get('delivery-feedback').textContent, /已(?:定位|导航到)福庆街取货点/);
  assert.match(get('delivery-status').textContent, /福庆街取货点.*直线/);

  // 3) Repeat locate click still never dispatches 'begin'
  get('delivery-offers').click({ closest: () => ({ dataset: { deliveryRoute: routeNear.routeId, deliveryPickup: 'far' }, disabled: false }) });
  assert.ok(actions.every(([action]) => action === 'locate'));

  // 4) Arriving inside pickup zone refreshes button to ready state
  delivery = {
    loading: false,
    locatedRouteId: routeNear.routeId,
    offers: [{ ...routeNear, pickupDistance: 1.5, canPickup: true, pickupState: 'ready' }],
  };
  hud.update(routeNear.pickup);
  assert.match(get('delivery-offers').innerHTML, /data-delivery-pickup="ready"/);
  assert.match(get('delivery-offers').innerHTML, /接单/);
  hud.dispose();
});

test('delivery HUD sorts cross-district pickup distances for Wuyi Square and Du Fu Pavilion', () => {
  const doc = createHudDoc();
  const wuyi = { x: -3260, y: 45, z: -580, yaw: 0 };
  const dufu = { x: -3550, y: 40, z: 450, yaw: 0 };
  const makeOffers = pos => DELIVERY_ROUTES.map(r => ({
    ...r,
    pickupDistance: Math.hypot(pos.x - r.pickup.x, pos.z - r.pickup.z),
    canPickup: false,
    pickupState: 'far',
  }));
  let delivery = { loading: false, offers: makeOffers(wuyi) };
  const hud = createRideHud({ doc, getDeliveryState: () => delivery });
  const get = id => doc.getElementById(id);

  hud.update(wuyi);
  const wuyiOrder = [...get('delivery-offers').innerHTML.matchAll(/data-delivery-route="([^"]+)"/g)].map(m => m[1]);
  assert.equal(wuyiOrder[0], 'fuqing-street');

  delivery = { loading: false, offers: makeOffers(dufu) };
  hud.update(dufu);
  const dufuOrder = [...get('delivery-offers').innerHTML.matchAll(/data-delivery-route="([^"]+)"/g)].map(m => m[1]);
  assert.equal(dufuOrder[0], 'pozi-walk-starter');
  hud.dispose();
});

test('styles.css includes landscape phone dock compaction and portrait character-editor swatch room', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const landscapeBlock = css.slice(
    css.indexOf('@media (orientation:landscape) and (max-height:479px)'),
    css.indexOf('#character-editor:not([hidden])')
  );
  assert.match(landscapeBlock, /#smartphone-shell\s+\.phone-home/);
  assert.match(landscapeBlock, /#smartphone-shell\s+\.phone-dock/);
  assert.match(landscapeBlock, /#smartphone-shell\s+\.phone-app-icon/);
  assert.match(landscapeBlock, /#smartphone-shell\s+#phone-home-button/);

  const portraitBlock = css.slice(
    css.indexOf('@media (max-width: 719px)'),
    css.indexOf('@media (max-width: 359px)')
  );
  assert.match(portraitBlock, /--stage-bottom:\s*46dvh/);
  assert.match(portraitBlock, /\.workshop-swatches/);
});

test('delivery HUD shows clear-locate button when locatedRouteId is set and clears state on click', () => {
  const doc = createHudDoc();
  const route = DELIVERY_ROUTES[0];
  let delivery = {
    loading: false,
    locatedRouteId: route.routeId,
    notice: `已定位${route.name}取货点，抵达后可接单。`,
    offers: [{ ...route, pickupDistance: 420, canPickup: false, pickupState: 'far' }],
  };
  const actions = [];
  const hud = createRideHud({
    doc,
    getDeliveryState: () => delivery,
    onDeliveryAction: (action, value) => {
      actions.push({ action, value });
      if (action === 'clear-locate') {
        delivery = { ...delivery, locatedRouteId: null, notice: undefined };
      }
    },
  });
  const get = id => doc.getElementById(id);

  hud.update({ x: 0, y: 0, z: 0, yaw: 0 });
  assert.match(get('delivery-offers').innerHTML, /data-delivery-action="clear-locate"/);
  assert.ok(get('delivery-status').textContent.length > 0);

  const clearBtn = { dataset: { deliveryAction: 'clear-locate' }, closest: sel => sel === '[data-delivery-action="clear-locate"]' ? clearBtn : null };
  get('delivery-offers').click(clearBtn);

  assert.deepEqual(actions, [{ action: 'clear-locate', value: undefined }]);
  assert.doesNotMatch(get('delivery-offers').innerHTML, /data-delivery-action="clear-locate"/);
  assert.equal(get('delivery-status').textContent, '');
  hud.dispose();
});
