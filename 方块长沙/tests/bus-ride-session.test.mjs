import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { loadBusNetwork } from '../src/bus-network.mjs';
import { BUS_FARE_YUAN, BUS_RIDE_STATES, createBusRideSession } from '../src/bus-ride-session.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const transitDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'transit', 'bus-changsha.json'), 'utf8'));
const network = loadBusNetwork(transitDoc);

function pickMultiStopRoute() {
  const route = network.routes.find((r) => {
    const seq = network.getRouteStops(r.id);
    if (seq.length < 5 || r.lengthMeters <= 1000) return false;
    return (seq[1].distanceMeters - seq[0].distanceMeters) >= 80 &&
      (seq[2].distanceMeters - seq[1].distanceMeters) >= 80;
  });
  assert.ok(route, 'Expected a Changsha route with spaced stops');
  const seq = network.getRouteStops(route.id);
  return { route, seq };
}

test('bus ride state machine transitions idle -> waitingAtStop -> boarding (idempotent 2 yuan) -> riding <-> dwelling -> alighting', () => {
  assert.deepEqual(BUS_RIDE_STATES, ['idle', 'waitingAtStop', 'boarding', 'riding', 'dwelling', 'alighting']);
  const { route, seq } = pickMultiStopRoute();

  const settlements = [];
  const scene = new THREE.Group();
  let clockMs = 8 * 3_600_000;
  const groundAt = (x, z) => 52.5 + (x * 0.0001) + (z * 0.0001);

  const session = createBusRideSession({
    network,
    onSettle(receipt) {
      settlements.push(receipt);
      return { ok: true };
    },
    groundAt,
    scene,
    now: () => clockMs,
  });

  assert.equal(session.getState().status, 'idle');

  // 1. Wait at stop
  const waitRes = session.waitAtStop({ stopId: seq[0].stopId, routeId: route.id });
  assert.equal(waitRes.ok, true);
  assert.equal(waitRes.ride.status, 'waitingAtStop');
  assert.equal(settlements.length, 0, 'Waiting at stop must not charge fare');

  // Ground height injected
  const waitPos = waitRes.ride.position;
  assert.ok(Math.abs(waitPos.y - groundAt(waitPos.x, waitPos.z)) < 1e-6);

  // Fast-forward bus arrival
  const arriveRes = session.skipToNextStop();
  assert.equal(arriveRes.ok, true);
  assert.equal(arriveRes.ride.busArrived, true);

  // 2. Board: immediate 2 yuan flat fare, strictly idempotent
  const board1 = session.board();
  assert.equal(board1.ok, true);
  assert.equal(board1.ride.status, 'boarding');
  assert.equal(board1.settlement.fareYuan, BUS_FARE_YUAN);
  assert.equal(Number.isSafeInteger(board1.settlement.fareYuan), true);
  assert.equal(settlements.length, 1);

  const board2 = session.board();
  assert.equal(board2.ok, true);
  assert.equal(board2.alreadySettled, true);
  assert.equal(board2.settlement.settlementId, board1.settlement.settlementId);
  assert.equal(settlements.length, 1, 'Repeated board() must be idempotent and never double-charge');

  // 3. Step through boarding duration into riding
  let state = session.step(2.0);
  assert.equal(state.status, 'riding');
  assert.ok(scene.children.length === 1, 'Bus model should be attached to scene while riding');

  // Step along OSM polyline and verify groundAt elevation injection
  const startDist = state.distanceMeters;
  state = session.step(1.0);
  assert.ok(state.distanceMeters > startDist || state.status === 'dwelling');
  assert.ok(Math.abs(state.position.y - groundAt(state.position.x, state.position.z)) < 1e-6);

  // 4. Skip to next stop -> dwelling -> step back to riding
  const skipRes = session.skipToNextStop();
  assert.equal(skipRes.ok, true);
  assert.equal(skipRes.ride.status, 'dwelling');
  assert.ok(skipRes.ride.stopsRidden >= 1);

  state = session.step(5.0);
  assert.equal(state.status, 'riding', 'Bus should resume riding after dwelling');

  // 5. Alight
  const alightRes = session.alight();
  assert.equal(alightRes.ok, true);
  assert.equal(alightRes.ride.status, 'alighting');
  assert.equal(scene.children.length, 0, 'Bus model should detach on alighting');

  // Idempotent dispose
  session.dispose();
  session.dispose();
  assert.equal(session.getState().disposed, true);
  assert.equal(session.board().ok, false);
  assert.equal(session.skipToNextStop().ok, false);
});

