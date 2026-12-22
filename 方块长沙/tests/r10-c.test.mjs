import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  DELIVERY_ROUTES,
  auditSpawnZeroCostCoverage,
  explainDeliveryPricing,
  getDeliveryRoute,
} from '../src/delivery-routes.mjs';
import { createDeliveryProgress, qualifyDeliveryPickup } from '../src/delivery.mjs';
import {
  advanceDelivery,
  beginDelivery,
  cancelDelivery,
  completeDelivery,
  createEconomyState,
  purchase,
  settleSharedRide,
  startSharedRide,
} from '../src/economy-core.mjs';
import {
  buildSharedRideSheet,
  buildTaxiSheet,
  formatNearestDockText,
} from '../src/mobility-sheet-ui.mjs';
import {
  createRideHud,
  deliveryHudTarget,
  deliveryPickupTarget,
  streetPlayControls,
} from '../src/game-hud.mjs';
import {
  OFFICE_LOBBY_DIRECTORY_SPEC,
  buildChangshaRoomLayout,
  resolveOfficeLobbyDirectory,
} from '../src/changsha-building-interiors.mjs';
import {
  createVenueInstance,
  createVenueTransitionController,
} from '../src/venue-runtime.mjs';
import { VENUES } from '../src/venue-registry.mjs';
import { DEFAULT_LOCALE, setLocale } from '../src/i18n.mjs';
import { buildGraph, findRoute } from '../src/routes.mjs';
import { buildWalkNetwork, findWalkRoute } from '../src/walk-connections.mjs';
import { ITINERARIES } from '../src/itineraries.mjs';
import { SCENIC_DATA } from '../src/scenic-routes.mjs';

function createSheetDoc() {
  function makeNode(tag) {
    const node = {
      tagName: tag.toUpperCase(),
      className: '',
      children: [],
      attributes: new Map(),
      dataset: {},
      disabled: false,
      type: '',
      onclick: null,
      textContent: '',
      isConnected: true,
      setAttribute(name, value) { this.attributes.set(name, String(value)); },
      getAttribute(name) { return this.attributes.get(name) ?? null; },
      append(...items) { for (const item of items) this.children.push(item); },
      appendChild(item) { this.children.push(item); return item; },
      queryAll(predicate) {
        const out = [];
        const walk = cur => {
          if (predicate(cur)) out.push(cur);
          for (const child of cur.children ?? []) walk(child);
        };
        walk(this);
        return out;
      },
    };
    return node;
  }
  return {
    createElement: tag => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
  };
}

function createHudDoc() {
  const nodes = new Map();
  const makeNode = id => {
    const attrs = new Map();
    const listeners = new Map();
    const node = {
      id,
      hidden: false,
      disabled: false,
      textContent: '',
      innerHTML: '',
      dataset: {},
      children: [],
      parentElement: null,
      nextElementSibling: null,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, force) {
        const next = force === undefined ? !attrs.has(k) : Boolean(force);
        if (next) attrs.set(k, ''); else attrs.delete(k);
        return next;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      click() {
        for (const fn of listeners.get('click') ?? []) fn({ target: node });
      },
      focus() {},
      contains() { return false; },
      closest() { return null; },
      querySelector() { return null; },
    };
    return node;
  };
  for (const id of [
    'delivery-board', 'delivery-toggle', 'delivery-details', 'delivery-status',
    'delivery-feedback', 'delivery-action', 'delivery-cancel', 'delivery-direction',
    'delivery-offers', 'ride-challenge', 'ride-challenge-status', 'ride-challenge-action',
    'touch-brake', 'touch-wheelie',
  ]) {
    nodes.set(id, makeNode(id));
  }
  return {
    getElementById: id => nodes.get(id) ?? null,
    activeElement: null,
  };
}

