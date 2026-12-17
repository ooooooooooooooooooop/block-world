import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {fixture, file} from '../tests/helpers/city-route-world.mjs';
import {createWorld} from '../src/world.mjs';
import {buildGraph, findRoute} from '../src/routes.mjs';
import {roadCrossSection} from '../src/road-sections.mjs';
import {classifyRideBand} from '../src/bike-motion.mjs';
import {vehicleProfile} from '../src/scooter-contract.mjs';
import {compoundRoadProfile} from '../src/scenic-compounds.mjs';
import {chunkKey} from '../src/geo.mjs';
import {DELIVERY_ROUTES, getDeliveryRoute} from '../src/delivery-routes.mjs';
import {createDeliveryProgress, qualifyDeliveryPickup} from '../src/delivery.mjs';
import {advanceDelivery, beginDelivery, completeDelivery, createEconomyState, settle} from '../src/economy-core.mjs';
import {DEFAULT_FISHING_LOADOUT, FISHING_BAITS, PRODUCTS, SCOOTER_RENTAL_SKU} from '../src/economy-catalog.mjs';
import {createRiverPlay} from '../src/river-play.mjs';
import {quoteCatch} from '../src/fish-market.mjs';
import {createStreetOrders} from '../src/street-orders.mjs';
import {MOVE_SPEED} from '../src/motion.mjs';

const read = path => JSON.parse(readFileSync(file(path)));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const heading = (a, b) => Math.atan2(b.x - a.x, a.z - b.z);
const angle = value => Math.atan2(Math.sin(value), Math.cos(value));
const dt = 0.05;
function planRoad(graph, roads, startId, endId) {
  const ids = new Set();
  const edges = new Map();
  for (const road of roads) {
    const section = roadCrossSection(compoundRoadProfile(road));
    const band = section.bands.find(item => item.min < 0 && item.max > 0);
    const rule = band && classifyRideBand(compoundRoadProfile(road), band);
    assert.ok(rule?.allowed && Math.min(-band.min, band.max) >= vehicleProfile('scooter').collision.radius,
      `Unrideable centre band on ${road.id}`);
    const nativeIds = road.nativeNodeIds.filter(id => id !== null);
    for (const id of nativeIds) if (graph.nodes.has(id)) ids.add(id);
    for (let i = 1; i < nativeIds.length; i++) {
      const previous = nativeIds[i-1], id = nativeIds[i];
      if (!graph.adjacency.get(previous)?.some(edge => edge.id === id) &&
          !graph.adjacency.get(id)?.some(edge => edge.id === previous)) continue;
      edges.set(`${previous}:${id}`, [rule.direction < 0 ? id : previous, rule.direction < 0 ? previous : id,
        null, Boolean(rule.direction)]);
    }
  }
  const nodes = [...ids].map(id => {
    const {x, y, z} = graph.nodes.get(id);
    return [id, x, y, z];
  });
  const local = buildGraph({nodes, edges:[...edges.values()]});
  const result = findRoute(local, graph.nodes.get(startId), graph.nodes.get(endId), {
    maxStartDistance:0.03, targetRadius:0.03, allStarts:true,
  });
  assert.ok(result.reachable && result.distance > 0.03, `No legal route on ${roads[0].id}: ${result.reason}`);
  return result;
}

async function stream(world) {
  await new Promise(setImmediate);
  world.pumpStreaming();
}

