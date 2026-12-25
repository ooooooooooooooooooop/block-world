import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  computeMinimapNextTurn,
  createRideHud,
  deliveryHudTarget,
  deliveryPickupTarget,
  filterMinimapPois,
  layoutMapPlaces,
  layoutNextStop,
  layoutUndergroundExitLabels,
  pickMapMarker,
  resolveDeliveryStageState,
  updateNextStopLabel,
} from '../src/game-hud.mjs';
import {
  buildSharedRideSheet,
  buildTaxiSheet,
  resolveTaxiSheetStatus,
} from '../src/mobility-sheet-ui.mjs';
import {
  classifyStableRelativeDirection,
  describeNearestInteractableHint,
  NEAR_DIRECTION_DEADZONE_M,
} from '../src/nearby-interaction.mjs';
import { DELIVERY_ROUTES, getDeliveryRoute } from '../src/delivery-routes.mjs';
import { ECONOMY_CODES } from '../src/economy-core.mjs';
import { DEFAULT_LOCALE, setLocale } from '../src/i18n.mjs';

function createHudDoc() {
  const nodes = new Map();
  const makeNode = id => {
    const attrs = new Map();
    const listeners = new Map();
    const node = {
      id,
      hidden: true,
      disabled: false,
      innerHTML: '',
      textContent: '',
      dataset: {},
      parentElement: null,
      nextElementSibling: null,
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      toggleAttribute(name, force) {
        const next = force ?? !attrs.has(name);
        if (next) attrs.set(name, '');
        else attrs.delete(name);
        return next;
      },
      addEventListener(type, fn, { signal } = {}) {
        listeners.set(type, fn);
        signal?.addEventListener?.('abort', () => listeners.delete(type));
      },
      click(target = null) {
        listeners.get('click')?.({ target });
      },
      contains() { return false; },
      closest() { return null; },
      focus() {},
    };
    return node;
  };
  return {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, makeNode(id));
      return nodes.get(id);
    },
  };
}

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
      setAttribute(name, value) { this.attributes.set(name, String(value)); },
      getAttribute(name) { return this.attributes.get(name) ?? null; },
      append(...items) { this.children.push(...items); },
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
    const tokens = () => new Set(String(node.className || '').split(/\s+/).filter(Boolean));
    const save = set => { node.className = [...set].join(' '); };
    node.classList = {
      add(...cls) { const s = tokens(); for (const c of cls) if (c) s.add(c); save(s); },
      remove(...cls) { const s = tokens(); for (const c of cls) s.delete(c); save(s); },
      contains(c) { return tokens().has(c); },
      toggle(c, force) {
        const s = tokens();
        const next = force === undefined ? !s.has(c) : Boolean(force);
        if (next) s.add(c); else s.delete(c);
        save(s);
        return next;
      },
    };
    return node;
  }
  return {
    createElement: tag => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
  };
}

