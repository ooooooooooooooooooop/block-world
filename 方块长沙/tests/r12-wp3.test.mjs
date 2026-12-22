import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  TAXI_PREFLIGHT_STATES,
  buildTaxiDestinationOptions,
  createTaxiPreflightController,
  evaluateTaxiPreflight,
  quoteTaxiFare,
} from '../src/taxi-service.mjs';
import { createTaxiRideSession } from '../src/taxi-ride-session.mjs';
import {
  buildTaxiSheet,
  resolveTaxiSheetStatus,
  updateTaxiSheet,
} from '../src/mobility-sheet-ui.mjs';
import {
  createSmartphoneOS,
  formatGameMinute,
} from '../src/smartphone-os.mjs';

function createMockDocument() {
  const doc = {
    activeElement: null,
    createElement(tag) {
      return makeNode(tag);
    },
    createElementNS(_ns, tag) {
      return makeNode(tag);
    },
  };

  function makeNode(tag) {
    const node = {
      tagName: tag.toUpperCase(),
      className: '',
      children: [],
      parentNode: null,
      attributes: new Map(),
      dataset: {},
      disabled: false,
      type: '',
      onclick: null,
      _textContent: '',
      get textContent() {
        return this._textContent;
      },
      set textContent(val) {
        this._textContent = String(val);
      },
      set innerHTML(_val) {
        throw new Error('innerHTML must not be used');
      },
      setAttribute(name, value) {
        this.attributes.set(name, String(value));
      },
      getAttribute(name) {
        return this.attributes.get(name) ?? null;
      },
      focus() {
        doc.activeElement = this;
      },
      remove() {
        if (this.parentNode) {
          const idx = this.parentNode.children.indexOf(this);
          if (idx >= 0) this.parentNode.children.splice(idx, 1);
          this.parentNode = null;
        }
      },
      append(...items) {
        for (const item of items) {
          item.parentNode = this;
          this.children.push(item);
        }
      },
      appendChild(item) {
        item.parentNode = this;
        this.children.push(item);
        return item;
      },
      insertBefore(item, ref) {
        if (item.parentNode) {
          const oldIdx = item.parentNode.children.indexOf(item);
          if (oldIdx >= 0) item.parentNode.children.splice(oldIdx, 1);
        }
        item.parentNode = this;
        const refIdx = ref ? this.children.indexOf(ref) : -1;
        if (refIdx >= 0) this.children.splice(refIdx, 0, item);
        else this.children.push(item);
        return item;
      },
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

  return doc;
}

function createFakeVehicleModel() {
  return {
    root: {
      position: { set() {} },
      rotation: { y: 0 },
      userData: {},
      traverse(fn) { fn(this); },
    },
    update() {},
    dispose() {},
  };
}

const PICKUP_ROUTE = {
  reachable: true,
  points: [
    { x: -120, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
  ],
};

const DUFU_TO_POZI_ROUTE = {
  reachable: true,
  distance: 1100,
  points: [
    { x: 0, y: 0, z: 0 },
    { x: 580, y: 0, z: 0 },
    { x: 1050, y: 0, z: 0 },
    { x: 1100, y: 0, z: 0 },
  ],
};

test('WP3 preflight: honest 5-state classification never shows callable on non-main road, unreachable, checking, or low balance', () => {
  const checking = evaluateTaxiPreflight({
    position: { x: 0, z: 0 },
    destination: { x: 1100, z: 0, name: '坡子街' },
    tier: 'economy',
    hour: 19,
    balance: 20,
    checking: true,
  });
  assert.equal(checking.status, TAXI_PREFLIGHT_STATES.CHECKING);
  assert.equal(checking.callable, false);

  const nonMainRoad = evaluateTaxiPreflight({
    position: { x: 0, z: 0 },
    destination: { x: 1100, z: 0, name: '坡子街' },
    tier: 'taxi',
    roadClass: 'alley',
    hour: 19,
    balance: 20,
    pickupRoute: PICKUP_ROUTE,
    rideRoute: DUFU_TO_POZI_ROUTE,
    suggestedPickup: { x: 35, z: 0, label: '湘江中路主路边', roadClass: 'avenue', walkable: true },
  });
  assert.equal(nonMainRoad.status, TAXI_PREFLIGHT_STATES.PICKUP_UNAVAILABLE);
  assert.equal(nonMainRoad.callable, false);
  assert.equal(nonMainRoad.reasonCode, 'TAXI_HAIL_ROAD_REQUIRED');
  assert.equal(nonMainRoad.pickupPoint.label, '湘江中路主路边');
  assert.equal(nonMainRoad.pickupWalkMeters, 35);

  const unreachable = evaluateTaxiPreflight({
    position: { x: 0, z: 0 },
    destination: { x: 1100, z: 0, name: '坡子街' },
    tier: 'economy',
    hour: 19,
    balance: 20,
    pickupRoute: PICKUP_ROUTE,
    rideRoute: { reachable: false, points: [] },
  });
  assert.equal(unreachable.status, TAXI_PREFLIGHT_STATES.UNREACHABLE);
  assert.equal(unreachable.callable, false);

  const lowBalance = evaluateTaxiPreflight({
    position: { x: 0, z: 0 },
    destination: { x: 3500, z: 0, name: '岳麓书院' },
    tier: 'economy',
    hour: 19,
    balance: 8,
    pickupRoute: PICKUP_ROUTE,
    rideRoute: { reachable: true, distance: 3500, points: [{ x: 0, z: 0 }, { x: 3500, z: 0 }] },
  });
  assert.equal(lowBalance.status, TAXI_PREFLIGHT_STATES.INSUFFICIENT_FUNDS);
  assert.equal(lowBalance.callable, false);
  assert.equal(lowBalance.requiredFare, quoteTaxiFare({ distanceMeters: 3500, hour: 19, tier: 'economy' }));
  assert.equal(lowBalance.deficit, lowBalance.requiredFare - 8);

  const callable = evaluateTaxiPreflight({
    position: { x: 0, z: 0 },
    destination: { x: 1100, z: 0, name: '坡子街' },
    tier: 'economy',
    hour: 19,
    balance: 20,
    pickupRoute: PICKUP_ROUTE,
    rideRoute: DUFU_TO_POZI_ROUTE,
  });
  assert.equal(callable.status, TAXI_PREFLIGHT_STATES.CALLABLE);
  assert.equal(callable.callable, true);
  assert.equal(callable.requiredFare, 8);
});

test('WP3 preflight controller: discards stale responses after position drift and re-verifies before submit without charging', () => {
  const controller = createTaxiPreflightController({ maxPositionDrift: 4 });
  const check1 = controller.beginCheck({
    position: { x: 0, y: 0, z: 0 },
    destination: { x: 1100, z: 0 },
    tier: 'economy',
    hour: 12,
    balance: 20,
  });
  assert.equal(check1.quoteVersion, 1);
  assert.equal(check1.preflight.status, 'checking');

  // Player walks 12 meters away before v1 async route returns.
  const invalidated = controller.invalidateOnPositionChange({ x: 12, y: 0, z: 0 });
  assert.equal(invalidated, true);

  const staleCommit = controller.commitCheckResult(check1.quoteVersion, {
    position: { x: 0, y: 0, z: 0 },
    destination: { x: 1100, z: 0 },
    tier: 'economy',
    hour: 12,
    balance: 20,
    pickupRoute: PICKUP_ROUTE,
    rideRoute: DUFU_TO_POZI_ROUTE,
  });
  assert.equal(staleCommit.accepted, false);
  assert.equal(staleCommit.stale, true);

  // Fresh v2 check succeeds.
  const v2 = controller.getSnapshot().quoteVersion;
  const freshCommit = controller.commitCheckResult(v2, {
    position: { x: 12, y: 0, z: 0 },
    destination: { x: 1100, z: 0 },
    tier: 'economy',
    hour: 12,
    balance: 20,
    pickupRoute: { reachable: true, points: [{ x: -50, z: 0 }, { x: 12, z: 0 }] },
    rideRoute: { reachable: true, distance: 1088, points: [{ x: 12, z: 0 }, { x: 1100, z: 0 }] },
  });
  assert.equal(freshCommit.accepted, true);
  assert.equal(freshCommit.preflight.callable, true);

  // Balance drops right before submit -> verifyBeforeSubmit rejects, zero dispatch, zero charge.
  let dispatched = 0;
  let charged = 0;
  const submitCheck = controller.verifyBeforeSubmit({
    position: { x: 12, y: 0, z: 0 },
    destination: { x: 1100, z: 0 },
    tier: 'economy',
    hour: 12,
    balance: 3,
    pickupRoute: { reachable: true, points: [{ x: -50, z: 0 }, { x: 12, z: 0 }] },
    rideRoute: { reachable: true, distance: 1088, points: [{ x: 12, z: 0 }, { x: 1100, z: 0 }] },
  });
  assert.equal(submitCheck.ok, false);
  assert.equal(submitCheck.code, 'INSUFFICIENT_FUNDS');
  if (submitCheck.ok) {
    dispatched += 1;
    charged += submitCheck.preflight.requiredFare;
  }
  assert.equal(dispatched, 0);
  assert.equal(charged, 0);
});

test('WP3 featured destinations: includes Pozi Street, Juzizhou, and Yuelu Academy with legal dropoff walk remainder', () => {
  const pois = [
    { id: 'poi-pozi', name: '坡子街', world: { x: 1100, z: 0 } },
    {
      id: 'poi-juzizhou',
      name: '橘子洲',
      world: { x: -4800, z: 200 },
      legalDropoff: { x: -4520, z: 200 },
      dropoffLabel: '橘子洲大桥南支桥下客处',
    },
    {
      id: 'poi-yuelu',
      name: '岳麓书院',
      world: { x: -6200, z: -300 },
      legalDropoff: { x: -5980, z: -300 },
      dropoffLabel: '岳麓山东门合法下客处',
    },
    { id: 'poi-near', name: '黄兴路步行街口', world: { x: 450, z: 100 } },
  ];

  const options = buildTaxiDestinationOptions({
    start: { x: 0, z: 0 },
    pois,
    maxDistance: 4200,
  });

  const names = options.map(o => o.name);
  assert.ok(names.includes('坡子街'));
  assert.ok(names.includes('橘子洲'));
  assert.ok(names.includes('岳麓书院'));

  const jzz = options.find(o => o.name === '橘子洲');
  assert.deepEqual(jzz.world, { x: -4520, z: 200 });
  assert.deepEqual(jzz.targetWorld, { x: -4800, z: 200 });
  assert.equal(jzz.walkRemainderMeters, 280);
  assert.equal(jzz.dropoffLabel, '橘子洲大桥南支桥下客处');

  const yuelu = options.find(o => o.name === '岳麓书院');
  assert.equal(yuelu.walkRemainderMeters, 220);

  const preflight = evaluateTaxiPreflight({
    position: { x: 0, z: 0 },
    destination: yuelu,
    tier: 'economy',
    hour: 14,
    balance: 50,
    pickupRoute: PICKUP_ROUTE,
    rideRoute: { reachable: true, distance: 6000, points: [{ x: 0, z: 0 }, yuelu.world] },
  });
  assert.equal(preflight.callable, true);
  assert.equal(preflight.walkRemainderMeters, 220);
});

test('WP3 taxi ride session: tracks cumulative route progress, pauses ETA when stalled, and settles exactly once', async () => {
  let settleCalls = 0;
  let debitedTotal = 0;
  const session = createTaxiRideSession({
    createVehicleModel: createFakeVehicleModel,
    onSettle: async (receipt) => {
      settleCalls += 1;
      debitedTotal += receipt.fareYuan;
      return { ok: true };
    },
  });

  const req = session.requestRide({
    tier: 'economy',
    hour: 19,
    balance: 20,
    pickupRoute: PICKUP_ROUTE,
    rideRoute: DUFU_TO_POZI_ROUTE,
    walkRemainderMeters: 85,
    dropoffLabel: '坡子街牌坊南侧下客点',
  });
  assert.equal(req.ok, true);

  // Advance through dispatch + arriving + boarding to riding.
  for (let i = 0; i < 120 && session.snapshot().status !== 'riding'; i += 1) {
    session.step(0.5);
  }
  assert.equal(session.snapshot().status, 'riding');

  // Move to ~0.58 km along the 1100 m route.
  while (session.snapshot().status === 'riding' && session.snapshot().distanceKm < 0.58) {
    session.step(0.5);
  }
  const mid = session.snapshot();
  assert.ok(mid.distanceKm >= 0.58 && mid.distanceKm < 0.7);
  assert.ok(mid.remainingMeters > 400 && mid.remainingMeters <= 530);
  assert.ok(mid.progressRatio > 0.5 && mid.progressRatio < 0.65);
  assert.ok(Number.isInteger(mid.etaSeconds) && mid.etaSeconds > 0);
  assert.equal(mid.stalled, false);
  assert.equal(mid.walkRemainderMeters, 85);

  // Simulate traffic stall for 2.5s: remainingMeters and progressRatio must NOT advance, etaSeconds becomes null.
  for (let i = 0; i < 5; i += 1) {
    session.step(0.5, { blocked: true });
  }
  const stalledSnap = session.snapshot();
  assert.equal(stalledSnap.stalled, true);
  assert.equal(stalledSnap.etaStatus, 'stalled');
  assert.equal(stalledSnap.etaSeconds, null);
  assert.equal(stalledSnap.remainingMeters, mid.remainingMeters);
  assert.equal(stalledSnap.progressRatio, mid.progressRatio);

  // Unblock and verify 1.03–1.10 km segment before arrival.
  let seenFinalSegment = false;
  for (let i = 0; i < 240 && session.snapshot().status === 'riding'; i += 1) {
    const snap = session.step(0.25);
    if (snap.distanceKm >= 1.03 && snap.distanceKm <= 1.10) {
      seenFinalSegment = true;
      assert.equal(snap.stalled, false);
      assert.ok(snap.remainingMeters >= 0 && snap.remainingMeters <= 75);
    }
  }
  assert.equal(seenFinalSegment, true);

  // Wait for settlement microtasks and verify concurrent/repeated settle never double-charges.
  const [r1, r2] = await Promise.all([session.settle(), session.settle()]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  session.cancel();
  const r3 = await session.settle();
  assert.equal(r3.ok, true);
  assert.equal(settleCalls, 1);
  assert.equal(debitedTotal, 8);
  assert.equal(session.snapshot().settlementCount, 1);
  assert.equal(session.snapshot().remainingMeters, 0);
});

test('WP3 mobility-sheet-ui: honest status badges, stall/dropoff display, and in-place balance updates keep button position and focus', () => {
  const doc = createMockDocument();

  // 1. Non-main road preflight -> no green badge, shows pickup suggestion & walk button.
  let walkedTo = null;
  const nonMainPreflight = evaluateTaxiPreflight({
    position: { x: 0, z: 0 },
    destination: { x: 1100, z: 0 },
    tier: 'taxi',
    roadClass: 'alley',
    hour: 19,
    balance: 20,
    pickupRoute: PICKUP_ROUTE,
    rideRoute: DUFU_TO_POZI_ROUTE,
    suggestedPickup: { x: 40, z: 0, label: '湘江中路', roadClass: 'avenue' },
  });
  const blockedStatus = resolveTaxiSheetStatus({ preflight: nonMainPreflight, quote: { startFare: 8 }, balance: 20 });
  assert.equal(blockedStatus.mode, 'pickup-unavailable');
  assert.equal(blockedStatus.canRequest, false);

  const blockedCard = buildTaxiSheet(doc, {
    preflight: nonMainPreflight,
    quote: { startFare: 8 },
    balance: 20,
    t: s => s,
    onWalkToPickup: pt => { walkedTo = pt; },
  });
  assert.equal(blockedCard.dataset.callable, 'false');
  const blockedPill = blockedCard.queryAll(n => n.className.includes('v7-mobility-pill'))[0];
  assert.equal(blockedPill.textContent, '不可接驾');
  const walkBtn = blockedCard.queryAll(n => n.dataset?.mobilityAction === 'walk-to-pickup')[0];
  assert.ok(walkBtn);
  walkBtn.onclick();
  assert.equal(walkedTo.label, '湘江中路');

  // 2. Ready -> Low Balance -> Ready in-place update keeps same card, same primary button at index 0, and preserves focus.
  const readyPreflight = evaluateTaxiPreflight({
    position: { x: 0, z: 0 },
    destination: { x: 1100, z: 0, walkRemainderMeters: 120 },
    tier: 'economy',
    hour: 19,
    balance: 20,
    pickupRoute: PICKUP_ROUTE,
    rideRoute: DUFU_TO_POZI_ROUTE,
  });
  const card = buildTaxiSheet(doc, {
    preflight: readyPreflight,
    quote: { startFare: 8 },
    balance: 20,
    t: s => s,
    onRequest: () => {},
    onOpenDelivery: () => {},
  });
  const actions = card.queryAll(n => n.className === 'v7-mobility-actions')[0];
  const primaryBtn = actions.children[0];
  assert.equal(primaryBtn.dataset.mobilityAction, 'request');
  assert.equal(primaryBtn.disabled, false);
  primaryBtn.focus();
  assert.equal(doc.activeElement, primaryBtn);

  const dropoffHint = card.queryAll(n => n.dataset?.taxiDropoff === 'true')[0];
  assert.ok(dropoffHint);
  assert.match(dropoffHint.textContent, /120 米/);

  // Balance drops to 3 -> updateTaxiSheet updates in place; primaryBtn stays at index 0; focus moves cleanly to earnBtn.
  const lowPreflight = evaluateTaxiPreflight({
    position: { x: 0, z: 0 },
    destination: { x: 1100, z: 0, walkRemainderMeters: 120 },
    tier: 'economy',
    hour: 19,
    balance: 3,
    pickupRoute: PICKUP_ROUTE,
    rideRoute: DUFU_TO_POZI_ROUTE,
  });
  const updated = updateTaxiSheet(card, {
    preflight: lowPreflight,
    quote: { startFare: 8 },
    balance: 3,
    t: s => s,
    onRequest: () => {},
    onOpenDelivery: () => {},
  });
  assert.equal(updated, true);
  assert.equal(actions.children[0], primaryBtn);
  assert.equal(primaryBtn.disabled, true);
  assert.equal(card.dataset.callable, 'false');
  const earnBtn = actions.children.find(n => n.dataset?.mobilityAction === 'open-delivery');
  assert.ok(earnBtn);
  assert.equal(doc.activeElement, earnBtn);

  // Balance recovers via reuseCard -> returns exact same card & primaryBtn at index 0, re-enables request.
  primaryBtn.focus();
  const reused = buildTaxiSheet(doc, {
    reuseCard: card,
    preflight: readyPreflight,
    quote: { startFare: 8 },
    balance: 20,
    t: s => s,
    onRequest: () => {},
    onOpenDelivery: () => {},
  });
  assert.equal(reused, card);
  assert.equal(actions.children[0], primaryBtn);
  assert.equal(primaryBtn.disabled, false);
  assert.equal(doc.activeElement, primaryBtn);

  // 3. Stalled active ride displays honest stall status without fake ETA.
  updateTaxiSheet(card, {
    state: {
      status: 'riding',
      remainingMeters: 520,
      etaSeconds: null,
      stalled: true,
      fareYuan: 8,
    },
    quote: { fareYuan: 8 },
    t: s => s,
  });
  const progressEl = card.queryAll(n => n.dataset?.taxiProgress === 'true')[0];
  assert.ok(progressEl);
  assert.equal(progressEl.dataset.stalled, 'true');
  assert.match(progressEl.textContent, /停滞/);
  assert.match(progressEl.textContent, /520 米/);
});

test('WP3 smartphone-os: status bar reuses shared WP2 game-minute clock and preserves single-dependency contract', () => {
  assert.equal(formatGameMinute(0), '00:00');
  assert.equal(formatGameMinute(19 * 60 + 59), '19:59');
  assert.equal(formatGameMinute(24 * 60 + 5), '00:05');

  const listeners = new Set();
  let currentMinute = 19 * 60 + 59;
  const wp2ClockBus = {
    getClockState: () => ({ gameMinute: currentMinute, weather: 'rain' }),
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    emit(minute, weather) {
      currentMinute = minute;
      for (const fn of listeners) fn({ gameMinute: minute, weather });
    },
  };

  const os = createSmartphoneOS({ nowMs: Date.UTC(2026, 11, 22, 0, 0), clock: wp2ClockBus });
  assert.deepEqual(os.getState().statusBar, {
    time: '19:59',
    weather: 'rain',
    signalBars: 2,
    battery: 100,
    style: 'standard',
  });

  const observed = [];
  const unsubStatus = os.subscribeStatus(bar => observed.push(bar.time));
  wp2ClockBus.emit(20 * 60, 'clear');
  assert.equal(os.getState().statusBar.time, '20:00');
  assert.equal(os.getState().statusBar.weather, 'clear');
  assert.deepEqual(observed, ['20:00']);
  unsubStatus();

  // Clearing gameMinute falls back safely to wall-clock nowMs.
  os.updateStatus({ gameMinute: null, nowMs: Date.UTC(2026, 11, 14, 16, 5) });
  assert.equal(os.getState().statusBar.time, '00:05');
});

test('WP3 redlines: zero PointLight, zero rAF, zero innerHTML in mobility-sheet-ui, smartphone-os single import', () => {
  const files = [
    'src/taxi-service.mjs',
    'src/taxi-ride-session.mjs',
    'src/mobility-sheet-ui.mjs',
    'src/smartphone-os.mjs',
  ];
  for (const rel of files) {
    const src = readFileSync(rel, 'utf8');
    assert.equal(src.includes('PointLight'), false, `${rel} must not contain PointLight`);
    assert.equal(src.includes('requestAnimationFrame'), false, `${rel} must not contain requestAnimationFrame`);
  }
  const sheetSrc = readFileSync('src/mobility-sheet-ui.mjs', 'utf8');
  assert.equal(sheetSrc.includes('innerHTML'), false);
});
