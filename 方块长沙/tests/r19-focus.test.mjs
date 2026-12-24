import test from 'node:test';
import assert from 'node:assert/strict';
import { createNavigationFocusController, createRideHud } from '../src/game-hud.mjs';
import { getDeliveryRoute } from '../src/delivery-routes.mjs';
import { ECONOMY_CODES } from '../src/economy-core.mjs';
import { formatEconomyError } from '../src/economy-ui.mjs';

const route = getDeliveryRoute('dufu-walk-starter');

function fixture(active) {
  const nodes = new Map();
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, {
      id, hidden: false, innerHTML: '', textContent: '',
      addEventListener(type, fn) { this[type] = fn; },
    });
    return nodes.get(id);
  }
  const nav = createNavigationFocusController();
  nav.selectDelivery({ routeId: route.routeId });
  const delivery = active
    ? { run: Object.freeze({ status: 'active', routeId: route.routeId, runId: 'r19', nextCheckpoint: 1, startedAt: 12345 }) }
    : { locatedRouteId: route.routeId, offers: [route] };
  const markers = [], actions = [], pickups = [];
  const hud = createRideHud({
    doc: { getElementById: get },
    getDeliveryState: () => ({
      activeNavSource: nav.snapshot().activeSource, navigationSuppressed: nav.snapshot().deliverySuppressed,
      ...delivery,
    }),
    onDeliveryAction(action) {
      actions.push(action);
      if (action === 'resume-nav') nav.resumeDelivery();
    },
    onDeliveryMarkerChange: marker => markers.push(marker),
    onPickupMarkerChange: marker => pickups.push(marker),
  });
  const update = () => hud.update({ ...route.pickup, yaw: 0 });
  return { get, nav, delivery, markers, pickups, actions, update, hud };
}

for (const active of [false, true]) {
  for (const name of ['湘韵茶铺', '共享电单车停放点']) {
    test(`${active ? '已取' : '未取'}切至${name}后收起整卡，手机可恢复原目标`, t => {
      const { get, nav, delivery, markers, pickups, actions, update, hud } = fixture(active);
      t.after(() => hud.dispose());
      const board = get('delivery-board');
      const original = update();
      assert.ok(original?.point);
      assert.equal(board.hidden, false);
      get('delivery-toggle').click();
      nav.selectPlace({ name });
      assert.equal(update(), null);
      assert.equal(board.hidden, true);
      assert.equal(get('delivery-status').hidden, true);
      assert.equal(get('delivery-details').hidden, true);
      assert.equal(markers.at(-1), null);
      if (!active) assert.equal(pickups.at(-1), null);
      assert.deepEqual(actions, []);

      board.parentElement = { id: 'phone-app-content' };
      assert.equal(update(), null);
      assert.equal(board.hidden, false);
      assert.equal(get('delivery-details').hidden, false);
      const offers = get('delivery-offers');
      assert.equal(offers.hidden, false);
      assert.match(offers.innerHTML, /data-delivery-action="resume-nav"/);
      offers.click({ target: { closest: () => ({ dataset: { deliveryAction: 'resume-nav' } }) } });
      board.parentElement = null;
      assert.deepEqual(update().point, original.point);
      assert.deepEqual(actions, ['resume-nav']);
      assert.equal(board.hidden, false);
      assert.equal(markers.at(-1).routeId, route.routeId);
      if (active) assert.equal(delivery.run.startedAt, 12345);
      else assert.equal(pickups.at(-1).routeId, route.routeId);
    });
  }
}

test('地点已接管但抑制标志滞后时，交货界面只露出异常，清除异常后重新收起', t => {
  const { get, nav, delivery, update, hud } = fixture(true);
  t.after(() => hud.dispose());
  delivery.canComplete = true;
  update();
  assert.equal(get('delivery-action').hidden, false);
  nav.selectPlace({ name: '湘韵茶铺' });
  delivery.navigationSuppressed = false;
  delivery.errorCode = ECONOMY_CODES.INVALID_DELIVERY_ENDPOINT;
  assert.equal(update(), null);
  for (const id of ['board', 'details', 'feedback']) assert.equal(get('delivery-' + id).hidden, false);
  assert.equal(get('delivery-feedback').textContent, formatEconomyError(delivery.errorCode));
  for (const id of ['status', 'action', 'cancel', 'direction', 'offers', 'toggle']) {
    assert.equal(get('delivery-' + id).hidden, true);
  }
  delete delivery.errorCode;
  update();
  assert.equal(get('delivery-board').hidden, true);
  nav.resumeDelivery();
  update();
  assert.equal(get('delivery-action').hidden, false);
});