async function auditStreetSpots(world, manifest, graph, spots) {
  for (const spot of spots) {
    const {nodeIds, along, offset} = spot.sourceEdge;
    const roadId = spot.surface.slice('way/'.length);
    const chunk = read(manifest.chunks[chunkKey(spot.x, spot.z, manifest.chunkSize)]);
    assert.ok(chunk.roads.some(road => road.id === roadId &&
      road.nativeNodeIds.some((id, index, ids) => id === nodeIds[0] && ids[index + 1] === nodeIds[1])),
    `${spot.id}: source segment missing from the manifest chunk`);
    const [a, b] = nodeIds.map(id => graph.nodes.get(id));
    assert.ok(a && b, `${spot.id}: missing graph node`);
    const length = distance(a, b);
    assert.ok(along > 0 && along < length, `${spot.id}: offset starts outside its source segment`);
    const dx = (b.x - a.x) / length, dz = (b.z - a.z) / length;
    assert.ok(distance(spot, {x:a.x + dx * along + dz * offset, z:a.z + dz * along - dx * offset}) < .01,
      `${spot.id}: coordinates drift from graph segment`);

    const approachRadius = Math.hypot(spot.width, spot.depth) / 2 + .6;
    let accessible = false;
    for (let step = 0; step < 8; step++) {
      const yaw = spot.yaw + step * Math.PI / 4;
      const x = spot.x - Math.sin(yaw) * approachRadius;
      const z = spot.z + Math.cos(yaw) * approachRadius;
      if (!await world.restore({x,z,yaw})) continue;
      const state = world.getTravelState();
      const placed = world.getStreetLifeSpots().find(item => item.id === spot.id);
      if (!placed || Math.abs(placed.y - state.y) >= 1.2 || !world.debug.getStandingSupport(state)) continue;
      if (spot.kind !== 'scooter-dock') {
        if (!world.actStreetPlay('interact')) continue;
        const play = world.getStreetPlayState();
        if (play.spot?.id !== spot.id) continue;
        if (spot.interactionKind === 'river-fishing') {
          assert.ok(world.actStreetPlay('cast'), `${spot.id}: tap cast does not reach the river`);
          assert.ok(world.getStreetPlayState().river.water, `${spot.id}: no actual water hit`);
        }
        world.exitStreetPlay();
      }
      accessible = true;
      break;
    }
    assert.ok(accessible, `${spot.id}: no standing interaction approach in the loaded world`);
    console.log(`PASS 街边点位 ${spot.id} | ${spot.surface} | ${chunk.key}`);
  }
}

async function drive(world, points, weather, route, kind) {
  const start = points[0], end = points.at(-1);
  assert.ok(await world.restore(start));
  for (let i = 0; world.getTravelState().loading && i < 250; i++) await stream(world);
  assert.equal(world.getTravelState().loading, false, 'Chunk load timed out');
  world.setWeather(weather);
  let state = world.getTravelState();
  const input = qualifyDeliveryPickup(route, state, 'audit-' + route.routeId);
  assert.ok(input, 'Pickup is not accessible from the source node');
  const ledgerWorld = {getRoute:getDeliveryRoute};
  const accepted = beginDelivery(createEconomyState(), input, ledgerWorld);
  assert.ok(accepted.ok, accepted.code);
  const progress = createDeliveryProgress(route, accepted.snapshot.delivery);
  Object.assign(ledgerWorld, {verifyCheckpoint:progress.verifyCheckpoint, canComplete:progress.canComplete});
  let snapshot = accepted.snapshot;
  world.update(0, {yawDelta:heading(start, points[1]) - state.yaw}, false);
  const mount = kind === 'scooter' ? world.requestVehicleMount('scooter') : world.requestBikeToggle();
  assert.ok(mount.accepted, `Mount denied at the pickup zone: ${mount.reason}`);
  state = world.getTravelState();
  if (kind === 'scooter') assert.equal(state.mobility.vehicleKind, 'scooter');
  const initialDistance = state.mobility.distanceRidden;
  let index = 1, stalled = 0, peakSpeed = 0;
  const chunks = new Set();
  const blockers = new Set();
  for (let frame = 1; frame <= 2400; frame++) {
    while (index < points.length - 1 && distance(state, points[index]) < 2.2) index++;
    const remaining = index === points.length - 1 ? distance(state, end) : Infinity;
    const completion = progress.getCompleteInput();
    if (completion) {
      assert.ok(world.getStandingSupport(state), 'Delivery stop lacks standing support');
      const paid = completeDelivery(snapshot, completion, ledgerWorld);
      assert.ok(paid.ok, paid.code);
      assert.equal(paid.snapshot.balance, route.reward);
      assert.equal(completeDelivery(paid.snapshot, completion, ledgerWorld).ok, false);
      return {seconds:(frame - 1) * dt, distance:state.mobility.distanceRidden - initialDistance,
        chunks:[...chunks], blockers:[...blockers], payout:paid.snapshot.balance, peakSpeed};
    }
    const error = angle(heading(state, points[index]) - state.mobility.heading);
    const slow = Math.min(route.auditSpeed, Math.abs(error) > .3 ? 2.4 : Infinity, Math.sqrt(5 * Math.max(0, remaining - 1)));
    const command = {
      forward:remaining < 1.4 || state.mobility.speed > slow + .15 ? -1
        : state.mobility.speed < slow - .1 ? 1 : 0,
      right:Math.max(-1, Math.min(1, error * Math.max(2.2, state.mobility.speed * .9))),
    };
    world.update(dt, command, false);
    const next = world.getTravelState();
    stalled = distance(state, next) < .003 ? stalled + 1 : 0;
    state = next;
    peakSpeed = Math.max(peakSpeed, state.mobility.speed);
    chunks.add(chunkKey(state.x, state.z, 1024));
    if (state.mobility.stopReason) blockers.add(state.mobility.stopReason);
    progress.sample(state, dt * 1000, kind);
    const advance = progress.getAdvanceInput();
    if (advance) {
      const advanced = advanceDelivery(snapshot, advance, ledgerWorld);
      assert.ok(advanced.ok, advanced.code);
      snapshot = advanced.snapshot;
      assert.ok(progress.acknowledge(snapshot.delivery));
    }
    if (stalled > 100) throw new Error(`Stopped at point ${index}/${points.length}: ${JSON.stringify({x:state.x,z:state.z,remaining,error,mobility:state.mobility,progress:progress.getProgress()})}`);
    if (frame % 12 === 0) await stream(world);
  }
  throw new Error(`120 second limit at point ${index}/${points.length}`);
}