test('WP-F: delivery HUD consumes WP-A stage fields, prioritizes primary handoff button, prevents duplicate submits, and handles retry & hidden direction', async () => {
  const doc = createHudDoc();
  const route = getDeliveryRoute('pozi-walk-starter');
  const drop = route.checkpoints.at(-1);
  const run = { status: 'active', routeId: route.routeId, runId: 'run-r9-1', nextCheckpoint: route.checkpoints.length - 1 };
  const actions = [];
  let resolveComplete;
  let delivery = {
    run,
    deliveryStage: 'threshold-short',
    reason: 'min_distance_short',
    remaining: { distanceMeters: 18.4, timeMs: 0, checkpoints: 1 },
    parkProgress: 0,
    canComplete: false,
    advancePending: false,
  };

  const hud = createRideHud({
    doc,
    getDeliveryState: () => delivery,
    onDeliveryAction(action, value) {
      actions.push([action, value]);
      if (action === 'complete') {
        return new Promise(resolve => { resolveComplete = resolve; });
      }
      return Promise.resolve({ ok: true });
    },
  });
  const get = id => doc.getElementById(id);

  // 1) threshold-short: auto-reveals details, shows primary button explaining missing distance, prioritized over cancel
  hud.update({ x: drop.x, y: drop.y, z: drop.z, yaw: 0 });
  assert.equal(get('delivery-details').hidden, false);
  assert.equal(get('delivery-action').hidden, false);
  assert.equal(get('delivery-action').disabled, true);
  assert.equal(get('delivery-action').getAttribute('data-delivery-priority'), 'primary');
  assert.equal(get('delivery-cancel').getAttribute('data-delivery-priority'), 'secondary');
  assert.match(get('delivery-action').textContent, /19m/);
  assert.match(get('delivery-feedback').textContent, /有效路程/);

  // 2) parking: shows park progress percentage and reason
  delivery = {
    run: { ...run, nextCheckpoint: route.checkpoints.length },
    deliveryStage: 'parking',
    reason: 'park_stabilizing',
    remaining: { distanceMeters: 0, timeMs: 0, checkpoints: 0 },
    parkProgress: 0.6,
    canComplete: false,
    advancePending: false,
    flavor: { shopName: '老巷子粉馆', itemName: '长沙肉丝粉', dropoffHint: '放门卫室' },
  };
  hud.update({ x: drop.x, y: drop.y, z: drop.z, yaw: 0 });
  assert.equal(get('delivery-action').hidden, false);
  assert.equal(get('delivery-action').disabled, true);
  assert.match(get('delivery-action').textContent, /60%/);
  assert.match(get('delivery-feedback').textContent, /放门卫室/);

  // 3) Hide direction setting still allows completing delivery when ready
  get('delivery-direction').click();
  delivery = {
    ...delivery,
    deliveryStage: 'ready',
    reason: null,
    parkProgress: 1,
    canComplete: true,
  };
  hud.update({ x: drop.x, y: drop.y, z: drop.z, yaw: 0 });
  assert.equal(get('delivery-action').hidden, false);
  assert.equal(get('delivery-action').disabled, false);
  assert.equal(get('delivery-action').textContent, '交货');
  assert.match(get('delivery-feedback').textContent, /老巷子粉馆.*长沙肉丝粉.*可立即交货结算/);

  // 4) Click submit -> locks button against duplicate clicks
  get('delivery-action').click();
  assert.equal(actions.length, 1);
  assert.deepEqual(actions[0], ['complete', 'run-r9-1']);
  assert.equal(get('delivery-action').disabled, true);
  assert.equal(get('delivery-action').getAttribute('aria-busy'), 'true');
  assert.match(get('delivery-action').textContent, /提交结算中/);
  get('delivery-action').click();
  assert.equal(actions.length, 1, 'duplicate click during submit must be ignored');

  // 5) Settlement failure -> shows error and enables retry button
  resolveComplete({ ok: false, code: ECONOMY_CODES.INVALID_DELIVERY_ENDPOINT });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(get('delivery-action').disabled, false);
  assert.equal(get('delivery-action').textContent, '重试交货');
  assert.equal(get('delivery-feedback').getAttribute('data-delivery-feedback-state'), 'error');

  // 6) Retry succeeds -> completed settlement shows payout
  get('delivery-action').click();
  assert.equal(actions.length, 2);
  delivery = {
    run: { ...run, status: 'completed' },
    deliveryStage: 'completed',
    completed: { reward: route.reward },
    offers: [],
  };
  resolveComplete({ ok: true });
  await Promise.resolve();
  await Promise.resolve();
  assert.match(get('delivery-status').textContent, /配送完成，获得 10/);
  assert.equal(get('delivery-action').hidden, true);
  hud.dispose();
});

test('WP-F: resolveDeliveryStageState stays compatible with legacy snapshots lacking deliveryStage', () => {
  const route = getDeliveryRoute('fuqing-street');
  const legacyEnroute = resolveDeliveryStageState({
    run: { status: 'active', routeId: route.routeId, runId: 'legacy-1', nextCheckpoint: 0 },
  }, route);
  assert.equal(legacyEnroute.stage, 'enroute');
  assert.equal(legacyEnroute.showPrimaryButton, false);

  const legacyRetry = resolveDeliveryStageState({
    run: { status: 'active', routeId: route.routeId, runId: 'legacy-1', nextCheckpoint: 0 },
    advancePending: true,
  }, route);
  assert.equal(legacyRetry.stage, 'awaiting-ack');
  assert.equal(legacyRetry.actionKind, 'retry');
  assert.equal(legacyRetry.primaryDisabled, false);

  const legacyReady = resolveDeliveryStageState({
    run: { status: 'active', routeId: route.routeId, runId: 'legacy-1', nextCheckpoint: route.checkpoints.length },
    canComplete: true,
  }, route);
  assert.equal(legacyReady.stage, 'ready');
  assert.equal(legacyReady.actionKind, 'complete');
  assert.equal(legacyReady.primaryDisabled, false);
});

