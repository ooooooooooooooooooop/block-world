import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beginFishingCast, createEconomyState, equip, equipVehiclePart, gift, keepCatch, purchase, readEconomyState,
  releaseCatch, selectFishingGear, sellCatch, settle, use,
} from '../src/economy-core.mjs';
import { DEFAULT_FISHING_LOADOUT, PRODUCTS, quoteProduct } from '../src/economy-catalog.mjs';
import { normalizeDeliveryRun } from '../src/delivery-contract.mjs';
import { quoteCatch } from '../src/fish-market.mjs';
import { DEFAULT_VEHICLE_LOADOUT, resolveVehicleEntitlement } from '../src/scooter-contract.mjs';

const order = { activityId: 'street-stall-order', settlementId: 'run-1', outcome: 'good' };
const buy = { operationId: 'buy-1', sku: 'confetti-cannon', quantity: 1 };
const funded = balance => ({ ...createEconomyState(), balance });

test('settles only catalog outcomes and dedupes by activity and run', () => {
  const initial = Object.freeze(createEconomyState());
  const completed = settle(initial, { ...order, amount: Number.MAX_SAFE_INTEGER });
  assert.equal(completed.ok, true);
  assert.equal(completed.snapshot.balance, 20);
  assert.equal(completed.effects[0].amount, 20);
  assert.equal(initial.balance, 0);
  assert.deepEqual(initial.settlements, {});

  const duplicate = settle(completed.snapshot, { ...order, outcome: 'excellent' });
  assert.deepEqual(duplicate, {
    ok: false, code: 'duplicate_settlement', snapshot: completed.snapshot, effects: [],
  });
  const challenge = settle(completed.snapshot, { ...order, activityId: 'street-skill-challenge' });
  assert.equal(challenge.snapshot.balance, 47);
  assert.equal(settle(initial, { ...order, activityId: 'photo' }).code, 'unknown_activity');
  assert.equal(settle(initial, { ...order, activityId: 'constructor' }).code, 'unknown_activity');
  assert.equal(settle(initial, { ...order, outcome: 25 }).code, 'invalid_outcome');
  assert.equal(settle(initial, { ...order, settlementId: '' }).code, 'invalid_id');
});

