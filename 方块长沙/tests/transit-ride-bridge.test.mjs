import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { loadBusNetwork, BUS_FLAT_FARE_YUAN } from '../src/bus-network.mjs';
import { loadMetroNetwork } from '../src/metro-network.mjs';
import { createTransitRideBridge, TRANSIT_RIDE_MODES } from '../src/transit-ride-bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const busDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'transit', 'bus-changsha.json'), 'utf8'));
const metroDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'transit', 'metro-changsha.json'), 'utf8'));
const busNetwork = loadBusNetwork(busDoc);
const metroNetwork = loadMetroNetwork(metroDoc);

function pickMultiStopBusRoute() {
  const route = busNetwork.routes.find((r) => {
    const seq = busNetwork.getRouteStops(r.id);
    if (seq.length < 5 || r.lengthMeters <= 1000) return false;
    return (seq[1].distanceMeters - seq[0].distanceMeters) >= 80 &&
      (seq[2].distanceMeters - seq[1].distanceMeters) >= 80;
  });
  assert.ok(route, 'Expected a Changsha urban bus route with spaced stops');
  const byRef = busNetwork.getRoutesByRef(route.lineRef);
  const direction = Math.max(0, byRef.findIndex((r) => r.id === route.id));
  return { route, direction, seq: busNetwork.getRouteStops(route.id) };
}

function countPointLights(root) {
  let count = 0;
  root.traverse((obj) => {
    if (obj?.isPointLight || obj?.type === 'PointLight') {
      count += 1;
    }
  });
  return count;
}

test('bus ride lifecycle: boardBus (2 yuan flat fare) -> step -> skipToNextStop -> alight', () => {
  assert.deepEqual(TRANSIT_RIDE_MODES, ['none', 'bus', 'metro']);
  const { route, direction, seq } = pickMultiStopBusRoute();

  const debits = [];
  const scene = new THREE.Scene();
  let clockMs = 9 * 3_600_000;
  const groundAt = (x, z) => 48.0 + x * 0.0001 + z * 0.0001;

  const bridge = createTransitRideBridge({
    scene,
    groundAt,
    busNetwork,
    metroNetwork,
    now: () => clockMs,
    onDebitFare(payload) {
      debits.push(payload);
      return { ok: true };
    },
  });

  assert.equal(bridge.getActiveMode(), 'none');
  assert.equal(bridge.getSnapshot().active, false);

  // 1. Board bus by lineId + stopIndex + direction
  const boarded = bridge.boardBus({ lineId: route.lineRef, stopIndex: 0, direction });
  assert.equal(boarded.ok, true);
  assert.equal(boarded.mode, 'bus');
  assert.equal(bridge.getActiveMode(), 'bus');
  assert.equal(debits.length, 1);
  assert.equal(debits[0].mode, 'bus');
  assert.equal(debits[0].amountYuan, BUS_FLAT_FARE_YUAN);
  assert.equal(debits[0].amountYuan, 2);
  assert.equal(scene.children.length, 1, 'Bus 3D model should be attached to scene');
  assert.equal(countPointLights(scene), 0, 'Bus scene must have 0 PointLight');

  // Verify initial snapshot fields
  const snap0 = boarded.snapshot;
  assert.equal(snap0.currentStopName, seq[0].stop.name);
  assert.equal(snap0.nextStopName, seq[1].stop.name);
  assert.ok(snap0.pose && Number.isFinite(snap0.pose.position.x));
  assert.ok(Math.abs(snap0.pose.position.y - groundAt(snap0.pose.position.x, snap0.pose.position.z)) < 1e-6);
  assert.ok(snap0.cameraAnchor && snap0.cameraAnchor.position.y > snap0.pose.position.y);
  assert.ok(snap0.pis && snap0.pis.zh.length > 0 && snap0.pis.en.length > 0);
  assert.equal(snap0.fare.model, 'flat');
  assert.equal(snap0.fare.amountYuan, 2);
  assert.equal(snap0.fare.settled, true);

  // 2. Step through boarding into riding
  clockMs += 2000;
  const ridingSnap = bridge.step(2.5);
  assert.equal(ridingSnap.mode, 'bus');
  assert.equal(ridingSnap.status, 'riding');
  assert.ok(ridingSnap.traveledMeters > 0);
  assert.ok(ridingSnap.pis.zh.includes(ridingSnap.nextStopName));

  // 3. Skip to next stop
  const skipRes = bridge.skipToNextStop();
  assert.equal(skipRes.ok, true);
  assert.equal(skipRes.snapshot.currentStopIndex, 1);
  assert.equal(skipRes.snapshot.currentStopName, seq[1].stop.name);
  assert.equal(skipRes.snapshot.nextStopName, seq[2].stop.name);
  assert.equal(debits.length, 1, 'Skipping stops must never re-charge bus flat fare');

  // 4. Alight
  const alightRes = bridge.alight();
  assert.equal(alightRes.ok, true);
  assert.equal(alightRes.alighted, true);
  assert.equal(alightRes.mode, 'bus');
  assert.equal(alightRes.fare.amountYuan, 2);
  assert.equal(bridge.getActiveMode(), 'none');
  assert.equal(scene.children.length, 0, 'Bus 3D model must be removed after alighting');
  assert.equal(debits.length, 1);

  // Idempotent second alight
  const alightAgain = bridge.alight();
  assert.equal(alightAgain.ok, true);
  assert.equal(alightAgain.alreadyIdle, true);

  bridge.dispose();
});

