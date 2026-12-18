import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import streetLife from '../data/street-life.json' with {type: 'json'};
import {appBody} from './helpers/app-vm.mjs';
import {ledgerFixture} from './economy-app-integration.test.mjs';
import {createActivityCoordinator} from '../src/activity-coordinator.mjs';
import {createOverlayManager} from '../src/overlay-manager.mjs';
import {createPlaySession} from '../src/play-session.mjs';
import {createEconomyUi, formatCoins, formatEconomyError} from '../src/economy-ui.mjs';
import {createEconomyState, ECONOMY_CODES as economyCodes, economyResult} from '../src/economy-core.mjs';
import {createScooterSession} from '../src/scooter-session.mjs';
import {DEFAULT_FISHING_LOADOUT, FISHING_BAITS, FISHING_RODS, PRODUCTS, quoteProduct} from '../src/economy-catalog.mjs';
import {RENTAL_SHOPS} from '../src/rental-shop.mjs';
import {SERVICE_SHOPS, isNearServiceShop} from '../src/fashion-barber.mjs';
import {VENUES} from '../src/venue-registry.mjs';
import {createRiverPlay} from '../src/river-play.mjs';
import {createUndergroundMapFocusState, streetPlayControls, updateFishingMeter} from '../src/game-hud.mjs';
import {FOOD_RECIPES, NOODLE_STYLES} from '../src/food-play.mjs';
import {isWeatherMode} from '../src/city-weather.mjs';
import {vehicleSpec} from '../src/vehicle-contract.mjs';
import * as i18n from '../src/i18n.mjs';

const markup = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = appBody().replace(/import\('\.(\/[^']+)'\)/g, "loadModule('.$1')");

