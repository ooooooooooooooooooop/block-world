import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DELIVERY_CARGO_TIERS,
  DELIVERY_PRICING_EVIDENCE_POLICY,
  DELIVERY_ROUTES,
  auditDeliveryPricingCoverage,
  explainDeliveryPricing,
  getDeliveryRoute,
  quoteDeliveryRoute,
  resolveDeliverySettlementReward,
} from '../src/delivery-routes.mjs';
import {
  DELIVERY_COMPLETED_BANNER_TTL_MS,
  buildDeliveryTemporaryMapPlaces,
  createDeliveryCompletionBannerState,
  createDeliveryPrimaryInteractQueue,
  createNavigationFocusController,
  createRideHud,
  resolveDeliveryPrimaryInteract,
} from '../src/game-hud.mjs';
import { bindGameInput } from '../src/game-input.mjs';
import { deriveDeliverySettlementId } from '../src/delivery-contract.mjs';
import { advanceDelivery, beginDelivery, completeDelivery, createEconomyState } from '../src/economy-core.mjs';

function createFakeElement(id = '', tagName = 'DIV') {
  const listeners = new Map();
  const attrs = new Map();
  return {
    id,
    tagName,
    hidden: false,
    disabled: false,
    textContent: '',
    innerHTML: '',
    dataset: {},
    style: {},
    parentElement: null,
    nextElementSibling: null,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    toggleAttribute(name, force) {
      if (force) attrs.set(name, '');
      else attrs.delete(name);
    },
    focus() {},
    closest() {
      return null;
    },
    querySelector() {
      return null;
    },
    replaceChildren(...nodes) {
      this.textContent = nodes.map(n => (typeof n === 'string' ? n : n?.textContent ?? '')).join('');
    },
  };
}

function createHudDoc() {
  const ids = [
    'touch-brake', 'touch-wheelie', 'delivery-board', 'delivery-toggle',
    'delivery-action', 'delivery-offers', 'delivery-cancel', 'delivery-direction',
    'delivery-details', 'delivery-status', 'delivery-feedback',
    'ride-challenge', 'ride-challenge-status', 'ride-challenge-action',
  ];
  const nodes = new Map(ids.map(id => [id, createFakeElement(id)]));
  return {
    activeElement: null,
    getElementById: id => nodes.get(id) ?? null,
    createElement: tag => createFakeElement('', tag.toUpperCase()),
  };
}

function createFakeInputEnv() {
  const winListeners = new Map();
  const docListeners = new Map();
  const canvasListeners = new Map();
  const bind = map => ({
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      map.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      const ev = {
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        ...event,
      };
      for (const fn of [...(map.get(type) ?? [])]) fn(ev);
      return ev;
    },
  });
  let nowMs = 100;
  const win = {
    ...bind(winListeners),
    performance: { now: () => nowMs },
  };
  const doc = {
    ...bind(docListeners),
    defaultView: win,
    hidden: false,
    activeElement: null,
    pointerLockElement: null,
    exitPointerLockCalls: 0,
    exitPointerLock() {
      this.exitPointerLockCalls += 1;
      this.pointerLockElement = null;
      this.dispatch('pointerlockchange');
    },
    getElementById: () => null,
  };
  const canvas = {
    ...bind(canvasListeners),
    ownerDocument: doc,
    clientHeight: 800,
    style: {},
    focus() {},
    requestPointerLock() {
      doc.pointerLockElement = canvas;
      doc.dispatch('pointerlockchange');
      return Promise.resolve();
    },
  };
  return {
    win,
    doc,
    canvas,
    setNow(v) { nowMs = v; },
  };
}

