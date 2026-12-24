import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveUnifiedInteractionFrame,
  reverifyUnifiedCandidate,
} from '../src/actor-interaction.mjs';
import {
  applyStreetActionPriority,
  pickPrimaryStreetAction,
} from '../src/street-action-priority.mjs';

test('r16-actions: arrived taxi overrides ordinary venue enter, explicit selection still wins', () => {
  const from = { x: 0, y: 0, z: 0 };
  const frameTaxiFirst = resolveUnifiedInteractionFrame({
    from,
    venue: { inside: false, venue: { portalId: 'hospital-1', name: '长沙医院' }, distance: 2 },
    taxi: { status: 'boarding', rideId: 'ride-7', distance: 3 },
    nowSec: 10,
  });
  assert.equal(frameTaxiFirst.primary?.action, 'taxi-board');
  assert.equal(frameTaxiFirst.primary?.targetId, 'taxi:ride-7');

  const frameExplicit = resolveUnifiedInteractionFrame({
    from,
    explicitSelection: { targetId: 'venue:hospital-1', action: 'venue-enter' },
    venue: { inside: false, venue: { portalId: 'hospital-1', name: '长沙医院' }, distance: 2 },
    taxi: { status: 'boarding', rideId: 'ride-7', distance: 3 },
    nowSec: 10,
  });
  assert.equal(frameExplicit.primary?.action, 'venue-enter');
  assert.equal(frameExplicit.primary?.targetId, 'venue:hospital-1');
});

test('r16-actions: distinguishes wuyi-tea tea stall and fashion shop by targetId/action', () => {
  const from = { x: 0, y: 0, z: 0 };
  const teaFrame = resolveUnifiedInteractionFrame({
    from,
    venue: {
      inside: true,
      venue: { portalId: 'wuyi-tea', kind: 'tea', name: '五一茶铺' },
      station: { id: 'tea-counter', label: '点单', distance: 1.5 },
    },
    nowSec: 1,
  });
  const fashionFrame = resolveUnifiedInteractionFrame({
    from,
    venue: {
      inside: true,
      venue: { portalId: 'wuyi-tea', kind: 'fashion', name: '五一潮服馆' },
      station: { id: 'fashion-rack', label: '换装', distance: 1.5 },
    },
    nowSec: 1,
  });
  assert.equal(teaFrame.primary?.targetId, 'venue:wuyi-tea:station:tea-counter');
  assert.equal(fashionFrame.primary?.targetId, 'venue:wuyi-tea:station:fashion-rack');
  assert.notEqual(teaFrame.primary?.targetId, fashionFrame.primary?.targetId);
});

test('r16-actions: reverifyUnifiedCandidate refreshes stale candidate without falling through to random NPC', () => {
  const stalePrimary = {
    action: 'venue-enter',
    targetId: 'venue:old-shop',
    kind: 'venue-enter',
    expiresAtSec: 5,
  };
  const freshNpcOnly = resolveUnifiedInteractionFrame({
    from: { x: 0, y: 0, z: 0 },
    npc: { id: 'npc-1', name: '路人', x: 1, y: 0, z: 0 },
    nowSec: 10,
  });
  const check = reverifyUnifiedCandidate(stalePrimary, freshNpcOnly, { nowSec: 10 });
  assert.equal(check.ok, false);
  assert.equal(check.stale, true);
  assert.equal(check.refreshedCandidate, null);
});

test('r16-actions: active delivery beats taxi and street-stall; no candidates returns null', () => {
  const frame = resolveUnifiedInteractionFrame({
    from: { x: 0, y: 0, z: 0 },
    delivery: { consume: true, action: 'complete', runId: 'run-1', distance: 2 },
    taxi: { status: 'boarding', rideId: 'ride-1', distance: 1 },
    nowSec: 1,
  });
  assert.equal(frame.primary?.action, 'delivery-complete');
  assert.equal(frame.primary?.targetId, 'run-1');

  const empty = resolveUnifiedInteractionFrame({ from: { x: 0, y: 0, z: 0 }, nowSec: 1 });
  assert.equal(empty.primary, null);
  assert.equal(empty.candidates.length, 0);
});

test('r16-actions: applyStreetActionPriority promotes consumable only when unblocked', () => {
  const buttons = [
    { action: 'venue-service', value: 'tea', label: '点单', key: true },
    { action: 'bite', value: 'food', label: '吃一口' },
  ];
  const promoted = applyStreetActionPriority(buttons, { holdingConsumable: true, blocked: false });
  assert.equal(pickPrimaryStreetAction(promoted)?.action, 'bite');
  const blocked = applyStreetActionPriority(buttons, { holdingConsumable: true, blocked: true });
  assert.equal(pickPrimaryStreetAction(blocked)?.action, 'venue-service');
});

test('r16-actions: detects DOM vs dispatcher interaction identity mismatch', () => {
  const compareIdentity = (domTargetId, dispatcherTargetId) => {
    const domId = String(domTargetId || '').trim();
    const dispId = String(dispatcherTargetId || '').trim();
    if (!domId || !dispId) return { valid: false, mismatch: 1 };
    return { valid: true, mismatch: domId === dispId ? 0 : 1 };
  };
  const ok = compareIdentity('venue-enter', 'venue-enter');
  assert.equal(ok.valid, true);
  assert.equal(ok.mismatch, 0);

  const mismatch = compareIdentity('venue-enter', 'food-menu');
  assert.equal(mismatch.valid, true);
  assert.equal(mismatch.mismatch, 1);

  const missingDispatcher = compareIdentity('venue-enter', '');
  assert.equal(missingDispatcher.valid, false);
  assert.equal(missingDispatcher.mismatch, 1);
});