function createWp13Fixture({initialEconomy = createEconomyState(), worldOverrides = {}} = {}) {
  const ledger = ledgerFixture(initialEconomy);
  const document = new EventTarget();
  const window = new EventTarget();
  document.hidden = false;
  document.visibilityState = 'visible';
  document.hasFocus = () => true;
  document.pointerLockElement = null;
  document.exitPointerLock = () => {};

  class Element extends EventTarget {
    hidden = true;
    disabled = false;
    inert = false;
    dataset = {};
    options = [];
    elements = [];
    children = [];
    classList = {toggle() {}, add() {}, remove() {}};
    style = {};
    attributes = new Map();
    focus() { document.activeElement = this; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    prepend(...children) { this.children.unshift(...children); }
    get firstElementChild() { return this.children[0]; }
    contains(target) { return target === this || this.children.some(child => child.contains?.(target)); }
    closest(selector) {
      if (selector === 'button[data-street-action]' && this.dataset.streetAction) return this;
      return null;
    }
    querySelector(selector) { return selector === 'span' ? (this.label ??= new Element()) : null; }
    querySelectorAll() { return []; }
    setAttribute(key, value) { this.attributes.set(key, value); }
    getAttribute(key) { return this.attributes.get(key); }
    add(option) { this.options.push(option); }
  }

  const nodes = new Map([...markup.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new Element()]));
  const byId = id => nodes.get(id) ?? null;
  document.getElementById = byId;
  document.createElement = () => new Element();
  document.body = new Element();

  const session = createPlaySession();
  session.start();
  const overlayManager = createOverlayManager({doc: document, win: window, worldEl: byId('world')});
  const toasts = [];
  const inputClears = [];
  const defaultWorld = {
    getState: () => ({x: 0, y: 0, z: 0, mobility: {mode: 'walk'}, weather: 'clear'}),
    getTravelState: () => ({x: 0, y: 0, z: 0, mobility: {mode: 'walk'}}),
    getClockState: () => ({hour: 13, weather: 'clear'}),
    getInteractionCandidate: () => null,
    getPlaceInteractionCandidate: () => null,
    getStreetPlayState: () => ({spot: null, candidate: null, seat: null, order: {phase: 'idle'}, toys: {blocked: false}, river: {phase: 'idle'}}),
    getStreetToyState: () => ({equipment: {}}),
    getVenueInteraction: () => null,
    getRideDisplay: () => null,
    findNearbyStreetLife: () => [],
    actStreetPlay: () => false,
    applyStreetEconomyEffects() {},
    restoreStreetToyEquipment() {},
    setFishingLoadout() {},
    stopMovement() {},
    setAutoWalk() {},
    ...worldOverrides,
  };

  const api = runInNewContext(app + `
    world = worldMock;
    overlays = overlayManager;
    input = { clear() { inputClears.push(true); } };
    playerAppearance = { body: 'default' };
    syncPhotoFilter = () => {};
    toast = message => { toasts.push(String(message)); };
    overlays.registerInputReset(reason => {
      input.clear();
      if (reason !== 'activity-change' || activities?.getSnapshot().mode !== 'fishing') finishFishingPress({ cancel: true });
      scooterSession?.resetMotion();
      world.stopMovement({ preserveDismount: true });
      if (document.pointerLockElement) document.exitPointerLock();
    });
    ({
      bindEconomy, streetControls, streetAction, syncStreetPlay, syncMotionActivity,
      handleAction, commitEconomyAction, commitFishingAction, economyLocationContext,
      showPanel, closePanels,
      get activities() { return activities; },
      get scooter() { return scooterSession; },
      get fishingPress() { return fishingPress; },
      bindStreetInput() {
        bindStreetActionInput((target, type, fn, options) => target.addEventListener(type, fn, options));
      },
      click(action, sku) { return economyUi.handleAction(action, sku); },
      close() {
        economyDisposed = true;
        economyUi?.dispose();
        scooterSession?.dispose();
        overlayManager.dispose();
        activities?.dispose();
      },
    });
  `, {
    ...i18n, document, window, performance, URLSearchParams, location: {search: ''},
    createActivityCoordinator,
    createPlaySession: () => session,
    createDialoguePicker: () => null,
    createArrivalBannerTracker: () => ({update() {}}),
    openEconomyStore: ledger.open,
    createEconomyUi: options => createEconomyUi({...options, doc: document}),
    createScooterSession,
    isWeatherMode, vehicleSpec,
    economyCodes, economyResult, formatCoins, formatEconomyError,
    DEFAULT_FISHING_LOADOUT, PRODUCTS, streetPlayControls, updateFishingMeter,
    createUndergroundMapFocusState, FOOD_RECIPES, NOODLE_STYLES, RENTAL_SHOPS,
    SERVICE_SHOPS, isNearServiceShop,
    worldMock: defaultWorld, overlayManager, inputClears, toasts,
    Option: class { constructor(label, value) { Object.assign(this, {label, value}); } },
    encodePlayerAppearance: () => undefined,
    setTimeout: () => 0, clearTimeout() {},
    focusModal() {}, restoreModalFocus(target) { target?.focus(); },
  });

  return {api, ledger, document, window, byId, toasts, inputClears, overlayManager, world: defaultWorld};
}

