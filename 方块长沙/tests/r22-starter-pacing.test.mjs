import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MILK_TEA_BRANDS } from '../src/changsha-milktea.mjs';
import { createDeliveryProgress, qualifyDeliveryPickup } from '../src/delivery.mjs';
import { getDeliveryRoute } from '../src/delivery-routes.mjs';
import {
  ACTIVITIES,
  PRODUCTS,
  STARTER_FIRST_CUP_TARGETS,
} from '../src/economy-catalog.mjs';
import {
  advanceDelivery,
  beginDelivery,
  completeDelivery,
  createEconomyState,
  debitFoodOrder,
  ECONOMY_CODES,
  purchase,
  settle,
} from '../src/economy-core.mjs';
import { NIGHT_MARKET_STALL } from '../src/night-market.mjs';
import {
  computeStreetOrderCycleMetrics,
  createStreetOrders,
  STREET_ORDER_COOK_DURATION_SECONDS,
  STREET_ORDER_REWARD_PROFILE,
  STREET_ORDER_STARTER_TIERS,
  STREET_ORDER_TURNOVER_SECONDS,
} from '../src/street-orders.mjs';

const { spots } = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));
const tofuSpot = spots.find(spot => spot.interactionKind === 'food-stinky-tofu');
const youlanShop = MILK_TEA_BRANDS.find(brand => brand.id === 'youlan');
const at = spot => ({ x: spot.x, z: spot.z });

const [WINDOW_MIN_SEC, WINDOW_MAX_SEC] = STARTER_FIRST_CUP_TARGETS.targetWindowSeconds;

test('catalog and street-orders honestly disclose turnover-inclusive 1:1 pacing without inflating sustained RPM', () => {
  assert.equal(STARTER_FIRST_CUP_TARGETS.pricingScale, '1:1-cny-changsha');
  assert.deepEqual(STARTER_FIRST_CUP_TARGETS.targetWindowSeconds, [90, 120]);
  assert.equal(STARTER_FIRST_CUP_TARGETS.milkTeaYuan, 16);
  assert.equal(STARTER_FIRST_CUP_TARGETS.largeStinkyTofuYuan, 15);

  const stallActivity = ACTIVITIES['street-stall-order'];
  const trickActivity = ACTIVITIES['street-skill-challenge'];
  assert.equal(stallActivity.pacing.includesTurnover, true);
  assert.equal(stallActivity.pacing.pricingScale, '1:1-cny-changsha');
  assert.equal(stallActivity.pacing.turnoverSeconds, STREET_ORDER_TURNOVER_SECONDS);
  assert.ok(stallActivity.pacing.effectiveRpmRange[1] <= 20);
  assert.equal(trickActivity.pacing.includesTurnover, true);
  assert.ok(trickActivity.pacing.effectiveRpmRange[1] <= 25);

  assert.equal(STREET_ORDER_REWARD_PROFILE.pricingScale, '1:1-cny-changsha');
  assert.equal(STREET_ORDER_REWARD_PROFILE.turnoverSeconds, STREET_ORDER_TURNOVER_SECONDS);
  assert.ok(
    STREET_ORDER_REWARD_PROFILE.effectiveCycleSeconds >= WINDOW_MIN_SEC &&
    STREET_ORDER_REWARD_PROFILE.effectiveCycleSeconds <= WINDOW_MAX_SEC,
  );
  assert.ok(STREET_ORDER_REWARD_PROFILE.rewardPerMinuteRange[0] >= 8);
  assert.ok(STREET_ORDER_REWARD_PROFILE.rewardPerMinuteRange[1] <= 20);
  assert.ok(STREET_ORDER_REWARD_PROFILE.activeCookRpmRange[1] > STREET_ORDER_REWARD_PROFILE.rewardPerMinuteRange[1]);

  assert.equal(STREET_ORDER_STARTER_TIERS.length, 3);
  for (const tier of STREET_ORDER_STARTER_TIERS) {
    assert.equal(tier.requiresVehicle, false);
    assert.equal(tier.requiresUnlock, false);
    assert.ok(tier.effectiveCycleSeconds >= WINDOW_MIN_SEC && tier.effectiveCycleSeconds <= WINDOW_MAX_SEC);
  }

  const metrics = computeStreetOrderCycleMetrics(11.4, 20);
  assert.equal(metrics.effectiveCycleSeconds, Number((11.4 + STREET_ORDER_TURNOVER_SECONDS).toFixed(3)));
  assert.equal(metrics.effectiveRewardPerMinute, Math.round((20 / (11.4 + STREET_ORDER_TURNOVER_SECONDS)) * 60));
});