test('R10-C: all 6 spawns have active walkable zero-cost routes backed by data/graph.json with full foot lifecycle', () => {
  const graph = JSON.parse(readFileSync(new URL('../data/graph.json', import.meta.url), 'utf8'));
  const graphNodeIds = new Set(graph.nodes.map(n => n[0]));

  assert.equal(DELIVERY_ROUTES.length, 12);
  assert.equal(new Set(DELIVERY_ROUTES.map(r => r.routeId)).size, 12);
  for (const route of DELIVERY_ROUTES) {
    for (const nodeId of route.sourceNodeIds) {
      assert.ok(graphNodeIds.has(nodeId), `${route.routeId} missing graph node ${nodeId}`);
    }
  }

  const spawns = ['wuyi', 'pozi', 'dufu', 'orange-isle', 'yuelu', 'houhu'];
  for (const spawnId of spawns) {
    const audit = auditSpawnZeroCostCoverage(spawnId);
    assert.equal(audit.covered, true, `${spawnId} must be covered`);
    assert.equal(audit.blockedByLegacyTest, undefined);
    const route = getDeliveryRoute(audit.activeRouteId);
    assert.ok(route?.walkable, `${spawnId} route must be walkable`);

    // Zero-balance foot pickup -> checkpoints -> park -> single ledger payout -> affordable purchase
    const pickup = qualifyDeliveryPickup(route, route.pickup, `r10-${spawnId}`, { vehicleKind: 'foot' });
    assert.deepEqual(pickup, { operationId: `r10-${spawnId}`, routeId: route.routeId });

    const ledger = { getRoute: id => getDeliveryRoute(id) };
    const began = beginDelivery(createEconomyState(), pickup, ledger);
    assert.ok(began.ok, `${spawnId} begin failed: ${began.code}`);
    const progress = createDeliveryProgress(route, began.snapshot.delivery);
    Object.assign(ledger, { verifyCheckpoint: progress.verifyCheckpoint, canComplete: progress.canComplete });

    const walkSeg = (from, to, steps) => {
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        progress.sample({
          x: from.x + (to.x - from.x) * frac,
          y: from.y + (to.y - from.y) * frac,
          z: from.z + (to.z - from.z) * frac,
          mobility: { mode: 'walk', speed: 1.5, stopReason: null, distanceRidden: 0 },
        }, 100, 'foot');
      }
    };

    walkSeg(route.pickup, route.checkpoints[0], 600);
    const adv1 = advanceDelivery(began.snapshot, progress.getAdvanceInput(), ledger);
    assert.ok(adv1.ok, `${spawnId} mid-street failed: ${adv1.code}`);
    assert.ok(progress.acknowledge(adv1.snapshot.delivery));

    walkSeg(route.checkpoints[0], route.checkpoints[1], 400);
    const adv2 = advanceDelivery(adv1.snapshot, progress.getAdvanceInput(), ledger);
    assert.ok(adv2.ok, `${spawnId} handoff failed: ${adv2.code}`);
    assert.ok(progress.acknowledge(adv2.snapshot.delivery));

    const end = route.checkpoints[1];
    for (let i = 0; i < 6; i++) {
      progress.sample({
        x: end.x, y: end.y, z: end.z,
        mobility: { mode: 'walk', speed: 0, stopReason: null, distanceRidden: 0 },
      }, 100, 'foot');
    }
    const completeInput = progress.getCompleteInput();
    assert.ok(completeInput, `${spawnId} must be completable after parking`);
    const paid = completeDelivery(adv2.snapshot, completeInput, ledger);
    assert.ok(paid.ok, `${spawnId} complete failed: ${paid.code}`);
    assert.equal(paid.snapshot.balance, route.reward);
    assert.equal(completeDelivery(paid.snapshot, completeInput, ledger).ok, false, 'duplicate settlement must fail');

    // Spend earned balance on a real affordable shared-bike ride (1.5 CNY)
    const rideStart = startSharedRide(paid.snapshot, {
      operationId: `ride-${spawnId}`,
      kind: 'shared-bike',
      nowMs: 1000,
    });
    assert.ok(rideStart.ok, `${spawnId} shared-bike start failed: ${rideStart.code}`);
    const rideEnd = settleSharedRide(rideStart.snapshot, {
      operationId: `ride-end-${spawnId}`,
      rideId: rideStart.snapshot.sharedRide.rideId,
      nowMs: 1000 + 5 * 60_000,
      distanceKm: 0.6,
    });
    assert.ok(rideEnd.ok, `${spawnId} shared-bike settle failed: ${rideEnd.code}`);
    assert.ok(rideEnd.snapshot.balance < route.reward && rideEnd.snapshot.balance >= 0);

    // For 10 CNY pozi starter, also verify 1:1 catalog item purchase (plain-bait-pack = 10 CNY)
    if (route.reward >= 10) {
      const bought = purchase(paid.snapshot, {
        operationId: `buy-bait-${spawnId}`,
        sku: 'plain-bait-pack',
      });
      assert.ok(bought.ok, `${spawnId} bait purchase failed: ${bought.code}`);
      assert.equal(bought.snapshot.balance, route.reward - 10);
    }
  }

  // Cancel path works cleanly without payout
  const dufuRoute = getDeliveryRoute('dufu-walk-starter');
  const ledger = { getRoute: id => getDeliveryRoute(id) };
  const started = beginDelivery(createEconomyState(), { operationId: 'begin-cancel-1', routeId: dufuRoute.routeId }, ledger);
  const cancelled = cancelDelivery(started.snapshot, { runId: started.snapshot.delivery.runId });
  assert.ok(cancelled.ok, cancelled.code);
  assert.equal(cancelled.snapshot.balance, 0);
});