test('BP1: wuyi-fashion service branch preserves nearby plastic-stool sit button without key conflict', async t => {
  const wuyiTea = streetLife.spots.find(spot => spot.id === 'wuyi-tea');
  assert.ok(wuyiTea, 'wuyi-tea spot must exist');
  const pose = {x: wuyiTea.x, y: 0, z: wuyiTea.z, mobility: {mode: 'walk'}};
  let seat = null;
  const f = createWp13Fixture({
    worldOverrides: {
      getState: () => ({...pose, weather: 'clear'}),
      getTravelState: () => pose,
      findNearbyStreetLife: () => [{...wuyiTea, y: 0}],
      getPlaceInteractionCandidate: () => ({
        place: {kind: 'plastic-stool', id: 'wuyi-tea:stool:0'},
        anchor: {seatId: 'wuyi-tea:stool:0'},
      }),
      getStreetPlayState: () => ({
        spot: null, candidate: null, seat, order: {phase: 'idle'}, toys: {blocked: false}, river: {phase: 'idle'},
      }),
      actStreetPlay(action, value) {
        if (action === 'sit' && value === 'wuyi-tea:stool:0') { seat = {seatId: value}; return true; }
        if (action === 'stand') { seat = null; return true; }
        return false;
      },
    },
  });
  t.after(() => f.api.close());
  await f.api.bindEconomy();

  // Confirm wuyi-fashion is active in commerce.serviceShops
  assert.ok(f.api.economyLocationContext().serviceShops.includes('wuyi-fashion'));

  f.api.syncStreetPlay();
  const actionButtons = f.byId('street-life-actions').children;
  const serviceBtn = actionButtons.find(btn => btn.dataset.streetAction === 'service-shop' && btn.dataset.value === 'wuyi-fashion');
  const sitBtn = actionButtons.find(btn => btn.dataset.streetAction === 'sit' && btn.dataset.value === 'wuyi-tea:stool:0');
  assert.ok(serviceBtn, 'service-shop button for wuyi-fashion should be rendered');
  assert.ok(sitBtn, 'sit button for plastic stool should not be masked by wuyi-fashion early return');

  // Verify no key conflict: only one button has key:true
  const controls = f.api.streetControls(f.world.getStreetPlayState());
  assert.equal(controls.buttons.filter(b => b.key).length, 1);
  assert.equal(controls.buttons.find(b => b.action === 'sit')?.key, undefined);

  // Sitting switches controls to stand
  assert.equal(f.api.streetAction('sit', 'wuyi-tea:stool:0'), true);
  assert.equal(seat?.seatId, 'wuyi-tea:stool:0');
  const seatedButtons = f.byId('street-life-actions').children;
  assert.ok(seatedButtons.some(btn => btn.dataset.streetAction === 'stand'));
});