test('runtime zero-balance loop A: street short-order (good = 20 yuan) buys first 16-yuan milk tea in 90-120s and blocks duplicates', () => {
  // Start strictly at balance === 0 with no freebies or vehicles.
  let economy = createEconomyState();
  assert.equal(economy.balance, 0);
  assert.deepEqual(economy.inventory, {});

  // Zero-balance purchase attempt must fail cleanly before earning.
  const deniedEarly = purchase(economy, { operationId: 'early-tea-0', sku: 'hot-milk-tea' });
  assert.equal(deniedEarly.ok, false);
  assert.equal(deniedEarly.code, ECONOMY_CODES.INSUFFICIENT_FUNDS);
  assert.equal(economy.balance, 0);

  // Run full street-order state machine: accept -> select -> cook (good heat = 0.80 -> 9.6s) -> plate -> deliver.
  let clockMs = 1_000_000;
  const orders = createStreetOrders({ now: () => clockMs });
  assert.equal(orders.accept(tofuSpot, at(tofuSpot), {
    requiredSelections: ['garlic-water', 'chili'],
    settlementId: 'r22-starter-order-tea',
  }), true);
  assert.equal(orders.select('garlic-water'), true);
  assert.equal(orders.select('chili'), true);

  const goodCookSec = Number((STREET_ORDER_COOK_DURATION_SECONDS * 0.8).toFixed(2)); // 9.6s -> good (20 yuan)
  assert.equal(orders.update(goodCookSec, at(tofuSpot)), true);
  clockMs += Math.round(goodCookSec * 1000);
  const plated = orders.plate();
  assert.equal(plated.ok, true);
  assert.equal(plated.outcome, 'good');

  const delivered = orders.deliver(at(tofuSpot));
  assert.equal(delivered.ok, true);
  const { completedActivity } = delivered;
  assert.equal(completedActivity.suggestedReward, 20);
  assert.equal(completedActivity.turnoverSeconds, STREET_ORDER_TURNOVER_SECONDS);
  assert.ok(
    completedActivity.effectiveCycleSeconds >= WINDOW_MIN_SEC &&
    completedActivity.effectiveCycleSeconds <= WINDOW_MAX_SEC,
    `expected effectiveCycleSeconds in [${WINDOW_MIN_SEC}, ${WINDOW_MAX_SEC}], got ${completedActivity.effectiveCycleSeconds}`,
  );
  assert.ok(completedActivity.effectiveRewardPerMinute <= 20);

  // Settle into economy-core and verify duplicate settlement rejection.
  const settled = settle(economy, completedActivity);
  assert.equal(settled.ok, true);
  economy = settled.snapshot;
  assert.equal(economy.balance, 20);
  const dupSettle = settle(economy, completedActivity);
  assert.equal(dupSettle.ok, false);
  assert.equal(dupSettle.code, ECONOMY_CODES.DUPLICATE_SETTLEMENT);
  assert.equal(economy.balance, 20);

  // Real 1:1 purchase #1: catalog hot-milk-tea (16 yuan) enters inventory.
  assert.equal(PRODUCTS['hot-milk-tea'].price, 16);
  const boughtCup = purchase(economy, { operationId: 'r22-first-cup-sku', sku: 'hot-milk-tea', quantity: 1 });
  assert.equal(boughtCup.ok, true);
  assert.equal(boughtCup.snapshot.balance, 4);
  assert.equal(boughtCup.snapshot.inventory['hot-milk-tea'], 1);

  // Duplicate purchase operation must be rejected with balance unchanged.
  const dupBuy = purchase(boughtCup.snapshot, { operationId: 'r22-first-cup-sku', sku: 'hot-milk-tea', quantity: 1 });
  assert.equal(dupBuy.ok, false);
  assert.equal(dupBuy.code, ECONOMY_CODES.DUPLICATE_OPERATION);
  assert.equal(boughtCup.snapshot.balance, 4);

  // Real 1:1 purchase #2 (from the same 20-yuan settled snapshot): branded milk-tea counter order (16 yuan) generates receipt.
  const counterOrder = debitFoodOrder(economy, {
    operationId: 'r22-first-cup-youlan',
    kind: 'milk-tea',
    order: { drinkId: 'oolong-milk', size: 'medium', sweetness: 'half', ice: 'less', toppings: [] },
    playerPosition: () => at(youlanShop),
  });
  assert.equal(counterOrder.ok, true);
  assert.equal(counterOrder.snapshot.balance, 4);
  assert.equal(counterOrder.receipt.amount, -16);
  // Conflicting intent on the same operationId is rejected.
  const conflictingTea = debitFoodOrder(counterOrder.snapshot, {
    operationId: 'r22-first-cup-youlan',
    kind: 'milk-tea',
    order: { drinkId: 'orchid-latte', size: 'medium', sweetness: 'half', ice: 'less', toppings: [] },
    playerPosition: () => at(youlanShop),
  });
  assert.equal(conflictingTea.ok, false);
  assert.equal(conflictingTea.code, ECONOMY_CODES.DUPLICATE_OPERATION);
});

