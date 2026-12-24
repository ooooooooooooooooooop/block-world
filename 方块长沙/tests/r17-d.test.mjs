import { applyStreetActionPriority, pickPrimaryStreetAction } from '../src/street-action-priority.mjs';

test('tea candidate keeps E in an overlapping service radius without hiding the shop', () => {
  const shop = {action:'service-shop', value:'wuyi-fashion', key:true};
  const tea = {action:'tea-menu', value:'wuyi-tea', key:true};
  const controls = applyStreetActionPriority([shop, tea]);
  assert.deepEqual(controls.filter(b => b.key), [tea]);
  assert.equal(controls[0].value, shop.value);
  assert.equal(pickPrimaryStreetAction(applyStreetActionPriority([shop])).value, shop.value);
});
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VENUES } from '../src/venue-registry.mjs';
import { createVenueEntryInputGuard, resolveUnifiedInteractionFrame } from '../src/actor-interaction.mjs';
import { resolvePrimary } from '../src/r17-primary-action.mjs';

const tea = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url))).spots.find(s => s.id === 'wuyi-tea');
const shop = VENUES.find(v => v.id === 'youlan-tea');
const from = { x: shop.door.x + 1, z: shop.door.z + 1 };
const toward = p => Math.atan2(p.x - from.x, from.z - p.z);
const outside = { from, venue: { venue: shop }, streetCandidate: tea, yaw: toward(tea) };

test('real tea stall and door identities follow facing, visibility and explicit selection', () => {
  const stall = resolvePrimary(outside);
  assert.equal(stall.targetId, 'street:wuyi-tea');
  const door = resolvePrimary({ ...outside, yaw: toward(shop.door) });
  assert.equal(door.targetId, shop.portalId);
  assert.equal(resolvePrimary({ ...outside, explicitSelection: door }).targetId, door.targetId);
  assert.equal(resolvePrimary({ ...outside, streetCandidate: { ...tea, visible: false } }).targetId, door.targetId);
  assert.equal(resolvePrimary({ ...outside, venue: { venue: shop, visible: false }, yaw: toward(shop.door) }).targetId, stall.targetId);
  assert.equal(resolvePrimary(outside, { source: 'button', expected: door }).targetId, door.targetId);
});

test('stale tea, changed action, turned view and missing explicit target never dispatch another door', () => {
  const expected = resolvePrimary(outside);
  const fresh = { ...outside, nowSec: 1 };
  assert.equal(resolvePrimary(fresh, { expected }).reason, 'candidate-expired-refreshed');
  assert.equal(resolvePrimary(resolveUnifiedInteractionFrame(fresh), { expected }).action, null);
  assert.equal(resolvePrimary({ ...fresh, explicitSelection: expected }).action, null);
  assert.equal(resolvePrimary(outside, { expected: { ...expected, action: 'venue-enter' } }).action, null);
  assert.equal(resolvePrimary({ ...outside, yaw: toward(shop.door) }, { expected }).action, null);
  const gone = { ...outside, streetCandidate: null };
  assert.equal(resolvePrimary(gone, { source: 'button', expected }).action, null);
  assert.equal(resolvePrimary({ ...gone, explicitSelection: expected }).action, null);
});

test('0/16/32 ms entry guard, remote button, near E, counter and editable focus', () => {
  const guard = createVenueEntryInputGuard();
  const indoor = { inside: true, venue: shop, exitDist: 1.401, atExit: false, allowIndependentExit: true };
  const far = resolveUnifiedInteractionFrame({ venue: indoor });
  const near = { venue: { ...indoor, exitDist: 1.4, atExit: true } };
  guard.markEntered(0);
  assert.equal(resolvePrimary(near, { guard, nowSec: .016, event: { repeat: true } }).action, null);
  assert.equal(resolvePrimary(near, { guard }).action, null);
  guard.markInputReleased();
  assert.equal(far.primary, null);
  assert.equal(resolvePrimary(far, { guard, nowSec: .032 }).action, null);
  assert.equal(resolvePrimary(far, { source: 'button', expected: far.candidates[0] }).action, 'venue-exit');
  assert.equal(resolvePrimary(near, { guard, nowSec: .048 }).action, 'venue-exit');
  assert.equal(resolvePrimary(near, { event: { target: { tagName: 'INPUT' } } }).reason, 'editing');
  const counter = { venue: { ...indoor, station: { id: 'tea' } }, delivery: { consume: true, action: 'complete' } };
  assert.equal(resolvePrimary(counter).action, 'venue-service');
});