test('BP2: taiping-dealership indoor purchase credits inventory.scooter and allows swap_vehicle without weakening other mutexes', async t => {
  const dealership = VENUES.find(v => v.id === 'taiping-dealership');
  const teaVenue = VENUES.find(v => v.id === 'youlan-tea');
  const taipingShop = RENTAL_SHOPS.find(s => s.id === 'taiping-rental');
  assert.ok(dealership && teaVenue && taipingShop);

  let activeVenue = null;
  let atStation = false;
  let issuedToken = null;
  const staged = [];
  const startBalance = Math.ceil(PRODUCTS.scooter.price * 1.2);

  const f = createWp13Fixture({
    initialEconomy: {...createEconomyState(), balance: startBalance},
    worldOverrides: {
      getVenueInteraction: () => activeVenue
        ? {venue: activeVenue, inside: true, station: atStation ? activeVenue.stations[0] : null, atExit: !atStation}
        : {venue: dealership, inside: false},
      enterVenue(portalId) {
        if (portalId === dealership.portalId) { activeVenue = dealership; return true; }
        if (portalId === teaVenue.portalId) { activeVenue = teaVenue; return true; }
        return false;
      },
      exitVenue() {
        if (!activeVenue) return false;
        activeVenue = null;
        atStation = false;
        issuedToken = null;
        return true;
      },
      issueVenueServiceToken(stationId) {
        if (!activeVenue || !atStation) return null;
        issuedToken = {venueId: activeVenue.id, stationId};
        return issuedToken;
      },
      venueServicePosition(token) {
        if (!token || token !== issuedToken || !activeVenue) return null;
        return {id: activeVenue.anchorId, x: taipingShop.x, y: 0, z: taipingShop.z};
      },
      findDealership(kind, pos) {
        if (!pos) return null;
        return taipingShop;
      },
      stageDealerVehicle(shopId, kind, loadout) {
        staged.push({shopId, kind, loadout});
        return true;
      },
    },
  });
  t.after(() => f.api.close());
  await f.api.bindEconomy();

  // 1. Enter taiping-dealership -> activities enters 'indoor'
  assert.equal(f.api.streetAction('venue-enter', dealership.portalId), true);
  assert.equal(f.api.activities.getSnapshot().mode, 'indoor');

  // 2. Approach sales counter and open counter service -> issues venueServiceToken
  atStation = true;
  assert.equal(f.api.streetAction('venue-service', 'sales'), true);
  assert.equal(f.api.economyLocationContext().atDealer, true);

  // 3. Purchase scooter at real price -> inventory.scooter === 1, balance deducted by PRODUCTS.scooter.price
  const buy = await f.api.click('purchase', 'scooter');
  assert.equal(buy.ok, true, `expected scooter purchase ok, got ${JSON.stringify(buy)}`);
  assert.equal(f.ledger.read().inventory.scooter, 1);
  assert.equal(f.ledger.read().balance, startBalance - quoteProduct('scooter'));
  assert.equal(staged.length, 1);
  assert.equal(staged[0].shopId, 'taiping-rental');
  assert.equal(staged[0].kind, 'scooter');

  // 4. Select scooter & bike inside taiping-dealership must succeed (not activity_busy)
  const selectScooter = await f.api.handleAction('vehicle-select', 'scooter');
  assert.equal(selectScooter.ok, true, `expected vehicle-select scooter ok, got ${JSON.stringify(selectScooter)}`);
  const selectBike = await f.api.handleAction('vehicle-select', 'bike');
  assert.equal(selectBike.ok, true);
  const reselectScooter = await f.api.handleAction('vehicle-select', 'scooter');
  assert.equal(reselectScooter.ok, true);

  // 5. Non-swap actions (e.g. boarding/riding) remain blocked inside dealership
  assert.equal(f.api.activities.guardAction('board').ok, false);

  // 6. Direct world.exitVenue + syncMotionActivity cleanly exits indoor mode
  assert.equal(f.world.exitVenue(), true);
  f.api.syncMotionActivity();
  assert.equal(f.api.activities.getSnapshot().mode, 'walk');

  // 7. Safety mutex: inside a non-dealership venue (youlan-tea), vehicle-select MUST stay blocked
  activeVenue = teaVenue;
  atStation = true;
  f.api.activities.enter('indoor');
  assert.equal(f.api.economyLocationContext().atDealer, false);
  const blockedInTea = await f.api.handleAction('vehicle-select', 'scooter');
  assert.equal(blockedInTea.ok, false);
  assert.equal(blockedInTea.code, 'activity_busy');

  // 8. Safety mutex: during driving or fishing, vehicle-select MUST stay blocked
  f.api.activities.exit('indoor');
  f.api.activities.enter('driving');
  const blockedDriving = await f.api.handleAction('vehicle-select', 'scooter');
  assert.equal(blockedDriving.ok, false);
  assert.equal(blockedDriving.code, 'activity_busy');
});