test('metro ride lifecycle: boardMetro -> 3D interior + 12-LED strip -> step/skip -> alight tiered fare', () => {
  const debits = [];
  const scene = new THREE.Scene();
  let clockMs = 10_000;

  const bridge = createTransitRideBridge({
    scene,
    groundAt: () => -12.0,
    busNetwork,
    metroNetwork,
    trainSpeedMps: 400,
    now: () => clockMs,
    onDebitFare(payload) {
      debits.push(payload);
      return { ok: true };
    },
  });

  const boarded = bridge.boardMetro({
    lineId: 'line-2',
    fromStationId: 'station:五一广场',
    toStationId: 'station:黄花机场T1T2',
  });
  assert.equal(boarded.ok, true);
  assert.equal(boarded.mode, 'metro');
  assert.equal(bridge.getActiveMode(), 'metro');
  assert.equal(debits.length, 0, 'Metro settles fare on exit, not on gate entry');

  // Verify 3D authored car interior & 0 PointLight
  assert.equal(scene.children.length, 1);
  const interiorGroup = scene.children[0];
  assert.equal(interiorGroup.name, 'metro-car-interior');
  assert.equal(interiorGroup.userData.renderDomain, 'authored-local');
  assert.equal(countPointLights(scene), 0, 'Metro car interior must have 0 PointLight');

  // Verify snapshot: station names, cameraAnchor, PIS, routeStrip
  const snap0 = boarded.snapshot;
  assert.equal(snap0.currentStopName, '五一广场');
  assert.ok(snap0.nextStopName && snap0.nextStopName.length > 0);
  assert.equal(snap0.interiorDomain, 'authored-local');
  assert.equal(snap0.pose.position.y, -12.0);
  assert.ok(snap0.cameraAnchor && snap0.cameraAnchor.position.y > -12.0);
  assert.ok(snap0.pis && snap0.pis.zh.length > 0 && snap0.pis.en.length > 0);
  assert.ok(Array.isArray(snap0.pis.routeStrip) && snap0.pis.routeStrip.length >= 2);
  assert.equal(snap0.fare.model, 'tiered-distance');
  assert.equal(snap0.fare.settled, false);

  // Step into riding and skip 3 stops to accumulate real Changsha Metro tiered distance
  clockMs += 5000;
  bridge.step(5.0);
  bridge.skipToNextStop();
  bridge.skipToNextStop();
  const afterSkip3 = bridge.skipToNextStop();
  assert.equal(afterSkip3.ok, true);
  assert.ok(afterSkip3.snapshot.distanceMeters > 0);
  assert.equal(afterSkip3.snapshot.currentStopIndex >= 3, true);
  assert.ok(afterSkip3.snapshot.pis.routeStrip.some((item) => item.state === 'current'));

  // Alight and verify 1:1 Changsha Metro tiered fare debit
  const alighted = bridge.alight();
  assert.equal(alighted.ok, true);
  assert.equal(alighted.mode, 'metro');
  assert.equal(bridge.getActiveMode(), 'none');
  assert.equal(scene.children.length, 0, 'Metro 3D interior must be disposed on alight');
  assert.equal(debits.length, 1);
  const expectedFare = metroNetwork.quoteMetroFare(alighted.fare.distanceMeters);
  assert.equal(debits[0].mode, 'metro');
  assert.equal(debits[0].amountYuan, expectedFare);
  assert.equal(alighted.fare.amountYuan, expectedFare);
  assert.equal(alighted.fare.settled, true);

  bridge.dispose();
});