test('R10-C: player-visible jargon removed, 3m scan boundary & ownership states enforced, taxi deficit shown once with optional delivery CTA', () => {
  const doc = createSheetDoc();

  // 1) Catalog dock wording has zero programmer jargon
  const dockText = formatNearestDockText({ label: '共享电单车', direction: '东', distance: 80, source: 'catalog' }, s => s);
  assert.doesNotMatch(dockText, /未加载|待加载|自动加载/);
  assert.match(dockText, /3 米内/);

  const catalogSheet = buildSharedRideSheet(doc, {
    candidate: { nearestVehicle: { label: '共享电单车', direction: '东', distance: 80, source: 'catalog' } },
    loaded: true,
    t: s => s,
  });
  const catalogAllText = catalogSheet.queryAll(() => true).map(n => n.textContent).join(' ');
  assert.doesNotMatch(catalogAllText, /未加载|待加载|自动加载|区块/);

  // 2) 3m scan boundary: 2.99m and 3.00m ready; 3.01m out-of-range; near-but-unready blocked
  for (const dist of [2.99, 3.0]) {
    const s = buildSharedRideSheet(doc, {
      candidate: { vehicleKind: 'scooter', label: '共享电驴', distance: dist, shared: true },
      balance: 20,
      loaded: true,
      selected: 'scooter',
      t: s => s,
    });
    assert.equal(s.dataset.mode, 'ready', `distance ${dist}m must be ready`);
    assert.equal(s.dataset.ownership, 'shared');
    assert.equal(s.dataset.selectedVehicle, 'scooter');
  }
  const far301 = buildSharedRideSheet(doc, {
    candidate: { vehicleKind: 'scooter', label: '共享电驴', distance: 3.01, shared: true },
    balance: 20,
    loaded: true,
    t: s => s,
  });
  assert.equal(far301.dataset.mode, 'out-of-range', '3.01m must be blocked beyond 3m scan rule');
  assert.equal(far301.queryAll(n => n.dataset?.mobilityAction === 'ride').length, 0);

  const nearUnready = buildSharedRideSheet(doc, {
    candidate: { vehicleKind: 'scooter', label: '共享电驴', distance: 1.8, shared: true },
    balance: 20,
    loaded: false,
    t: s => s,
  });
  assert.equal(nearUnready.dataset.mode, 'unloaded', 'near dock when block unready must not allow scan');
  assert.equal(nearUnready.queryAll(n => n.dataset?.mobilityAction === 'ride').length, 0);

  // 3) Ownership distinction: owned vs rented
  const ownedReady = buildSharedRideSheet(doc, {
    candidate: { vehicleKind: 'bike', label: '自有单车', distance: 1.2, shared: false },
    loaded: true,
    t: s => s,
  });
  assert.equal(ownedReady.dataset.ownership, 'owned');
  assert.equal(ownedReady.queryAll(n => n.className.includes('v7-mobility-pill'))[0].textContent, '已拥有');

  const rentedRiding = buildSharedRideSheet(doc, {
    mobility: { mode: 'ride', vehicleKind: 'scooter' },
    sharedRide: { rideId: 'r-1', kind: 'shared-ebike', startedAt: 1000, distanceKm: 0.5 },
    nowMs: 61_000,
    t: s => s,
  });
  assert.equal(rentedRiding.dataset.ownership, 'rented');
  assert.equal(rentedRiding.queryAll(n => n.className.includes('v7-mobility-pill'))[0].textContent, '租用中');

  // 4) Taxi insufficient balance: deficit appears ONCE + optional onOpenDelivery button (never auto-fired)
  const opened = [];
  const taxiSheet = buildTaxiSheet(doc, {
    quote: { startFare: 10 },
    state: { status: 'idle', tierLabel: '星城打车' },
    balance: 2,
    t: s => s,
    onRequest: () => { throw new Error('must not request when balance insufficient'); },
    onOpenDelivery: payload => opened.push(payload),
  });
  assert.equal(opened.length, 0, 'must not auto-open delivery');
  const taxiText = taxiSheet.queryAll(() => true).map(n => n.textContent).join(' ');
  assert.equal((taxiText.match(/差 ¥8/g) ?? []).length, 1, 'deficit must appear exactly once');
  const earnBtn = taxiSheet.queryAll(n => n.dataset?.mobilityAction === 'open-delivery')[0];
  assert.ok(earnBtn, 'optional delivery shortcut button must render');
  assert.equal(earnBtn.textContent, '去顺路跑腿挣钱');
  earnBtn.onclick();
  assert.equal(opened.length, 1);
  assert.deepEqual(opened[0], { deficit: 8, requiredFare: 10, balance: 2 });
});

