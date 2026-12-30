import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {DELIVERY_INTERACTION_ROUTES} from '../src/delivery-routes.mjs';
import {createRideHud} from '../src/game-hud.mjs';
import {
  createSoloRideChallenge,
  formatSoloRideTelemetry,
  resolveSoloRideEligibility,
  SOLO_RIDE_REQUIRE_VEHICLE_ZH,
} from '../src/solo-ride-challenge.mjs';

function makeTravelState({x = 0, y = 0, z = 0, mode = 'ride', vehicleKind = 'bike', inTransit = false} = {}) {
  return {
    x,
    y,
    z,
    inTransit,
    mobility: {mode, vehicleKind, speed: mode === 'ride' ? 5 : 0},
  };
}

const appSource = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');

function rideApp({withSolo = true} = {}) {
  const slice = (start, end) => {
    const from = appSource.indexOf(start);
    const to = appSource.indexOf(end, from);
    assert.ok(from >= 0 && to > from, start);
    return appSource.slice(from, to);
  };
  const ui = {session: {started: true}, phone: {}, wheel: false, dialog: null, multiplayer: null};
  const host = {append(bar) { ui.bar = bar; }};
  const api = runInNewContext([
    '"use strict"; let _deliveryRoutesMod, DELIVERY_INTERACTION_ROUTES;',
    slice('const soloRideChallenge=', 'function formatRecoveryReason('),
    slice('function handleAction(action,value){', "if(action==='bike'||action==='bell')") + '}',
    slice('_deliveryRoutesMod=rt.deliveryRoutes;', '_storyQuestsMod=rt.storyQuests;'),
    '({solo:soloRideChallenge, dispatch:handleAction, tick:stepSoloRideChallenge, hud:rideChallengeHudState})',
  ].join('\n'), {
    ...(withSolo ? {createSoloRideChallenge, formatSoloRideTelemetry, resolveSoloRideEligibility} : {}),
    rt: {deliveryRoutes: {DELIVERY_INTERACTION_ROUTES}},
    session: ui.session, world: {getTravelState: () => ui.travel},
    document: {querySelector: () => host, createElement: () => ({append() {}, setAttribute() {}, addEventListener() {}})},
    $: id => id === 'smartphone-shell' ? ui.phone : null,
    visible: id => ui.dialog === id, emoteWheel: {isOpen: () => ui.wheel},
    scooterSession: {view: () => ui.multiplayer, ride: () => ({}), challengeAction: action => action},
    explorationVisible: () => true, appSuspended: false, graphicsPaused: false,
    friendsPanel: null, taxiPassenger: false, activities: null, hud: null,
    performance: {now: () => 1000}, toast() {}, getLocale: () => 'zh-CN', t: s => s, localizedText: s => s.zh,
  });
  return {...api, ui};
}

test('import-stripped VM keeps solo UI absent and multiplayer controls working', () => {
  const {solo, ui, dispatch, tick, hud} = rideApp({withSolo: false});
  assert.equal(solo, null);
  ui.travel = makeTravelState();
  tick(1000);
  assert.equal(dispatch('solo-ride-start').reason, 'unavailable');
  assert.equal(dispatch('solo-ride-route'), null);
  assert.equal(hud(), null);
  ui.multiplayer = {challenge: {challengeId: 'mp-race'}};
  tick(1100);
  assert.equal(hud().challengeId, 'mp-race');
  assert.equal(dispatch('ride-leave'), 'leave');
  assert.equal(ui.bar, undefined);
});