test('rejects unsafe amounts, negative wallet states and overdrafts', () => {
  for (const balance of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(settle(funded(balance), order).code, 'invalid_state');
    assert.equal(purchase(funded(balance), buy).code, 'invalid_state');
  }
  for (const quantity of [0, -1, 0.5, NaN, Infinity, '1', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(purchase(funded(20), { ...buy, quantity }).code, 'invalid_quantity');
  }
  const max = Number.MAX_SAFE_INTEGER;
  assert.equal(settle(funded(max - 20), order).snapshot.balance, max);
  assert.equal(settle(funded(max - 19), order).code, 'amount_overflow');
  assert.equal(purchase(funded(max), { ...buy, quantity: max }).code, 'amount_overflow');
  assert.equal(purchase({ ...funded(20), inventory: { [buy.sku]: max } }, buy).code, 'amount_overflow');
  assert.equal(purchase(funded(14), buy).code, 'insufficient_funds');
  assert.equal(purchase(funded(15), buy).snapshot.balance, 0);
});

test('purchase and use record operation IDs and consume only once', () => {
  const initial = funded(40);
  const purchased = purchase(initial, buy);
  assert.equal(purchased.snapshot.balance, 25);
  assert.deepEqual(purchased.snapshot.orders[buy.operationId], { ...buy, amount: 15 });
  assert.equal(purchase(purchased.snapshot, buy).code, 'duplicate_operation');
  assert.equal(use(purchased.snapshot, buy).code, 'duplicate_operation');

  const action = { operationId: 'fire-1', sku: buy.sku };
  const used = use(purchased.snapshot, action);
  assert.deepEqual(used.effects, [
    { type: 'burst-confetti', particleCount: 48, sku: buy.sku, target: 'self' },
  ]);
  assert.deepEqual(used.snapshot.inventory, {});
  assert.equal(purchased.snapshot.inventory[buy.sku], 1);
  assert.equal(use(used.snapshot, action).code, 'duplicate_operation');
  assert.equal(use(used.snapshot, { ...action, operationId: 'fire-2' }).code, 'insufficient_stock');
});

test('purchase checks the displayed price against the ledger context before charging', () => {
  const initial = funded(60);
  const sku = 'hot-milk-tea';
  const displayed = { shopId: 'riverside-kiosk', timeBand: 'morning', weather: 'clear' };
  const current = { ...displayed, weather: 'rain' };
  const input = { operationId: 'buy-tea', sku, quantity: 2, pricingContext: displayed, amount: 1 };
  const rejected = purchase(initial, { ...input, expectedUnitPrice: quoteProduct(sku, displayed) }, current);
  assert.deepEqual(rejected, { ok: false, code: 'quote_changed', snapshot: initial, effects: [] });

  const unitPrice = quoteProduct(sku, current);
  assert.equal(purchase(initial, { ...input, expectedUnitPrice: String(unitPrice) }, current).code, 'quote_changed');
  const charged = purchase(rejected.snapshot, { ...input, expectedUnitPrice: unitPrice }, current);
  assert.equal(charged.snapshot.balance, 60 - 2 * unitPrice);
  assert.equal(charged.snapshot.orders[input.operationId].amount, 2 * unitPrice);
  assert.equal(charged.effects[0].amount, 2 * unitPrice);
});

test('permanent assets are unique and equipment replaces only its own slot', () => {
  const mask = { operationId: 'buy-mask', sku: 'funny-mask' };
  assert.equal(purchase(funded(160), { ...mask, quantity: 2 }).code, 'invalid_quantity');
  const bought = purchase(funded(160), mask).snapshot;
  assert.equal(purchase(bought, { ...mask, operationId: 'buy-other-mask' }).code, 'already_owned');
  assert.equal(use(bought, { ...mask, operationId: 'use-mask' }).code, 'not_usable');
  const dressed = equip(bought, { ...mask, operationId: 'equip-mask' });
  assert.equal(dressed.snapshot.equipment.head, mask.sku);
  assert.equal(dressed.snapshot.inventory[mask.sku], 1);
  assert.equal(dressed.effects[0].accessory, mask.sku);
  assert.equal(equip(dressed.snapshot, { ...mask, operationId: 'equip-mask' }).code, 'duplicate_operation');
  assert.equal(equip(dressed.snapshot, { ...mask, operationId: 'equip-again' }).code, 'already_equipped');
  const hat = { operationId: 'buy-hat', sku: 'bouncing-duck-hat' };
  const swapped = equip(purchase(dressed.snapshot, hat).snapshot, { ...hat, operationId: 'equip-hat' });
  assert.equal(swapped.snapshot.equipment.head, hat.sku);
  assert.equal(swapped.snapshot.inventory[mask.sku], 1);
});

test('reusable toys keep their stock and gifted drinks emit a recipient status', () => {
  const tea = { operationId: 'buy-tea', sku: 'hot-milk-tea', quantity: 2 };
  const owningTea = purchase(funded(60), tea).snapshot;
  assert.equal(gift(owningTea, { ...tea, operationId: 'gift-tea' }).code, 'invalid_target');
  const gifted = gift(owningTea, { ...tea, operationId: 'gift-tea', target: 'friend-1' });
  assert.equal(gifted.snapshot.inventory[tea.sku], 1);
  assert.equal(gifted.snapshot.balance, 28);
  assert.deepEqual(gifted.effects, [{
    type: 'apply-drink-status', status: 'warm', durationMs: 30_000, sku: tea.sku, target: 'friend-1',
  }]);
  const horn = { operationId: 'buy-horn', sku: 'novelty-horn' };
  const owningHorn = purchase(gifted.snapshot, horn).snapshot;
  assert.equal(use(owningHorn, { ...horn, operationId: 'gift-horn', target: 'friend-1' }).code, 'not_giftable');
  const honked = use(owningHorn, { ...horn, operationId: 'honk' });
  assert.equal(honked.snapshot.inventory[horn.sku], 1);
  assert.equal(honked.effects[0].type, 'play-street-sound');
});

const fish = { catchId: 'cast-1', speciesId: 'topmouth-culter', weightG: 590, lengthCm: 38 };

test('fish sale rejects a stale unit quote and settles the recorded catch at the current rate', () => {
  const initial = funded(20);
  const cast = beginFishingCast(initial, { castId: fish.catchId }).snapshot;
  const kept = keepCatch(cast, fish).snapshot;
  const displayed = { shopId: 'taiping-stall', hour: 10, weather: 'clear' };
  const current = { ...displayed, hour: 11, weather: 'rain' };
  const input = { catchId: fish.catchId, weightG: 9999, amount: 9999, pricingContext: displayed };
  const rejected = sellCatch(kept, { ...input, expectedUnitPrice: quoteCatch(fish, displayed) }, current);
  assert.deepEqual(rejected, { ok: false, code: 'quote_changed', snapshot: kept, effects: [] });

  const unitPrice = quoteCatch(fish, current);
  assert.equal(sellCatch(kept, { ...input, expectedUnitPrice: String(unitPrice) }, current).code, 'quote_changed');
  const sold = sellCatch(rejected.snapshot, { ...input, expectedUnitPrice: unitPrice }, current);
  assert.equal(sold.snapshot.balance, 20 + unitPrice);
  assert.equal(sold.snapshot.fishReceipts[fish.catchId].amount, unitPrice);
  assert.equal(sold.effects[0].amount, unitPrice);
  assert.equal(sellCatch(sold.snapshot, input, current).code, 'duplicate_settlement');
});

test('old ledgers gain fishing fields while retaining wallet, assets and receipts', () => {
  const legacy = {
    namespace: 'offline',
    currency: 'changsha-coin',
    balance: 42,
    inventory: { 'funny-mask': 1 },
    equipment: { head: 'funny-mask' },
    orders: { 'buy-mask': { sku: 'funny-mask', amount: 80 } },
    operations: { 'buy-mask': 'purchase' },
    settlements: { 'old-payment': { amount: 20 } },
  };
  const normalized = readEconomyState(legacy).snapshot;
  assert.deepEqual(normalized, {
    ...legacy, fishBasket: {}, fishReceipts: {}, fishingLoadout: DEFAULT_FISHING_LOADOUT,
    vehicleLoadout: DEFAULT_VEHICLE_LOADOUT, vehicleRental: null, vehicleRide: null,
    delivery: normalizeDeliveryRun(null),
  });
  const cast = beginFishingCast(legacy, { castId: fish.catchId });
  assert.equal(cast.ok, true);
  for (const key of Object.keys(legacy)) assert.deepEqual(cast.snapshot[key], legacy[key]);
  assert.equal(legacy.fishReceipts, undefined);
});

test('vehicle prices match charged prices and same-slot replacements retain permanent parts', () => {
  const base = funded(PRODUCTS.scooter.price + 400);
  const red = 'scooter-paint-chili-red';
  const blue = 'scooter-paint-xiangjiang-blue';
  const buyScooter = { sku: 'scooter', operationId: 'buy-scooter' };
  assert.equal(purchase(base, { ...buyScooter, expectedUnitPrice: 1 }).code, 'quote_changed');
  const sold = purchase(base, { ...buyScooter, expectedUnitPrice: quoteProduct('scooter') });
  assert.equal(sold.snapshot.balance, 400);
  assert.equal(purchase(sold.snapshot, { ...buyScooter, operationId: 'another' }).code, 'already_owned');
  const redBought = purchase(sold.snapshot, { sku: red, operationId: 'buy-red' }).snapshot;
  const bothBought = purchase(redBought, { sku: blue, operationId: 'buy-blue' }).snapshot;
  assert.equal(bothBought.balance, 160);
  for (const sku of ['scooter', red, blue]) {
    assert.equal(use(bothBought, { sku, operationId: 'use' }).code, 'not_usable');
    assert.equal(gift(bothBought, { sku, operationId: 'gift', target: 'friend' }).code, 'not_giftable');
  }
  const redOn = equipVehiclePart(bothBought, { sku: red, operationId: 'equip-red' }).snapshot;
  assert.equal(redOn.vehicleLoadout.paint, red);
  const blueOn = equipVehiclePart(redOn, { sku: blue, operationId: 'equip-blue' }).snapshot;
  assert.equal(blueOn.vehicleLoadout.paint, blue);
  assert.equal(equipVehiclePart(blueOn, { sku: red, operationId: 'equip-red' }).code, 'duplicate_operation');
  const reset = equipVehiclePart(blueOn, { sku: 'scooter-stock-paint', operationId: 'reset' }).snapshot;
  assert.equal(reset.vehicleLoadout.paint, null);
  assert.deepEqual(reset.inventory, { scooter: 1, [red]: 1, [blue]: 1 });
  assert.equal(resolveVehicleEntitlement(reset, 'bike').source, 'free');
});

test('free gear casts at zero balance and exposes no generic purchase, use or equip shortcuts', () => {
  const initial = createEconomyState();
  for (const sku of Object.values(DEFAULT_FISHING_LOADOUT)) {
    assert.equal(purchase(initial, { operationId: 'buy-free', sku }).code, 'already_owned');
    assert.equal(use(initial, { operationId: 'use-free', sku }).code, 'not_usable');
    assert.equal(equip(initial, { operationId: 'wear-free', sku }).code, 'not_equippable');
  }
  const freeCast = beginFishingCast(initial, { castId: fish.catchId });
  assert.equal(freeCast.ok, true);
  assert.equal(freeCast.snapshot.balance, 0);
  assert.deepEqual(freeCast.snapshot.inventory, {});
  assert.equal(freeCast.effects[0].baitConsumed, false);
});

test('selecting gear checks ownership and a cast spends exactly one owned bait', () => {
  const initial = funded(118);
  const gear = { rodSku: 'elastic-rod', baitSku: 'quick-bait', operationId: 'select' };
  assert.equal(selectFishingGear(initial, gear).code, 'insufficient_stock');
  assert.equal(beginFishingCast(initial, { ...gear, castId: fish.catchId }).code, 'insufficient_stock');
  const rod = purchase(initial, { operationId: 'rod', sku: gear.rodSku }).snapshot;
  assert.equal(selectFishingGear(rod, gear).code, 'insufficient_stock');
  const bought = purchase(rod, { operationId: 'bait', sku: gear.baitSku, quantity: 2 }).snapshot;
  assert.equal(bought.balance, 0);
  assert.equal(use(bought, { sku: gear.baitSku, operationId: 'use-bait' }).code, 'not_usable');
  assert.equal(equip(bought, { sku: gear.rodSku, operationId: 'wear-rod' }).code, 'not_equippable');
  const selected = selectFishingGear(bought, gear).snapshot;
  assert.equal(selected.inventory[gear.baitSku], 2);
  assert.equal(selectFishingGear(selected, gear).code, 'duplicate_operation');
  const first = beginFishingCast(selected, { castId: fish.catchId }).snapshot;
  assert.equal(first.inventory[gear.baitSku], 1);
  assert.equal(first.fishReceipts[fish.catchId].rodSku, gear.rodSku);
  assert.equal(beginFishingCast(first, { castId: fish.catchId }).code, 'duplicate_cast');
  const second = beginFishingCast(first, { castId: 'cast-2' }).snapshot;
  assert.equal(second.inventory[gear.baitSku], undefined);
  assert.equal(beginFishingCast(second, { castId: 'cast-3' }).code, 'insufficient_stock');
  assert.equal(beginFishingCast(second, { ...DEFAULT_FISHING_LOADOUT, castId: 'cast-3' }).ok, true);
});

test('catch receipts block duplicate keeps, release replays and fake sale payouts', () => {
  const initial = createEconomyState();
  assert.equal(keepCatch(initial, fish).code, 'unknown_cast');
  assert.equal(sellCatch(initial, fish).code, 'catch_not_in_basket');
  assert.equal(settle(initial, { ...order, activityId: 'fish-sale' }).code, 'unknown_activity');
  assert.equal(settle(initial, { ...order, settlementId: 'fish-sale:' + fish.catchId }).code, 'unknown_activity');

  const cast = beginFishingCast(initial, { castId: fish.catchId }).snapshot;
  assert.equal(keepCatch(cast, { ...fish, weightG: Infinity }).code, 'invalid_catch');
  const released = releaseCatch(cast, fish).snapshot;
  assert.equal(released.fishReceipts[fish.catchId].status, 'released');
  assert.equal(keepCatch(released, fish).code, 'catch_already_resolved');
  assert.equal(sellCatch(released, fish).code, 'catch_not_in_basket');

  const kept = keepCatch(cast, { ...fish, amount: 9999, rarity: 'rare' }).snapshot;
  assert.equal(keepCatch(kept, { ...fish, weightG: 700 }).code, 'catch_already_resolved');
  assert.deepEqual(kept.fishBasket[fish.catchId], fish);
  const overflow = sellCatch({ ...kept, balance: Number.MAX_SAFE_INTEGER }, fish);
  assert.equal(overflow.code, 'amount_overflow');
  assert.deepEqual(overflow.snapshot.fishBasket[fish.catchId], fish);
  const sold = sellCatch(kept, { ...fish, amount: 9999, weightG: 9999 });
  const amount = 47;
  const settlementId = 'fish-sale:' + fish.catchId;
  assert.equal(sold.snapshot.balance, amount);
  assert.deepEqual(sold.snapshot.fishBasket, {});
  assert.equal(sold.snapshot.fishReceipts[fish.catchId].status, 'sold');
  assert.deepEqual(Object.values(sold.snapshot.settlements), [
    { activityId: 'fish-sale', settlementId, catchId: fish.catchId, amount },
  ]);
  assert.equal(sellCatch(sold.snapshot, fish).code, 'duplicate_settlement');
  assert.equal(releaseCatch(sold.snapshot, fish).code, 'catch_already_resolved');
  assert.equal(keepCatch(sold.snapshot, fish).code, 'catch_already_resolved');
});
