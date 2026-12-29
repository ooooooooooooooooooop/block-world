import test from 'node:test';
import assert from 'node:assert/strict';
import {createStreetOrders} from '../src/street-orders.mjs';

const tofu = {id: 'taiping-tofu', interactionKind: 'food-stinky-tofu', x: 0, z: 0};
const ordinary = {min: 0.8, max: 1.12, ideal: 0.95, perfectTolerance: 0.1};

function start(orders, spot = tofu) {
  assert.ok(orders.accept(spot, spot));
  const {order} = orders.getState();
  for (const id of order.requiredSelections) assert.ok(orders.select(id));
  return order;
}

function finish(orders, heat, spot = tofu) {
  orders.update(12 * heat, spot);
  const plate = orders.plate();
  assert.ok(plate.ok);
  const result = orders.deliver(spot);
  assert.ok(result.ok);
  assert.equal(result.completedActivity.outcome, plate.outcome);
  assert.equal(orders.deliver(spot).ok, false);
  return result.completedActivity.suggestedReward;
}

test('Eight Taiping orders keep two toppings and immediate renewal, but require different timing', () => {
  for (const fixed of [true, false]) {
    const orders = createStreetOrders();
    const rewards = [];
    for (const ideal of [.95, .90, 1.06, .90, 1.06, .90, 1.06, .90]) {
      const order = start(orders);
      assert.equal(order.requiredSelections.length, 2);
      assert.equal(order.targetHeat.ideal, ideal);
      rewards.push(finish(orders, fixed ? .95 : ideal));
    }
    assert.deepEqual(rewards, fixed ? [25,25,20,25,20,25,20,25] : Array(8).fill(25));
  }
});

test('Only successful Taiping deliveries advance taste, including after cancellation and timeout', () => {
  const orders = createStreetOrders();
  for (const spot of [{...tofu, id: 'pozi-tofu'}, {...tofu, id: 'noodles', interactionKind: 'food-noodles'}]) {
    assert.deepEqual(start(orders, spot).targetHeat, ordinary);
    finish(orders, .95, spot);
  }
  assert.deepEqual(start(orders).targetHeat, ordinary);
  finish(orders, .95);
  start(orders);
  finish(orders, .90);
  for (const action of ['cancel', 'cook-timeout', 'delivery-timeout', 'distance']) {
    const order = start(orders);
    assert.equal(order.targetHeat.ideal, 1.06);
    orders.select(order.requiredSelections[0]);
    orders.update(12, tofu);
    assert.deepEqual(orders.getState().order, order);
    if (action === 'cancel') orders.cancel();
    if (action === 'distance') orders.update(.1, {...tofu, x: 50});
    if (action === 'cook-timeout') orders.update(13, tofu);
    if (action === 'delivery-timeout') {
      assert.ok(orders.plate().ok);
      assert.equal(orders.deliver(tofu).reason, 'wrong-ingredients');
      orders.update(21, tofu);
    }
    assert.equal(orders.getState().phase, 'idle');
    assert.equal(orders.deliver(tofu).ok, false);
  }
  assert.equal(start(orders).targetHeat.ideal, 1.06);
});

test('Tender and crispy endpoints agree with cues, plate and settlement', () => {
  for (const [ideal, tolerance, lo, hi] of [[.90,.08,.82,.98],[1.06,.06,1,1.12]]) {
    for (const heat of [.8, lo-.0001, lo, hi, hi+.0001, 1.12, 1.1201]) {
      const orders = createStreetOrders();
      start(orders);
      finish(orders, .95);
      if (ideal === 1.06) { start(orders); finish(orders, .9); }
      assert.deepEqual(start(orders).targetHeat, {...ordinary, ideal, perfectTolerance: tolerance});
      orders.update(12 * .799, tofu);
      assert.equal(orders.plate().reason, 'undercooked');
      orders.update(12 * (heat - .799), tofu);
      const stage = heat > 1.12 ? 'scorched' : heat < lo ? 'almost' : heat > hi ? 'well-done' : 'prime';
      assert.equal(orders.getState().heatStage, stage);
      assert.ok(orders.plate().ok);
      assert.equal(orders.getState().heatStage, stage);
      assert.equal(orders.deliver(tofu).completedActivity.suggestedReward,
        stage === 'prime' ? 25 : stage === 'scorched' ? 15 : 20);
    }
  }
});

test('No fixed hundredth of a second earns full price across all three tastes', () => {
  for (let tick = 960; tick <= 1344; tick++) {
    const orders = createStreetOrders();
    let total = 0;
    for (let i = 0; i < 3; i++) {
      start(orders);
      total += finish(orders, tick / 1200);
    }
    assert.ok(total < 75, `fixed time ${tick / 100}s`);
  }
});