test('WP3-1: primary delivery interact prioritizes located pickup, consumes loading clicks, deduplicates rapid presses, and preserves distant social', async () => {
  const dufu = getDeliveryRoute('dufu-walk-starter');
  const wuyi = getDeliveryRoute('wuyi-walk-starter');
  assert.ok(dufu && wuyi);

  // Located pickup within 1m while loading: consumes rapid clicks, re-verifies after load, executes begin once.
  let loading = true;
  let position = { x: dufu.pickup.x + 0.5, y: dufu.pickup.y, z: dufu.pickup.z + 0.5 };
  let locatedRouteId = dufu.routeId;
  let run = null;
  let resolveLoad;
  const loadPromise = new Promise(resolve => { resolveLoad = resolve; });
  const beganRoutes = [];
  const feedbacks = [];
  let clock = 1000;

  const queue = createDeliveryPrimaryInteractQueue({
    loadModule: () => loadPromise,
    resolveState: () => ({
      delivery: {
        loading,
        run,
        locatedRouteId,
        offers: [
          {
            ...dufu,
            pickupDistance: Math.hypot(position.x - dufu.pickup.x, position.z - dufu.pickup.z),
            canPickup: !loading && Math.hypot(position.x - dufu.pickup.x, position.z - dufu.pickup.z) <= dufu.pickup.radius,
            pickupState: loading ? 'loading' : (Math.hypot(position.x - dufu.pickup.x, position.z - dufu.pickup.z) <= dufu.pickup.radius ? 'ready' : 'far'),
          },
          {
            ...wuyi,
            pickupDistance: 0.2,
            canPickup: !loading,
            pickupState: loading ? 'loading' : 'ready',
          },
        ],
      },
      position,
      locatedRouteId,
    }),
    executeBegin: async routeId => {
      beganRoutes.push(routeId);
      run = { status: 'active', runId: 'run-dufu-1', routeId };
      return { ok: true };
    },
    onFeedback: fb => feedbacks.push(fb),
    now: () => (clock += 10),
  });

  // Rapid triple press while loading: all consumed, zero NPC fallback, single queued load.
  assert.equal(queue.trigger().action, 'begin-loading');
  assert.equal(queue.trigger().action, 'begin-loading-deduped');
  assert.equal(queue.trigger().action, 'begin-loading-deduped');
  assert.equal(beganRoutes.length, 0);
  assert.equal(feedbacks.length, 1);

  // Finish loading -> auto re-verifies distance & locatedRouteId -> begins once.
  loading = false;
  resolveLoad();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(beganRoutes, [dufu.routeId]);

  // Located route is far away even if another route is ready -> returns null so social NPC interaction stays intact.
  const farRes = resolveDeliveryPrimaryInteract({
    delivery: {
      loading: false,
      run: null,
      locatedRouteId: dufu.routeId,
      offers: [
        { ...dufu, pickupDistance: 45, canPickup: false, pickupState: 'far' },
        { ...wuyi, pickupDistance: 0.4, canPickup: true, pickupState: 'ready' },
      ],
    },
    position: { x: wuyi.pickup.x, y: wuyi.pickup.y, z: wuyi.pickup.z },
    locatedRouteId: dufu.routeId,
  });
  assert.equal(farRes, null);

  // Active delivery with canComplete prioritizes handoff over everything else.
  const completeRes = resolveDeliveryPrimaryInteract({
    delivery: {
      loading: false,
      run: { status: 'active', runId: 'run-dufu-1', routeId: dufu.routeId },
      canComplete: true,
      offers: [],
    },
    position: dufu.checkpoints.at(-1),
    locatedRouteId: null,
  });
  assert.equal(completeRes?.action, 'complete');
  assert.equal(completeRes?.runId, 'run-dufu-1');
});

test('WP3-1b: post-load re-verification aborts cleanly if player walked out of range or switched route', async () => {
  const dufu = getDeliveryRoute('dufu-walk-starter');
  let loading = true;
  let position = { x: dufu.pickup.x + 0.5, y: dufu.pickup.y, z: dufu.pickup.z };
  let resolveLoad;
  const loadPromise = new Promise(resolve => { resolveLoad = resolve; });
  const began = [];
  const feedbacks = [];

  const queue = createDeliveryPrimaryInteractQueue({
    loadModule: () => loadPromise,
    resolveState: () => ({
      delivery: {
        loading,
        run: null,
        locatedRouteId: dufu.routeId,
        offers: [{
          ...dufu,
          pickupDistance: Math.hypot(position.x - dufu.pickup.x, position.z - dufu.pickup.z),
          canPickup: !loading && Math.hypot(position.x - dufu.pickup.x, position.z - dufu.pickup.z) <= dufu.pickup.radius,
          pickupState: loading ? 'loading' : 'far',
        }],
      },
      position,
      locatedRouteId: dufu.routeId,
    }),
    executeBegin: async routeId => { began.push(routeId); return { ok: true }; },
    onFeedback: fb => feedbacks.push(fb),
  });

  assert.equal(queue.trigger().action, 'begin-loading');
  // Player walks 20m away before module finishes loading.
  position = { x: dufu.pickup.x + 20, y: dufu.pickup.y, z: dufu.pickup.z };
  loading = false;
  resolveLoad();
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.equal(began.length, 0);
  assert.equal(queue.getLogs().at(-1)?.action, 'begin-aborted');
  assert.equal(feedbacks.at(-1)?.state, 'error');
});