for (const [name, toggle] of Object.entries({
  phone: (ui, open) => { ui.phone.open = open; },
  wheel: (ui, open) => { ui.wheel = open; },
  panel: (ui, open) => { ui.session.panel = open ? 'settings-panel' : null; },
  confirm: (ui, open) => { ui.dialog = open ? 'confirm-dialog' : null; },
  lightbox: (ui, open) => { ui.dialog = open ? 'postcard-lightbox' : null; },
  photography: (ui, open) => { ui.session.photography = open; },
})) {
  test(`solo ride blocks user input and pauses under ${name} without blocking cleanup`, () => {
    const {solo, ui, dispatch, tick, hud} = rideApp();
    const route = solo.selectRoute('fuqing-street');
    ui.travel = makeTravelState(route.checkpoints[0]);
    tick(900);
    assert.equal(ui.bar.hidden, false);
    toggle(ui, true);
    tick(950);
    assert.equal(ui.bar.hidden, true);
    dispatch('solo-ride-route');
    assert.equal(solo.getSelectedRoute().id, route.id);
    dispatch('solo-ride-start');
    assert.equal(solo.isActive(), false);

    toggle(ui, false);
    assert.notEqual(dispatch('solo-ride-route').id, route.id);
    assert.equal(dispatch('solo-ride-start', route.id).startedImmediately, true);
    tick(1100);
    const elapsed = solo.getState().elapsedMs;
    assert.equal(elapsed, 100);
    assert.equal(hud().solo, true);
    assert.equal(hud().elapsedMs, elapsed);
    toggle(ui, true);
    ui.travel = makeTravelState(route.checkpoints[1]);
    tick(2100);
    assert.equal(ui.bar.hidden, true);
    assert.equal(hud(), null);
    dispatch('ride-leave');
    assert.equal(solo.getState().elapsedMs, elapsed);
    assert.equal(solo.getState().completedSplits, 0);
    toggle(ui, false);
    tick(2200);
    assert.equal(ui.bar.hidden, false);
    assert.equal(solo.getState().elapsedMs, elapsed + 100);
    assert.equal(solo.getState().completedSplits, 1);
    assert.equal(hud().completedSplits, 1);
    assert.equal(hud().elapsedMs, elapsed + 100);
    assert.equal(dispatch('ride-leave'), true);
    assert.equal(solo.isActive(), false);
    assert.equal(hud(), null);

    dispatch('solo-ride-start', route.id);
    assert.ok(solo.isActive());
    toggle(ui, true);
    ui.travel = makeTravelState({mode: 'walk'});
    tick(2300);
    assert.equal(solo.isActive(), false);
    toggle(ui, false);
    ui.travel = makeTravelState(route.checkpoints[0]);
    dispatch('solo-ride-start', route.id);
    assert.ok(solo.isActive());
    toggle(ui, true);
    ui.multiplayer = {challenge: {challengeId: 'mp-race'}};
    tick(2400);
    assert.equal(solo.isActive(), false);
    assert.equal(ui.bar.hidden, true);
    assert.equal(hud().challengeId, 'mp-race');
  });
}

