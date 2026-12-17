import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BUS_FLAT_FARE_YUAN,
  BUS_TRANSIT_SCHEMA,
  isChangshaUrbanBusRoute,
  loadBusNetwork,
} from '../src/bus-network.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_PATH = path.join(ROOT, 'data', 'transit', 'bus-changsha.json');

const rawBytes = fs.readFileSync(DATA_PATH);
const rawText = rawBytes.toString('utf8');
const transitDoc = JSON.parse(rawText);

test('bus-changsha.json adheres to changsha-transit/v1, UTF-8 no BOM, <5MB, flat 2 yuan fare', () => {
  // UTF-8 without BOM
  assert.notEqual(rawBytes[0], 0xef, 'JSON file must not start with UTF-8 BOM');
  assert.ok(rawBytes.length > 0 && rawBytes.length < 5 * 1024 * 1024, `Size ${rawBytes.length} must be < 5MB`);

  assert.equal(transitDoc.schema, BUS_TRANSIT_SCHEMA);
  assert.equal(transitDoc.fares.model, 'flat');
  assert.equal(transitDoc.fares.fareYuan, BUS_FLAT_FARE_YUAN);
  assert.ok(Number.isSafeInteger(transitDoc.fares.fareYuan));
  assert.match(transitDoc.fares.note, /7\s*折/);
  assert.match(transitDoc.fares.note, /分/);

  assert.ok(Array.isArray(transitDoc.routes) && transitDoc.routes.length >= 100);
  assert.ok(Array.isArray(transitDoc.stops) && transitDoc.stops.length >= 1000);

  // Every route must satisfy >=50% playable node ratio and preserve gaps honestly
  for (const route of transitDoc.routes) {
    assert.ok(route.playableNodeRatio >= 0.5, `Route ${route.id} ratio ${route.playableNodeRatio} < 0.5`);
    assert.ok(Array.isArray(route.segments) && route.segments.length >= 1);
    assert.ok(Array.isArray(route.gaps));
    assert.equal(route.headway.source, 'authored-local');
    assert.equal(isChangshaUrbanBusRoute(route), true, `Extracted route ${route.id} should pass urban filter`);
  }

  // Real OSM gaps must be recorded rather than fabricated
  const gapRoutes = transitDoc.routes.filter((r) => r.gaps.length > 0);
  assert.ok(gapRoutes.length > 0, 'Expected real OSM way gaps to be recorded honestly');
  const firstGap = gapRoutes[0].gaps[0];
  assert.ok(Number.isFinite(firstGap.gapMeters) && firstGap.gapMeters >= 0);
  assert.ok(Array.isArray(firstGap.from) && Array.isArray(firstGap.to));
});

test('isChangshaUrbanBusRoute accepts Changsha/Dakecheng urban bus and rejects non-urban or invalid inputs', () => {
  // Positive examples
  assert.equal(
    isChangshaUrbanBusRoute({
      type: 'route',
      route: 'bus',
      name: '长沙公交1路：碧沙湖地铁站→长沙火车站（北坪）',
      ref: '1',
      playableNodeRatio: 1.0,
    }),
    true,
  );
  assert.equal(
    isChangshaUrbanBusRoute({
      type: 'route',
      route: 'bus',
      name: '大科城2号线：猴子山大桥西首末站 -> 高叶塘',
      operator: '长沙公交集团',
      playableNodeRatio: 0.5,
    }),
    true,
  );
  assert.equal(
    isChangshaUrbanBusRoute({
      name: '长沙公交：立珊专线 长沙火车站（北坪）→ 中南大学学生公寓',
      playableNodes: 200,
      totalNodes: 360,
    }),
    true,
  );

  // Negative examples: scenic shuttle, non-Changsha cities, low playable coverage, wrong mode, bad inputs
  assert.equal(
    isChangshaUrbanBusRoute({
      type: 'route',
      route: 'bus',
      name: '橘子洲环全洲线 橘子洲地铁站(2号口) → 公交坪',
      operator: '湖南龙骧橘子洲旅游服务开发有限责任公司',
      playableNodeRatio: 1.0,
    }),
    false,
  );
  assert.equal(
    isChangshaUrbanBusRoute({
      type: 'route',
      route: 'bus',
      name: '汨罗1路',
      network: '汨罗市区公交',
      playableNodeRatio: 1.0,
    }),
    false,
  );
  assert.equal(
    isChangshaUrbanBusRoute({
      type: 'route',
      route: 'bus',
      name: '长沙公交999路',
      playableNodeRatio: 0.49,
    }),
    false,
  );
  assert.equal(
    isChangshaUrbanBusRoute({
      type: 'route',
      route: 'subway',
      name: '长沙公交地铁测试',
      playableNodeRatio: 1.0,
    }),
    false,
  );
  assert.equal(isChangshaUrbanBusRoute(null), false);
  assert.equal(isChangshaUrbanBusRoute(undefined), false);
  assert.equal(isChangshaUrbanBusRoute('长沙公交1路'), false);
  assert.equal(isChangshaUrbanBusRoute({ name: '长沙公交1路', playableNodeRatio: Number.NaN }), false);
});