test('mutual exclusion switching: bus <-> metro settles and cleans up previous session without leaking scene nodes', () => {
  const { route, direction } = pickMultiStopBusRoute();
  const debits = [];
  const scene = new THREE.Scene();

  const bridge = createTransitRideBridge({
    scene,
    busNetwork,
    metroNetwork,
    onDebitFare(payload) {
      debits.push(payload);
      return { ok: true };
    },
  });

  // Start on bus -> 1 debit (2 yuan), 1 bus node in scene
  assert.equal(bridge.boardBus({ lineId: route.lineRef, stopIndex: 0, direction }).ok, true);
  assert.equal(bridge.getActiveMode(), 'bus');
  assert.equal(scene.children.length, 1);
  assert.equal(debits.length, 1);

  // Invalid metro request must NOT tear down active bus session
  const badMetro = bridge.boardMetro({ fromStationId: 'station:不存在', toStationId: 'station:五一广场' });
  assert.equal(badMetro.ok, false);
  assert.equal(bridge.getActiveMode(), 'bus');
  assert.equal(scene.children.length, 1);

  // Switch directly from bus -> metro
  const metroRes = bridge.boardMetro({
    lineId: 'line-1',
    fromStationId: 'station:尚双塘',
    toStationId: 'station:金盆丘',
  });
  assert.equal(metroRes.ok, true);
  assert.equal(bridge.getActiveMode(), 'metro');
  assert.equal(scene.children.length, 1, 'Old bus model must be detached before attaching metro interior');
  assert.equal(scene.children[0].name, 'metro-car-interior');
  assert.equal(debits.length, 1, 'Old bus must not double-charge when switching to metro');

  // Advance metro 2 stops so distance > 0, then switch directly back to bus
  bridge.skipToNextStop();
  bridge.skipToNextStop();
  const distBeforeSwitch = bridge.getSnapshot().distanceMeters;
  assert.ok(distBeforeSwitch > 0);

  const busAgain = bridge.boardBus({ lineId: route.lineRef, stopIndex: 0, direction });
  assert.equal(busAgain.ok, true);
  assert.equal(bridge.getActiveMode(), 'bus');
  assert.equal(scene.children.length, 1, 'Old metro interior must be removed when switching back to bus');
  assert.notEqual(scene.children[0].name, 'metro-car-interior');

  // Expect 3 debits total: bus#1 (2), metro#1 (tiered), bus#2 (2)
  assert.equal(debits.length, 3);
  assert.equal(debits[0].mode, 'bus');
  assert.equal(debits[0].amountYuan, 2);
  assert.equal(debits[1].mode, 'metro');
  assert.equal(debits[1].amountYuan, metroNetwork.quoteMetroFare(distBeforeSwitch));
  assert.equal(debits[2].mode, 'bus');
  assert.equal(debits[2].amountYuan, 2);
  assert.equal(countPointLights(scene), 0);

  // Dispose cleans up remaining active session cleanly
  bridge.dispose();
  bridge.dispose();
  assert.equal(bridge.getActiveMode(), 'none');
  assert.equal(scene.children.length, 0);
  assert.equal(bridge.boardBus({ lineId: route.lineRef, stopIndex: 0, direction }).code, 'BRIDGE_DISPOSED');
  assert.equal(bridge.boardMetro({ fromStationId: 'station:五一广场', toStationId: 'station:光达' }).code, 'BRIDGE_DISPOSED');
});