test('WP-F: active delivery keeps 3D target marker alive (including with direction hidden) and offers show pricingMeta', () => {
  const doc = createHudDoc();
  const walkRoute = getDeliveryRoute('pozi-walk-starter');
  const vehicleRoute = getDeliveryRoute('yichang-street');
  const deliveryMarkers = [];
  let delivery = {
    offers: [
      { ...walkRoute, pickupDistance: 20, canPickup: true, pickupState: 'ready' },
      { ...vehicleRoute, pickupDistance: 200, canPickup: false, pickupState: 'far' },
    ],
  };

  const hud = createRideHud({
    doc,
    getDeliveryState: () => delivery,
    onDeliveryMarkerChange: payload => deliveryMarkers.push(payload),
  });
  const get = id => doc.getElementById(id);

  // Offer cards include WP-A pricingMeta badges without internal jargon
  hud.update({ ...walkRoute.pickup, yaw: 0 });
  const offersHtml = get('delivery-offers').innerHTML;
  assert.match(offersHtml, /data-pricing-status="verified-1to1"/);
  assert.match(offersHtml, /1:1 跑腿价/);
  assert.match(offersHtml, /data-pricing-status="pending-tariff-review"/);
  assert.match(offersHtml, /需载具 · 跨街专送/);
  assert.doesNotMatch(offersHtml, /挂牌待核/);

  // Active delivery emits waypoint then dropoff 3D markers even when direction is hidden
  delivery = {
    run: { status: 'active', routeId: walkRoute.routeId, runId: 'run-m1', nextCheckpoint: 0 },
    deliveryStage: 'enroute',
    flavor: { shopName: '坡子街茶饮铺', itemName: '幽兰拿铁', dropoffHint: '放门卫室' },
  };
  hud.update({ ...walkRoute.pickup, yaw: 0 });
  assert.equal(deliveryMarkers.at(-1)?.kind, 'waypoint');
  assert.equal(deliveryMarkers.at(-1)?.shopName, '坡子街茶饮铺');

  // Hide direction: 3D dropoff marker remains present!
  get('delivery-direction').click();
  delivery = {
    ...delivery,
    run: { status: 'active', routeId: walkRoute.routeId, runId: 'run-m1', nextCheckpoint: walkRoute.checkpoints.length - 1 },
    deliveryStage: 'parking',
    parkProgress: 0.5,
  };
  hud.update({ ...walkRoute.checkpoints.at(-1), yaw: 0 });
  assert.equal(deliveryMarkers.at(-1)?.kind, 'dropoff');
  assert.equal(deliveryMarkers.at(-1)?.deliveryStage, 'parking');
  assert.equal(deliveryMarkers.at(-1)?.parkProgress, 0.5);

  // Completing clears 3D marker cleanly
  delivery = { run: { status: 'completed', routeId: walkRoute.routeId, runId: 'run-m1' }, completed: { reward: 10 } };
  hud.update({ ...walkRoute.checkpoints.at(-1), yaw: 0 });
  assert.equal(deliveryMarkers.at(-1), null);
  hud.dispose();
});