test('runtime zero-balance loop B: street short-order (standard = 15 yuan) buys large stinky tofu (15 yuan) with ticket in 90-120s', () => {
  let economy = createEconomyState();
  assert.equal(economy.balance, 0);

  // Zero-balance night-market order fails before earning.
  const deniedEarly = debitFoodOrder(economy, {
    operationId: 'r22-early-tofu-0',
    kind: 'night-market',
    order: { itemId: 'stinky-tofu', portionId: 'large', spiceId: 'medium', extras: ['garlic-broth'], hour: 19 },
    playerPosition: () => at(NIGHT_MARKET_STALL),
  });
  assert.equal(deniedEarly.ok, false);
  assert.equal(deniedEarly.code, ECONOMY_CODES.INSUFFICIENT_FUNDS);

  // Run street-order to slightly overdone heat (> 1.12 -> standard = 15 yuan).
  let clockMs = 2_000_000;
  const orders = createStreetOrders({ now: () => clockMs });
  assert.equal(orders.accept(tofuSpot, at(tofuSpot), {
    requiredSelections: ['garlic-water', 'chili'],
    settlementId: 'r22-starter-order-tofu',
  }), true);
  orders.select('garlic-water');
  orders.select('chili');
  const standardCookSec = 13.6; // heat = 13.6 / 12 = 1.133 > 1.12 -> standard (15 yuan)
  assert.equal(orders.update(standardCookSec, at(tofuSpot)), true);
  clockMs += Math.round(standardCookSec * 1000);
  const plated = orders.plate();
  assert.equal(plated.ok, true);
  assert.equal(plated.outcome, 'standard');

  const delivered = orders.deliver(at(tofuSpot));
  assert.equal(delivered.ok, true);
  const { completedActivity } = delivered;
  assert.equal(completedActivity.suggestedReward, 15);
  assert.ok(
    completedActivity.effectiveCycleSeconds >= WINDOW_MIN_SEC &&
    completedActivity.effectiveCycleSeconds <= WINDOW_MAX_SEC,
  );

  const settled = settle(economy, completedActivity);
  assert.equal(settled.ok, true);
  economy = settled.snapshot;
  assert.equal(economy.balance, 15);

  // Buy large stinky tofu (15 yuan) at Pozi Street Night Market stall.
  const boughtTofu = debitFoodOrder(economy, {
    operationId: 'r22-first-tofu-large',
    kind: 'night-market',
    order: { itemId: 'stinky-tofu', portionId: 'large', spiceId: 'medium', extras: ['garlic-broth'], hour: 19 },
    playerPosition: () => at(NIGHT_MARKET_STALL),
  });
  assert.equal(boughtTofu.ok, true);
  assert.equal(boughtTofu.snapshot.balance, 0);
  assert.equal(boughtTofu.receipt.amount, -15);
  assert.ok(boughtTofu.ticket);
  assert.equal(boughtTofu.ticket.status, 'pending');
  assert.equal(boughtTofu.ticket.order.amount, 15);

  // Different intent reusing the same operationId is rejected.
  const dupTofu = debitFoodOrder(boughtTofu.snapshot, {
    operationId: 'r22-first-tofu-large',
    kind: 'night-market',
    order: { itemId: 'stinky-tofu', portionId: 'small', spiceId: 'mild', extras: [], hour: 19 },
    playerPosition: () => at(NIGHT_MARKET_STALL),
  });
  assert.equal(dupTofu.ok, false);
  assert.equal(dupTofu.code, ECONOMY_CODES.DUPLICATE_OPERATION);
});

