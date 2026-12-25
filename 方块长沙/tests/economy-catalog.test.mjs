import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITIES, CURRENCY, DEFAULT_FISHING_LOADOUT, FISHING_BAITS, FISHING_RODS, FISHING_ROD_RENTAL_SKU, PRODUCTS,
  quoteProduct, quoteVehicleRental, VEHICLE_PRODUCTS,
} from '../src/economy-catalog.mjs';
import {
  beginFishingCast, createEconomyState, ECONOMY_CODES, equip, equipVehiclePart, purchase, use,
} from '../src/economy-core.mjs';
import { quoteCatch } from '../src/fish-market.mjs';
import {
  normalizeVehicleLoadout, resolveVehicleEntitlement, SCOOTER_PERFORMANCE_PARTS, VEHICLE_PART_SLOTS,
} from '../src/scooter-contract.mjs';

test('the launch products and Changsha street toys have base coin prices and executable effects', () => {
  assert.deepEqual(CURRENCY, { id: 'changsha-coin', name: '长沙币' });
  const prices = {
    'confetti-cannon': 15, 'funny-mask': 48, 'hot-milk-tea': 16, 'iced-drink': 15,
    'bubble-wand': 18, 'novelty-horn': 25, 'glow-bracelet': 12, 'bouncing-duck-hat': 35,
    'folding-stool': 25, 'glow-wand': 18, 'mini-fan': 35, 'badminton-racket': 45,
  };
  const toys = Object.entries(PRODUCTS).filter(([, item]) =>
    ['consumable', 'wearable', 'reusable'].includes(item.kind));
  assert.deepEqual(Object.fromEntries(toys.map(([sku, item]) => [sku, item.price])), prices);
  const effects = toys.map(([sku, item]) => {
    assert.equal(Object.isFrozen(item), true);
    assert.equal(Object.isFrozen(item.effect), true);
    const sold = purchase({ ...createEconomyState(), balance: item.price }, { sku, operationId: 'buy' });
    assert.equal(sold.ok, true, sku);
    const activate = item.kind === 'wearable' ? equip : use;
    const activated = activate(sold.snapshot, { sku, operationId: 'activate' });
    assert.equal(activated.ok, true, sku);
    const [effect] = activated.effects;
    assert.equal(effect.sku, sku);
    assert.equal(effect.type, item.effect.type);
    return effect.type;
  });
  assert.deepEqual(new Set(effects), new Set([
    'burst-confetti', 'set-avatar-accessory', 'apply-drink-status', 'blow-bubbles', 'play-street-sound', 'use-street-toy',
  ]));
  assert.deepEqual(Object.entries(PRODUCTS).filter(([, item]) => item.giftable).map(([sku]) => sku),
    ['hot-milk-tea', 'iced-drink']);
});

test('scooter quotes and part SKUs match the vehicle catalog and loadout contract', () => {
  const prices = {
    scooter: 2499, 'scooter-rental': 12,
    'scooter-paint-xiangjiang-blue': 120, 'scooter-paint-chili-red': 120, 'scooter-horn-dual': 40,
    'scooter-rear-delivery-box': 90, 'scooter-rear-utility-box': 70,
    'scooter-front-rattan-basket': 55, 'scooter-wind-plaid-quilt': 75,
    'scooter-tire-rain': 160, 'scooter-suspension-heavy': 180,
  };
  assert.deepEqual(Object.fromEntries(Object.keys(VEHICLE_PRODUCTS).map(sku => [sku, quoteProduct(sku)])), prices);
  assert.equal(quoteProduct('constructor'), null);
  for (const [sku, item] of Object.entries(VEHICLE_PRODUCTS)) {
    assert.equal(PRODUCTS[sku], item);
    if (item.kind !== 'vehicle-part') continue;
    assert.ok(VEHICLE_PART_SLOTS.includes(item.slot) || SCOOTER_PERFORMANCE_PARTS[item.slot] === sku);
    assert.equal(normalizeVehicleLoadout({ modelId: 'scooter', [item.slot]: sku })[item.slot], sku);
  }
});