test('WP-F: near-range (< 2.5m) stops direction jitter in delivery targets and nearby-interaction hints', () => {
  assert.equal(NEAR_DIRECTION_DEADZONE_M, 2.5);
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    assert.equal(classifyStableRelativeDirection(0.8, -0.8, yaw), '');
  }
  assert.equal(classifyStableRelativeDirection(0, -5, 0), '正前方');

  const route = getDeliveryRoute('wuyi-walk-starter');
  const drop = route.checkpoints.at(-1);
  const run = { status: 'active', routeId: route.routeId, runId: 'r-near', nextCheckpoint: route.checkpoints.length - 1 };

  const nearA = deliveryHudTarget({ x: drop.x + 1.0, y: drop.y, z: drop.z + 0.5, yaw: 0 }, run, route);
  const nearB = deliveryHudTarget({ x: drop.x - 1.0, y: drop.y, z: drop.z - 0.5, yaw: 2.3 }, run, route);
  assert.equal(nearA.nearTarget, true);
  assert.equal(nearA.relativeDirection, '');
  assert.equal(nearA.primaryLine, nearB.primaryLine);
  assert.match(nearA.primaryLine, /^已到交货点 · \d+m$/);

  const nearPickup = deliveryPickupTarget({ x: route.pickup.x + 1.2, y: route.pickup.y, z: route.pickup.z, yaw: 1.5 }, route);
  assert.equal(nearPickup.nearTarget, true);
  assert.equal(nearPickup.relativeDirection, '');
  assert.match(nearPickup.primaryLine, /^已到取货点 · \d+m$/);

  const deliveryHint = describeNearestInteractableHint({
    player: { x: drop.x + 0.8, y: drop.y, z: drop.z, yaw: 0 },
    delivery: { point: drop, deliveryStage: 'ready', isDropoff: true, shopName: '幽兰茶局', dropoffHint: '前台外卖架' },
    touch: false,
  });
  assert.match(deliveryHint, /幽兰茶局.*前台外卖架.*停稳.*交货/);

  // Counter hint surfaces real shop name without forcing consumption
  const counterHint = describeNearestInteractableHint({
    player: { x: 0, y: 0, z: 0, yaw: 0 },
    streetSpots: [{ x: 8, y: 0, z: -8, kind: 'tea', name: '幽兰茶局', mounted: true }],
    touch: false,
  });
  assert.match(counterHint, /幽兰茶局.*柜台.*查看商品并点单/);
});

test('WP-F: minimap declutters POIs, computes next turn, and preserves map layout exports', () => {
  assert.equal(typeof layoutMapPlaces, 'function');
  assert.equal(typeof pickMapMarker, 'function');
  assert.equal(typeof layoutUndergroundExitLabels, 'function');
  assert.equal(typeof layoutNextStop, 'function');
  assert.equal(typeof updateNextStopLabel, 'function');

  const pois = Array.from({ length: 14 }, (_, i) => ({
    id: `poi-${i}`,
    world: { x: i * 4, z: 0 },
  }));
  const kept = filterMinimapPois(pois, {
    project: (x, z) => [20 + x, 90 + z],
    size: 196,
    trackedId: 'poi-13',
    maxCount: 6,
    minSpacingPx: 28,
  });
  assert.ok(kept.length <= 6);
  assert.equal(kept[0].poi.id, 'poi-13', 'tracked POI must be preserved first');

  const routePoints = [
    { x: 0, z: 0 },
    { x: 0, z: -40 },
    { x: 50, z: -40 },
  ];
  const turn = computeMinimapNextTurn(routePoints, { x: 0, z: -10 });
  assert.ok(turn);
  assert.equal(turn.x, 0);
  assert.equal(turn.z, -40);
  assert.equal(turn.turn, 'right');
  assert.equal(turn.distanceMeters, 30);

  const straight = computeMinimapNextTurn([{ x: 0, z: 0 }, { x: 0, z: -30 }, { x: 0, z: -60 }], { x: 0, z: -5 });
  assert.equal(straight, null);
});

