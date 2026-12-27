import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { resolveUnifiedInteractionFrame } from '../src/actor-interaction.mjs';
import { resolvePrimary } from '../src/r17-primary-action.mjs';
import { streetPlayControls } from '../src/game-hud.mjs';
import { applyStreetActionPriority, pickPrimaryStreetAction } from '../src/street-action-priority.mjs';

const appSrc = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
const streetLife = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));
const realTea = streetLife.spots.find(s => s.id === 'wuyi-tea');

const sliceBetween = (startMarker, endMarker) => {
  const start = appSrc.indexOf(startMarker);
  const end = appSrc.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0, `missing start marker: ${startMarker}`);
  assert.ok(end > start, `missing end marker: ${endMarker}`);
  return appSrc.slice(start, end);
};

class MockNode {
  children = [];
  dataset = {};
  attrs = new Map();
  events = {};
  hidden = false;
  disabled = false;
  textContent = '';
  parent = null;
  contains(node) { return this.children.includes(node); }
  closest(selector) { return selector.startsWith('button') ? this : null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 80, bottom: 44, width: 80, height: 44 }; }
  setAttribute(k, v) { this.attrs.set(k, v); }
  getAttribute(k) { return this.attrs.get(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  prepend(n) { this.children.unshift(n); }
  focus() {}
  remove() {
    if (this.parent) {
      const idx = this.parent.children.indexOf(this);
      if (idx >= 0) this.parent.children.splice(idx, 1);
      this.parent = null;
    }
  }
  insertBefore(node, before) {
    node.remove();
    node.parent = this;
    const idx = before ? this.children.indexOf(before) : this.children.length;
    this.children.splice(idx < 0 ? this.children.length : idx, 0, node);
  }
  append(node) { this.insertBefore(node, null); }
}

function createStreetFixture({
  pose = { x: realTea.x, y: realTea.y ?? 0, z: realTea.z, yaw: 0 },
  streetState = null,
  placeCandidate = null,
  startNowMs = 1000,
} = {}) {
  const actions = new MockNode();
  const bar = new MockNode();
  const line = new MockNode();
  const worldEl = new MockNode();
  const windowNode = new MockNode();
  const documentNode = new MockNode();
  documentNode.createElement = () => new MockNode();
  documentNode.hidden = false;
  documentNode.activeElement = worldEl;

  let nowMs = startNowMs;
  let visibleExploration = true;
  let currentPose = { ...pose };
  let currentStreetState = streetState ?? {
    candidate: { ...realTea, interactionKind: 'tea-kiosk', kind: 'tea', serviceId: 'svc-wuyi-tea' },
    candidates: [{ ...realTea, interactionKind: 'tea-kiosk', kind: 'tea', serviceId: 'svc-wuyi-tea' }],
    spot: null,
    seat: null,
    order: { phase: 'idle' },
  };
  let currentPlaceCandidate = placeCandidate;

  const calls = [];
  const notices = [];
  const noop = () => {};

  const world = {
    getTravelState: () => ({ ...currentPose }),
    getState: () => ({ ...currentPose }),
    getStreetPlayState: () => currentStreetState ? {
      ...currentStreetState,
      candidates: Array.isArray(currentStreetState.candidates)
        ? currentStreetState.candidates.map(c => ({ ...c }))
        : currentStreetState.candidates,
    } : null,
    getVenueInteraction: () => null,
    getInteractionCandidate: () => null,
    getPlaceInteractionCandidate: () => currentPlaceCandidate,
  };

  const ctx = {
    window: windowNode,
    document: documentNode,
    performance: { now: () => nowMs },
    monotonicNowMs: () => nowMs,
    resolveUnifiedInteractionFrame,
    resolvePrimary,
    streetPlayControls,
    applyStreetActionPriority,
    pickPrimaryStreetAction,
    world,
    $: id => ({
      'street-life-actions': actions,
      'street-life-bar': bar,
      'street-life-line': line,
      world: worldEl,
    }[id] ?? new MockNode()),
    t: s => s,
    localizedText: o => o.zh,
    message: (strings, ...vals) => strings.reduce((acc, s, i) => acc + s + (vals[i] ?? ''), ''),
    explorationVisible: () => visibleExploration,
    appSuspended: false,
    graphicsPaused: false,
    preparedFood: null,
    phoneEconomy: null,
    taxiSession: null,
    fishingLoadout: null,
    SERVICE_SHOPS: [],
    MILK_TEA_BRANDS: [],
    NOODLE_SHOPS: [],
    teaCounters: [],
    noodleCounters: [],
    _foodPlayMod: null,
    loadGameplayModules: noop,
    taxiDisplay: () => null,
    economyLocationContext: () => ({ serviceShops: [], foodShops: [], atNightMarket: false }),
    getNightMarketStall: () => null,
    resolvePrimaryDeliveryInteractForCurrentFrame: () => null,
    streetButtonsKey: '',
    lastVenuePortalKey: '',
    lastUnifiedInteractionFrame: null,
    fishingPress: null,
    venueEntryGuard: {
      markInputReleased: noop,
      getState: () => ({ awaitRelease: false }),
    },
    updateFishingMeter: noop,
    updateInteractionHint: noop,
    syncDesktopKeyHintLayout: noop,
    syncTouchInteractButton: noop,
    toast: msg => notices.push(msg),
    streetAction: (...args) => { calls.push(args); return true; },
  };

  const streetControlsSrc = sliceBetween('function streetControls(', 'function fishingInput(');
  const inputAndSyncSrc = sliceBetween('function fishingInput(', 'function hasStandaloneTouchInteractTarget(')
    + sliceBetween('function syncStreetPlay(', 'function exitCurrentVenue(');

  runInNewContext(
    streetControlsSrc
    + inputAndSyncSrc
    + 'bindStreetActionInput((node,type,fn)=>node.events[type]=fn);'
    + 'function getLastInteractionResolution(){return lastInteractionResolution;}',
    ctx,
  );

  ctx.syncStreetPlay();

  const fire = (type, target = actions.children[0], props = {}) => {
    const e = {
      target,
      pointerType: 'touch',
      pointerId: 7,
      button: 0,
      clientX: 16,
      clientY: 16,
      preventDefault() { this.prevented = true; },
      ...props,
    };
    const handler = actions.events[type] ?? windowNode.events[type] ?? documentNode.events[type];
    assert.equal(typeof handler, 'function', `missing handler for ${type}`);
    handler(e);
    return e;
  };

  const tap = (control, props = {}) => {
    fire('pointerdown', control, props);
    fire('pointerup', control, props);
  };

  return {
    actions,
    bar,
    ctx,
    calls,
    notices,
    fire,
    tap,
    sync: () => ctx.syncStreetPlay(),
    getLastResolution: () => ctx.getLastInteractionResolution(),
    setNowMs: v => { nowMs = v; },
    advanceMs: dt => { nowMs += dt; },
    setPose: next => { currentPose = { ...currentPose, ...next }; },
    setStreetState: next => { currentStreetState = next; },
    setPlaceCandidate: next => { currentPlaceCandidate = next; },
    setExplorationVisible: v => { visibleExploration = v; },
    findButton: predicate => actions.children.find(predicate),
  };
}

test('tea kiosk coexisting with bench/stool keeps both buttons and dispatches tea order accurately', () => {
  const bench = { id: 'river-bench-1', interactionKind: 'river-bench', label: '江边长椅', x: realTea.x + 0.3, y: 0, z: realTea.z };
  const teaSpot = { ...realTea, interactionKind: 'tea-kiosk', kind: 'tea', serviceId: 'svc-wuyi-tea' };
  const f = createStreetFixture({
    streetState: {
      candidate: bench,
      candidates: [bench, teaSpot],
      spot: null,
      seat: null,
      order: { phase: 'idle' },
    },
    placeCandidate: { place: { kind: 'plastic-stool' }, anchor: { seatId: 'stool-1' } },
  });

  const teaBtn = f.findButton(b => b.dataset.streetAction === 'tea-menu');
  const benchBtn = f.findButton(b => b.dataset.streetAction === 'interact' && b.dataset.spotId === 'river-bench-1');
  const stoolBtn = f.findButton(b => b.dataset.streetAction === 'sit');
  assert.ok(teaBtn, 'tea button should be rendered alongside bench');
  assert.ok(benchBtn, 'bench button should remain rendered');
  assert.ok(stoolBtn, 'plastic stool sit button should remain rendered');
  assert.equal(teaBtn.dataset.spotId, 'wuyi-tea');
  assert.equal(teaBtn.dataset.targetId, 'street:wuyi-tea');
  assert.equal(teaBtn.dataset.serviceId, 'svc-wuyi-tea');

  f.tap(teaBtn);
  assert.deepEqual(f.calls, [['tea-menu', 'wuyi-tea', true, 'wuyi-tea']]);
  assert.deepEqual(f.notices, []);
});

test('secondary tea kiosk dispatches its own spotId and serviceId without hitting primary tea', () => {
  const teaA = { ...realTea, id: 'tea-a', label: '一号茶铺', interactionKind: 'tea-kiosk', kind: 'tea', serviceId: 'svc-a' };
  const teaB = { ...realTea, id: 'tea-b', label: '二号茶铺', interactionKind: 'tea-kiosk', kind: 'tea', serviceId: 'svc-b', x: realTea.x + 1.2 };
  const f = createStreetFixture({
    streetState: {
      candidate: teaA,
      candidates: [teaA, teaB],
      spot: null,
      seat: null,
      order: { phase: 'idle' },
    },
  });

  const btnB = f.findButton(b => b.dataset.streetAction === 'tea-menu' && b.dataset.spotId === 'tea-b');
  assert.ok(btnB, 'secondary tea button should exist');
  assert.equal(btnB.dataset.serviceId, 'svc-b');

  f.tap(btnB);
  assert.deepEqual(f.calls, [['tea-menu', 'tea-b', true, 'tea-b']]);
  assert.deepEqual(f.notices, []);
});

test('opening and closing smartphone/panels refreshes street bar immediately and allows instant tea order', () => {
  // Verify real app.mjs wires immediate syncStreetPlay on smartphone close and panel close.
  const phoneCloseSlice = sliceBetween("listen(shell,'close',()=>{", "listen(window,'resize',()=>{");
  assert.match(phoneCloseSlice, /syncStreetPlay\(\)/);
  const closePanelsSlice = sliceBetween('function closePanels(', 'function showPanel(');
  assert.match(closePanelsSlice, /syncStreetPlay\(\)/);

  const f = createStreetFixture();
  // Simulate panel/phone open for 1.2s (> 600ms TTL) then closing back to exploration.
  f.setExplorationVisible(false);
  f.sync();
  assert.equal(f.bar.hidden, true);
  f.advanceMs(1200);
  f.setExplorationVisible(true);
  f.sync();

  const teaBtn = f.findButton(b => b.dataset.streetAction === 'tea-menu');
  assert.ok(teaBtn);
  f.tap(teaBtn);
  assert.deepEqual(f.calls, [['tea-menu', 'wuyi-tea', true, 'wuyi-tea']]);
  assert.deepEqual(f.notices, []);
});

test('jumping and landing in front of tea kiosk allows immediate order before 100ms timer tick', () => {
  const f = createStreetFixture();
  const teaBtn = f.findButton(b => b.dataset.streetAction === 'tea-menu');
  assert.ok(teaBtn);

  // Player jumps (y rises) and lands after 750ms without waiting for periodic syncStreetPlay.
  f.setPose({ y: 1.4 });
  f.advanceMs(350);
  f.setPose({ y: 0 });
  f.advanceMs(400);

  f.tap(teaBtn);
  assert.deepEqual(f.calls, [['tea-menu', 'wuyi-tea', true, 'wuyi-tea']]);
  assert.deepEqual(f.notices, []);
});

test('low frame rate (>600ms frame gap) resyncs same still-valid tea candidate instead of false expiry', () => {
  const f = createStreetFixture();
  const teaBtn = f.findButton(b => b.dataset.streetAction === 'tea-menu');
  assert.ok(teaBtn);

  // 850ms passes without syncStreetPlay; old displayed binding TTL (600ms) is stale,
  // but the same tea kiosk is still live and executable in the world.
  f.advanceMs(850);
  f.tap(teaBtn);
  assert.deepEqual(f.calls, [['tea-menu', 'wuyi-tea', true, 'wuyi-tea']]);
  assert.deepEqual(f.notices, []);
  assert.equal(f.getLastResolution()?.action, 'street-interact');
});

test('long press while target switches rejects without dispatching the new target and preserves reason', () => {
  const teaA = { ...realTea, id: 'tea-a', label: '甲茶铺', interactionKind: 'tea-kiosk', kind: 'tea', serviceId: 'svc-a' };
  const teaB = { ...realTea, id: 'tea-b', label: '乙茶铺', interactionKind: 'tea-kiosk', kind: 'tea', serviceId: 'svc-b' };

  // Case A: target changes in live world before periodic syncStreetPlay runs.
  const f1 = createStreetFixture({
    streetState: { candidate: teaA, candidates: [teaA], spot: null, seat: null, order: { phase: 'idle' } },
  });
  const btnA1 = f1.findButton(b => b.dataset.spotId === 'tea-a');
  f1.fire('pointerdown', btnA1);
  f1.setStreetState({ candidate: teaB, candidates: [teaB], spot: null, seat: null, order: { phase: 'idle' } });
  f1.fire('pointerup', btnA1);
  assert.equal(f1.calls.length, 0);
  assert.equal(f1.notices.length, 1);
  assert.equal(f1.getLastResolution()?.reason, 'candidate-changed-refreshed');
  assert.ok(f1.findButton(b => b.dataset.spotId === 'tea-b'), 'stale button replaced with live tea-b immediately');
  assert.equal(f1.findButton(b => b.dataset.spotId === 'tea-a'), undefined);

  // Case B: syncStreetPlay runs during hold and replaces the button before pointerup.
  const f2 = createStreetFixture({
    streetState: { candidate: teaA, candidates: [teaA], spot: null, seat: null, order: { phase: 'idle' } },
  });
  const btnA2 = f2.findButton(b => b.dataset.spotId === 'tea-a');
  f2.fire('pointerdown', btnA2);
  f2.setStreetState({ candidate: teaB, candidates: [teaB], spot: null, seat: null, order: { phase: 'idle' } });
  f2.sync();
  f2.fire('pointerup', btnA2);
  assert.equal(f2.calls.length, 0);
  assert.equal(f2.notices.length, 1);
});

test('synthetic click after touch pointerup is deduplicated and dispatches exactly once', () => {
  const f1 = createStreetFixture();
  const teaBtn1 = f1.findButton(b => b.dataset.streetAction === 'tea-menu');
  assert.ok(teaBtn1);
  f1.tap(teaBtn1);
  f1.fire('click', teaBtn1, { pointerType: '', detail: 1 });
  assert.equal(f1.calls.length, 1);
  assert.deepEqual(f1.calls[0], ['tea-menu', 'wuyi-tea', true, 'wuyi-tea']);

  const f2 = createStreetFixture();
  const teaBtn2 = f2.findButton(b => b.dataset.streetAction === 'tea-menu');
  assert.ok(teaBtn2);
  f2.tap(teaBtn2);
  f2.fire('click', teaBtn2, { pointerType: 'touch', pointerId: 7, detail: 1 });
  assert.equal(f2.calls.length, 1);
  assert.deepEqual(f2.calls[0], ['tea-menu', 'wuyi-tea', true, 'wuyi-tea']);
});

test('walking out of range rejects with candidate-expired-refreshed and removes stale tea button immediately', () => {
  const f = createStreetFixture();
  const teaBtn = f.findButton(b => b.dataset.streetAction === 'tea-menu');
  assert.ok(teaBtn);

  // Player walks out of range and >600ms elapses before tap.
  f.setStreetState({ candidate: null, candidates: [], spot: null, seat: null, order: { phase: 'idle' } });
  f.advanceMs(900);
  f.tap(teaBtn);

  assert.equal(f.calls.length, 0);
  assert.equal(f.notices.length, 1);
  assert.equal(f.getLastResolution()?.reason, 'candidate-expired-refreshed');
  assert.equal(f.actions.children.length, 0, 'stale tea button must be removed immediately after rejection');
});

test('cancelRoute and quickTravel never restore nameless temporary targets while preserving named focus and delivery', async () => {
  const navFocusSrc = sliceBetween('const navigationFocus=(()=>{', 'let deliveryAutoAdvance=null;');
  const routeCancelSrc = sliceBetween('function hasItineraryRoute(', 'function quickTravelTarget(');
  const quickTravelSrc = sliceBetween('async function quickTravel(', 'function routeArrived(');

  function createNavFixture({ initialTracked = null, places = {}, initialDelivery = null } = {}) {
    let trackedTarget = initialTracked;
    const placeMap = new Map(Object.entries(places));
    const routeCard = new MockNode();
    const autoWalk = new MockNode();
    const ctx = {
      AbortController,
      planningPoi: null,
      route: null,
      pendingRoute: null,
      routePlanRequest: 0,
      quickTravelRequest: null,
      panelRevision: 1,
      selectedPoi: null,
      auto: false,
      taxiPassenger: false,
      friendsPanel: null,
      session: { panel: 'map-panel' },
      document: { hidden: false },
      visitSince: new Map(),
      $: id => id === 'route-card' ? routeCard : id === 'auto-walk' ? autoWalk : new MockNode(),
      visible: () => false,
      t: s => s,
      message: (strings, ...vals) => strings.reduce((acc, s, i) => acc + s + (vals[i] ?? ''), ''),
      toast: () => {},
      selectPoi: () => {},
      closePanels: () => {},
      syncUndergroundMapFocus: () => {},
      syncBikeControls: () => {},
      syncMapRouteBanner: () => {},
      updatePassport: () => {},
      saveProgress: () => {},
      clearDeliveryAutoAdvance: () => {},
      activityAllowed: () => true,
      hud: { update: () => {} },
      world: {
        setAutoWalk: () => {},
        setRoute: () => {},
        getState: () => ({ x: 0, y: 0, z: 0 }),
        getTravelState: () => ({ x: 0, y: 0, z: 0, mobility: { mode: 'walk' } }),
        quickTravelTo: async () => ({ ok: true }),
      },
      journey: {
        snapshot: () => ({ trackedTarget }),
        track: id => { trackedTarget = id; },
        exploration: { pause: () => {} },
      },
      experience: {
        get: id => placeMap.get(id) ?? null,
        registerPlace: p => {
          const entry = { id: p.id, name: p.name, world: p.world };
          placeMap.set(p.id, entry);
          return entry;
        },
      },
    };
    runInNewContext(navFocusSrc + routeCancelSrc + quickTravelSrc + ';globalThis.navigationFocus=navigationFocus;', ctx);
    if (initialDelivery) ctx.navigationFocus.selectDelivery(initialDelivery);
    return ctx;
  }

  // 1. Cancel normal route when tracked target is nameless -> cleared, no nameless focus restored.
  const c1 = createNavFixture({
    initialTracked: 'temp-1',
    places: { 'temp-1': { id: 'temp-1', name: '   ', world: { x: 10, z: 20 } } },
  });
  c1.navigationFocus.selectPlace({ id: 'temp-1', name: '   ', world: { x: 10, z: 20 } });
  c1.route = { requestPoi: { id: 'temp-1', name: '' } };
  c1.cancelRoute();
  assert.equal(c1.navigationFocus.snapshot().activeSource, 'none');
  assert.equal(c1.navigationFocus.snapshot().activeTarget, null);
  assert.equal(c1.journey.snapshot().trackedTarget, null);

  // 2. Cancel normal route when player has an independent named tracked place -> named place preserved.
  const c2 = createNavFixture({
    initialTracked: 'wuyi-sq',
    places: { 'wuyi-sq': { id: 'wuyi-sq', name: '五一广场', world: { x: 1, z: 2 } } },
  });
  c2.route = { requestPoi: { id: 'temp-2', name: '' } };
  c2.cancelRoute();
  assert.equal(c2.navigationFocus.snapshot().activeSource, 'place');
  assert.equal(c2.navigationFocus.snapshot().activeTarget?.name, '五一广场');

  // 3. Cancel normal route while an active delivery exists -> delivery focus preserved.
  const c3 = createNavFixture({
    initialTracked: 'temp-3',
    places: { 'temp-3': { id: 'temp-3', name: '', world: { x: 5, z: 6 } } },
    initialDelivery: { kind: 'handoff', routeId: 'del-1', name: '送达点 · 坡子街' },
  });
  c3.route = { requestPoi: { id: 'temp-3', name: '' } };
  c3.cancelRoute();
  assert.equal(c3.navigationFocus.snapshot().activeSource, 'delivery');
  assert.equal(c3.navigationFocus.snapshot().activeTarget?.name, '送达点 · 坡子街');
  assert.equal(c3.navigationFocus.snapshot().backgroundPlace, null);

  // 4. Quick travel to a nameless target -> lands cleanly without restoring nameless focus.
  const c4 = createNavFixture({
    initialTracked: 'temp-old',
    places: { 'temp-old': { id: 'temp-old', name: '', world: { x: 0, z: 0 } } },
  });
  const namelessPoi = { id: 'temp-qt', name: '  ', world: { x: 30, z: 40 } };
  c4.selectedPoi = namelessPoi;
  c4.navigationFocus.selectPlace({ id: 'temp-old', name: '', world: { x: 0, z: 0 } });
  await c4.quickTravel(namelessPoi, namelessPoi);
  assert.equal(c4.navigationFocus.snapshot().activeSource, 'none');
  assert.equal(c4.navigationFocus.snapshot().activeTarget, null);
  assert.equal(c4.journey.snapshot().trackedTarget, null);
});