function measureShortOrders(spots) {
  const spot = spots.find(item => item.interactionKind === 'food-stinky-tofu');
  const kitchenSeconds = 12.8; // A good batch (heat above the perfect window).
  const carryMetres = 12; // Benchmark scenario within the real order's carry limit.
  const duration = carryMetres / MOVE_SPEED;
  const handoff = {x:spot.x + carryMetres, z:spot.z};
  const order = createStreetOrders({now:() => 0});
  assert.ok(order.accept(spot, spot, {deliverPoint:handoff, requiredSelections:['garlic-water','chili']}));
  order.select('garlic-water');
  order.select('chili');
  order.update(kitchenSeconds, spot);
  assert.ok(order.plate().ok);
  order.update(duration, handoff);
  const {completedActivity} = order.deliver(handoff);
  const receipt = settle(createEconomyState(), completedActivity);
  assert.ok(receipt.ok, receipt.code);
  return {attempts:1, successes:1, seconds:kitchenSeconds + duration, payout:receipt.snapshot.balance, cost:0, failureSeconds:0};
}

function measureFishing(spots) {
  const spot = spots.find(item => item.interactionKind === 'river-fishing');
  const bait = FISHING_BAITS[DEFAULT_FISHING_LOADOUT.baitSku];
  const tally = {attempts:160, successes:0, seconds:0, payout:0, cost:0, failureSeconds:0};
  for (let trial = 0; trial < tally.attempts; trial++) {
    const play = createRiverPlay({seed:'delivery-balance-' + trial});
    play.enter(spot);
    play.act('charge-start');
    play.update(.6);
    play.act('cast', {baitEffects:bait.effect});
    let seconds = .6, reeling = false, state = play.getState();
    while (seconds < 90 && !['caught','escaped'].includes(state.phase)) {
      if (state.phase === 'biting') play.act('hook');
      if (state.phase === 'fighting') {
        if (state.rod.tension <= .42) reeling = true;
        if (state.rod.tension >= .58) reeling = false;
        play.act(reeling ? 'reel-start' : 'reel-stop');
      }
      state = play.update(.1);
      seconds += .1;
    }
    const coins = state.catch && quoteCatch({speciesId:state.catch.id, ...state.catch});
    if (coins) {
      tally.successes++;
      tally.payout += coins;
    } else tally.failureSeconds += seconds;
    tally.seconds += seconds;
    tally.cost += bait.price;
  }
  return tally;
}