test('WP-F: taxi sheet never promises 可呼叫 on unknown quote or insufficient balance (0, short 1 yuan, exact, in-trip)', () => {
  const doc = createSheetDoc();

  // 1) Unknown quote -> quote-pending, never 可呼叫, disabled
  let calls = 0;
  const noQuote = buildTaxiSheet(doc, {
    quote: null,
    state: { status: 'idle', tierLabel: '巡游出租车' },
    balance: 100,
    t: s => s,
    onRequest: () => { calls += 1; },
  });
  const noQuotePill = noQuote.queryAll(n => n.className.includes('v7-mobility-pill'))[0];
  const noQuoteBtn = noQuote.queryAll(n => n.dataset?.mobilityAction === 'request')[0];
  assert.equal(noQuotePill.dataset.status, 'quote-pending');
  assert.doesNotMatch(noQuotePill.textContent, /可呼叫/);
  assert.equal(noQuoteBtn.disabled, true);
  noQuoteBtn.onclick?.();
  assert.equal(calls, 0);

  // 2) Zero balance (startFare 8) -> 余额不足（差 ¥8）, disabled
  const zeroSheet = buildTaxiSheet(doc, {
    quote: { startFare: 8, baseKm: 2, perKm: 2 },
    state: { status: 'idle', tierLabel: '巡游出租车' },
    balance: 0,
    t: s => s,
    onRequest: () => { calls += 1; },
  });
  const zeroPill = zeroSheet.queryAll(n => n.className.includes('v7-mobility-pill'))[0];
  const zeroBtn = zeroSheet.queryAll(n => n.dataset?.mobilityAction === 'request')[0];
  const zeroAllText = zeroSheet.queryAll(() => true).map(n => n.textContent).join(' ');
  assert.equal(zeroPill.dataset.status, 'insufficient-balance');
  assert.equal(zeroPill.textContent, '余额不足');
  assert.equal(zeroBtn.textContent, '余额不足');
  assert.equal((zeroAllText.match(/还差 8 长沙币/g) ?? []).length, 1, 'taxi deficit should be shown exactly once');
  assert.equal(zeroBtn.disabled, true);
  zeroBtn.onclick?.();
  assert.equal(calls, 0);

  // 3) Short by 1 yuan (balance 7, startFare 8) -> deficit shown once, disabled
  const short1Sheet = buildTaxiSheet(doc, {
    quote: { startFare: 8 },
    state: { status: 'idle', tierLabel: '经济快车' },
    balance: 7,
    t: s => s,
    onRequest: () => { calls += 1; },
  });
  const short1Pill = short1Sheet.queryAll(n => n.className.includes('v7-mobility-pill'))[0];
  const short1Btn = short1Sheet.queryAll(n => n.dataset?.mobilityAction === 'request')[0];
  const short1AllText = short1Sheet.queryAll(() => true).map(n => n.textContent).join(' ');
  assert.equal(short1Pill.textContent, '余额不足');
  assert.equal(short1Btn.textContent, '余额不足');
  assert.equal((short1AllText.match(/还差 1 长沙币/g) ?? []).length, 1, 'taxi deficit should be shown exactly once');
  assert.equal(short1Btn.disabled, true);
  short1Btn.onclick?.();
  assert.equal(calls, 0);

  // 4) Exact balance (balance 8, startFare 8) -> 可呼叫, enabled
  const exactSheet = buildTaxiSheet(doc, {
    quote: { startFare: 8 },
    state: { status: 'idle', tierLabel: '经济快车' },
    balance: 8,
    t: s => s,
    onRequest: () => { calls += 1; },
  });
  const exactPill = exactSheet.queryAll(n => n.className.includes('v7-mobility-pill'))[0];
  const exactBtn = exactSheet.queryAll(n => n.dataset?.mobilityAction === 'request')[0];
  assert.equal(exactPill.dataset.status, 'ready');
  assert.equal(exactPill.textContent, '可呼叫');
  assert.equal(exactBtn.disabled, false);
  exactBtn.onclick?.();
  assert.equal(calls, 1);

  // 5) In-trip -> 行程中 even when balance is 0
  const ridingSheet = buildTaxiSheet(doc, {
    quote: { startFare: 8, fareYuan: 12 },
    state: { status: 'riding', line: '计价器 · 2.50 km · 12 长沙币' },
    balance: 0,
    t: s => s,
  });
  const ridingPill = ridingSheet.queryAll(n => n.className.includes('v7-mobility-pill'))[0];
  const ridingBtn = ridingSheet.queryAll(n => n.dataset?.mobilityAction === 'request')[0];
  assert.equal(ridingPill.dataset.status, 'active');
  assert.equal(ridingPill.textContent, '行程中');
  assert.equal(ridingBtn.disabled, true);

  // 6) Service unavailable -> 暂不可呼叫
  const unavail = resolveTaxiSheetStatus({ quote: { startFare: 8 }, state: { status: 'idle', error: 'TAXI_HAIL_ROAD_REQUIRED' }, balance: 50 });
  assert.equal(unavail.mode, 'unavailable');
  assert.equal(unavail.canRequest, false);
});