test('WP3-2: delivery completion banner auto-expires in 4s via monotonic clock, old timer never erases new order, ledger stays intact', () => {
  assert.ok(DELIVERY_COMPLETED_BANNER_TTL_MS >= 3000 && DELIVERY_COMPLETED_BANNER_TTL_MS <= 5000);
  let nowMs = 1000;
  const banner = createDeliveryCompletionBannerState({ ttlMs: 4000, now: () => nowMs });

  const first = banner.record({ runId: 'run-1', routeId: 'dufu-walk-starter', reward: 8 });
  assert.equal(banner.read()?.reward, 8);
  nowMs = 4999;
  assert.equal(banner.read()?.eventId, first.eventId);
  nowMs = 5000;
  assert.equal(banner.read(), null);

  // Old timer must NOT clear a newer completion event.
  nowMs = 10000;
  const oldEv = banner.record({ runId: 'run-2', routeId: 'dufu-walk-starter', reward: 8 });
  nowMs = 11500;
  const newEv = banner.record({ runId: 'run-3', routeId: 'pozi-walk-starter', reward: 10 });
  nowMs = 14000;
  assert.equal(banner.expireIfMatching(oldEv.eventId, nowMs), false);
  assert.equal(banner.read()?.eventId, newEv.eventId);
  assert.equal(banner.read()?.reward, 10);

  // Switching phone app / boarding ride dismisses banner cleanly.
  assert.equal(banner.dismiss('phone-app-switch'), true);
  assert.equal(banner.read(), null);

  // HUD hides expired completed banner automatically (no reappearance on reopen).
  const doc = createHudDoc();
  const expiredAt = (globalThis.performance?.now?.() ?? Date.now()) - 10;
  const hud = createRideHud({
    doc,
    getDeliveryState: () => ({
      completed: { eventId: 'old-1', reward: 8, expiresAtMs: expiredAt },
      offers: [],
    }),
  });
  hud.update({ x: 0, y: 0, z: 0, yaw: 0 });
  assert.equal(doc.getElementById('delivery-status').textContent, '');
  hud.dispose();
});

test('WP3-3: single-target navigation focus arbitration suppresses background delivery cleanly and exposes temporary map places', () => {
  const nav = createNavigationFocusController();
  assert.equal(nav.snapshot().activeTargetCount, 0);

  // Locate delivery -> delivery owns focus.
  let snap = nav.selectDelivery({ kind: 'pickup', routeId: 'dufu-walk-starter', name: '杜甫江阁沿江步道短单' });
  assert.equal(snap.activeSource, 'delivery');
  assert.equal(snap.deliverySuppressed, false);
  assert.equal(snap.activeTargetCount, 1);

  // Switch to tea shop -> place owns focus, delivery stays silent in background.
  snap = nav.selectPlace({ id: 'tea-shop-1', name: '茶颜悦色' });
  assert.equal(snap.activeSource, 'place');
  assert.equal(snap.deliverySuppressed, true);
  assert.equal(snap.activeTargetCount, 1);
  assert.equal(snap.backgroundDelivery?.routeId, 'dufu-walk-starter');

  // Resume delivery -> delivery owns focus again, active target count remains 1.
  snap = nav.resumeDelivery();
  assert.equal(snap.activeSource, 'delivery');
  assert.equal(snap.deliverySuppressed, false);
  assert.equal(snap.activeTargetCount, 1);

  // HUD suppresses 3D marker and shows resume button when delivery is suppressed.
  const doc = createHudDoc();
  const markers = [];
  const actions = [];
  const dufu = getDeliveryRoute('dufu-walk-starter');
  const hud = createRideHud({
    doc,
    getDeliveryState: () => ({
      run: { status: 'active', runId: 'run-nav-1', routeId: dufu.routeId, nextCheckpoint: 0 },
      navigationSuppressed: true,
      offers: [],
    }),
    onDeliveryAction: (act) => { actions.push(act); },
    onDeliveryMarkerChange: payload => markers.push(payload),
  });
  const target = hud.update({ ...dufu.pickup, yaw: 0 });
  assert.equal(target, null);
  assert.match(doc.getElementById('delivery-offers').innerHTML, /data-delivery-action="resume-nav"/);
  hud.dispose();

  // Temporary map places expose pickup before start, and waypoint + handoff during active run.
  const pickupPlaces = buildDeliveryTemporaryMapPlaces({ locatedRouteId: dufu.routeId, offers: [dufu] });
  assert.equal(pickupPlaces.length, 1);
  assert.equal(pickupPlaces[0].deliveryTargetKind, 'pickup');
  assert.equal(pickupPlaces[0].streetAnchor, true);
  assert.ok(pickupPlaces[0].searchAliases.includes('取货'));

  const activePlaces = buildDeliveryTemporaryMapPlaces({
    run: { status: 'active', runId: 'run-nav-1', routeId: dufu.routeId, nextCheckpoint: 0 },
  });
  assert.equal(activePlaces.length, 2);
  assert.deepEqual(activePlaces.map(p => p.deliveryTargetKind), ['waypoint', 'handoff']);
});