function makeFakeHudDoc() {
  const nodes = new Map();
  const makeNode = id => {
    const listeners = new Map();
    return {
      id,
      hidden: id === 'ride-challenge' || id === 'ride-challenge-action',
      textContent: '',
      innerHTML: '',
      disabled: false,
      dataset: {},
      attributes: new Map(),
      setAttribute(name, value) {
        this.attributes.set(name, String(value));
      },
      getAttribute(name) {
        return this.attributes.get(name) ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      click() {
        for (const fn of listeners.get('click') ?? []) fn({target: this});
      },
    };
  };
  for (const id of [
    'delivery-board',
    'delivery-toggle',
    'delivery-action',
    'delivery-offers',
    'delivery-cancel',
    'delivery-direction',
    'delivery-status',
    'delivery-details',
    'delivery-feedback',
    'ride-challenge',
    'ride-challenge-status',
    'ride-challenge-action',
    'touch-brake',
    'touch-wheelie',
  ]) {
    nodes.set(id, makeNode(id));
  }
  return {
    getElementById(id) {
      return nodes.get(id) ?? null;
    },
    nodes,
  };
}

test('solo-ride-challenge builds valid routes from DELIVERY_INTERACTION_ROUTES and enforces ride eligibility', () => {
  const solo = createSoloRideChallenge({deliveryRoutes: DELIVERY_INTERACTION_ROUTES, laps: 2});
  const routes = solo.listRoutes();
  assert.ok(routes.length >= 6, 'should build loop routes from real delivery routes');

  // Honest rejection when walking, driving a car, inside venue, or in transit
  const walkRes = solo.start({travelState: makeTravelState({mode: 'walk'})});
  assert.equal(walkRes.ok, false);
  assert.equal(walkRes.reason, 'not-riding');
  assert.equal(walkRes.message, SOLO_RIDE_REQUIRE_VEHICLE_ZH);
  assert.equal(solo.isActive(), false);
  assert.equal(solo.getHudChallenge(), null);

  const carRes = solo.start({travelState: makeTravelState({mode: 'ride', vehicleKind: 'hybrid-sedan'})});
  assert.equal(carRes.ok, false);
  assert.equal(carRes.reason, 'unsupported-vehicle');
  assert.equal(carRes.message, SOLO_RIDE_REQUIRE_VEHICLE_ZH);

  const venueRes = solo.start({travelState: makeTravelState({mode: 'ride', vehicleKind: 'bike'}), insideVenue: true});
  assert.equal(venueRes.ok, false);
  assert.equal(venueRes.reason, 'inside-venue');

  const transitRes = solo.start({travelState: makeTravelState({mode: 'ride', vehicleKind: 'scooter', inTransit: true})});
  assert.equal(transitRes.ok, false);
  assert.equal(transitRes.reason, 'in-transit');

  // Eligible bicycle & scooter families
  assert.deepEqual(
    resolveSoloRideEligibility({travelState: makeTravelState({vehicleKind: 'road-bike'})}),
    {ok: true, rideKind: 'bike', vehicleKind: 'road-bike'},
  );
  assert.deepEqual(
    resolveSoloRideEligibility({travelState: makeTravelState({vehicleKind: 'retro-moped'})}),
    {ok: true, rideKind: 'scooter', vehicleKind: 'retro-moped'},
  );

  // Route cycling and nearest-route selection
  const firstRoute = solo.getSelectedRoute();
  const nextRoute = solo.cycleRoute(1);
  assert.notEqual(nextRoute.id, firstRoute.id);
  const wuyiRoute = DELIVERY_INTERACTION_ROUTES.find(r => r.routeId === 'wuyi-walk-starter');
  assert.ok(wuyiRoute);
  const nearest = solo.pickNearestRoute({x: wuyiRoute.pickup.x + 2, z: wuyiRoute.pickup.z - 2}, {force: true});
  assert.equal(nearest.id, 'wuyi-walk-starter');
});

test('solo-ride-challenge enforces checkpoint order, pause safety, dismount abort, and clean restart', () => {
  const solo = createSoloRideChallenge({deliveryRoutes: DELIVERY_INTERACTION_ROUTES, laps: 2});
  const route = solo.selectRoute('fuqing-street');
  assert.ok(route);
  const [cp0, cp1, cp2] = route.checkpoints;

  // Start away from start gate -> enters staging
  const started = solo.start({
    routeId: route.id,
    travelState: makeTravelState({x: cp0.x + 25, y: cp0.y, z: cp0.z, vehicleKind: 'scooter'}),
    atMs: 1000,
  });
  assert.equal(started.ok, true);
  assert.equal(started.startedImmediately, false);
  assert.equal(started.state.status, 'staging');
  assert.equal(started.state.challengeId, 'solo-loop-1');

  // Arrive at start gate -> transitions to racing
  const raceStart = solo.step({
    travelState: makeTravelState({x: cp0.x, y: cp0.y, z: cp0.z, vehicleKind: 'scooter'}),
    atMs: 2000,
  });
  assert.equal(raceStart.changed, true);
  assert.equal(raceStart.event, 'race-started');
  assert.equal(raceStart.state.status, 'racing');

  // Anti-skip / anti-reverse: visiting cp2 before cp1 must NOT credit progress
  const skipped = solo.step({
    travelState: makeTravelState({x: cp2.x, y: cp2.y, z: cp2.z, vehicleKind: 'scooter'}),
    atMs: 3000,
  });
  assert.equal(skipped.changed, false);
  assert.equal(skipped.reason, 'not-at-checkpoint');
  assert.equal(skipped.expectedCheckpoint, 1);
  assert.equal(solo.getState().completedSplits, 0);

  // Pause protection (phone/modal open): clock freezes and cp1 does NOT settle
  const elapsedBeforePause = solo.getState().elapsedMs;
  const pausedStep = solo.step({
    travelState: makeTravelState({x: cp1.x, y: cp1.y, z: cp1.z, vehicleKind: 'scooter'}),
    paused: true,
    atMs: 9000,
  });
  assert.equal(pausedStep.changed, false);
  assert.equal(pausedStep.event, 'paused');
  assert.equal(solo.getState().elapsedMs, elapsedBeforePause);
  assert.equal(solo.getState().completedSplits, 0);

  // Resume and complete all 2 laps in strict order: cp1 -> cp2 -> cp0 (lap 1) -> cp1 -> cp2 -> cp0 (lap 2)
  let clock = 9000;
  const sequence = [cp1, cp2, cp0, cp1, cp2, cp0];
  let lastEvent = null;
  for (const gate of sequence) {
    clock += 1000;
    lastEvent = solo.step({
      travelState: makeTravelState({x: gate.x, y: gate.y, z: gate.z, vehicleKind: 'scooter'}),
      paused: false,
      atMs: clock,
    });
    assert.equal(lastEvent.changed, true);
  }
  assert.equal(lastEvent.event, 'finished');
  assert.equal(lastEvent.state.status, 'finished');
  assert.equal(lastEvent.state.completedSplits, 6);
  assert.equal(lastEvent.totalTimeMs, 7000);
  assert.equal(solo.getBestTimeMs(route.id), 7000);

  // Idempotent leave
  assert.deepEqual(solo.leave(), {ok: true, wasActive: true});
  assert.deepEqual(solo.leave(), {ok: true, wasActive: false});
  assert.equal(solo.getHudChallenge(), null);

  // Restart generates a fresh challengeId with zero leaked splits, then dismount aborts cleanly
  const restart = solo.start({
    routeId: route.id,
    travelState: makeTravelState({x: cp0.x, y: cp0.y, z: cp0.z, vehicleKind: 'bike'}),
    atMs: 20000,
  });
  assert.equal(restart.ok, true);
  assert.equal(restart.startedImmediately, true);
  assert.equal(restart.state.challengeId, 'solo-loop-2');
  assert.equal(restart.state.completedSplits, 0);

  const dismounted = solo.step({
    travelState: makeTravelState({x: cp0.x, y: cp0.y, z: cp0.z, mode: 'walk'}),
    atMs: 21000,
  });
  assert.equal(dismounted.changed, true);
  assert.equal(dismounted.event, 'dismounted');
  assert.equal(solo.isActive(), false);
  assert.equal(solo.getHudChallenge(), null);
});

test('real createRideHud renders solo challenge, handles exit/dismiss, and respects multiplayer priority', () => {
  const doc = makeFakeHudDoc();
  const solo = createSoloRideChallenge({deliveryRoutes: DELIVERY_INTERACTION_ROUTES, laps: 1});
  const route = solo.selectRoute('wuyi-walk-starter');
  const [cp0, cp1, cp2] = route.checkpoints;

  let multiplayerChallenge = null;
  let leaveCalls = 0;
  const rideHud = createRideHud({
    doc,
    getDeliveryState: () => null,
    getRideChallenge: () => multiplayerChallenge ?? solo.getHudChallenge(),
    onRideChallengeAction: () => {
      leaveCalls += 1;
      if (!multiplayerChallenge) {
        solo.leave();
        rideHud.update(makeTravelState({x: cp0.x, y: cp0.y, z: cp0.z}));
      }
    },
  });

  // Idle -> hidden
  rideHud.update(makeTravelState({x: cp0.x + 20, y: cp0.y, z: cp0.z}));
  assert.equal(doc.getElementById('ride-challenge').hidden, true);

  // Start solo -> visible with route name, staging status, vehicle, and exit button
  solo.start({
    routeId: route.id,
    travelState: makeTravelState({x: cp0.x + 20, y: cp0.y, z: cp0.z, vehicleKind: 'bike'}),
    atMs: 0,
  });
  rideHud.update(makeTravelState({x: cp0.x + 20, y: cp0.y, z: cp0.z, vehicleKind: 'bike'}));
  assert.equal(doc.getElementById('ride-challenge').hidden, false);
  assert.match(doc.getElementById('ride-challenge-status').textContent, /五一广场街口短单/);
  assert.match(doc.getElementById('ride-challenge-status').textContent, /骑到起点准备出发/);
  assert.equal(doc.getElementById('ride-challenge-action').textContent, '退出比拼');

  // Click exit button -> leaves solo challenge and hides #ride-challenge
  doc.getElementById('ride-challenge-action').click();
  assert.equal(leaveCalls, 1);
  assert.equal(solo.isActive(), false);
  assert.equal(doc.getElementById('ride-challenge').hidden, true);

  // Restart at start gate -> racing -> finish -> displays formatted time & close button
  solo.start({
    routeId: route.id,
    travelState: makeTravelState({x: cp0.x, y: cp0.y, z: cp0.z, vehicleKind: 'scooter'}),
    atMs: 1000,
  });
  rideHud.update(makeTravelState({x: cp0.x, y: cp0.y, z: cp0.z, vehicleKind: 'scooter'}));
  assert.equal(doc.getElementById('ride-challenge').hidden, false);
  assert.match(doc.getElementById('ride-challenge-status').textContent, /骑行比拼进行中/);
  assert.match(doc.getElementById('ride-challenge-status').textContent, /电驴/);

  solo.step({travelState: makeTravelState({x: cp1.x, y: cp1.y, z: cp1.z, vehicleKind: 'scooter'}), atMs: 2500});
  solo.step({travelState: makeTravelState({x: cp2.x, y: cp2.y, z: cp2.z, vehicleKind: 'scooter'}), atMs: 4000});
  solo.step({travelState: makeTravelState({x: cp0.x, y: cp0.y, z: cp0.z, vehicleKind: 'scooter'}), atMs: 5500});
  rideHud.update(makeTravelState({x: cp0.x, y: cp0.y, z: cp0.z, vehicleKind: 'scooter'}));
  assert.match(doc.getElementById('ride-challenge-status').textContent, /骑行比拼已结束/);
  assert.match(doc.getElementById('ride-challenge-status').textContent, /4\.50 秒/);
  assert.equal(doc.getElementById('ride-challenge-action').textContent, '关闭');

  // Dismiss finished result, then start a 3rd run -> new challengeId shows again
  doc.getElementById('ride-challenge-action').click();
  assert.equal(doc.getElementById('ride-challenge').hidden, true);
  solo.leave();
  solo.start({
    routeId: route.id,
    travelState: makeTravelState({x: cp0.x, y: cp0.y, z: cp0.z, vehicleKind: 'bike'}),
    atMs: 8000,
  });
  rideHud.update(makeTravelState({x: cp0.x, y: cp0.y, z: cp0.z, vehicleKind: 'bike'}));
  assert.equal(doc.getElementById('ride-challenge').hidden, false);

  // Multiplayer takes precedence over solo
  multiplayerChallenge = {
    challengeId: 'mp-race-1',
    selfId: 'peer-a',
    participantIds: ['peer-a', 'peer-b'],
    status: 'racing',
    route: {id: 'yichang-street'},
    ride: {kind: 'scooter'},
    riders: [{peerId: 'peer-a', timeMs: null}, {peerId: 'peer-b', timeMs: null}],
    winnerId: null,
  };
  rideHud.update(makeTravelState({x: cp0.x, y: cp0.y, z: cp0.z, vehicleKind: 'scooter'}));
  assert.match(doc.getElementById('ride-challenge-status').textContent, /怡长街/);

  rideHud.dispose();
});

test('formatSoloRideTelemetry outputs concise zh-CN and en strings and app.mjs wires solo ride cleanly', () => {
  const solo = createSoloRideChallenge({deliveryRoutes: DELIVERY_INTERACTION_ROUTES, laps: 2});
  const route = solo.selectRoute('fuqing-street');
  const [cp0] = route.checkpoints;

  const idleZh = formatSoloRideTelemetry({selectedRoute: route, playerPos: {x: cp0.x + 12, z: cp0.z}, locale: 'zh-CN'});
  assert.match(idleZh, /单人环形/);
  assert.match(idleZh, /12m/);

  const idleEn = formatSoloRideTelemetry({selectedRoute: route, playerPos: {x: cp0.x + 12, z: cp0.z}, locale: 'en'});
  assert.match(idleEn, /Loop:/);
  assert.match(idleEn, /12m/);

  solo.start({routeId: route.id, travelState: makeTravelState({x: cp0.x, y: cp0.y, z: cp0.z}), atMs: 0});
  const racingZh = formatSoloRideTelemetry({state: solo.getState(), playerPos: cp0, locale: 'zh-CN'});
  assert.match(racingZh, /第 1\/2 圈/);
  const racingEn = formatSoloRideTelemetry({state: solo.getState(), playerPos: cp0, locale: 'en'});
  assert.match(racingEn, /Lap 1\/2/);

  const appSrc = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.match(appSrc, /import\s*\{[^}]*\bcreateSoloRideChallenge\b[^}]*\}\s*from '\.\/solo-ride-challenge\.mjs'/);
  assert.match(appSrc, /stepSoloRideChallenge\(now\)/);
  assert.match(appSrc, /soloRideChallenge\.getHudChallenge\(\)/);
  assert.match(appSrc, /solo-ride-challenge-bar/);
});
