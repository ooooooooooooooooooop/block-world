import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {DELIVERY_ROUTES} from '../src/delivery-routes.mjs';
import {createGameHud, createRideHud, deliveryHudTarget, deliveryMapMarker} from '../src/game-hud.mjs';
import {DEFAULT_LOCALE, setLocale, t} from '../src/i18n.mjs';
import {SCOOTER_DOM_IDS} from '../src/scooter-contract.mjs';

function mockHudDocument() {
  const nodes = new Map();
  return {
    getElementById(id) {
      if (!nodes.has(id)) {
        const attrs = new Map();
        const listeners = new Map();
        nodes.set(id, {
          hidden:true, innerHTML:'', textContent:'',
          setAttribute: (name, value) => attrs.set(name, value),
          getAttribute: name => attrs.get(name),
          addEventListener(type, fn, {signal}) {
            listeners.set(type, fn);
            signal.addEventListener('abort', () => listeners.delete(type));
          },
          click: (target = null) => listeners.get('click')?.({target}),
        });
      }
      return nodes.get(id);
    },
  };
}

test('frozen scooter IDs appear once and both optional touch actions start hidden', async () => {
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const id of SCOOTER_DOM_IDS) {
    assert.equal(Array.from(index.matchAll(new RegExp(`\\bid="${id}"`, 'g'))).length, 1, id);
  }
  for (const id of ['touch-brake','touch-wheelie']) {
    assert.match(index, new RegExp(`<button id="${id}"[^>]+\\bhidden\\b`));
  }
});

test('brake is available while riding, wheelie is scooter-only, and both hide in photo mode or on dismount', () => {
  const doc = mockHudDocument();
  const hud = createRideHud({doc});
  const brake = doc.getElementById('touch-brake'), wheelie = doc.getElementById('touch-wheelie');
  for (const [mode, vehicleKind, photoMode, expected] of [
    ['walk','scooter',false,[true,true]], ['ride','bike',false,[false,true]],
    ['ride','scooter',false,[false,false]], ['ride','scooter',true,[true,true]],
    ['stopping','scooter',false,[true,true]],
  ]) {
    hud.update({mobility:{mode, vehicleKind}, photoMode});
    assert.deepEqual([brake.hidden, wheelie.hidden], expected);
  }
  hud.dispose();
});