test('board rejects cleanly when onSettle fails and allows retry with same settlementId', () => {
  const { route, seq } = pickMultiStopRoute();
  let attempts = 0;
  const seenIds = [];

  const session = createBusRideSession({
    network,
    onSettle(receipt) {
      attempts += 1;
      seenIds.push(receipt.settlementId);
      if (attempts === 1) return { ok: false, code: 'INSUFFICIENT_FUNDS' };
      return { ok: true };
    },
  });

  session.waitAtStop({ stopId: seq[0].stopId, routeId: route.id });
  const failRes = session.board();
  assert.equal(failRes.ok, false);
  assert.equal(failRes.code, 'INSUFFICIENT_FUNDS');
  assert.equal(session.getState().fareSettled, false);

  const retryRes = session.board();
  assert.equal(retryRes.ok, true);
  assert.equal(seenIds[0], seenIds[1], 'Retry must reuse the same idempotent settlementId');
  assert.equal(session.getState().fareYuan, 2);

  session.dispose();
});

test('createBusRideSession defends against null, non-object, and NaN inputs', () => {
  assert.throws(() => createBusRideSession(null), TypeError);
  assert.throws(() => createBusRideSession({ network: null }), TypeError);
  assert.throws(() => createBusRideSession({ network: 'invalid' }), TypeError);

  const { route, seq } = pickMultiStopRoute();
  const session = createBusRideSession({
    network,
    onSettle: () => ({ ok: true }),
    groundAt: () => Number.NaN,
    now: () => Number.NaN,
  });

  assert.equal(session.waitAtStop(null).ok, false);
  assert.equal(session.waitAtStop({ stopId: null, routeId: route.id }).ok, false);
  assert.equal(session.waitAtStop({ stopId: seq[seq.length - 1].stopId, routeId: route.id }).code, 'BUS_TERMINUS_STOP');

  assert.equal(session.waitAtStop({ stopId: seq[0].stopId, routeId: route.id }).ok, true);
  assert.equal(session.getState().position.y, 0, 'NaN groundAt must safely fall back to 0');

  const before = session.getState();
  const afterNaN = session.step(Number.NaN);
  const afterNeg = session.step(-5);
  assert.equal(afterNaN.distanceMeters, before.distanceMeters);
  assert.equal(afterNeg.distanceMeters, before.distanceMeters);

  session.dispose();
});