test('headless Node safety (no DOM, scene=null), debit rejection, and 0 PointLight / 0 rAF constraints', () => {
  const { route, direction } = pickMultiStopBusRoute();

  // Static guard: transit-ride-bridge.mjs must contain 0 PointLight and 0 requestAnimationFrame
  const bridgeSrc = fs.readFileSync(path.join(ROOT, 'src', 'transit-ride-bridge.mjs'), 'utf8');
  assert.equal(bridgeSrc.includes('PointLight'), false, 'Bridge must not create any PointLight');
  assert.equal(bridgeSrc.includes('requestAnimationFrame'), false, 'Bridge must not call requestAnimationFrame');

  // Headless run with scene = null and no onDebitFare
  const headless = createTransitRideBridge({ busNetwork, metroNetwork });
  assert.equal(headless.boardBus({ lineId: route.lineRef, stopIndex: 0, direction }).ok, true);
  assert.equal(headless.step(NaN).mode, 'bus');
  assert.equal(headless.step(-5).mode, 'bus');
  assert.equal(headless.skipToNextStop().ok, true);
  assert.equal(headless.alight().ok, true);
  assert.equal(headless.boardMetro({ fromStationId: 'station:五一广场', toStationId: 'station:光达' }).ok, true);
  assert.equal(headless.skipToNextStop().ok, true);
  assert.equal(headless.alight().ok, true);
  headless.dispose();

  // Debit rejection leaves bridge clean
  const scene = new THREE.Scene();
  const brokeBridge = createTransitRideBridge({
    scene,
    busNetwork,
    metroNetwork,
    onDebitFare: () => ({ ok: false, code: 'INSUFFICIENT_FUNDS' }),
  });
  const failBus = brokeBridge.boardBus({ lineId: route.lineRef, stopIndex: 0, direction });
  assert.equal(failBus.ok, false);
  assert.equal(failBus.code, 'INSUFFICIENT_FUNDS');
  assert.equal(brokeBridge.getActiveMode(), 'none');
  assert.equal(scene.children.length, 0);
  brokeBridge.dispose();
});

test('metro debit failure: sync false / { ok: false } and async reject never report ok: true or settled: true', async () => {
  // 1. Sync return false
  {
    const scene = new THREE.Scene();
    const bridge = createTransitRideBridge({
      scene,
      busNetwork,
      metroNetwork,
      onDebitFare: () => false,
    });
    assert.equal(bridge.boardMetro({ fromStationId: 'station:五一广场', toStationId: 'station:光达' }).ok, true);
    bridge.skipToNextStop();
    const res = bridge.alight();
    assert.equal(res.ok, false);
    assert.equal(res.settled, false);
    assert.equal(res.reason, 'debit-failed');
    assert.equal(res.fare.settled, false);
    assert.equal(res.fare.amountYuan, 0);
    assert.equal(bridge.getActiveMode(), 'none');
    assert.equal(scene.children.length, 0);
    bridge.dispose();
  }

  // 2. Sync return { ok: false }
  {
    const bridge = createTransitRideBridge({
      busNetwork,
      metroNetwork,
      onDebitFare: () => ({ ok: false, code: 'INSUFFICIENT_FUNDS' }),
    });
    assert.equal(bridge.boardMetro({ fromStationId: 'station:五一广场', toStationId: 'station:光达' }).ok, true);
    bridge.skipToNextStop();
    const res = bridge.alight();
    assert.equal(res.ok, false);
    assert.equal(res.settled, false);
    assert.equal(res.reason, 'debit-failed');
    assert.equal(res.fare.settled, false);
    bridge.dispose();
  }

  // 3. Async reject
  {
    const scene = new THREE.Scene();
    const bridge = createTransitRideBridge({
      scene,
      busNetwork,
      metroNetwork,
      onDebitFare: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        throw new Error('debit gateway timeout');
      },
    });
    assert.equal(bridge.boardMetro({ fromStationId: 'station:五一广场', toStationId: 'station:光达' }).ok, true);
    bridge.skipToNextStop();
    const res = await bridge.alight();
    assert.equal(res.ok, false);
    assert.equal(res.settled, false);
    assert.equal(res.reason, 'debit-failed');
    assert.equal(res.fare.settled, false);
    assert.equal(res.fare.amountYuan, 0);
    assert.equal(bridge.getActiveMode(), 'none');
    assert.equal(scene.children.length, 0);
    bridge.dispose();
  }
});