test('both performance parts persist after purchase and equip without consuming stock', () => {
  const legacyLoadout = { modelId: 'scooter', paint: 'scooter-paint-xiangjiang-blue', horn: null, rear: null, front: null, wind: null };
  assert.deepEqual(normalizeVehicleLoadout(legacyLoadout), legacyLoadout);
  assert.deepEqual(normalizeVehicleLoadout({ ...legacyLoadout, tire: 'scooter-tire-unknown' }), legacyLoadout);

  let state = {
    ...createEconomyState(), balance: 340,
    inventory: { scooter: 1, [legacyLoadout.paint]: 1 }, vehicleLoadout: legacyLoadout,
  };
  for (const [slot, sku] of Object.entries(SCOOTER_PERFORMANCE_PARTS)) {
    assert.equal(resolveVehicleEntitlement({
      ...state, vehicleLoadout: { ...state.vehicleLoadout, [slot]: sku },
    }, 'scooter').loadout[slot], undefined);
    const sold = purchase(state, { sku, operationId: `buy-${slot}` });
    assert.ok(sold.ok, sold.code);
    const installed = equipVehiclePart(sold.snapshot, { sku, operationId: `equip-${slot}` });
    assert.ok(installed.ok, installed.code);
    state = installed.snapshot;
    assert.equal(state.inventory[sku], 1);
    assert.equal(purchase(state, { sku, operationId: `rebuy-${slot}` }).code, ECONOMY_CODES.ALREADY_OWNED);
  }
  assert.equal(state.balance, 0);
  const restored = JSON.parse(JSON.stringify(state));
  assert.deepEqual(resolveVehicleEntitlement(restored, 'scooter').loadout, { ...legacyLoadout, ...SCOOTER_PERFORMANCE_PARTS });
});

test('product quotes combine shop, time and rain while preserving base and free prices', () => {
  assert.equal(quoteProduct('funny-mask', { shopId: 'wuyi-shop' }), 51);
  assert.equal(quoteProduct('funny-mask', { shopId: 'taiping-stall' }), 45);
  assert.equal(quoteProduct('funny-mask', { shopId: 'riverside-kiosk' }), 49);
  assert.equal(quoteProduct('scooter', { shopId: 'vehicle-dealer' }), 2599);

  const scooterAt = context => quoteProduct('scooter', { shopId: 'vehicle-dealer', ...context });
  for (const [timeBand, hours, price] of [
    ['morning', [6, 10.99], 2524], ['midday', [11, 16.99], 2599],
    ['evening', [17, 21.99], 2674], ['late-night', [0, 5.99, 22, 23.99], 2724],
  ]) {
    assert.equal(scooterAt({ timeBand, hour: 12 }), price);
    for (const hour of hours) assert.equal(scooterAt({ hour }), price);
  }

  const late = { shopId: 'wuyi-shop', timeBand: 'late-night' };
  assert.equal(quoteProduct('hot-milk-tea', { ...late, weather: 'clear' }), 18);
  assert.equal(quoteProduct('iced-drink', { ...late, weather: 'clear' }), 17);
  assert.equal(quoteProduct('iced-drink', { ...late, weather: 'rain' }), 16);
  assert.equal(quoteProduct('hot-milk-tea', { weather: 'clear' }), 16);
  assert.equal(quoteProduct('hot-milk-tea', { weather: 'rain' }), 17);
  for (const [sku, { price }] of Object.entries(PRODUCTS)) {
    assert.equal(quoteProduct(sku, {}), price);
    assert.equal(quoteProduct(sku, { shopId: '__proto__', timeBand: 'constructor', hour: 24, weather: {} }), price);
    if (price === 0) assert.equal(quoteProduct(sku, { ...late, weather: 'rain' }), 0);
  }
});

test('fish quotes reward morning demand and adjust for stall and weather', () => {
  const fish = { speciesId: 'topmouth-culter', weightG: 590, lengthCm: 38 };
  const at = context => quoteCatch(fish, context);
  assert.equal(at(), 47);
  assert.equal(at({}), 47);
  assert.equal(at({ hour: 6 }), 51);
  assert.equal(at({ hour: 12 }), 46);
  assert.equal(at({ hour: 17 }), 48);
  assert.equal(at({ hour: 22 }), 50);
  assert.equal(at({ shopId: 'taiping-stall', timeBand: 'morning', weather: 'clear' }), 53);
  assert.equal(at({ shopId: 'taiping-stall', timeBand: 'morning', weather: 'rain' }), 54);
  assert.equal(at({ shopId: 'riverside-kiosk', timeBand: 'morning', weather: 'rain' }), 51);
  assert.equal(quoteCatch({ ...fish, weightG: Infinity }, { weather: 'rain' }), null);
});

