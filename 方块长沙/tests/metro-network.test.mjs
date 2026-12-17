import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  loadMetroNetwork,
  quoteMetroFare,
  TRANSFER_MERGE_THRESHOLD_M,
} from '../src/metro-network.mjs';

const metroJson = JSON.parse(
  await readFile(new URL('../data/transit/metro-changsha.json', import.meta.url), 'utf8'),
);

test('loadMetroNetwork loads frozen Changsha Metro 1-6 dataset with OOB flags', () => {
  const net = loadMetroNetwork(metroJson);
  assert.equal(Object.isFrozen(net), true);
  assert.equal(Object.isFrozen(net.lines), true);
  assert.equal(Object.isFrozen(net.stops), true);
  assert.equal(Object.isFrozen(net.stationGraph), true);
  assert.equal(net.lines.length, 6);
  assert.equal(net.stops.length, 169);

  const airport = net.stops.find((s) => s.name === '黄花机场T1T2');
  assert.ok(airport, 'Line 6 Huanghua Airport T1T2 should exist');
  assert.equal(airport.lineId, 'line-6');
  assert.equal(airport.inPlayableChunk, false);
  assert.equal(airport.outOfBounds, true);

  const wuyiStops = net.stops.filter((s) => s.name === '五一广场');
  assert.equal(wuyiStops.length, 2);
  assert.ok(wuyiStops.every((s) => s.inPlayableChunk === true && s.outOfBounds === false));
});

test('transfer stations merge by name and distance with explicit threshold and basis', () => {
  const net = loadMetroNetwork(metroJson);
  assert.equal(net.stationGraph.mergeThresholdMeters, TRANSFER_MERGE_THRESHOLD_M);
  assert.equal(typeof net.stationGraph.mergeBasis, 'string');
  assert.ok(net.stationGraph.mergeBasis.includes('500m'));

  const wuyi = net.stationGraph.nodes['station:五一广场'];
  assert.ok(wuyi);
  assert.equal(wuyi.isTransfer, true);
  assert.deepEqual([...wuyi.lineIds].sort(), ['line-1', 'line-2']);
  assert.equal(wuyi.stopIds.length, 2);
});

test('shortestPathMeters computes intra-line and cross-line transfer distances', () => {
  const net = loadMetroNetwork(metroJson);
  assert.equal(net.shortestPathMeters('station:五一广场', 'station:五一广场'), 0);

  const direct = net.shortestPathMeters('line-1:stop-01', 'line-1:stop-03');
  assert.ok(Number.isFinite(direct) && direct > 0);

  // Cross-line: Line 1 Shangshuangtang -> Line 2 Guangda (transfers at Wuyi Square or Furong/etc.)
  const transferDist = net.shortestPathMeters('station:尚双塘', 'station:光达');
  assert.ok(Number.isFinite(transferDist) && transferDist > 10_000);

  // To Line 6 out-of-bounds airport
  const toAirport = net.shortestPathMeters('station:五一广场', 'station:黄花机场T1T2');
  assert.ok(Number.isFinite(toAirport) && toAirport > 15_000);
});

test('track polyline segment distances are >= straight-line distance and tagged with distanceMethod', () => {
  const net = loadMetroNetwork(metroJson);
  const stopById = new Map(net.stops.map((s) => [s.id, s]));

  for (const line of net.lines) {
    for (const dir of line.directions) {
      assert.ok(
        dir.distanceMethod === 'track-polyline' || dir.distanceMethod === 'straight-fallback',
        `Unexpected distanceMethod ${dir.distanceMethod} on ${dir.id}`,
      );
      assert.equal(dir.distanceMethod, 'track-polyline', `Expected track-polyline on ${dir.id}`);
      assert.ok(Array.isArray(dir.segmentDistanceMethods));
      assert.equal(dir.segmentDistanceMethods.length, dir.segmentMeters.length);

      let straightTotal = 0;
      for (let i = 0; i < dir.segmentMeters.length; i++) {
        const a = stopById.get(dir.stopIds[i]);
        const b = stopById.get(dir.stopIds[i + 1]);
        const straight = Math.hypot(b.x - a.x, b.z - a.z);
        straightTotal += straight;
        assert.equal(dir.segmentDistanceMethods[i], 'track-polyline');
        assert.ok(
          dir.segmentMeters[i] + 0.01 >= straight,
          `${dir.id} seg ${i}: track ${dir.segmentMeters[i]} < straight ${straight.toFixed(2)}`,
        );
      }
      assert.ok(
        dir.totalMeters > straightTotal,
        `${dir.id} totalMeters (${dir.totalMeters}) should exceed straightTotal (${straightTotal.toFixed(2)})`,
      );
    }
  }

  const route = net.shortestPath('station:尚双塘', 'station:光达');
  assert.ok(route && route.edges.length > 0);
  assert.ok(route.edges.every((e) => e.distanceMethod === 'track-polyline'));
});

test('quoteMetroFare implements 1:1 Changsha Metro integer-yuan tiers', () => {
  const cases = [
    [0, 2],
    [6000, 2],
    [6001, 3],
    [11000, 3],
    [11001, 4],
    [16000, 4],
    [16001, 5],
    [23000, 5],
    [23001, 6],
    [30000, 6],
    [30001, 7],
    [39000, 7],
    [39001, 8],
  ];
  for (const [meters, expected] of cases) {
    assert.equal(quoteMetroFare(meters), expected, `meters=${meters}`);
  }
});

test('metro-network defends against null, non-object, and NaN inputs', () => {
  for (const bad of [null, undefined, 42, 'bad', [], {}]) {
    assert.throws(() => loadMetroNetwork(bad), TypeError);
  }
  const net = loadMetroNetwork(metroJson);
  for (const badMeters of [null, undefined, NaN, Infinity, -Infinity, -1, '5000', {}]) {
    assert.equal(net.quoteMetroFare(badMeters), null);
  }
  for (const badId of [null, undefined, 123, '', 'non-existent-stop']) {
    assert.equal(net.shortestPathMeters(badId, 'station:五一广场'), null);
    assert.equal(net.shortestPathMeters('station:五一广场', badId), null);
  }
});
