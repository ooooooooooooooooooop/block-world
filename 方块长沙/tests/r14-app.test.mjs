import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { formatClockHour } from '../src/time-of-day.mjs';
import { DELIVERY_ROUTES, resolveDeliveryRouteForRun } from '../src/delivery-routes.mjs';
import { appBody } from './helpers/app-vm.mjs';

function extractFn(src, signature) {
  const start = src.indexOf(signature);
  assert.notEqual(start, -1, `missing ${signature} in src/app.mjs`);
  let parenDepth = 0;
  let bodyStart = -1;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (inSingle) { if (ch === "'") inSingle = false; continue; }
    if (inDouble) { if (ch === '"') inDouble = false; continue; }
    if (inTemplate) { if (ch === '`') inTemplate = false; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === '`') { inTemplate = true; continue; }
    if (bodyStart === -1) {
      if (ch === '(') parenDepth++;
      else if (ch === ')') parenDepth--;
      else if (ch === '{' && parenDepth === 0) { bodyStart = i; break; }
    }
  }
  assert.notEqual(bodyStart, -1, `missing body for ${signature}`);
  let depth = 0;
  inSingle = false;
  inDouble = false;
  inTemplate = false;
  escaped = false;
  for (let i = bodyStart; i < src.length; i++) {
    const ch = src[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (inSingle) { if (ch === "'") inSingle = false; continue; }
    if (inDouble) { if (ch === '"') inDouble = false; continue; }
    if (inTemplate) { if (ch === '`') inTemplate = false; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === '`') { inTemplate = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated function for ${signature}`);
}

function makeMockEl(id = '', rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }) {
  const classes = new Set();
  const attrs = new Map();
  let children = [];
  const el = {
    id,
    hidden: false,
    disabled: false,
    textContent: '',
    innerHTML: '',
    dataset: {},
    style: {},
    focused: false,
    classList: {
      add: (...ns) => ns.forEach(n => classes.add(n)),
      remove: (...ns) => ns.forEach(n => classes.delete(n)),
      contains: n => classes.has(n),
      toggle: (n, force) => (force === undefined ? (classes.has(n) ? (classes.delete(n), false) : (classes.add(n), true)) : (force ? (classes.add(n), true) : (classes.delete(n), false))),
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    focus() { this.focused = true; },
    getBoundingClientRect() { return rect; },
    replaceChildren(...nodes) { children = nodes; },
    querySelector(sel) {
      const m = /\[data-clock-slot="([^"]+)"\]/.exec(sel);
      if (m) return children.find(c => c?.dataset?.clockSlot === m[1]) ?? null;
      return null;
    },
    get children() { return children; },
  };
  return el;
}

test('R14 WP-A: unified indoor exit (E / button / touch / recovery), double-click dedup, counter independence, failure retention', () => {
  const src = appBody();
  const exitFn = extractFn(src, 'function exitCurrentVenue(');
  const streetFn = extractFn(src, 'function streetAction(');
  const recoveryFn = extractFn(src, 'function triggerNearbyRecovery(');

  let inside = true;
  let exitCalls = [];
  let exitOutcome = { ok: true };
  let guardAllowed = true;
  let guardResetCount = 0;
  let closedPanels = 0;
  let clearedToast = 0;
  let openedShop = 0;
  const toasts = [];
  const worldEl = makeMockEl('world');
  const nodes = {
    world: worldEl,
    'time-easter-egg': makeMockEl('time-easter-egg'),
    'auto-walk': makeMockEl('auto-walk'),
  };
  nodes['time-easter-egg'].hidden = true;

  const sandbox = {
    $: id => nodes[id] ?? null,
    t: s => s,
    document: { activeElement: null },
    session: { panel: 'place-panel' },
    venueServiceToken: 'tok-1',
    lastWalkPosition: { x: 1, z: 2 },
    auto: false,
    activities: { exit() {}, enter() {} },
    trail: { breakSegment() {} },
    input: { clear() {} },
    hud: { update() {} },
    syncStreetPlay() {},
    closePanels() { closedPanels++; sandbox.session.panel = null; },
    hideTimeEasterEgg() { nodes['time-easter-egg'].hidden = true; },
    clearToast() { clearedToast++; },
    toast(msg, opts) { toasts.push({ msg, opts }); },
    showPanel(id) { if (id === 'shop-panel') openedShop++; },
    openAppearanceShop() { openedShop++; },
    economyUi: { handleAction() {}, focusDealership() {} },
    venueEntryGuard: {
      canAcceptInteract: () => guardAllowed,
      reset: () => { guardResetCount++; },
      markEntered() {},
    },
    world: {
      getVenueInteraction: () => inside ? {
        inside: true,
        atExit: false, // away from door!
        station: { id: 'counter-1' }, // near counter!
        venue: { portalId: 'hospital-1', kind: 'tea', serviceId: 'youlan-tea', name: '医院导诊' },
      } : { inside: false },
      exitVenue(opts) {
        exitCalls.push(opts);
        if (exitOutcome === true || exitOutcome?.ok) inside = false;
        return exitOutcome;
      },
      issueVenueServiceToken: () => 'tok-2',
      getState: () => ({ x: 10, y: 0, z: 20 }),
      recoverNearby: () => ({ ok: true }),
    },
  };

  const api = runInNewContext(`${exitFn}\n${streetFn}\n${recoveryFn}\n({ exitCurrentVenue, streetAction, triggerNearbyRecovery })`, sandbox);

  // 1) Failure preserves indoor state & shows reason
  exitOutcome = { ok: false, reason: 'no-safe-exit-landing' };
  const failRes = api.exitCurrentVenue({ explicit: true, source: 'venue-exit' });
  assert.equal(failRes.ok, false);
  assert.equal(inside, true);
  assert.equal(exitCalls[0]?.explicit, true);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].msg, /室外落点/);

  // 2) Same-keypress dedup blocks E before release
  exitOutcome = { ok: true };
  guardAllowed = false;
  assert.equal(api.streetAction('interact'), true);
  assert.equal(inside, true, 'dedup must prevent exit on repeated/unreleased E');

  // 3) Independent counter button still dispatches counter without exiting
  assert.equal(api.streetAction('venue-service', 'counter-1'), true);
  assert.equal(inside, true);
  assert.equal(openedShop, 1);

  // 4) Esc ('exit') inside venue returns false so Esc can open Help
  assert.equal(api.streetAction('exit'), false);
  assert.equal(inside, true);

  // 5) E ('interact') near counter serves the counter instead of kicking the player outside;
  //    explicit 'venue-exit' button leaves with { explicit: true }, closes panel & restores focus
  guardAllowed = true;
  assert.equal(api.streetAction('interact'), true);
  assert.equal(inside, true, 'E near counter must prioritize service and never kick player out');
  assert.equal(openedShop, 2);

  assert.equal(api.streetAction('venue-exit'), true);
  assert.equal(inside, false);
  assert.equal(exitCalls.at(-1)?.explicit, true);
  assert.equal(closedPanels, 1);
  assert.equal(worldEl.focused, true);
  assert.equal(guardResetCount, 1);

  // 6) Duplicate click after exit is a safe no-op
  const noopRes = api.exitCurrentVenue({ explicit: true, source: 'venue-exit' });
  assert.equal(noopRes.ok, false);
  assert.equal(noopRes.reason, 'not-inside');

  // 7) Recovery ('安全脱困') inside venue delegates to the same exitCurrentVenue({ explicit: true })
  inside = true;
  const statusEl = makeMockEl('help-recover-status');
  const recRes = api.triggerNearbyRecovery({ statusEl });
  assert.equal(recRes.ok, true);
  assert.equal(inside, false);
  assert.equal(exitCalls.at(-1)?.explicit, true);
  assert.match(statusEl.textContent, /离开室内/);

  // 8) Editable input guard includes [contenteditable]
  assert.match(src, /closest\?\.\('textarea, input, select, \[contenteditable\]'\)/);
});

test('R14 WP-A: delivery target snapshot, late async return, order switch, failed settlement & unrelated route preservation', async () => {
  const src = appBody();
  const snapFn = extractFn(src, 'function resolveDeliveryTargetSnapshot(');
  const ownedFn = extractFn(src, 'function isDeliveryPoiOwnedBy(');
  const cleanupFn = extractFn(src, 'function cleanupDeliveryNavigation(');
  const planFn = extractFn(src, 'async function planRoute(');
  const syncRouteFn = [extractFn(src, 'function routeArrived('), extractFn(src, 'function syncRouteLocale(')].join('\n');

  const multiCpRoute = DELIVERY_ROUTES.find(r => Array.isArray(r.checkpoints) && r.checkpoints.length >= 2) ?? DELIVERY_ROUTES[0];
  const otherRoute = DELIVERY_ROUTES.find(r => r.routeId !== multiCpRoute.routeId) ?? DELIVERY_ROUTES[1];

  let cancelCount = 0;
  let setRouteCalls = [];
  let autoWalkCalls = [];
  let navFocusCleared = 0;
  let navFocusSelected = [];
  let pendingResolvers = [];

  const nodes = {
    'route-phase': makeMockEl('route-phase'),
    'route-name': makeMockEl('route-name'),
    'route-distance': makeMockEl('route-distance'),
    'auto-walk': makeMockEl('auto-walk'),
    'route-card': makeMockEl('route-card'),
    'route-recover': makeMockEl('route-recover'),
  };
  nodes['route-card'].hidden = true;

  const sandbox = {
    $: id => nodes[id] ?? null,
    t: s => s,
    localizedText: o => o.zh,
    message: (s, ...v) => s.reduce((a, p, i) => a + p + (v[i] ?? ''), ''),
    MOVE_SPEED: 1.5,
    resolveDeliveryRouteForRun,
    getDeliveryRoute: id => DELIVERY_ROUTES.find(r => r.routeId === id) ?? null,
    hasMapPosition: p => Boolean(p?.world && Number.isFinite(p.world.x) && Number.isFinite(p.world.z)),
    hasItineraryRoute: () => false,
    visible: () => false,
    explorationVisible: () => true,
    quickTravelRequest: null,
    routePlanRequest: 0,
    deliveryNavGen: 0,
    activeDeliveryNavBinding: null,
    planningPoi: null,
    route: null,
    pendingRoute: null,
    auto: false,
    selectedPoi: null,
    session: { panel: null },
    panelRevision: 1,
    deliveryAutoAdvance: null,
    deliveryInteractQueue: { cancelPending() {} },
    locatedDeliveryRouteId: null,
    taxiDefaultDeliveryRunId: null,
    deliveryFeedback: undefined,
    graph: {},
    ensureGraph: async () => {},
    planCurrentRoute: ({ plan, isCurrent }) => new Promise(resolve => {
      pendingResolvers.push(() => resolve(plan(isCurrent)));
    }),
    cancelRoute() {
      cancelCount++;
      sandbox.routePlanRequest++;
      sandbox.planningPoi = null;
      sandbox.route = null;
      sandbox.pendingRoute = null;
      sandbox.auto = false;
      nodes['route-card'].hidden = true;
    },
    clearDeliveryAutoAdvance() { sandbox.deliveryAutoAdvance = null; },
    dismissDeliveryCompletedBanner() { sandbox.deliveryFeedback = undefined; },
    navigationFocus: {
      snapshot: () => ({ activeSource: null }),
      selectDelivery(t) { navFocusSelected.push(t); },
      selectPlace(t) { navFocusSelected.push(t); },
      clearDelivery() { navFocusCleared++; },
      clearPlace() {},
    },
    journey: { track() {}, exploration: { pause() {} } },
    experience: { registerPlace: p => p },
    itineraryChapter: () => ({ reflection: '' }),
    routeProgressText: () => '已到达',
    showRoadApproach() {},
    syncMapRouteBanner() {},
    saveProgress() {},
    closePanels() {},
    toast() {},
    startRouteWalk() { sandbox.auto = true; autoWalkCalls.push(true); },
    hud: { update() {}, syncRideHud() {} },
    world: {
      setRoute(r) { setRouteCalls.push(r); },
      setAutoWalk(v) { autoWalkCalls.push(v); },
      clearBlockedState() {},
      getState: () => ({ x: 0, y: 0, z: 0 }),
      getTravelState: () => ({ phase: 'walking', remainingMeters: 42, mobility: { speed: 1.5 } }),
      planWalkingRoute: () => ({ reachable: true, distance: 100, points: [] }),
      planPlaceRoute: () => ({ reachable: true, distance: 100, points: [] }),
    },
  };

  const api = runInNewContext(
    `${snapFn}\n${ownedFn}\n${cleanupFn}\n${planFn}\n${syncRouteFn}\n({ resolveDeliveryTargetSnapshot, isDeliveryPoiOwnedBy, cleanupDeliveryNavigation, planRoute, syncRouteLocale })`,
    sandbox
  );

  // 1) Unified target snapshot transitions pickup -> waypoint -> handoff
  const pickupSnap = api.resolveDeliveryTargetSnapshot({ locatedRouteId: multiCpRoute.routeId });
  assert.equal(pickupSnap.stage, 'pickup');
  assert.equal(pickupSnap.routeId, multiCpRoute.routeId);

  const wpSnap = api.resolveDeliveryTargetSnapshot({
    run: { status: 'active', runId: 'run-1', routeId: multiCpRoute.routeId, nextCheckpoint: 0 },
  });
  if (multiCpRoute.checkpoints.length >= 2) {
    assert.equal(wpSnap.stage, 'waypoint');
    assert.equal(wpSnap.world.x, multiCpRoute.checkpoints[0].x);
  }
  const handoffSnap = api.resolveDeliveryTargetSnapshot({
    run: { status: 'active', runId: 'run-1', routeId: multiCpRoute.routeId, nextCheckpoint: multiCpRoute.checkpoints.length - 1 },
  });
  assert.equal(handoffSnap.stage, 'handoff');
  assert.equal(handoffSnap.world.x, multiCpRoute.checkpoints.at(-1).x);

  // 2) Late async return after settlement must NOT resurrect route card
  const latePromise = api.planRoute({
    id: handoffSnap.poiId,
    name: handoffSnap.name,
    world: handoffSnap.world,
    streetAnchor: true,
    deliveryTargetKind: 'handoff',
    deliveryStage: 'handoff',
    routeId: multiCpRoute.routeId,
    runId: 'run-1',
  }, { track: false, closePanel: false, walk: true, streetAnchor: true });
  // Settle before async plan resolves
  api.cleanupDeliveryNavigation({ runId: 'run-1', routeId: multiCpRoute.routeId, reason: 'completed', clearBanner: true });
  assert.equal(navFocusCleared, 1);
  // Now resolve the late promise
  pendingResolvers.shift()();
  const lateResult = await latePromise;
  assert.equal(lateResult, null, 'late async delivery route must be invalidated');
  assert.equal(sandbox.route, null);

  // 3) Order switch: order A in-flight, switch to order B -> A discarded, B succeeds
  const pA = api.planRoute({
    id: 'delivery:A:pickup', name: 'A', world: { x: 1, z: 1 },
    streetAnchor: true, deliveryTargetKind: 'pickup', routeId: multiCpRoute.routeId,
  }, { track: false, closePanel: false, walk: true, streetAnchor: true });
  const pB = api.planRoute({
    id: 'delivery:B:pickup', name: 'B', world: { x: 2, z: 2 },
    streetAnchor: true, deliveryTargetKind: 'pickup', routeId: otherRoute.routeId,
  }, { track: false, closePanel: false, walk: true, streetAnchor: true });
  pendingResolvers.shift()();
  pendingResolvers.shift()();
  assert.equal(await pA, null);
  const resB = await pB;
  assert.equal(resB.reachable, true);
  assert.equal(sandbox.route.poiId, 'delivery:B:pickup');

  // 4) Unrelated place route must NOT be cleared when delivery completes
  const pPlace = api.planRoute({
    id: 'street:wuyi-tea', name: '湘韵茶铺', world: { x: 5, z: 5 }, streetAnchor: true,
  }, { track: false, closePanel: false, walk: true, streetAnchor: true });
  pendingResolvers.shift()();
  await pPlace;
  assert.equal(sandbox.route.poiId, 'street:wuyi-tea');
  const prevCancel = cancelCount;
  api.cleanupDeliveryNavigation({ runId: 'run-1', routeId: multiCpRoute.routeId, reason: 'completed' });
  assert.equal(cancelCount, prevCancel, 'must not cancel unrelated non-delivery route');
  assert.equal(sandbox.route.poiId, 'street:wuyi-tea');

  // 5) Failed settlement preserves delivery route & resets deliveryAutoAdvance.triggered for retry
  const deliveryActionFn = extractFn(src, 'async function deliveryAction(');
  const failSandbox = {
    ...sandbox,
    economyCodes: { DUPLICATE_SETTLEMENT: 'duplicate', UNKNOWN_DELIVERY_ROUTE: 'unknown' },
    economyResult: code => ({ ok: false, code }),
    deliveryAutoAdvance: { kind: 'active', routeId: multiCpRoute.routeId, runId: 'run-fail', triggered: true },
    route: { poiId: handoffSnap.poiId, requestPoi: { id: handoffSnap.poiId, deliveryTargetKind: 'handoff', routeId: multiCpRoute.routeId, runId: 'run-fail' } },
    economyDisposed: false,
    document: { hidden: false },
    formatEconomyError: c => c,
    handleAction: async () => ({ ok: false, code: 'out-of-range' }),
    getDeliveryRunCleaner: () => null,
    suppressNonDeliveryRouteForDeliveryFocus() {},
    planDeliveryTargetSnapshot() {},
    resolveDeliveryTargetSnapshot: api.resolveDeliveryTargetSnapshot,
    cleanupDeliveryNavigation: api.cleanupDeliveryNavigation,
  };
  const failApi = runInNewContext(`${deliveryActionFn}\n({ deliveryAction })`, failSandbox);
  const failedSettlement = await failApi.deliveryAction('complete', 'run-fail');
  assert.equal(failedSettlement.ok, false);
  assert.equal(failSandbox.route.poiId, handoffSnap.poiId, 'failed settlement must NOT clear delivery route');
  assert.equal(failSandbox.deliveryAutoAdvance.triggered, false, 'failed settlement must allow retry');
  assert.equal(failSandbox.deliveryFeedback.errorCode, 'out-of-range');

  // 6) Blocked route switches #auto-walk to 重新规划路线
  sandbox.world.getTravelState = () => ({ phase: 'blocked', blocked: { code: 'obstacle', recoverable: true }, remainingMeters: 15, mobility: { speed: 1.5 } });
  api.syncRouteLocale();
  assert.equal(nodes['route-phase'].textContent, '路线受阻');
  assert.equal(nodes['auto-walk'].textContent, '重新规划路线');
  assert.equal(nodes['route-recover'].hidden, false);
});

test('R14 WP-A: shared-dock tracking survives closePhone revision bump, shows retry on failure, and wuyi-tea is food', async () => {
  const src = appBody();
  const planFn = extractFn(src, 'async function planRoute(');
  const isWuyiFn = extractFn(src, 'function isWuyiTeaPlace(');
  const classifyFn = extractFn(src, 'function classifyPlaceForMap(');

  const nodes = {
    'route-phase': makeMockEl('route-phase'),
    'route-name': makeMockEl('route-name'),
    'route-distance': makeMockEl('route-distance'),
    'auto-walk': makeMockEl('auto-walk'),
    'route-card': makeMockEl('route-card'),
  };
  nodes['route-card'].hidden = true;

  let walkStarted = 0;
  let nextReachable = true;
  const sandbox = {
    $: id => nodes[id] ?? null,
    t: s => s,
    localizedText: o => o.zh,
    hasMapPosition: () => true,
    hasItineraryRoute: () => false,
    visible: () => false,
    explorationVisible: () => true,
    quickTravelRequest: null,
    routePlanRequest: 0,
    deliveryNavGen: 0,
    activeDeliveryNavBinding: null,
    planningPoi: null,
    route: null,
    pendingRoute: null,
    auto: false,
    selectedPoi: null,
    session: { panel: null },
    panelRevision: 10,
    graph: {},
    ensureGraph: async () => {},
    planCurrentRoute: async ({ plan, isCurrent }) => {
      // Simulate async closePhone bumping panelRevision mid-flight!
      sandbox.panelRevision += 1;
      return plan(isCurrent);
    },
    navigationFocus: { selectDelivery() {}, selectPlace() {} },
    journey: { track() {}, exploration: { pause() {} } },
    experience: { registerPlace: p => p },
    syncMapRouteBanner() {},
    syncRouteLocale() {},
    saveProgress() {},
    closePanels() {},
    toast() {},
    startRouteWalk() { walkStarted++; sandbox.auto = true; },
    hud: { update() {} },
    world: {
      setRoute() {},
      setAutoWalk() {},
      getState: () => ({}),
      planWalkingRoute: () => nextReachable
        ? { reachable: true, distance: 59, points: [{ x: 0, z: 0 }, { x: 59, z: 0 }] }
        : { reachable: false, reason: 'target-final-leg-blocked' },
      planPlaceRoute: () => ({ reachable: false, reason: 'target-final-leg-blocked' }),
    },
    mapController: { classifyPlace: () => 'shop' },
    MAP_CAT_META: { food: {}, work: {}, transit: {}, shop: {}, leisure: {} },
  };

  const api = runInNewContext(`${planFn}\n${isWuyiFn}\n${classifyFn}\n({ planRoute, isWuyiTeaPlace, classifyPlaceForMap })`, sandbox);

  // 1) Shared dock track succeeds even when panelRevision changed during closePhone
  const dockPoi = { id: 'shared-dock:dock-59m', name: '附近电单车', world: { x: 59, z: 0 }, streetAnchor: true, sharedDockTrack: true };
  const okRes = await api.planRoute(dockPoi, { track: false, closePanel: false, walk: true, streetAnchor: true, forceWalk: true });
  assert.equal(okRes.reachable, true);
  assert.equal(nodes['route-card'].hidden, false);
  assert.equal(walkStarted, 1, 'shared dock tracking must actually start walking');

  // 2) Shared dock track failure keeps route card visible with retryable state
  nextReachable = false;
  const failRes = await api.planRoute(dockPoi, { track: false, closePanel: false, walk: true, streetAnchor: true, forceWalk: true });
  assert.equal(failRes.reachable, false);
  assert.equal(nodes['route-card'].hidden, false, 'failed shared-dock track must remain visible for retry');
  assert.equal(nodes['route-phase'].textContent, '追踪失败');
  assert.equal(nodes['auto-walk'].textContent, '重新规划路线');
  assert.equal(sandbox.pendingRoute?.retryable, true);

  // 3) wuyi-tea is always classified as food even if mapController returns shop
  assert.equal(api.classifyPlaceForMap({ id: 'wuyi-tea', name: '五一广场 · 湘韵茶铺' }), 'food');
  assert.equal(api.classifyPlaceForMap({ id: 'street:wuyi-tea', streetAnchorId: 'wuyi-tea', name: '湘韵茶铺' }), 'food');
});

test('R14 WP-A: toast monotonic TTL, modal/shop suppression & late callback blocking, #r13-keys clearance, split clock slots & Esc/phone mutex', () => {
  const src = appBody();
  const isModalFn = extractFn(src, 'function isModalOrShopOpen(');
  const keyLayoutFn = extractFn(src, 'function syncDesktopKeyHintLayout(');
  const toastFn = extractFn(src, 'function toast(');
  const clearToastFn = extractFn(src, 'function clearToast(');
  const expireToastFn = extractFn(src, 'function expireToastIfDue(');
  const syncClockFn = extractFn(src, 'function syncClockControls(');

  let nowMs = 1000;
  const toastEl = makeMockEl('toast');
  const keysEl = makeMockEl('r13-keys', { left: 340, right: 940, top: 660, bottom: 694, width: 600, height: 34 });
  const streetBar = makeMockEl('street-life-bar', { left: 480, right: 800, top: 650, bottom: 710, width: 320, height: 60 });
  const worldTimeEl = makeMockEl('world-time');
  const shellEl = { open: false, close() { this.open = false; } };

  const nodes = {
    toast: toastEl,
    'r13-keys': keysEl,
    'street-life-bar': streetBar,
    'world-time': worldTimeEl,
    'smartphone-shell': shellEl,
  };

  const sandbox = {
    $: id => nodes[id] ?? null,
    t: s => s,
    window: { innerWidth: 1280, innerHeight: 800 },
    document: {
      createElement: () => makeMockEl('span'),
    },
    TOAST_MAX_TTL_MS: 4400,
    toastText: '',
    toastExpiresAt: 0,
    toastEpoch: 0,
    toastTimer: null,
    activeHudToastId: null,
    hudMotion: null,
    liveAnnouncer: null,
    session: { panel: null },
    welcomePanel: null,
    currentTime: 'day',
    currentWeather: 'clear',
    visible: () => false,
    isCharacterCreatorOpen: () => false,
    monotonicNowMs: () => nowMs,
    ensureHudMotionAndA11y() {},
    silenceToastAria() {},
    silenceHudToastNode() {},
    formatClockHour,
    getClockMinuteSub: () => null,
    syncPhoneStatus() {},
    world: { getClockState: () => ({ kind: 'realtime', hour: 23.25, time: 'night', phase: '深夜', weather: 'clear' }) },
    setTimeout: () => 1,
    clearTimeout: () => {},
  };

  const api = runInNewContext(
    `${isModalFn}\n${keyLayoutFn}\n${expireToastFn}\n${toastFn}\n${clearToastFn}\n${syncClockFn}\n({ isModalOrShopOpen, syncDesktopKeyHintLayout, expireToastIfDue, toast, clearToast, syncClockControls })`,
    sandbox
  );

  // 1) Street toast visible, expires monotonically
  api.toast('街头消息', { durationMs: 1200 });
  assert.equal(toastEl.textContent, '街头消息');
  assert.equal(toastEl.classList.contains('show'), true);
  nowMs += 1199;
  api.expireToastIfDue(nowMs);
  assert.equal(toastEl.classList.contains('show'), true);
  nowMs += 1;
  api.expireToastIfDue(nowMs);
  assert.equal(toastEl.classList.contains('show'), false);

  // 2) Modal/shop open blocks toast & late callbacks with stale epoch
  const staleEpoch = sandbox.toastEpoch;
  sandbox.session.panel = 'shop-panel';
  sandbox.toastEpoch += 1;
  api.clearToast();
  api.toast('购买成功 ¥12'); // in-modal transaction toast must NOT float over shop prices
  assert.equal(toastEl.textContent, '');
  assert.equal(toastEl.classList.contains('show'), false);
  sandbox.session.panel = null;
  api.toast('迟到的旧回调', { epoch: staleEpoch }); // stale epoch blocked even after modal closes
  assert.equal(toastEl.textContent, '');

  // 3) #r13-keys avoids visible #street-life-bar with >= 10px clearance
  api.syncDesktopKeyHintLayout();
  assert.equal(keysEl.style.bottom, '160px', '800 - 650 + 10 = 160px (>= 8px gap)');

  // 4) Clock & weather strict split slots never flip-flop across 80s
  for (let sec = 0; sec <= 80; sec += 5) {
    // Simulate game-hud overwriting textContent on 500ms tick, followed by wrapped syncClockControls
    worldTimeEl.textContent = '23:15 · 晴天';
    api.syncClockControls({ kind: 'realtime', hour: 23.25, time: 'night', phase: '深夜', weather: 'clear' });
    const timeSlot = worldTimeEl.querySelector('[data-clock-slot="time"]');
    const weatherSlot = worldTimeEl.querySelector('[data-clock-slot="weather"]');
    assert.equal(timeSlot.textContent, '23:15 · 深夜');
    assert.equal(weatherSlot.textContent, '晴朗');
    assert.equal(worldTimeEl.dataset.clockSlots, 'split');
  }

  // 5) Performance marks and Phone/Help mutex wired in app.mjs
  assert.match(src, /performance\.mark\('r14-confirm-resident'\)/);
  assert.match(src, /performance\.mark\('r14-enter-movable'\)/);
  assert.match(src, /performance\.measure\('r14-confirm-to-movable'/);
  assert.match(src, /function showPanel\([^)]*\)\{[\s\S]*?\$\('smartphone-shell'\)\?\.open[\s\S]*?\$\('smartphone-shell'\)\.close\(\)/);
});