test('BP3: holding KeyE at dufu-fishing enters charging without activity-change reset cancelling it, and preserves requirePaidGear redline', async t => {
  const dufu = streetLife.spots.find(spot => spot.id === 'dufu-fishing');
  assert.ok(dufu, 'dufu-fishing spot must exist');
  const gearCost = quoteProduct('bamboo-rod') + quoteProduct('plain-bait-pack');

  function makeFishingRig(initialBalance) {
    const river = createRiverPlay({rng: () => 0.1});
    let loadout = {...DEFAULT_FISHING_LOADOUT};
    let sequence = 0;
    const castWrites = [];
    const f = createWp13Fixture({
      initialEconomy: {...createEconomyState(), balance: initialBalance},
      worldOverrides: {
        findNearbyStreetLife: () => [{id: 'wuyi-tea', kind: 'tea', x: 0, y: 0, z: 0}],
        getStreetPlayState: () => {
          const state = river.getState();
          return {
            spot: state.spot,
            candidate: state.spot ? null : dufu,
            seat: null,
            order: {phase: 'idle'},
            toys: {blocked: false},
            river: state,
          };
        },
        setFishingLoadout(next) { loadout = next; },
        actStreetPlay(action) {
          if (action === 'exit' || action === 'charge-cancel') { river.exit(); return true; }
          if (action === 'charge-start' || action === 'cast') {
            if (!river.getState().spot) river.enter(dufu);
          }
          if (action === 'cast') {
            const castId = `cast:wp13-${++sequence}`;
            castWrites.push(f.api.commitFishingAction('beginFishingCast', {
              castId, rodSku: loadout.rodSku, baitSku: loadout.baitSku,
            }).then(res => {
              if (res.ok) {
                river.act('cast', {
                  castId,
                  rodEffects: FISHING_RODS[loadout.rodSku].effect,
                  baitEffects: FISHING_BAITS[loadout.baitSku].effect,
                });
              }
              return res;
            }));
            return true;
          }
          river.act(action);
          return true;
        },
      },
    });
    f.api.bindStreetInput();
    const keyEvent = (type, extra = {}) => {
      const event = new Event(type, {cancelable: true});
      Object.assign(event, {code: 'KeyE', ...extra});
      f.window.dispatchEvent(event);
      return event;
    };
    return {f, river, castWrites, keyEvent};
  }

  // Case A: Player has paid rod + bait -> KeyE down enters charging (NOT reset back to idle), KeyE up casts!
  const paid = makeFishingRig(gearCost);
  t.after(() => paid.f.api.close());
  await paid.f.api.bindEconomy();
  assert.equal((await paid.f.api.click('purchase', 'bamboo-rod')).ok, true);
  assert.equal((await paid.f.api.click('purchase', 'plain-bait-pack')).ok, true);
  assert.equal((await paid.f.api.click('select-rod', 'bamboo-rod')).ok, true);
  assert.equal((await paid.f.api.click('select-bait', 'plain-bait-pack')).ok, true);
  paid.f.api.syncStreetPlay();

  const down = paid.keyEvent('keydown');
  assert.equal(down.defaultPrevented, true);
  assert.equal(paid.f.api.activities.getSnapshot().mode, 'fishing');
  assert.equal(paid.river.getState().phase, 'charging', 'KeyE keydown must stay in charging after activities.enter(fishing)');

  paid.river.update(0.4);
  assert.equal(paid.river.getState().phase, 'charging');

  const up = paid.keyEvent('keyup');
  assert.equal(up.defaultPrevented, true);
  assert.equal(paid.castWrites.length, 1);
  assert.equal((await paid.castWrites[0]).ok, true);
  assert.equal(paid.river.getState().phase, 'casting');

  // Case B: Non-activity reset (blur) while charging STILL cancels cleanly
  paid.river.exit();
  paid.f.api.syncMotionActivity();
  paid.keyEvent('keydown');
  assert.equal(paid.river.getState().phase, 'charging');
  paid.f.overlayManager.resetAllInputs('blur');
  assert.equal(paid.river.getState().phase, 'idle');

  // Case C: Zero paid gear -> KeyE down charges, KeyE up is blocked by requirePaidGear:true with INSUFFICIENT_STOCK
  const free = makeFishingRig(0);
  t.after(() => free.f.api.close());
  await free.f.api.bindEconomy();
  free.f.api.syncStreetPlay();

  free.keyEvent('keydown');
  assert.equal(free.river.getState().phase, 'charging');
  free.keyEvent('keyup');
  assert.equal(free.castWrites.length, 1);
  const castRes = await free.castWrites[0];
  assert.equal(castRes.ok, false);
  assert.equal(castRes.code, economyCodes.INSUFFICIENT_STOCK);
  assert.notEqual(free.river.getState().phase, 'casting');
});