test('runtime zero-balance loop C: two zero-gate foot deliveries (wuyi-walk-starter 8+8=16 yuan) buy first milk tea in 90-120s', () => {
  const route = getDeliveryRoute('wuyi-walk-starter');
  assert.ok(route?.walkable);
  assert.equal(route.reward, 8);

  let economy = createEconomyState();
  assert.equal(economy.balance, 0);

  let totalSimulatedMs = 0;
  const briskWalkSpeed = 1.9; // m/s brisk street walk/jog (within WALK_MAX_SPEED = 8.0)

  for (let runIndex = 1; runIndex <= 2; runIndex += 1) {
    const operationId = `r22-walk-starter-${runIndex}`;
    const pickup = qualifyDeliveryPickup(route, route.pickup, operationId, { vehicleKind: 'foot' });
    assert.deepEqual(pickup, { operationId, routeId: route.routeId });

    const ledger = { getRoute: id => getDeliveryRoute(id) };
    const began = beginDelivery(economy, pickup, ledger);
    assert.equal(began.ok, true, began.code);
    const progress = createDeliveryProgress(route, began.snapshot.delivery);
    Object.assign(ledger, { verifyCheckpoint: progress.verifyCheckpoint, canComplete: progress.canComplete });

    const walkSegment = (from, to) => {
      const dist = Math.hypot(to.x - from.x, to.z - from.z);
      const steps = Math.max(10, Math.ceil((dist / briskWalkSpeed) * 10)); // 100ms per step
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        progress.sample({
          x: from.x + (to.x - from.x) * t,
          y: from.y + (to.y - from.y) * t,
          z: from.z + (to.z - from.z) * t,
          mobility: { mode: 'walk', speed: briskWalkSpeed, stopReason: null, distanceRidden: 0 },
        }, 100, 'foot');
        if (i > 0) totalSimulatedMs += 100;
      }
    };

    let currentSnap = began.snapshot;
    let prevPoint = route.pickup;
    for (const cp of route.checkpoints) {
      walkSegment(prevPoint, cp);
      const pending = progress.getAdvanceInput();
      assert.equal(pending?.checkpointId, cp.id);
      const adv = advanceDelivery(currentSnap, pending, ledger);
      assert.equal(adv.ok, true, adv.code);
      assert.equal(progress.acknowledge(adv.snapshot.delivery), true);
      currentSnap = adv.snapshot;
      prevPoint = cp;
    }

    // Pause at handoff zone for PARK_MS (600ms).
    const end = route.checkpoints.at(-1);
    for (let i = 0; i < 6; i += 1) {
      progress.sample({
        x: end.x, y: end.y, z: end.z,
        mobility: { mode: 'walk', speed: 0, stopReason: null, distanceRidden: 0 },
      }, 100, 'foot');
      totalSimulatedMs += 100;
    }

    const complete = progress.getCompleteInput();
    assert.ok(complete);
    const paid = completeDelivery(currentSnap, complete, ledger);
    assert.equal(paid.ok, true, paid.code);
    // Duplicate completion must be rejected.
    const dupComplete = completeDelivery(paid.snapshot, complete, ledger);
    assert.equal(dupComplete.ok, false);
    economy = paid.snapshot;
  }

  const totalSeconds = Number((totalSimulatedMs / 1000).toFixed(2));
  assert.equal(economy.balance, 16);
  assert.ok(
    totalSeconds >= WINDOW_MIN_SEC && totalSeconds <= WINDOW_MAX_SEC,
    `expected 2-run walk starter time in [${WINDOW_MIN_SEC}, ${WINDOW_MAX_SEC}]s, got ${totalSeconds}s`,
  );

  // Spend the earned 16 yuan on first milk tea (1:1 price).
  const bought = purchase(economy, { operationId: 'r22-walk-first-tea', sku: 'hot-milk-tea', quantity: 1 });
  assert.equal(bought.ok, true);
  assert.equal(bought.snapshot.balance, 0);
  assert.equal(bought.snapshot.inventory['hot-milk-tea'], 1);
});

test('optional turnover cooldown blocks back-to-back farming until realistic interval elapses', () => {
  let clockMs = 3_000_000;
  const orders = createStreetOrders({
    now: () => clockMs,
    turnoverCooldownSeconds: STREET_ORDER_TURNOVER_SECONDS,
  });

  assert.equal(orders.accept(tofuSpot, at(tofuSpot), { requiredSelections: ['chili'] }), true);
  orders.select('chili');
  const cookSec = Number((STREET_ORDER_COOK_DURATION_SECONDS * 0.95).toFixed(2));
  orders.update(cookSec, at(tofuSpot));
  clockMs += Math.round(cookSec * 1000);
  assert.equal(orders.plate().ok, true);
  assert.equal(orders.deliver(at(tofuSpot)).ok, true);

  // Immediate re-accept is rejected during turnover cooldown.
  assert.ok(orders.getState().turnoverRemainingSeconds > 0);
  assert.equal(orders.accept(tofuSpot, at(tofuSpot), { requiredSelections: ['chili'] }), false);

  // Halfway through cooldown is still rejected.
  clockMs += Math.round((STREET_ORDER_TURNOVER_SECONDS / 2) * 1000);
  assert.equal(orders.accept(tofuSpot, at(tofuSpot), { requiredSelections: ['chili'] }), false);

  // After full turnover interval, next order is accepted cleanly.
  clockMs += Math.round((STREET_ORDER_TURNOVER_SECONDS / 2 + 1) * 1000);
  assert.equal(orders.accept(tofuSpot, at(tofuSpot), { requiredSelections: ['chili'] }), true);
});