test('WP-F: shared vehicle sheet offers track-nearest dock navigation beyond 3m without relaxing 3m scan rule', () => {
  const doc = createSheetDoc();
  const tracked = [];

  // Out-of-range (>3m) with balance=0: provides track-nearest navigation, never exposes ride/scan button
  const farSheet = buildSharedRideSheet(doc, {
    candidate: {
      nearestVehicle: {
        label: '五一广场东口停放点',
        direction: '东',
        distance: 48,
        vehicleKind: 'scooter',
        shared: true,
        source: 'catalog',
        x: -2810,
        z: 95,
      },
    },
    balance: 0,
    onRefresh: () => {},
    onTrackNearest: dock => tracked.push(dock),
    t: s => s,
  });
  assert.equal(farSheet.dataset.mode, 'out-of-range');
  assert.equal(farSheet.queryAll(n => n.dataset?.mobilityAction === 'ride').length, 0, 'must not expose ride button beyond 3m');
  const trackBtn = farSheet.queryAll(n => n.dataset?.mobilityAction === 'track-nearest')[0];
  assert.ok(trackBtn, 'track-nearest button must render when onTrackNearest is supplied');
  assert.equal(trackBtn.disabled, false);
  assert.match(trackBtn.textContent, /追踪最近停放点/);
  trackBtn.onclick();
  assert.equal(tracked.length, 1);
  assert.equal(tracked[0].label, '五一广场东口停放点');
  assert.equal(tracked[0].requiresArrivalCheck, true);
  assert.ok(farSheet.queryAll(n => n.className.includes('v7-mobility-hint')).some(h => /3 米外仅提供导航/.test(h.textContent)));

  // Arrival within 3m re-verifies balance (still 0 -> blocked)
  const arrivedLowBalance = buildSharedRideSheet(doc, {
    candidate: { vehicleKind: 'scooter', label: '共享电驴', distance: 2.1, shared: true },
    balance: 0,
    onRide: () => {},
    onTrackNearest: () => {},
    t: s => s,
  });
  assert.equal(arrivedLowBalance.dataset.mode, 'insufficient-balance');
  assert.equal(arrivedLowBalance.queryAll(n => n.dataset?.mobilityAction === 'ride')[0].disabled, true);
  assert.equal(arrivedLowBalance.queryAll(n => n.dataset?.mobilityAction === 'track-nearest').length, 0);

  // English locale has zero Han characters in delivery stage & taxi sheet
  try {
    setLocale('en');
    const enStage = resolveDeliveryStageState({
      run: { status: 'active', routeId: DELIVERY_ROUTES[0].routeId, runId: 'en-1', nextCheckpoint: 2 },
      deliveryStage: 'parking',
      reason: 'park_stabilizing',
      parkProgress: 0.5,
    }, DELIVERY_ROUTES[0]);
    assert.doesNotMatch(`${enStage.primaryLabel} ${enStage.stageHint}`, /\p{Script=Han}/u);
    const enTaxi = buildTaxiSheet(doc, {
      quote: { startFare: 8 },
      state: { status: 'idle', tierLabel: 'Taxi' },
      balance: 0,
    });
    const enText = enTaxi.queryAll(() => true).map(n => n.textContent).join(' ');
    assert.doesNotMatch(enText, /\p{Script=Han}/u);
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test('WP-F: zero PointLight, zero requestAnimationFrame, zero innerHTML in mobility-sheet-ui', () => {
  for (const rel of ['../src/game-hud.mjs', '../src/mobility-sheet-ui.mjs', '../src/nearby-interaction.mjs']) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /new\s+(?:THREE\.)?PointLight\s*\(/, `${rel} must not add PointLight`);
    assert.doesNotMatch(src, /requestAnimationFrame\s*\(/, `${rel} must not add requestAnimationFrame`);
  }
  const mobSrc = readFileSync(new URL('../src/mobility-sheet-ui.mjs', import.meta.url), 'utf8');
  assert.equal(mobSrc.includes('innerHTML'), false);
});