test('R10-C: delivery navigation consumes WP-B remainingMeters when targetId matches and offers clearly distinguish 距取货点 vs 配送全程', () => {
  const route = getDeliveryRoute('dufu-walk-starter');
  const run = { status: 'active', routeId: route.routeId, runId: 'run-nav-1', nextCheckpoint: 0 };
  const player = { x: route.pickup.x + 20, y: route.pickup.y, z: route.pickup.z + 20, yaw: 0 };

  // Matching targetId consumes WP-B remainingMeters
  const withRoute = deliveryHudTarget(player, run, route, {
    travel: { targetId: `delivery:${route.routeId}`, remainingMeters: 92 },
  });
  assert.equal(withRoute.distanceSource, 'route');
  assert.equal(withRoute.remainingMeters, 92);
  assert.match(withRoute.primaryLine, /路线剩余 92m/);

  // Mismatched targetId falls back to straight-line
  const mismatched = deliveryHudTarget(player, run, route, {
    travel: { targetId: 'other-poi', remainingMeters: 999 },
  });
  assert.equal(mismatched.distanceSource, 'straight');
  assert.equal(mismatched.remainingMeters, null);

  // Pickup target also supports route remainingMeters and falls back cleanly
  const pickupRoute = deliveryPickupTarget(player, route, {
    travel: { targetId: `delivery:${route.routeId}:pickup`, remainingMeters: 44 },
  });
  assert.equal(pickupRoute.distanceSource, 'route');
  assert.match(pickupRoute.line, /距取货点（路线）44 米/);

  const pickupStraight = deliveryPickupTarget(player, route, { travel: { remainingMeters: null } });
  assert.equal(pickupStraight.distanceSource, 'straight');
  assert.match(pickupStraight.line, /距取货点（直线）/);

  // Offer cards distinguish 距取货点 and 配送全程, and hide 挂牌待核
  const doc = createHudDoc();
  const vehicleRoute = getDeliveryRoute('yichang-street');
  const hud = createRideHud({
    doc,
    getDeliveryState: () => ({
      offers: [
        { ...route, pickupDistance: 39, canPickup: false, pickupState: 'far' },
        { ...vehicleRoute, pickupDistance: 210, canPickup: false, pickupState: 'far' },
      ],
    }),
  });
  hud.update(player);
  const html = doc.getElementById('delivery-offers').innerHTML;
  assert.match(html, /距取货点 39 米/);
  assert.match(html, /配送全程 151 米/);
  assert.match(html, /需载具 · 跨街专送/);
  assert.doesNotMatch(html, /挂牌待核/);
  assert.equal(explainDeliveryPricing('yichang-street').pricingStatus, 'pending-tariff-review');
  hud.dispose();
});

