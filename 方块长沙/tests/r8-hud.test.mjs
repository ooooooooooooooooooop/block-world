import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRideHud,
  deliveryHudTarget,
  deliveryPickupTarget,
  streetPlayControls,
} from '../src/game-hud.mjs';
import { getDeliveryRoute } from '../src/delivery-routes.mjs';
import { DEFAULT_LOCALE, setLocale } from '../src/i18n.mjs';

function createStructuredHudDoc() {
  const nodes = new Map();
  let createElementCount = 0;

  const makeElement = (tagName, id = '') => {
    const attrs = new Map();
    const listeners = new Map();
    let text = '';
    const node = {
      tagName: tagName.toUpperCase(),
      id,
      hidden: false,
      innerHTML: '',
      dataset: {},
      children: [],
      childNodes: [],
      get textContent() {
        if (this.childNodes.length > 0) {
          return this.childNodes.map(c => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
        }
        return text;
      },
      set textContent(value) {
        text = String(value ?? '');
        if (this.childNodes.length > 0) {
          this.childNodes = [];
          this.children = [];
        }
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
        if (name.startsWith('data-')) {
          const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          this.dataset[camel] = String(value);
        }
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      toggleAttribute(name, force) {
        const next = force ?? !attrs.has(name);
        if (next) attrs.set(name, '');
        else attrs.delete(name);
        return next;
      },
      replaceChildren(...items) {
        this.childNodes = [...items];
        this.children = items.filter(item => item.nodeType !== 3);
      },
      appendChild(item) {
        this.childNodes.push(item);
        if (item.nodeType !== 3) this.children.push(item);
        return item;
      },
      querySelector(selector) {
        const match = /^\[data-r8-nav="([^"]+)"\]$/.exec(selector);
        if (!match) return null;
        return this.children.find(child => child.getAttribute('data-r8-nav') === match[1]) ?? null;
      },
      addEventListener(type, fn, opts) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
        opts?.signal?.addEventListener?.('abort', () => listeners.get(type)?.delete(fn));
      },
      click(target = node) {
        for (const fn of [...(listeners.get('click') ?? [])]) {
          fn({ target });
        }
      },
      contains() { return false; },
      closest() { return null; },
      focus() {},
    };
    return node;
  };

  for (const id of [
    'delivery-board', 'delivery-toggle', 'delivery-details', 'delivery-status',
    'delivery-feedback', 'delivery-offers', 'delivery-cancel', 'delivery-direction',
    'delivery-action', 'ride-challenge', 'ride-challenge-status', 'ride-challenge-action',
    'touch-brake', 'touch-wheelie',
  ]) {
    nodes.set(id, makeElement(id === 'delivery-status' ? 'span' : 'div', id));
  }

  return {
    getElementById(id) { return nodes.get(id) ?? null; },
    createElement(tag) {
      createElementCount += 1;
      return makeElement(tag);
    },
    createTextNode(initial = '') {
      return { nodeType: 3, nodeValue: String(initial) };
    },
    get createElementCount() { return createElementCount; },
    activeElement: null,
  };
}

