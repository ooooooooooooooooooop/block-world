import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { loadMetroNetwork } from '../src/metro-network.mjs';
import { createMetroRideSession, METRO_RIDE_STATES } from '../src/metro-ride-session.mjs';

const metroJson = JSON.parse(
  await readFile(new URL('../data/transit/metro-changsha.json', import.meta.url), 'utf8'),
);
const network = loadMetroNetwork(metroJson);

test('full state machine lifecycle: idle -> entering -> onPlatform -> boarding -> riding <-> dwelling -> alighting -> exited', () => {
  const settlements = [];
  const scene = new THREE.Scene();
  let clock = 1000;
  const session = createMetroRideSession({
    network,
    scene,
    groundAt: () => -12.5,
    now: () => clock,
    trainSpeedMps: 500, // fast cruise for deterministic test stepping
    onSettle: (payload) => {
      settlements.push(payload);
      return { ...payload, ok: true };
    },
  });

  assert.equal(session.snapshot().status, 'idle');

  const begun = session.begin({ fromId: 'line-1:stop-01', toId: 'line-1:stop-04', balance: 20 });
  assert.equal(begun.ok, true);
  assert.equal(begun.ride.status, 'entering');
  assert.equal(begun.ride.position.y, -12.5);
  assert.equal(begun.ride.interiorDomain, 'authored-local');
  assert.equal(scene.children.length, 1);
  assert.equal(scene.children[0].userData.renderDomain, 'authored-local');

  const seenStates = new Set(['idle', begun.ride.status]);
  for (let i = 0; i < 60 && session.snapshot().status !== 'exited'; i++) {
    clock += 500;
    const snap = session.update(0.5);
    seenStates.add(snap.status);
    if (snap.status === 'riding' || snap.status === 'dwelling') {
      assert.ok(snap.announcement.zh.length > 0);
      assert.ok(snap.announcement.en.length > 0);
      assert.ok(snap.routeStrip.some((r) => r.state === 'current'));
    }
  }

  for (const state of METRO_RIDE_STATES) {
    assert.equal(seenStates.has(state), true, `Missing state ${state}`);
  }

  const finalSnap = session.snapshot();
  assert.equal(finalSnap.status, 'exited');
  assert.equal(finalSnap.settled, true);
  assert.equal(settlements.length, 1);
  assert.ok(finalSnap.fareYuan >= 2);
  assert.equal(scene.children.length, 0, 'Interior should be removed from scene on exit');

  // Idempotent exit/settlement on extra updates or alight()
  session.update(1.0);
  session.alight();
  session.dispose();
  session.dispose();
  assert.equal(settlements.length, 1);
});

test('skipToNextStop advances stops and alight settles mid-journey idempotently', () => {
  const settlements = [];
  const session = createMetroRideSession({
    network,
    onSettle: (p) => {
      settlements.push(p);
      return p;
    },
  });

  session.begin({ fromId: 'station:五一广场', toId: 'station:黄花机场T1T2', balance: 50 });
  const afterSkip1 = session.skipToNextStop();
  assert.equal(afterSkip1.currentStopIndex, 1);
  assert.ok(afterSkip1.distanceMeters > 0);

  const afterSkip2 = session.skipToNextStop();
  assert.equal(afterSkip2.currentStopIndex, 2);

  const exited = session.alight();
  assert.equal(exited.status, 'exited');
  assert.equal(exited.settled, true);
  assert.equal(settlements.length, 1);
  assert.equal(settlements[0].fareYuan, network.quoteMetroFare(exited.distanceMeters));
  session.dispose();
});

test('calling alight() while riding mid-tunnel docks safely at nextStopId and settles full station-to-station distance', () => {
  const settlements = [];
  const session = createMetroRideSession({
    network,
    groundAt: () => -14.0,
    onSettle: (p) => {
      settlements.push(p);
      return p;
    },
  });

  const begun = session.begin({ fromId: 'station:尚双塘', toId: 'station:金盆丘', balance: 50 });
  assert.equal(begun.ok, true);

  // Advance past entering (1.5s) + onPlatform (1.5s) + boarding (1.2s) into riding, then travel 10s mid-tunnel
  session.update(4.2);
  const midRide = session.update(10.0);
  assert.equal(midRide.status, 'riding');
  assert.equal(midRide.currentStopIndex, 0);
  assert.ok(midRide.distanceMeters > 0);

  const nextStopId = midRide.nextStationId;
  assert.ok(nextStopId && nextStopId !== 'station:尚双塘');
  const nextNode = network.stationGraph.nodes[nextStopId];
  assert.ok(nextNode);
  // Confirm train is actually mid-tunnel before alight()
  assert.ok(
    Math.hypot(midRide.position.x - nextNode.x, midRide.position.z - nextNode.z) > 10,
    'Train should be mid-tunnel after 10s cruise',
  );

  const exited = session.alight();
  const expectedDist = network.shortestPathMeters('station:尚双塘', nextStopId);
  assert.equal(exited.status, 'exited');
  assert.equal(exited.settled, true);
  assert.equal(exited.currentStopIndex, 1);
  assert.equal(exited.currentStationId, nextStopId);
  assert.equal(exited.position.x, nextNode.x);
  assert.equal(exited.position.z, nextNode.z);
  assert.equal(exited.position.y, -14.0);
  assert.equal(exited.distanceMeters, expectedDist);

  assert.equal(settlements.length, 1);
  assert.equal(settlements[0].fromStationId, 'station:尚双塘');
  assert.equal(settlements[0].toStationId, nextStopId);
  assert.equal(settlements[0].distanceMeters, expectedDist);
  assert.equal(settlements[0].fareYuan, network.quoteMetroFare(expectedDist));
  session.dispose();
});

test('metro-ride-session defends against null, non-object, NaN, and invalid begin args', () => {
  const badNetSession = createMetroRideSession(null);
  assert.equal(badNetSession.begin({ fromId: 'station:五一广场', toId: 'station:光达' }).code, 'INVALID_NETWORK');

  const session = createMetroRideSession({ network });
  assert.equal(session.begin(null).code, 'INVALID_ARGUMENTS');
  assert.equal(session.begin('bad').code, 'INVALID_ARGUMENTS');
  assert.equal(session.begin({ fromId: null, toId: 'station:五一广场' }).code, 'INVALID_STOP');
  assert.equal(session.begin({ fromId: 'station:五一广场', toId: 'station:五一广场' }).code, 'ROUTE_NOT_FOUND');
  assert.equal(session.begin({ fromId: 'station:五一广场', toId: 'station:光达', balance: 1 }).code, 'INSUFFICIENT_FUNDS');
  assert.equal(session.begin({ fromId: 'station:五一广场', toId: 'station:光达', balance: NaN }).code, 'INSUFFICIENT_FUNDS');

  assert.equal(session.begin({ fromId: 'station:五一广场', toId: 'station:光达', balance: 10 }).ok, true);
  const snapBefore = session.snapshot();
  assert.equal(session.update(NaN).status, snapBefore.status);
  assert.equal(session.update(-5).status, snapBefore.status);
  assert.equal(session.update(null).status, snapBefore.status);

  session.dispose();
  assert.equal(session.begin({ fromId: 'station:五一广场', toId: 'station:光达' }).code, 'SESSION_DISPOSED');
});
