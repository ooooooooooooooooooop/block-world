import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCTS, quoteProduct } from '../src/economy-catalog.mjs';
import { createEconomyState, ECONOMY_CODES, equip, gift, purchase, use } from '../src/economy-core.mjs';
import { LOCAL_STREET_TOY_PROPS } from '../src/street-toys.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXPECTED_SKUS = Object.freeze([
  'folding-stool',
  'glow-wand',
  'mini-fan',
  'badminton-racket',
]);

test('the four Changsha street toys in PRODUCTS match LOCAL_STREET_TOY_PROPS with kind reusable', () => {
  assert.deepEqual(Object.keys(LOCAL_STREET_TOY_PROPS), [...EXPECTED_SKUS]);

  for (const sku of EXPECTED_SKUS) {
    const prop = LOCAL_STREET_TOY_PROPS[sku];
    assert.equal(Object.hasOwn(PRODUCTS, sku), true, `PRODUCTS missing ${sku}`);
    assert.equal(Object.prototype.propertyIsEnumerable.call(PRODUCTS, sku), true, `${sku} must be enumerable`);

    const item = PRODUCTS[sku];
    assert.equal(Object.isFrozen(item), true, `${sku} product must be frozen`);
    assert.equal(Object.isFrozen(item.effect), true, `${sku} effect must be frozen`);
    assert.equal(item.name, prop.name, `${sku} name mismatch`);
    assert.equal(item.price, prop.priceYuan, `${sku} price mismatch`);
    assert.equal(quoteProduct(sku), prop.priceYuan, `${sku} base quote mismatch`);
    assert.equal(item.kind, 'reusable', `${sku} kind must be reusable`);
    assert.equal(item.effect.type, 'use-street-toy', `${sku} effect type mismatch`);
    assert.equal(item.effect.gesture, prop.gesture, `${sku} gesture mismatch`);
    assert.equal(prop.pointLightCount, 0, `${sku} must add zero point lights`);

    if (prop.particleKind) {
      assert.equal(item.effect.particleKind, prop.particleKind, `${sku} particleKind mismatch`);
    }
    if (prop.statusEffect) {
      assert.equal(item.effect.status, prop.statusEffect.kind, `${sku} status mismatch`);
      assert.equal(item.effect.durationMs, prop.statusEffect.durationMs, `${sku} durationMs mismatch`);
    }
  }
});

test('economy-catalog.mjs does not reverse-import street-toys.mjs', () => {
  const catalogPath = path.resolve(__dirname, '../src/economy-catalog.mjs');
  const source = fs.readFileSync(catalogPath, 'utf8');
  assert.doesNotMatch(source, /street-toys\.mjs/, 'economy-catalog.mjs must not import street-toys.mjs');
});

test('all four street toys complete real economy-core purchase and reusable use closure with boundary guards', () => {
  const totalCost = EXPECTED_SKUS.reduce((sum, sku) => sum + LOCAL_STREET_TOY_PROPS[sku].priceYuan, 0);
  assert.equal(totalCost, 25 + 18 + 35 + 45);

  let state = { ...createEconomyState(), balance: totalCost };

  for (const sku of EXPECTED_SKUS) {
    const prop = LOCAL_STREET_TOY_PROPS[sku];

    // Boundary: cannot use before owning
    const useBeforeOwn = use(state, { sku, operationId: `use-before-${sku}` });
    assert.equal(useBeforeOwn.ok, false);
    assert.equal(useBeforeOwn.code, ECONOMY_CODES.INSUFFICIENT_STOCK);

    // Boundary: cannot buy with insufficient balance
    const shortFunds = purchase({ ...createEconomyState(), balance: prop.priceYuan - 1 }, {
      sku, operationId: `short-${sku}`,
    });
    assert.equal(shortFunds.ok, false);
    assert.equal(shortFunds.code, ECONOMY_CODES.INSUFFICIENT_FUNDS);

    // Boundary: reusable asset rejects quantity > 1
    const multiBuy = purchase({ ...createEconomyState(), balance: prop.priceYuan * 2 }, {
      sku, quantity: 2, operationId: `multi-${sku}`,
    });
    assert.equal(multiBuy.ok, false);
    assert.equal(multiBuy.code, ECONOMY_CODES.INVALID_QUANTITY);

    // Normal: purchase deducts exact 1:1 coin price and grants 1 stock
    const balanceBefore = state.balance;
    const bought = purchase(state, { sku, operationId: `buy-${sku}` });
    assert.equal(bought.ok, true, `${sku} purchase failed: ${bought.code}`);
    assert.equal(bought.snapshot.balance, balanceBefore - prop.priceYuan);
    assert.equal(bought.snapshot.inventory[sku], 1);
    state = bought.snapshot;

    // Boundary: duplicate purchase blocked as already owned
    const rebuy = purchase({ ...state, balance: prop.priceYuan }, { sku, operationId: `rebuy-${sku}` });
    assert.equal(rebuy.ok, false);
    assert.equal(rebuy.code, ECONOMY_CODES.ALREADY_OWNED);

    // Boundary: reusable toy is not equippable and not giftable
    assert.equal(equip(state, { sku, operationId: `equip-${sku}` }).code, ECONOMY_CODES.NOT_EQUIPPABLE);
    assert.equal(gift(state, { sku, target: 'friend-1', operationId: `gift-${sku}` }).code, ECONOMY_CODES.NOT_GIFTABLE);

    // Normal: reusable use succeeds repeatedly without depleting stock
    const firstUse = use(state, { sku, operationId: `use-1-${sku}` });
    assert.equal(firstUse.ok, true, `${sku} first use failed: ${firstUse.code}`);
    assert.equal(firstUse.snapshot.inventory[sku], 1);
    assert.deepEqual(firstUse.effects, [{ ...PRODUCTS[sku].effect, sku, target: 'self' }]);

    // Boundary: duplicate operationId rejected
    const dupUse = use(firstUse.snapshot, { sku, operationId: `use-1-${sku}` });
    assert.equal(dupUse.ok, false);
    assert.equal(dupUse.code, ECONOMY_CODES.DUPLICATE_OPERATION);

    // Normal: second use with new operationId still succeeds and retains stock
    const secondUse = use(firstUse.snapshot, { sku, operationId: `use-2-${sku}` });
    assert.equal(secondUse.ok, true, `${sku} second use failed: ${secondUse.code}`);
    assert.equal(secondUse.snapshot.inventory[sku], 1);
    assert.deepEqual(secondUse.effects, [{ ...PRODUCTS[sku].effect, sku, target: 'self' }]);
    state = secondUse.snapshot;
  }

  assert.equal(state.balance, 0);
});