test('R10-C: 湘茶大厦 is an authentic non-retail office-tower-lobby with concierge, real nearby shop directions, collision & 0 PointLight', () => {
  const xiangchaDoor = { x: -3192.24, z: 501.82, yaw: 0 };
  const layout = buildChangshaRoomLayout({
    archetypeId: OFFICE_LOBBY_DIRECTORY_SPEC.archetypeId,
    buildingName: '湘茶大厦',
    footprintWidthM: 22,
    footprintDepthM: 15.6,
  });
  const venueSpec = {
    id: 'osm:1523977841',
    portalId: 'osm:1523977841',
    name: '湘茶大厦',
    buildingName: '湘茶大厦',
    kind: 'office',
    archetypeId: 'office-tower-lobby',
    door: xiangchaDoor,
    interior: {
      width: layout.footprint.widthM,
      depth: layout.footprint.depthM,
      height: 6.2,
      counterZ: 0,
      entrance: { x: 0, y: 0, z: layout.footprint.depthM / 2 - 1.1, yaw: 0 },
    },
    roomLayout: layout,
  };

  const instance = createVenueInstance(THREE, { venue: venueSpec });
  assert.ok(instance.lobbyDirectory, 'office lobby must expose lobbyDirectory');
  assert.equal(instance.lobbyDirectory.isRetail, false, '湘茶大厦 must NOT be fabricated as a retail tea shop');
  assert.equal(instance.serviceBinding.isRetail, false);
  assert.ok(instance.serviceBinding.stations.includes('concierge'));
  assert.ok(instance.lobbyDirectory.nearbyShops.length >= 2);
  assert.ok(instance.lobbyDirectory.nearbyShops.some(s => s.venueId === 'youlan-tea'));
  assert.ok(instance.lobbyDirectory.nearbyShops.some(s => s.venueId === 'pozi-noodles'));
  for (const shop of instance.lobbyDirectory.nearbyShops) {
    assert.equal(shop.locateAction.type, 'locate-venue');
    assert.ok(Number.isFinite(shop.distanceMeters) && shop.distanceMeters > 0);
    assert.ok(shop.directionZh.length > 0);
  }

  // Zero PointLight in scene
  let pointLights = 0;
  let hasLobbyFrame = false;
  let hasConciergeNpc = false;
  instance.scene.traverse(obj => {
    if (obj.isPointLight) pointLights += 1;
    if (obj.name === 'interior-lobby-directory-frame') hasLobbyFrame = true;
    if (obj.name === 'lobby-concierge-npc') hasConciergeNpc = true;
  });
  assert.equal(pointLights, 0);
  assert.equal(hasLobbyFrame, true);
  assert.equal(hasConciergeNpc, true);

  // Concierge station is reachable and streetPlayControls labels it 前台指引
  const conciergeStation = instance.getStation('concierge');
  assert.ok(conciergeStation);
  assert.equal(instance.findStation(conciergeStation.position)?.id, 'concierge');
  const controls = streetPlayControls({
    venue: { venue: venueSpec, inside: true, station: conciergeStation, atExit: false },
  });
  assert.equal(controls.buttons[0].action, 'venue-service');
  assert.equal(controls.buttons[0].label, '前台指引');

  // Enter -> indoor move collision -> exit -> re-enter lifecycle
  const outdoorAtDoor = { x: xiangchaDoor.x, y: 0, z: xiangchaDoor.z + 1.0, yaw: 0 };
  let nowMs = 0;
  const ctrl = createVenueTransitionController({
    checkOutdoorSafe: pos => ({ safe: true, position: pos }),
    now: () => nowMs,
  });
  const ticket = ctrl.beginEnter({ venue: venueSpec, position: outdoorAtDoor, active: true });
  assert.ok(ticket);
  const entered = ctrl.completeEnter(ticket, instance, outdoorAtDoor);
  assert.ok(entered);
  const moved = ctrl.moveIndoor({ x: 0.2, z: -0.2 }, 0.32);
  assert.ok(Number.isFinite(moved.x) && Number.isFinite(moved.z));
  nowMs += 600;
  const exited = ctrl.exit?.() ?? null;
  if (exited) {
    nowMs += 600;
    const reTicket = ctrl.beginEnter({ venue: venueSpec, position: outdoorAtDoor, active: true });
    assert.ok(reTicket);
    const inst2 = createVenueInstance(THREE, { venue: venueSpec });
    assert.ok(ctrl.completeEnter(reTicket, inst2, outdoorAtDoor));
    inst2.dispose();
  }
  instance.dispose();

  // Pure helper also works standalone for WP-D
  const dir = resolveOfficeLobbyDirectory({ buildingName: '湘茶大厦', buildingPos: xiangchaDoor, venues: VENUES });
  assert.equal(dir.isRetail, false);
  assert.equal(dir.pointLightCount, 0);
  assert.ok(dir.nearbyShops.some(s => s.venueId === 'youlan-tea'));

  // Retail tea venue keeps isRetail=true and 0 PointLight
  const teaVenue = VENUES.find(v => v.id === 'youlan-tea');
  const teaInstance = createVenueInstance(THREE, { venue: teaVenue });
  assert.equal(teaInstance.serviceBinding.isRetail, true);
  assert.equal(teaInstance.lobbyDirectory, null);
  let teaPointLights = 0;
  teaInstance.scene.traverse(obj => { if (obj.isPointLight) teaPointLights += 1; });
  assert.equal(teaPointLights, 0);
  teaInstance.dispose();

  setLocale(DEFAULT_LOCALE);
});