test('async onSettle resolved after reset, new session, or dispose never pollutes state', async () => {
  const { route, seq } = pickMultiStopRoute();
  const resolvers = [];

  const session = createBusRideSession({
    network,
    onSettle() {
      return new Promise((resolve) => {
        resolvers.push(resolve);
      });
    },
  });

  // 1. reset() while async settlement is pending
  assert.equal(session.waitAtStop({ stopId: seq[0].stopId, routeId: route.id }).ok, true);
  const stalePromise = session.board();
  assert.equal(resolvers.length, 1);

  assert.equal(session.reset().ok, true);
  assert.equal(session.getState().status, 'idle');
  assert.equal(session.getState().routeId, null);

  resolvers[0]({ ok: true });
  const staleResult = await stalePromise;
  assert.equal(staleResult.ok, false);
  assert.equal(staleResult.code, 'BUS_SESSION_STALE');

  const afterStale = session.getState();
  assert.equal(afterStale.status, 'idle');
  assert.equal(afterStale.routeId, null);
  assert.equal(afterStale.fareSettled, false);
  assert.equal(afterStale.fareYuan, 0);
  assert.equal(afterStale.settlement, null);
  assert.equal(afterStale.settlementError, null);

  // 2. Start a new ride while a previous async settlement is still pending
  assert.equal(session.waitAtStop({ stopId: seq[0].stopId, routeId: route.id }).ok, true);
  const oldRidePromise = session.board();
  assert.equal(resolvers.length, 2);

  assert.equal(session.reset().ok, true);
  assert.equal(session.waitAtStop({ stopId: seq[1].stopId, routeId: route.id }).ok, true);
  const newRidePromise = session.board();
  assert.equal(resolvers.length, 3);

  // Old settlement resolves with failure; must not poison new ride
  resolvers[1]({ ok: false, code: 'LATE_OLD_FAILURE' });
  const oldRideRes = await oldRidePromise;
  assert.equal(oldRideRes.ok, false);
  assert.equal(oldRideRes.code, 'BUS_SESSION_STALE');
  assert.equal(session.getState().settlementError, null);
  assert.equal(session.getState().boardStopId, seq[1].stopId);

  // New settlement resolves cleanly
  resolvers[2]({ ok: true });
  const newRideRes = await newRidePromise;
  assert.equal(newRideRes.ok, true);
  assert.equal(newRideRes.ride.status, 'boarding');
  assert.equal(newRideRes.ride.fareSettled, true);
  assert.equal(newRideRes.ride.boardStopId, seq[1].stopId);

  // 3. dispose() while async settlement is pending
  assert.equal(session.reset().ok, true);
  assert.equal(session.waitAtStop({ stopId: seq[0].stopId, routeId: route.id }).ok, true);
  const disposedPromise = session.board();
  assert.equal(resolvers.length, 4);
  session.dispose();

  resolvers[3]({ ok: true });
  const disposedRes = await disposedPromise;
  assert.equal(disposedRes.ok, false);
  assert.equal(disposedRes.code, 'BUS_SESSION_DISPOSED');
  assert.equal(session.getState().disposed, true);
  assert.equal(session.getState().status, 'idle');
  assert.equal(session.getState().fareSettled, false);
});

test('calling alight() while riding safely pulls into nextStopId and places rider at next stop coordinates', () => {
  const { route, seq } = pickMultiStopRoute();
  const groundAt = (x, z) => 48.0 + x * 0.0002 - z * 0.0001;
  const session = createBusRideSession({
    network,
    onSettle: () => ({ ok: true }),
    groundAt,
  });

  assert.equal(session.waitAtStop({ stopId: seq[0].stopId, routeId: route.id }).ok, true);
  assert.equal(session.board().ok, true);

  // Finish boarding (1.5s) + cruise 2.0s into the middle of the road between stop 0 and stop 1
  let state = session.step(3.5);
  assert.equal(state.status, 'riding');
  assert.equal(state.currentStopId, seq[0].stopId);
  assert.equal(state.nextStopId, seq[1].stopId);

  const midRoadPos = { ...state.position };
  const nextStop = network.getStop(state.nextStopId);
  assert.ok(nextStop, 'Expected next stop metadata');
  const distFromMidToNextStop = Math.hypot(midRoadPos.x - nextStop.x, midRoadPos.z - nextStop.z);
  assert.ok(distFromMidToNextStop > 20, `Expected rider to be mid-road (${distFromMidToNextStop}m away from next stop)`);

  const alightRes = session.alight();
  assert.equal(alightRes.ok, true);
  assert.equal(alightRes.alightedAtNextStop, true);
  assert.equal(alightRes.ride.status, 'alighting');
  assert.equal(alightRes.ride.currentStopId, seq[1].stopId);
  assert.equal(alightRes.ride.stopsRidden, 1);

  // Rider must land at the next stop platform coordinates, not mid-road
  assert.ok(
    Math.hypot(alightRes.ride.position.x - nextStop.x, alightRes.ride.position.z - nextStop.z) < 1e-6,
    'Alighting while riding must land at next stop coordinates',
  );
  assert.ok(
    Math.abs(alightRes.ride.position.y - groundAt(nextStop.x, nextStop.z)) < 1e-6,
    'Alighting elevation must match groundAt(nextStop.x, nextStop.z)',
  );

  session.dispose();
});

test('WP-18 source files contain zero PointLight and zero requestAnimationFrame', () => {
  const files = [
    'src/bus-network.mjs',
    'src/bus-ride-session.mjs',
    'src/bus-stop-kit.mjs',
    'src/bus-livery.mjs',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(content.includes('PointLight('), false, `${rel} must not use PointLight(`);
    assert.equal(content.includes('requestAnimationFrame('), false, `${rel} must not use requestAnimationFrame(`);
  }
});
