import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { streetPlayControls } from '../src/game-hud.mjs';
import { collectStreetInteractionCandidates } from '../src/nearby-interaction.mjs';
import { applyStreetActionPriority, dedupeStreetButtons } from '../src/street-action-priority.mjs';

const { spots } = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url)));
const counter = { action: 'food-counter', value: 'milk-tea', spotId: 'wuyi-tea' };
const menu = { action: 'tea-menu', value: 'wuyi-tea' };

test('real tea stalls keep their own menu and name in a service and seating overlap', () => {
  const stalls = spots.filter(s => s.kind === 'tea');
  assert.ok(stalls.some(s => s.id === 'wuyi-tea'));
  for (const stall of stalls) {
    const [candidate] = collectStreetInteractionCandidates({
      from: { x: stall.x, y: 0, z: stall.z + 1 }, streetSpots: [{ ...stall, y: 0 }],
    });
    assert.equal(candidate?.interactionKind, 'tea-kiosk');
    const { buttons } = streetPlayControls({ candidate });
    const result = applyStreetActionPriority([
      { action: 'service-shop', value: 'wuyi-fashion', key: true },
      { ...counter, spotId: stall.id }, ...buttons, { action: 'sit', value: 'plastic-stool' },
    ]);
    assert.deepEqual(result.map(b => b.action), ['service-shop', 'tea-menu', 'sit']);
    assert.deepEqual(result.filter(b => b.key).map(b => b.value), [stall.id]);
    assert.ok(result[1].label.includes(stall.label));
  }
});

test('matching street targets transfer the shortcut in either order without mutating inputs', () => {
  const keyed = Object.freeze({ ...counter, spotId: undefined, targetId: 'street:wuyi-tea', key: true });
  for (const pair of [[keyed, menu], [menu, keyed]]) {
    assert.deepEqual(dedupeStreetButtons(pair), [{ ...menu, key: true }]);
    const held = applyStreetActionPriority([...pair, { action: 'bite' }], { holdingConsumable: true });
    assert.deepEqual(held.filter(b => b.key).map(b => b.action), ['bite']);
  }
  assert.equal(menu.key, undefined);
});

test('missing or different anchors and unrelated trades survive identical captions', () => {
  for (const spotId of [undefined, '', 'juzizhou-tea']) {
    const pair = [menu, { ...counter, spotId }].map(b => ({ ...b, label: '湘韵茶铺' }));
    assert.deepEqual(dedupeStreetButtons(pair), pair);
  }
  assert.equal(dedupeStreetButtons([{ action: 'tea-menu' }, counter]).length, 2);
  assert.equal(dedupeStreetButtons([{ ...menu, targetId: 'street:yuelu-tea' }, counter]).length, 2);
  const others = [{ ...counter, spotId: 'yuelu-tea' }, { ...counter, value: 'noodles' }];
  assert.deepEqual(dedupeStreetButtons([menu, counter, ...others]), [menu, ...others]);
});

test('tea requires an explicit target and a recognized kind, even for a familiar name', () => {
  for (const candidate of [{ interactionKind: 'tea-kiosk' },
    { id: 'wuyi-tea', kind: 'tea', interactionKind: 'future', label: '湘韵茶铺' }]) {
    assert.equal(streetPlayControls({ candidate }).buttons[0].action, 'interact');
  }
  const ride = { action: 'interact', value: 'bike', key: true, vehicleKind: 'bike' };
  const { buttons } = streetPlayControls({ candidate: { id: 'bike', vehicleKind: 'bike' } });
  assert.deepEqual(dedupeStreetButtons([ride, ...buttons]), [ride]);
});

test('unknown and vehicle candidates never impersonate tea or create a food order', () => {
  for (const interactionKind of ['unknown', 'food-future', 'bike-dock', 'scooter-dock', 'constructor']) {
    const { buttons } = streetPlayControls({ candidate: { interactionKind, id: 'new', label: '测试摊' } });
    assert.deepEqual(buttons.map(b => b.action), ['interact']);
    assert.equal(buttons[0].label, '测试摊');
  }
  for (const interactionKind of ['food-stinky-tofu', 'food-noodles', 'river-bench']) {
    const { buttons } = streetPlayControls({ candidate: spots.find(s => s.interactionKind === interactionKind) });
    assert.deepEqual(buttons.map(b => b.action), interactionKind === 'river-bench'
      ? ['interact'] : ['interact', 'accept-order']);
  }
});