test('R10-C: all 6 spawns have real data/graph.json + WP-A walkable routes from spawn to pickup and pickup to handoff within interaction radius', async () => {
  const cityManifest = JSON.parse(readFileSync(new URL('../cities/changsha/manifest.json', import.meta.url), 'utf8'));
  const worldManifest = JSON.parse(readFileSync(new URL('../data/world-manifest.json', import.meta.url), 'utf8'));
  const roadGraph = buildGraph(JSON.parse(readFileSync(new URL('../data/graph.json', import.meta.url), 'utf8')));
  const { graph: walkGraph } = await buildWalkNetwork(roadGraph, [], {
    standingAt: pt => ({ y: pt.y }),
    roadHeight: pt => pt.y,
    trace: (_a, b) => ({ allowed: true, last: b }),
    joinRadius: 0,
    roadRadius: 24,
  });

  function resolveSpawnAnchor(preset) {
    if (preset.target.kind === 'world-start') {
      return { x: worldManifest.start.x, y: worldManifest.start.y, z: worldManifest.start.z };
    }
    const anchorId = preset.target.anchorId;
    for (const itin of ITINERARIES) {
      for (const stop of itin.stops ?? []) {
        if (stop.key === anchorId && stop.destination?.world) {
          return stop.destination.world;
        }
      }
    }
    for (const area of SCENIC_DATA.areas ?? []) {
      for (const stop of area.stops ?? []) {
        if ((stop.key === anchorId || stop.id === anchorId) && (stop.world ?? stop.destination?.world)) {
          return stop.world ?? stop.destination.world;
        }
      }
    }
    return null;
  }

  const expectedSpawns = ['wuyi', 'pozi', 'dufu', 'orange-isle', 'yuelu', 'houhu'];
  assert.deepEqual(
    [...cityManifest.spawnPresets.map(p => p.id)].sort(),
    [...expectedSpawns].sort(),
    'city manifest must define all 6 Changsha spawn presets',
  );

  for (const spawnId of expectedSpawns) {
    const preset = cityManifest.spawnPresets.find(p => p.id === spawnId);
    const spawnPos = resolveSpawnAnchor(preset);
    assert.ok(
      spawnPos && Number.isFinite(spawnPos.x) && Number.isFinite(spawnPos.y) && Number.isFinite(spawnPos.z),
      `${spawnId} must resolve a valid 3D spawn anchor`,
    );

    const audit = auditSpawnZeroCostCoverage(spawnId);
    assert.equal(audit?.covered, true, `${spawnId} must have a covered zero-cost starter`);
    const route = getDeliveryRoute(audit.activeRouteId);
    assert.ok(route?.walkable, `${spawnId} starter route must be walkable`);
    const handoff = route.checkpoints.at(-1);

    // 1) Spawn -> pickup via real road graph findRoute and WP-A findWalkRoute
    const toPickup = findRoute(roadGraph, spawnPos, route.pickup, {
      maxStartDistance: 60,
      maxTargetSnapDistance: 24,
    });
    assert.equal(toPickup.reachable, true, `${spawnId} -> ${route.routeId} pickup must be reachable: ${toPickup.reason}`);
    assert.ok(toPickup.points.length >= 1, `${spawnId} -> pickup must produce non-empty path`);
    const pickupGap = Math.hypot(
      toPickup.points.at(-1).x - route.pickup.x,
      toPickup.points.at(-1).z - route.pickup.z,
    );
    assert.ok(
      pickupGap <= route.pickup.radius,
      `${spawnId} -> pickup endpoint must land inside pickup radius (${pickupGap.toFixed(2)}m <= ${route.pickup.radius}m)`,
    );

    const walkToPickup = await findWalkRoute(walkGraph, spawnPos, route.pickup, {
      maxStartDistance: 60,
      targetRadius: route.pickup.radius,
      trace: () => ({ allowed: true }),
    });
    assert.equal(walkToPickup.reachable, true, `${spawnId} walkGraph -> pickup must be reachable: ${walkToPickup.reason}`);
    assert.ok(walkToPickup.points.length >= 1, `${spawnId} walkGraph -> pickup must produce non-empty path`);

    // 2) Pickup -> mid-street -> handoff (and pickup -> handoff) via real road graph & walk network
    let prev = route.pickup;
    for (const cp of route.checkpoints) {
      const seg = findRoute(roadGraph, prev, cp, { maxStartDistance: 24, maxTargetSnapDistance: 24 });
      assert.equal(seg.reachable, true, `${spawnId} (${route.routeId}) ${prev.id} -> ${cp.id} must be reachable: ${seg.reason}`);
      assert.ok(seg.points.length >= 2 && seg.distance > 0, `${spawnId} ${prev.id} -> ${cp.id} must have non-empty walkable segment`);
      const cpGap = Math.hypot(seg.points.at(-1).x - cp.x, seg.points.at(-1).z - cp.z);
      assert.ok(cpGap <= cp.radius, `${spawnId} ${cp.id} endpoint must land inside radius (${cpGap.toFixed(2)}m <= ${cp.radius}m)`);
      prev = cp;
    }

    const walkPickupToHandoff = await findWalkRoute(walkGraph, route.pickup, handoff, {
      maxStartDistance: 24,
      targetRadius: handoff.radius,
      trace: () => ({ allowed: true }),
    });
    assert.equal(
      walkPickupToHandoff.reachable,
      true,
      `${spawnId} walkGraph pickup -> handoff must be reachable: ${walkPickupToHandoff.reason}`,
    );
    assert.ok(walkPickupToHandoff.points.length >= 2 && walkPickupToHandoff.distance > 0);
    const handoffGap = Math.hypot(
      walkPickupToHandoff.points.at(-1).x - handoff.x,
      walkPickupToHandoff.points.at(-1).z - handoff.z,
    );
    assert.ok(
      handoffGap <= handoff.radius,
      `${spawnId} walkGraph handoff endpoint must land inside radius (${handoffGap.toFixed(2)}m <= ${handoff.radius}m)`,
    );
  }
});