test('loadBusNetwork indexes stops, routes by stop, polyline sampling, and authored-local ETA', () => {
  const network = loadBusNetwork(transitDoc);
  assert.equal(network.schema, BUS_TRANSIT_SCHEMA);
  assert.equal(network.fares.fareYuan, 2);

  // Check Dakecheng and Lishan lines exist in real Changsha data
  const dkcRoutes = network.getRoutesByRef('大科城1');
  assert.ok(dkcRoutes.length >= 1, 'Expected 大科城1 routes');
  const lishanRoutes = network.getRoutesByRef('立珊');
  assert.ok(lishanRoutes.length >= 1, 'Expected 立珊 routes');

  // Query routes at a stop
  const sampleRoute = lishanRoutes[0];
  const stopSeq = network.getRouteStops(sampleRoute.id);
  assert.ok(stopSeq.length >= 5, 'Expected multiple stops along 立珊专线');
  const firstStopId = stopSeq[0].stopId;
  const routesAtStop = network.getRoutesAtStop(firstStopId);
  assert.ok(routesAtStop.some((r) => r.id === sampleRoute.id));
  const linesAtStop = network.getLinesAtStop(firstStopId);
  assert.ok(linesAtStop.some((l) => l.lineRef === '立珊'));

  // Interpolate position along OSM polyline
  const mid = network.sampleRoutePosition(sampleRoute.id, sampleRoute.lengthMeters * 0.5);
  assert.ok(mid && Number.isFinite(mid.x) && Number.isFinite(mid.z) && Number.isFinite(mid.yaw));
  assert.ok(mid.progress > 0.4 && mid.progress < 0.6);

  // Estimate next bus minutes
  const eta = network.estimateNextBusMinutes(sampleRoute.id, { nowMs: 8 * 3_600_000, stopIndex: 2 });
  assert.ok(eta && eta.minutes >= 1);
  assert.match(eta.text, /^下一班约 \d+ 分钟$/);
  assert.equal(eta.source, 'authored-local');
});

test('loadBusNetwork and query methods defend against null, non-object, and NaN inputs', () => {
  assert.throws(() => loadBusNetwork(null), TypeError);
  assert.throws(() => loadBusNetwork('bad'), TypeError);
  assert.throws(() => loadBusNetwork({ schema: 'wrong/v0', stops: [], routes: [] }), RangeError);
  assert.throws(() => loadBusNetwork({ schema: BUS_TRANSIT_SCHEMA, stops: [], routes: [], fares: { fareYuan: 1.5 } }), RangeError);

  const network = loadBusNetwork(transitDoc);
  assert.equal(network.getStop(null), null);
  assert.equal(network.getRoute(123), null);
  assert.deepEqual(network.getRoutesAtStop(null), []);
  assert.deepEqual(network.getRoutesAtStop('non-existent-stop'), []);
  assert.deepEqual(network.findStopsByName(null), []);
  assert.deepEqual(network.findNearestStops(null), []);
  assert.deepEqual(network.findNearestStops({ x: Number.NaN, z: 0 }), []);
  assert.equal(network.sampleRoutePosition(network.routes[0].id, Number.NaN), null);
  assert.equal(network.estimateNextBusMinutes(null), null);
});

test('all 122 Changsha bus directions project stops accurately without kilometer-scale monotonic lock-in', () => {
  const network = loadBusNetwork(transitDoc);
  assert.equal(network.routes.length, 122, 'Expected all 122 Changsha urban bus route directions');

  let over500Count = 0;
  let maxErr = 0;

  for (const route of network.routes) {
    const seq = network.getRouteStops(route.id);
    for (const entry of seq) {
      const sampled = network.sampleRoutePosition(route.id, entry.distanceMeters);
      assert.ok(sampled, `Expected sampled position for ${route.id} stop ${entry.stopId}`);
      const err = Math.hypot(sampled.x - entry.stop.x, sampled.z - entry.stop.z);
      if (err > 500) over500Count += 1;
      if (err > maxErr) maxErr = err;
    }
  }

  assert.ok(over500Count <= 2, `Expected at most 2 stops >500m from OSM geometry across all 122 routes, got ${over500Count}`);
  assert.ok(maxErr < 1000, `Expected max stop projection error <1000m across all 122 routes, got ${maxErr.toFixed(1)}m`);

  // Specifically verify Route 17 (汽车南站→汽车西站) no longer suffers 15.68km deviation at 汽车西站
  const route17 = network.getRoute('bus:rel:20114655');
  assert.ok(route17, 'Expected Route 17 (bus:rel:20114655) in Changsha bus network');
  const seq17 = network.getRouteStops(route17.id);
  const westStation = seq17.find((entry) => entry.stop.name === '汽车西站');
  assert.ok(westStation, 'Expected 汽车西站 stop on Route 17');

  const westSample = network.sampleRoutePosition(route17.id, westStation.distanceMeters);
  const westErr = Math.hypot(westSample.x - westStation.stop.x, westSample.z - westStation.stop.z);
  assert.ok(westErr < 100, `Expected Route 17 汽车西站 projection error <100m, got ${westErr.toFixed(2)}m`);

  for (let i = 0; i < seq17.length; i++) {
    const entry = seq17[i];
    const sampled = network.sampleRoutePosition(route17.id, entry.distanceMeters);
    const err = Math.hypot(sampled.x - entry.stop.x, sampled.z - entry.stop.z);
    assert.ok(err < 100, `Expected Route 17 stop ${entry.stop.name} error <100m, got ${err.toFixed(2)}m`);
    if (i > 0) {
      assert.ok(
        entry.distanceMeters >= seq17[i - 1].distanceMeters,
        `Expected Route 17 stop distances to be monotonic after direction alignment`,
      );
    }
  }
});