test('WP3-4: desktop right-drag rotates yaw >= 0.15 rad both outside and inside pointer lock, stops on mouseup/blur, suppresses contextmenu', () => {
  const env = createFakeInputEnv();
  const controller = bindGameInput({
    canvas: env.canvas,
    getContext: () => ({ started: true, movement: true, look: true, panel: null, mode: 'explore' }),
    getModal: () => null,
    onAction: () => {},
  });

  // 1) Outside pointer lock: right-drag 150px
  env.canvas.dispatch('mousedown', { button: 2, clientX: 200, clientY: 200 });
  env.win.dispatch('mousemove', { clientX: 350, clientY: 200, buttons: 2 });
  const ctxEvOutside = env.canvas.dispatch('contextmenu');
  assert.equal(ctxEvOutside.defaultPrevented, true);
  env.setNow(116);
  const frameOutside = controller.consumeFrame(100, 116);
  assert.ok(Math.abs(frameOutside[0].input.yawDelta) >= 0.15, `expected >= 0.15, got ${frameOutside[0].input.yawDelta}`);

  // Mouseup stops drag
  env.win.dispatch('mouseup', { button: 2, buttons: 0 });
  env.win.dispatch('mousemove', { clientX: 500, clientY: 200, buttons: 0 });
  env.setNow(132);
  const afterUp = controller.consumeFrame(116, 132);
  assert.equal(afterUp[0].input.yawDelta, 0);

  // 2) Inside pointer lock: right-mousedown exits pointer lock without killing drag, then 150px drag rotates yaw >= 0.15 rad
  env.doc.pointerLockElement = env.canvas;
  env.canvas.dispatch('mousedown', { button: 2, clientX: 300, clientY: 200 });
  assert.equal(env.doc.exitPointerLockCalls, 1);
  assert.equal(env.doc.pointerLockElement, null);
  env.win.dispatch('mousemove', { clientX: 375, clientY: 200, movementX: 75, movementY: 0, buttons: 2 });
  env.win.dispatch('mousemove', { clientX: 450, clientY: 200, movementX: 75, movementY: 0, buttons: 2 });
  env.setNow(148);
  const frameInside = controller.consumeFrame(132, 148);
  assert.ok(Math.abs(frameInside[0].input.yawDelta) >= 0.15, `expected >= 0.15 after lock exit, got ${frameInside[0].input.yawDelta}`);

  // 3) Blur clears drag immediately
  env.win.dispatch('blur');
  env.win.dispatch('mousemove', { clientX: 650, clientY: 200, buttons: 2 });
  env.setNow(164);
  const afterBlur = controller.consumeFrame(148, 164);
  assert.equal(afterBlur[0].input.yawDelta, 0);

  controller.dispose();
});