function reportBalance(results) {
  const spots = read('data/street-life.json').spots;
  const net = ({payout, cost, seconds}) => 60 * (payout - cost) / seconds;
  const table = [
    ['街头短单（12 米交单）', measureShortOrders(spots)],
    ['钓鱼（基础竿、普通饵，未售出也计时）', measureFishing(spots)],
  ];
  for (const [routeId, kind] of results.map(({routeId, kind}) => [routeId, kind])
    .filter(([id, kind], i, rows) => rows.findIndex(row => row[0] === id && row[1] === kind) === i)) {
    const runs = results.filter(run => run.routeId === routeId && run.kind === kind);
    table.push([`${routeId}/${kind === 'bike' ? '免费单车' : '租用电驴'}`, {
      attempts:runs.length, successes:runs.filter(run => !run.error).length,
      failureSeconds:runs.reduce((sum, run) => sum + (run.error ? run.seconds : 0), 0),
      seconds:runs.reduce((sum, run) => sum + run.seconds, 0),
      payout:runs.reduce((sum, run) => sum + (run.payout ?? 0), 0),
      cost:kind === 'scooter' ? runs.length * PRODUCTS[SCOOTER_RENTAL_SKU].price : 0,
    }]);
  }
  for (const [label, row] of table) {
    console.log(`${label} | 成功 ${row.successes}/${row.attempts} | ${row.seconds.toFixed(2)} 秒（失败 ${row.failureSeconds.toFixed(2)} 秒） | 到账 ${row.payout} | 直接成本 ${row.cost} | ${net(row).toFixed(2)} 币/分钟`);
  }
  const rates = table.map(([, row]) => net(row));
  const ratio = Math.max(...rates) / Math.min(...rates);
  console.log(`本次基准净收益最高/最低 ${ratio.toFixed(3)}x`);
  assert.ok(ratio <= 1.5, '净收益差距超过 1.5x');
}

export async function auditDeliveryRoutes() {
  const cleanup = [];
  const {options, manifest, graph} = fixture({after: callback => cleanup.unshift(callback)});
  let world;
  try {
    const streetLifeCatalog = read('data/street-life.json');
    const results = [];
    const failures = [];
    for (const kind of ['bike', 'scooter']) {
      world = await createWorld({...options, streetLifeCatalog, manifest:{...manifest, start:DELIVERY_ROUTES[0].pickup}});
      if (kind === 'scooter') world.setVehicleLoadout({modelId:'scooter'});
      for (const route of DELIVERY_ROUTES) {
        const roads = route.chunkKeys.flatMap(key => read(manifest.chunks[key]).roads.filter(item => route.roadIds.includes(item.id)));
        const {sourceNodeIds} = route;
        const path = planRoad(graph, roads, sourceNodeIds[0], sourceNodeIds.at(-1));
        assert.ok(Math.abs(path.distance - route.length) <= .01, `${route.routeId}: expected ${route.length}, got ${path.distance}`);
        assert.ok(roads.every(road => road.name === route.name), 'Source road name changed');
        for (const anchor of [route.pickup, ...route.checkpoints]) {
          const node = graph.nodes.get(anchor.sourceNodeId);
          assert.deepEqual([anchor.x,anchor.y,anchor.z], [node.x,node.y,node.z]);
          assert.ok(path.points.some(point => distance(point, anchor) < .01), 'Anchor missing from candidate path');
        }
        for (const weather of ['clear','rain']) {
          const label = `${route.name} ${kind} ${weather}`;
          try {
            const result = await drive(world, path.points, weather, route, kind);
            assert.deepEqual(result.chunks, route.chunkKeys);
            assert.ok(result.seconds >= 60 && result.seconds <= 120);
            assert.ok(result.payout >= 45 && result.payout <= 80);
            results.push({routeId:route.routeId, kind, ...result});
            console.log(`PASS ${label} | ${result.distance.toFixed(1)}m | ${result.seconds.toFixed(2)}s | 峰值 ${result.peakSpeed.toFixed(2)}m/s | ${result.chunks.join(' → ')} | ${result.payout} 币 | 途中预警 ${result.blockers.join(', ') || '无'}`);
          } catch (error) {
            failures.push(new Error(label, {cause:error}));
            console.error(`FAIL ${label} | ${error.message}`);
          }
        }
      }
      if (kind === 'scooter') {
        await auditStreetSpots(world, manifest, graph, streetLifeCatalog.spots.filter(spot => spot.sourceEdge));
      }
      world.dispose();
      world = null;
    }
    if (failures.length) throw new AggregateError(failures, '配送通行条件未通过');
    assert.equal(results.length, DELIVERY_ROUTES.length * 4);
    console.log(`配送实跑通过 ${results.length}/${DELIVERY_ROUTES.length * 4}`);
    reportBalance(results);
  } finally {
    world?.dispose();
    for (const callback of cleanup) callback();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await auditDeliveryRoutes();
}