test('deliveryPickupTarget builds compact primaryLine and separate secondaryLine across ground, underground, and long bilingual names', () => {
  const baseRoute = getDeliveryRoute('wuyi-walk-starter');
  assert.ok(baseRoute?.pickup);
  const longRoute = {
    ...baseRoute,
    name: '五一广场街口超长测试商铺东门短单',
  };
  const px = longRoute.pickup.x;
  const pz = longRoute.pickup.z;

  // Player 63m east of pickup, facing south-east (yaw = 3*PI/4) so due-west pickup is back-right
  const ground = deliveryPickupTarget({ x: px + 63, y: longRoute.pickup.y, z: pz, yaw: 3 * Math.PI / 4 }, longRoute);
  assert.equal(ground.primaryLine, '地面取货 · 右后方 · 西 · 63m');
  assert.equal(ground.secondaryLine, '五一广场街口超长测试商铺东门短单取货点');
  assert.doesNotMatch(ground.primaryLine, /超长测试商铺/);
  assert.match(ground.line, /五一广场街口超长测试商铺东门短单取货点 · 地面取货 · 右后方 · 西 · 直线 63 米/);

  // Underground / sunken / stairs all surface compact return-to-street primaryLine
  for (const level of ['underground', 'sunken', 'stairs']) {
    const info = deliveryPickupTarget(
      { x: px + 63, y: 56.2, z: pz, yaw: 3 * Math.PI / 4 },
      longRoute,
      { location: { level, spaceId: 'wuyi-portal-6C' } },
    );
    assert.equal(info.primaryLine, '请回地面 · 右后方 · 63m');
    assert.equal(info.secondaryLine, '五一广场街口超长测试商铺东门短单取货点');
  }

  // Underground without yaw falls back to compass direction instead of fabricating relative direction
  const ugNoYaw = deliveryPickupTarget(
    { x: px + 63, y: 56.2, z: pz },
    longRoute,
    { location: { level: 'underground', spaceId: 'wuyi-portal-6C' } },
  );
  assert.equal(ugNoYaw.primaryLine, '请回地面 · 西 · 63m');

  // Non-ground route omits 地面取货 tag
  const customUg = { routeId: 'custom-ug', name: '地下通道测试店', surface: false, pickup: { x: px, y: 56, z: pz } };
  const nonGround = deliveryPickupTarget({ x: px + 20, y: 56, z: pz, yaw: -Math.PI / 2 }, customUg);
  assert.equal(nonGround.primaryLine, '取货 · 正前方 · 西 · 20m');
  assert.equal(nonGround.secondaryLine, '地下通道测试店取货点');

  // English locale with long shop name has zero Han characters and keeps primaryLine compact
  try {
    setLocale('en');
    const enRoute = {
      ...getDeliveryRoute('fuqing-street'),
      name: 'Wuyi Square East Corner Very Long Milk Tea & Snacks Shop',
    };
    const enGround = deliveryPickupTarget(
      { x: enRoute.pickup.x + 1250, y: enRoute.pickup.y, z: enRoute.pickup.z, yaw: 3 * Math.PI / 4 },
      enRoute,
    );
    assert.equal(enGround.primaryLine, 'Street pickup · Back-right · W · 1.3km');
    assert.equal(enGround.secondaryLine, 'Wuyi Square East Corner Very Long Milk Tea & Snacks Shop pickup');
    assert.doesNotMatch(`${enGround.primaryLine} ${enGround.secondaryLine} ${enGround.line}`, /\p{Script=Han}/u);

    const enUg = deliveryPickupTarget(
      { x: enRoute.pickup.x + 63, y: enRoute.pickup.y - 6, z: enRoute.pickup.z, yaw: 3 * Math.PI / 4 },
      enRoute,
      { location: { level: 'underground', spaceId: 'wuyi-portal-6C' } },
    );
    assert.equal(enUg.primaryLine, 'Return to street · Back-right · 63m');
    assert.doesNotMatch(`${enUg.primaryLine} ${enUg.secondaryLine} ${enUg.line}`, /\p{Script=Han}/u);
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test('deliveryHudTarget emits structured primaryLine and secondaryLine for waypoints and drop-offs while preserving line', () => {
  const route = getDeliveryRoute('fuqing-street');
  assert.ok(route?.checkpoints?.length >= 2);
  const wp = route.checkpoints[0];
  const drop = route.checkpoints.at(-1);

  const wpTarget = deliveryHudTarget(
    { x: wp.x, y: wp.y, z: wp.z + 85, yaw: 0 },
    { status: 'active', routeId: route.routeId, nextCheckpoint: 0 },
    route,
  );
  assert.equal(wpTarget.primaryLine, '途经 · 正前方 · 北 · 85m');
  assert.equal(wpTarget.secondaryLine, '福庆街途经点');
  assert.match(wpTarget.line, /^福庆街途经点 · 北 · 85 米$/);

  const dropTarget = deliveryHudTarget(
    { x: drop.x - 120, y: drop.y, z: drop.z },
    { status: 'active', routeId: route.routeId, nextCheckpoint: route.checkpoints.length - 1 },
    route,
  );
  assert.equal(dropTarget.relativeDirection, '');
  assert.equal(dropTarget.primaryLine, '交货 · 东 · 120m');
  assert.equal(dropTarget.secondaryLine, '福庆街交货点');
  assert.match(dropTarget.line, /^福庆街交货点 · 东 · 120 米$/);

  try {
    setLocale('en');
    const enDrop = deliveryHudTarget(
      { x: drop.x, y: drop.y, z: drop.z + 40, yaw: 0 },
      { status: 'active', routeId: route.routeId, nextCheckpoint: route.checkpoints.length - 1 },
      route,
    );
    assert.equal(enDrop.primaryLine, 'Drop-off · Ahead · N · 40m');
    assert.equal(enDrop.secondaryLine, 'Fuqing Street drop-off');
    assert.doesNotMatch(`${enDrop.primaryLine} ${enDrop.secondaryLine} ${enDrop.line}`, /\p{Script=Han}/u);
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test('createRideHud renders stable data-r8-nav primary/secondary nodes without per-frame DOM rebuilds and syncs pickup marker', () => {
  const doc = createStructuredHudDoc();
  const route = getDeliveryRoute('wuyi-walk-starter');
  const markerEvents = [];
  let currentLevel = null;
  let delivery = {
    loading: false,
    offers: [{ ...route, pickupDistance: 63, canPickup: false, pickupState: 'far' }],
  };

  const hud = createRideHud({
    doc,
    getDeliveryState: () => delivery,
    getPlayerLocation: () => ({ level: currentLevel, spaceId: currentLevel ? 'wuyi-portal-6C' : null }),
    onPickupMarkerChange: payload => markerEvents.push(payload),
  });

  const status = doc.getElementById('delivery-status');
  const state = { x: route.pickup.x + 63, y: route.pickup.y, z: route.pickup.z, yaw: 3 * Math.PI / 4 };
  hud.update(state);
  assert.equal(status.hidden, true);
  assert.equal(markerEvents.length, 0);

  // Locate far pickup -> mounts primary and secondary nodes once
  doc.getElementById('delivery-offers').click({
    closest: () => ({ dataset: { deliveryRoute: route.routeId, deliveryPickup: 'far' }, disabled: false }),
  });
  const primaryEl = status.querySelector('[data-r8-nav="primary"]');
  const secondaryEl = status.querySelector('[data-r8-nav="secondary"]');
  assert.ok(primaryEl, 'primary nav node must exist');
  assert.ok(secondaryEl, 'secondary nav node must exist');
  assert.equal(doc.createElementCount, 2, 'must only create the two nav span nodes once');
  assert.equal(primaryEl.textContent, '地面取货 · 右后方 · 西 · 63m');
  assert.equal(secondaryEl.textContent, `${route.name}取货点`);
  assert.equal(status.getAttribute('data-r8-nav-layout'), 'two-line');
  assert.match(status.getAttribute('title'), /地面取货 · 右后方 · 西 · 直线 63 米/);
  assert.equal(status.getAttribute('aria-label'), status.getAttribute('title'));
  assert.equal(markerEvents.length, 1);
  assert.equal(markerEvents[0].routeId, route.routeId);

  // Per-frame turns, movement, and floor switch reuse exact same DOM nodes
  for (let i = 0; i < 10; i += 1) {
    currentLevel = i >= 5 ? 'underground' : null;
    hud.update({ ...state, x: route.pickup.x + 63 - i * 2, yaw: Math.PI / 4 + i * 0.2 });
  }
  assert.equal(doc.createElementCount, 2, 'must never recreate nav nodes across frames');
  assert.strictEqual(status.querySelector('[data-r8-nav="primary"]'), primaryEl);
  assert.strictEqual(status.querySelector('[data-r8-nav="secondary"]'), secondaryEl);
  assert.match(primaryEl.textContent, /^请回地面 · /);
  assert.equal(markerEvents.length, 1, 'identical pickup point must not re-emit marker');

  // Active order transitions to waypoint/drop-off navigation and clears pickup marker
  delivery = {
    run: { status: 'active', routeId: route.routeId, runId: 'run-r8-1', nextCheckpoint: 0 },
  };
  hud.update({ ...route.pickup, yaw: 0 });
  assert.equal(doc.createElementCount, 2);
  assert.strictEqual(status.querySelector('[data-r8-nav="primary"]'), primaryEl);
  assert.match(primaryEl.textContent, /^(?:途经|交货) · /);
  assert.match(secondaryEl.textContent, /途经点|交货点/);
  assert.equal(markerEvents.length, 2);
  assert.equal(markerEvents[1], null);

  // Hide direction clears status and restores cleanly on re-show
  doc.getElementById('delivery-direction').click();
  assert.equal(status.hidden, true);
  assert.equal(primaryEl.textContent, '');
  assert.equal(secondaryEl.textContent, '');
  doc.getElementById('delivery-direction').click();
  assert.equal(status.hidden, false);
  assert.match(primaryEl.textContent, /^(?:途经|交货) · /);

  // Completed run renders single-line reward cleanly with hidden secondary node
  delivery = {
    run: { status: 'completed', routeId: route.routeId, runId: 'run-r8-1' },
    completed: { reward: 9 },
    offers: [{ ...route, pickupDistance: 10, canPickup: false, pickupState: 'far' }],
  };
  hud.update({ ...route.pickup, yaw: 0 });
  assert.equal(status.hidden, false);
  assert.equal(status.getAttribute('data-r8-nav-layout'), 'single-line');
  assert.match(primaryEl.textContent, /配送完成，获得 9/);
  assert.equal(secondaryEl.hidden, true);
  assert.equal(secondaryEl.textContent, '');
  assert.equal(doc.createElementCount, 2);

  // Re-locate then dispose clears marker
  delivery = {
    loading: false,
    locatedRouteId: route.routeId,
    offers: [{ ...route, pickupDistance: 40, canPickup: false, pickupState: 'far' }],
  };
  hud.update(state);
  assert.equal(markerEvents.length, 3);
  assert.equal(markerEvents[2].routeId, route.routeId);

  hud.dispose();
  assert.equal(markerEvents.length, 4);
  assert.equal(markerEvents[3], null);
});

test('createRideHud handles English locate feedback and resilient marker callback failure', () => {
  const doc = createStructuredHudDoc();
  const route = getDeliveryRoute('fuqing-street');
  const delivery = {
    loading: false,
    offers: [{ ...route, pickupDistance: 80, canPickup: false, pickupState: 'far' }],
  };
  const hud = createRideHud({
    doc,
    getDeliveryState: () => delivery,
    onPickupMarkerChange: () => { throw new Error('marker unavailable'); },
  });

  try {
    setLocale('en');
    hud.update({ x: route.pickup.x + 80, y: route.pickup.y, z: route.pickup.z, yaw: -Math.PI / 2 });
    doc.getElementById('delivery-offers').click({
      closest: () => ({ dataset: { deliveryRoute: route.routeId, deliveryPickup: 'far' }, disabled: false }),
    });
    const feedback = doc.getElementById('delivery-feedback');
    const status = doc.getElementById('delivery-status');
    assert.equal(feedback.hidden, false);
    assert.doesNotMatch(feedback.textContent, /\p{Script=Han}/u);
    assert.doesNotMatch(status.textContent, /\p{Script=Han}/u);
    assert.match(status.querySelector('[data-r8-nav="primary"]').textContent, /^Street pickup · Ahead · W · 80m$/);
  } finally {
    hud.dispose();
    setLocale(DEFAULT_LOCALE);
  }
});

test('streetPlayControls shows Yuefang tea counter guidance, E order on station hit, and preserves exit/pickup/other-shop dispatch', () => {
  const yuefangTea = { id: 'yuefang-tea', name: '悦方茶饮', kind: 'tea', archetypeId: 'shop-milktea-bar', portalId: 'p-tea' };
  const osmTeaBar = { id: 'osm-tea', name: '古茗奶茶', kind: 'shop', archetypeId: 'shop-milktea-bar', portalId: 'p-osm' };
  const generalShop = { id: 'general-1', name: '潮流服饰馆', kind: 'fashion', archetypeId: 'shop-fashion', portalId: 'p-fashion' };

  // 1) counterHint === true while walking inside (not at exit, not in station range): clear guidance, no fake E button
  const midFloor = streetPlayControls({
    venue: { venue: yuefangTea, inside: true, station: null, atExit: false, counterHint: true },
  });
  assert.equal(midFloor.line, '前方茶饮柜台 · 靠近点单');
  assert.deepEqual(midFloor.buttons, []);

  // 2) counterHint === true while still near exit: shows guidance AND keeps truthful E -> venue-exit dispatch
  const atDoorWithHint = streetPlayControls({
    venue: { venue: yuefangTea, inside: true, station: null, atExit: true, counterHint: true },
  });
  assert.equal(atDoorWithHint.line, '前方茶饮柜台 · 靠近点单');
  assert.equal(atDoorWithHint.buttons.length, 1);
  assert.equal(atDoorWithHint.buttons[0].action, 'venue-exit');
  assert.equal(atDoorWithHint.buttons[0].label, '出门');
  assert.equal(atDoorWithHint.buttons[0].key, true);

  // 3) Real station hit at Yuefang tea counter -> E 点单 (primary key), exit loses E if both true
  const atTeaCounter = streetPlayControls({
    venue: { venue: yuefangTea, inside: true, station: { id: 'order' }, atExit: true, counterHint: false },
  });
  assert.equal(atTeaCounter.buttons[0].action, 'venue-service');
  assert.equal(atTeaCounter.buttons[0].label, '点单');
  assert.equal(atTeaCounter.buttons[0].key, true);
  assert.equal(atTeaCounter.buttons[0].value, 'order');
  assert.equal(atTeaCounter.buttons[1].action, 'venue-exit');
  assert.equal(atTeaCounter.buttons[1].key, false);

  // 4) OSM milktea bar also shows 点单 on station hit
  const atOsmTeaCounter = streetPlayControls({
    venue: { venue: osmTeaBar, inside: true, station: { id: 'counter' }, atExit: false },
  });
  assert.equal(atOsmTeaCounter.buttons[0].action, 'venue-service');
  assert.equal(atOsmTeaCounter.buttons[0].label, '点单');
  assert.equal(atOsmTeaCounter.buttons[0].key, true);

  // 5) Pickup station preserves 取餐
  const atPickup = streetPlayControls({
    venue: { venue: yuefangTea, inside: true, station: { id: 'pickup' }, atExit: false },
  });
  assert.equal(atPickup.buttons[0].action, 'venue-service');
  assert.equal(atPickup.buttons[0].label, '取餐');
  assert.equal(atPickup.buttons[0].key, true);

  // 6) Other non-tea shops preserve 柜台服务 and legacy blank line when counterHint is omitted/false
  const otherShopCounter = streetPlayControls({
    venue: { venue: generalShop, inside: true, station: { id: 'counter' }, atExit: false },
  });
  assert.equal(otherShopCounter.buttons[0].label, '柜台服务');
  assert.equal(otherShopCounter.buttons[0].key, true);

  const legacyEmpty = streetPlayControls({
    venue: { venue: generalShop, inside: true, station: null, atExit: false },
  });
  assert.equal(legacyEmpty.line, '');
  assert.deepEqual(legacyEmpty.buttons, []);

  // 7) English locale check for counterHint and Order button
  try {
    setLocale('en');
    const enHint = streetPlayControls({
      venue: { venue: yuefangTea, inside: true, station: null, atExit: false, counterHint: true },
    });
    assert.equal(enHint.line, 'Tea counter ahead · Walk closer to order');
    assert.doesNotMatch(enHint.line, /\p{Script=Han}/u);

    const enOrder = streetPlayControls({
      venue: { venue: yuefangTea, inside: true, station: { id: 'order' }, atExit: false },
    });
    assert.equal(enOrder.buttons[0].label, 'Order');
    assert.equal(enOrder.buttons[0].key, true);
    assert.doesNotMatch(enOrder.buttons[0].label, /\p{Script=Han}/u);
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});