test('WP3-5: delivery pricing evidence coverage is 100%, same-source across all cargo tiers, honest on pending review, and preserves lockedReward', () => {
  const audit = auditDeliveryPricingCoverage({ hour: 23, weather: 'rain' });
  assert.equal(audit.routeCount, DELIVERY_ROUTES.length);
  assert.equal(audit.tierCount, Object.keys(DELIVERY_CARGO_TIERS).length);
  assert.equal(audit.coverageRatio, 1);
  assert.equal(audit.sameSourceRatio, 1);
  assert.equal(DELIVERY_PRICING_EVIDENCE_POLICY.excludesConsumerFreightRate, true);

  // Walkable starter claims 1:1; legacy vehicle express route does NOT claim 1:1 without external audit.
  const dufuExplain = explainDeliveryPricing('dufu-walk-starter');
  assert.equal(dufuExplain.claimsOneToOne, true);
  assert.equal(dufuExplain.excludesConsumerFreightRate, true);

  const yichangExplain = explainDeliveryPricing('yichang-street');
  assert.equal(yichangExplain.pricingStatus, 'pending-tariff-review');
  assert.equal(yichangExplain.claimsOneToOne, false);
  assert.equal(yichangExplain.excludesConsumerFreightRate, true);

  // Display, accept (beginDelivery), and settlement (completeDelivery) share exact same quote across tiers.
  const route = getDeliveryRoute('fuqing-street');
  const pricingContext = { hour: 23, weather: 'rain' };
  const tierVehicles = { single: 'bike', batch: 'cargo-trike', bulk: 'food-van' };
  for (const cargoTier of ['single', 'batch', 'bulk']) {
    const quoted = quoteDeliveryRoute(route, { cargoTier, pricingContext });
    const explained = explainDeliveryPricing(route, { cargoTier, pricingContext });
    assert.equal(quoted.reward, explained.reward);
    const vehicleKind = tierVehicles[cargoTier];
    const ledger = {
      getRoute: () => route,
      verifyCheckpoint: () => true,
      canComplete: () => true,
      getVehicleKind: () => vehicleKind,
      getPricingContext: () => pricingContext,
    };
    const baseState = cargoTier === 'single'
      ? createEconomyState()
      : { ...createEconomyState(), inventory: { [vehicleKind]: 1 } };
    const started = beginDelivery(baseState, {
      operationId: `begin-${cargoTier}`,
      routeId: route.routeId,
      cargoTier,
    }, ledger);
    assert.equal(started.ok, true, `${cargoTier} failed: ${started.code}`);
    assert.equal(started.snapshot.delivery.lockedReward, quoted.reward);
    let snap = started.snapshot;
    const perCheckpointMs = Math.ceil(route.minRideMs / route.checkpoints.length) + 1000;
    const perCheckpointDist = Math.ceil(route.minRideDistance / route.checkpoints.length) + 20;
    for (const cp of route.checkpoints) {
      const adv = advanceDelivery(snap, {
        runId: snap.delivery.runId,
        checkpointId: cp.id,
        evidence: { activeRideMs: perCheckpointMs, riddenDistance: perCheckpointDist },
      }, ledger);
      assert.equal(adv.ok, true, `advance ${cargoTier}/${cp.id} failed: ${adv.code}`);
      snap = adv.snapshot;
    }
    const finished = completeDelivery(snap, {
      settlementId: deriveDeliverySettlementId(snap.delivery.runId),
      runId: snap.delivery.runId,
    }, ledger);
    assert.equal(finished.ok, true, `complete ${cargoTier} failed: ${finished.code}`);
    assert.equal(finished.snapshot.balance, quoted.reward);
  }
  // Bike cannot carry bulk cargo (boundary failure case).
  const rejectedBulk = beginDelivery(createEconomyState(), {
    operationId: 'begin-bulk-on-bike',
    routeId: route.routeId,
    cargoTier: 'bulk',
  }, { getRoute: () => route, getVehicleKind: () => 'bike', getPricingContext: () => pricingContext });
  assert.equal(rejectedBulk.ok, false);

  // Legacy active order preserves its contracted lockedReward even if route reward were later changed.
  const modifiedRoute = { ...route, reward: 12 };
  const legacySettlement = resolveDeliverySettlementReward(modifiedRoute, {
    runId: 'legacy-1',
    cargoTier: 'single',
    lockedReward: 61,
  });
  assert.equal(legacySettlement.reward, 61);
  assert.equal(legacySettlement.source, 'locked-contract');
});

test('WP3-6: world-time click displays current period detail while preserving 5-click easter egg', () => {
  const appSource = fs.readFileSync(path.resolve('src/app.mjs'), 'utf8');
  assert.match(appSource, /function formatTimeDetailSummary\(/);
  assert.match(appSource, /clockButton\.dataset\.timeDetail\s*=\s*detailText/);
  assert.match(appSource, /if\s*\(clicks\.length\s*<\s*5\)\s*\{\s*toast\(detailText\);\s*return;\s*\}/);
  assert.match(appSource, /block-changsha:time-easter-egg/);
});