test('fishing gear offers permanent free defaults, differentiated rods and paid bait packs', () => {
  const { rodSku, baitSku } = DEFAULT_FISHING_LOADOUT;
  assert.equal(FISHING_RODS[rodSku].price, 0);
  assert.equal(FISHING_BAITS[baitSku].price, 0);
  assert.equal(Object.keys(FISHING_RODS).length, 3);
  assert.equal(FISHING_RODS['elastic-rod'].price, 98);
  assert.equal(FISHING_RODS['carbon-rod'].price, 198);
  const basic = FISHING_RODS[rodSku].effect;
  const elastic = FISHING_RODS['elastic-rod'].effect;
  const carbon = FISHING_RODS['carbon-rod'].effect;
  assert.ok(elastic.surgeMultiplier < basic.surgeMultiplier);
  assert.ok(elastic.reelSpeedMultiplier < basic.reelSpeedMultiplier);
  assert.ok(carbon.reelSpeedMultiplier > basic.reelSpeedMultiplier);
  assert.ok(carbon.lineControlMultiplier > basic.lineControlMultiplier);
  assert.ok(carbon.surgeMultiplier > basic.surgeMultiplier);
  assert.deepEqual(Object.fromEntries(Object.entries(FISHING_BAITS).map(([sku, item]) => [sku, item.price])), {
    'plain-bait': 0, 'quick-bait': 10, 'large-fish-bait': 15, 'surge-fish-bait': 12,
  });
  assert.ok(FISHING_BAITS['quick-bait'].effect.waitMultiplier < 1);
  assert.ok(FISHING_BAITS['large-fish-bait'].effect.largeFishOddsMultiplier > 1);
  assert.equal(FISHING_BAITS['surge-fish-bait'].effect.preferredFightPattern, 'surge');
  for (const [sku, item] of Object.entries({ ...FISHING_RODS, ...FISHING_BAITS })) {
    assert.equal(PRODUCTS[sku], item);
    assert.ok(Object.isFrozen(item.effect));
  }
});

test('each independent activity has a closed payout range of safe positive integers', () => {
  assert.equal(Object.isFrozen(ACTIVITIES), true);
  assert.deepEqual(Object.keys(ACTIVITIES), ['street-stall-order', 'street-skill-challenge']);
  const ranges = { 'street-stall-order': [15, 25], 'street-skill-challenge': [20, 35] };
  for (const [id, { rewards }] of Object.entries(ACTIVITIES)) {
    const [min, max] = ranges[id];
    assert.equal(Object.isFrozen(rewards), true);
    const amounts = Object.values(rewards);
    assert.ok(amounts.every(amount => Number.isSafeInteger(amount) && amount > 0));
    assert.equal(Math.min(...amounts), min);
    assert.equal(Math.max(...amounts), max);
  }
});

test('non-rentable free bike returns null rental quotes and strict fishing blocks zero-balance defaults', () => {
  assert.equal(quoteProduct('bike'), null);
  assert.equal(quoteVehicleRental('bike', 'single-rent'), null);
  assert.equal(quoteVehicleRental('bike', 'day-rent'), null);
  assert.equal(quoteVehicleRental('bike', 'single-rent', { shopId: 'vehicle-dealer', hour: 12 }), null);
  assert.ok(quoteVehicleRental('scooter', 'single-rent') > 0);

  const zeroBalance = createEconomyState();
  assert.equal(purchase(zeroBalance, { operationId: 'buy-basic-rod', sku: 'basic-rod' }).code, ECONOMY_CODES.ALREADY_OWNED);
  assert.equal(purchase(zeroBalance, { operationId: 'buy-plain-bait', sku: 'plain-bait' }).code, ECONOMY_CODES.ALREADY_OWNED);
  assert.equal(beginFishingCast(zeroBalance, { castId: 'zero-strict', requirePaidGear: true }).code,
    ECONOMY_CODES.INSUFFICIENT_STOCK);

  let state = { ...zeroBalance, balance: 20 };
  state = purchase(state, { operationId: 'rent-rod', sku: FISHING_ROD_RENTAL_SKU }).snapshot;
  state = purchase(state, { operationId: 'buy-pack', sku: 'plain-bait-pack' }).snapshot;
  assert.equal(state.balance, 0);
  assert.equal(state.inventory['plain-bait-pack'], 20);
  const firstCast = beginFishingCast(state, {
    castId: 'paid-1', rodSku: FISHING_ROD_RENTAL_SKU, baitSku: 'plain-bait-pack', requirePaidGear: true,
  });
  assert.equal(firstCast.ok, true);
  assert.equal(firstCast.snapshot.inventory['plain-bait-pack'], 19);
  assert.equal(firstCast.snapshot.inventory[FISHING_ROD_RENTAL_SKU], undefined);
  assert.equal(beginFishingCast(firstCast.snapshot, {
    castId: 'paid-2', rodSku: FISHING_ROD_RENTAL_SKU, baitSku: 'plain-bait-pack', requirePaidGear: true,
  }).code, ECONOMY_CODES.INSUFFICIENT_STOCK);
});
