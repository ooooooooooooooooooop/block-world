import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  dedupeStreetButtons,
  applyStreetActionPriority,
  pickPrimaryStreetAction,
  isConsumableStreetAction,
} from '../src/street-action-priority.mjs';

test('dedupeStreetButtons removes duplicates by action+value and preserves key flag', () => {
  const buttons = [
    { action: 'food-counter', value: 'milk-tea', label: '茶饮' },
    { action: 'food-counter', value: 'noodles', label: '米粉' },
    { action: 'food-counter', value: 'milk-tea', label: '茶饮重复', key: true },
    { action: 'stand', label: '起身' },
  ];
  const out = dedupeStreetButtons(buttons);
  assert.equal(out.length, 3);
  assert.equal(out[0].value, 'milk-tea');
  assert.equal(out[0].label, '茶饮');
  assert.equal(out[0].key, true);
  assert.equal(out[1].value, 'noodles');
  assert.equal(out[2].action, 'stand');
});

test('applyStreetActionPriority promotes bite over stand/service-shop/sit as sole key:true', () => {
  const buttons = [
    { action: 'service-shop', value: 'barber', label: '理发店', key: true },
    { action: 'stand', label: '起身', key: true },
    { action: 'bite', label: '喝一口' },
    { action: 'stow', label: '收起' },
    { action: 'sit', value: 'stool-1', label: '坐塑料凳' },
  ];
  const out = applyStreetActionPriority(buttons, { holdingConsumable: true });
  const primaries = out.filter((b) => b.key);
  assert.equal(primaries.length, 1);
  assert.equal(primaries[0].action, 'bite');
  assert.equal(pickPrimaryStreetAction(out)?.action, 'bite');
  assert.ok(out.some((b) => b.action === 'stand' && !b.key));
  assert.ok(out.some((b) => b.action === 'stow' && !b.key));
  assert.ok(out.some((b) => b.action === 'service-shop' && !b.key));
  assert.ok(out.some((b) => b.action === 'sit' && !b.key));
});

test('applyStreetActionPriority promotes night-eat when no bite button is present', () => {
  const buttons = [
    { action: 'interact', label: '扫码骑走', key: true },
    { action: 'night-eat', value: 'op-1', label: '趁热吃' },
  ];
  const out = applyStreetActionPriority(buttons, { holdingConsumable: true });
  const primaries = out.filter((b) => b.key);
  assert.equal(primaries.length, 1);
  assert.equal(primaries[0].action, 'night-eat');
  assert.equal(primaries[0].value, 'op-1');
  assert.equal(isConsumableStreetAction('night-eat'), true);
  assert.equal(isConsumableStreetAction('stand'), false);
});

test('applyStreetActionPriority keeps original primary when empty-handed or blocked', () => {
  const empty = applyStreetActionPriority([
    { action: 'service-shop', value: 'fashion', label: '服装店', key: true },
    { action: 'food-counter', value: 'milk-tea', label: '茶饮' },
  ], { holdingConsumable: false });
  assert.equal(pickPrimaryStreetAction(empty)?.action, 'service-shop');

  const blocked = applyStreetActionPriority([
    { action: 'order-plate', label: '端碗', key: true },
    { action: 'bite', label: '喝一口' },
  ], { holdingConsumable: true, blocked: true });
  assert.equal(pickPrimaryStreetAction(blocked)?.action, 'order-plate');
});

test('app.mjs wires WP15-A street priority, shared-ride park/meter, warmup, and quickTravel sync', () => {
  const source = fs.readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.match(source, /from '\.\/street-action-priority\.mjs'/);
  assert.match(source, /applyStreetActionPriority\(/);
  assert.match(source, /pickPrimaryStreetAction\(streetControls\(state\)\.buttons\)/);
  assert.match(source, /buildSharedRideSheet\(document,\{[\s\S]*?mobility,[\s\S]*?sharedRide,[\s\S]*?nowMs,[\s\S]*?busy:Boolean\(sharedTransition\),[\s\S]*?onPark,/);
  assert.match(source, /clearSharedRideMeterTimer\(\)/);
  assert.match(source, /mobilitySheetUi\.updateSharedRideMeter\(/);
  assert.match(source, /world\.scheduleSpawnCameraWarmup\?\.\(\)/);
  assert.match(source, /const travel=world\.getTravelState\?\.\(\)\?\?latest;/);
});