test('game HUD shows and expires the local drink status in both languages', () => {
  const previousDocument = globalThis.document;
  const doc = mockHudDocument();
  const line = doc.getElementById('drink-status');
  delete doc.getElementById('delivery-toggle').getAttribute;
  let drink = {status:null, statusRemainingMs:0};
  globalThis.document = doc;
  try {
    const hud = createGameHud({world:{getStreetToyState:() => drink}, getJourney:() => null});
    try {
      setLocale(DEFAULT_LOCALE);
      hud.update({});
      assert.equal(line.hidden, true);

      for (const [status, zh, en] of [
        ['warm', '鲜奶茶余韵 · 剩 2s', 'Milk tea warmth · 2s left'],
        ['cool', '冰饮清爽 · 剩 2s', 'Iced drink chill · 2s left'],
      ]) {
        drink = {status, statusRemainingMs:1001};
        setLocale(DEFAULT_LOCALE);
        hud.update({});
        assert.equal(line.hidden, false);
        assert.equal(line.textContent, zh);
        setLocale('en');
        hud.update({});
        assert.equal(line.textContent, en);
      }

      drink.statusRemainingMs = 1;
      hud.update({});
      assert.equal(line.textContent, 'Iced drink chill · 1s left');
      drink.statusRemainingMs = 0;
      hud.update({});
      assert.equal(line.hidden, true);
      assert.equal(line.textContent, '');
    } finally {
      hud.dispose();
    }
  } finally {
    setLocale(DEFAULT_LOCALE);
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('delivery offers, directional status, hide, retry, hand-off and cancellation use real route state', () => {
  const doc = mockHudDocument();
  const route = DELIVERY_ROUTES[0];
  const state = {...route.pickup};
  const calls = [];
  let delivery = {offers:[route]};
  const hud = createRideHud({
    doc, getDeliveryState: () => delivery,
    onDeliveryAction: (...args) => calls.push(args),
  });
  const get = id => doc.getElementById(id);
  hud.update(state);
  assert.equal(get('delivery-board').hidden, false);
  assert.equal(get('delivery-details').hidden, true);
  get('delivery-toggle').click();
  assert.match(get('delivery-offers').innerHTML, /福庆街/);
  get('delivery-offers').click({closest: () => ({dataset:{deliveryRoute:route.routeId}})});
  const run = {status:'active', routeId:route.routeId, runId:'order-1', nextCheckpoint:0};
  delivery = {run};
  const target = hud.update(state);
  assert.equal(target.point, route.checkpoints[0]);
  assert.equal(target.destination, route.checkpoints.at(-1));
  assert.equal(get('delivery-details').hidden, true);
  assert.match(get('delivery-status').textContent, /福庆街途经点 · .+ · \d+ 米/);
  assert.equal(get('delivery-action').hidden, true);
  get('delivery-toggle').click();
  get('delivery-direction').click();
  assert.equal(get('delivery-status').hidden, true);
  assert.equal(hud.update(state), null);
  get('delivery-direction').click();
  delivery = {run, advancePending:true};
  hud.update(state);
  get('delivery-action').click();
  delivery = {run:{...run, nextCheckpoint:route.checkpoints.length}, canComplete:true};
  assert.equal(hud.update(state).point, route.checkpoints.at(-1));
  get('delivery-action').click();
  get('delivery-cancel').click();
  assert.deepEqual(calls, [['begin',route.routeId],['retry','order-1'],['complete','order-1'],['cancel','order-1']]);
  hud.dispose();
});

test('English delivery panel localizes all orders, waypoints, drop-offs and rewards', () => {
  const doc = mockHudDocument();
  const offers = doc.getElementById('delivery-offers');
  const status = doc.getElementById('delivery-status');
  const route = DELIVERY_ROUTES[0];
  let delivery = {offers:DELIVERY_ROUTES};
  const hud = createRideHud({doc, getDeliveryState: () => delivery});
  try {
    setLocale('en');
    hud.update(route.pickup);
    doc.getElementById('delivery-toggle').click();
    for (const name of ['Fuqing Street', 'Yichang Street', 'Xuetangpo Road']) {
      assert.match(offers.innerHTML, new RegExp(`Take order: ${name} · \\d+ m · \\d+ Changsha Coins`));
    }
    assert.doesNotMatch(offers.innerHTML, /\p{Script=Han}/u);

    const run = {status:'active', routeId:route.routeId, runId:'order-1', nextCheckpoint:0};
    delivery = {run};
    hud.update(route.pickup);
    assert.match(status.textContent, /^Fuqing Street waypoint · /);
    assert.doesNotMatch(status.textContent, /\p{Script=Han}/u);

    delivery = {run:{...run, nextCheckpoint:route.checkpoints.length - 1}};
    hud.update(route.pickup);
    assert.match(status.textContent, /^Fuqing Street drop-off · /);
    assert.doesNotMatch(status.textContent, /\p{Script=Han}/u);

    delivery = {completed:{reward:route.reward}};
    hud.update(route.pickup);
    assert.equal(status.textContent, `Delivery complete. Earned ${route.reward} Changsha Coins.`);
  } finally {
    hud.dispose();
    setLocale(DEFAULT_LOCALE);
  }
});

test('delivery markers keep offscreen destinations inside the minimap', () => {
  const project = (x,z) => [x,z];
  const offMap = deliveryMapMarker(project,{x:260,z:-50},80);
  assert.equal(offMap.x,70);
  assert.equal(offMap.offMap,true);
  assert.ok(offMap.y > 10 && offMap.y < 70);
  assert.deepEqual(deliveryMapMarker(project,{x:45,z:40},80),{x:45,y:40,angle:0,offMap:false});
});

test('incoming challenges stay out of the HUD until accepted and English covers delivery and challenge states', () => {
  const doc = mockHudDocument();
  const route = DELIVERY_ROUTES[0];
  const calls = [];
  const card = doc.getElementById('ride-challenge');
  const button = doc.getElementById('ride-challenge-action');
  const status = doc.getElementById('ride-challenge-status');
  let race = {challengeId:'race-1', participantIds:['other','me'], selfId:'me', status:'invited', route:{id:route.routeId}};
  const hud = createRideHud({doc, getRideChallenge: () => race, onRideChallengeAction: (...args) => calls.push(args)});
  try {
    setLocale('en');
    for (const offer of DELIVERY_ROUTES) {
      assert.doesNotMatch(t(offer.name) + t(offer.experience), /\p{Script=Han}/u);
      const target = deliveryHudTarget(offer.pickup, {status:'active', routeId:offer.routeId, nextCheckpoint:0}, offer);
      assert.doesNotMatch(target.line, /\p{Script=Han}/u);
    }
    hud.update({});
    assert.equal(card.hidden,true);
    race = {...race,status:'declined'};
    hud.update({});
    assert.equal(card.hidden,true);
    race = {...race,status:'staging'};
    hud.update({});
    assert.equal(card.hidden,false);
    button.click();
    assert.deepEqual(calls,[['cancel','race-1']]);
    for (const phase of ['racing','cancelled','left','expired','finished']) {
      race = {...race, status:phase, riders:[{peerId:'me',timeMs:9230}], winnerId:'me'};
      hud.update({});
      assert.equal(card.hidden,false);
      assert.doesNotMatch(status.textContent + button.textContent,/\p{Script=Han}/u);
    }
    assert.match(status.textContent,/9.23 s · You won/);
    button.click();
    assert.equal(card.hidden,true);
    race = {...race,challengeId:'race-2', participantIds:['me','other'],status:'invited'};
    hud.update({});
    assert.equal(card.hidden,false);
    assert.match(status.textContent,/invite sent/);
  } finally {
    hud.dispose();
    setLocale(DEFAULT_LOCALE);
  }
});
