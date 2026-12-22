import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createVenueEntryInputGuard,
  resolveUnifiedInteractionFrame,
  reverifyUnifiedCandidate,
} from '../src/actor-interaction.mjs';
import {
  describeNearestInteractableHint,
  resolveDistrictNpcGreeting,
} from '../src/nearby-interaction.mjs';
import {
  buildMetroSearchEntries,
  formatMetroClusterLabel,
  layoutMetroMarkers,
  summarizeMetroMarkerCounts,
} from '../src/metro-map-layer.mjs';
import {
  buildTaxiDestinationList,
  createClockMinuteSubscription,
  createDeliveryRunCleaner,
  deduplicateFriendsEntries,
  ensureWalkHintDismissible,
  evaluateTaxiPreflight,
  formatDistrictAndBuildingLabel,
  formatTimeOfDayCopy,
  replaceMorningLightCopy,
  routeProgressText,
  streetPlayControls,
  suggestCategoryForBrandQuery,
  syncOverlayLocationCapsule,
  syncPhoneMovementPauseHint,
} from '../src/game-hud.mjs';
import { SURFACE_METRO_EXITS } from '../src/wuyi-metro-exits.mjs';

test('unified interaction frame prioritizes explicit > delivery/counter/fishing > stall > reachable NPC and exposes conflicts', () => {
  const from = { x: 0, y: 0, z: 0 };
  const frame = resolveUnifiedInteractionFrame({
    from,
    yaw: 0,
    delivery: { consume: true, action: 'complete', runId: 'run-1', label: '交货', distance: 1.5 },
    streetCandidate: { id: 'stall-1', label: '茶饮摊', x: 1, y: 0, z: -2 },
    npc: { id: 'npc-1', name: '路人甲', position: { x: 0.5, y: 0, z: -1.8 } },
    nowSec: 10,
  });
  assert.equal(frame.primary?.action, 'delivery-complete');
  assert.equal(frame.primary?.targetId, 'run-1');
  assert.equal(frame.hasConflict, true);
  assert.equal(frame.switchableActions.length, 3);

  const explicitFrame = resolveUnifiedInteractionFrame({
    from,
    yaw: 0,
    explicitSelection: { action: 'street-interact', targetId: 'street:stall-1' },
    delivery: { consume: true, action: 'complete', runId: 'run-1', label: '交货', distance: 1.5 },
    streetCandidate: { id: 'stall-1', label: '茶饮摊', x: 1, y: 0, z: -2 },
    npc: { id: 'npc-1', name: '路人甲', position: { x: 0.5, y: 0, z: -1.8 } },
    nowSec: 10,
  });
  assert.equal(explicitFrame.primary?.action, 'street-interact');
  assert.equal(explicitFrame.primary?.targetId, 'street:stall-1');
});

test('reverifyUnifiedCandidate refreshes stale non-NPC candidate without falling through to a random NPC', () => {
  const from = { x: 0, y: 0, z: 0 };
  const initialFrame = resolveUnifiedInteractionFrame({
    from,
    streetCandidate: { id: 'tea-1', label: '茶铺', x: 0, y: 0, z: -2 },
    npc: { id: 'npc-random', name: '路人', position: { x: 1, y: 0, z: -1.5 } },
    nowSec: 10,
    ttlSec: 0.5,
  });
  assert.equal(initialFrame.primary?.kind, 'street-stall');

  // Next frame: tea stall moved out of range, only random NPC remains
  const nextFrame = resolveUnifiedInteractionFrame({
    from,
    npc: { id: 'npc-random', name: '路人', position: { x: 1, y: 0, z: -1.5 } },
    nowSec: 10.2,
  });
  const check = reverifyUnifiedCandidate(initialFrame.primary, nextFrame, { nowSec: 10.2 });
  assert.equal(check.ok, false);
  assert.equal(check.stale, true);
  assert.equal(check.refreshedCandidate, null);

  // Also test NPC reachability boundary (>5m or floor diff >0.9m rejected)
  const blockedNpcFrame = resolveUnifiedInteractionFrame({
    from,
    npc: { id: 'npc-upper', name: '二楼路人', position: { x: 0, y: 2.2, z: -1 } },
    nowSec: 11,
  });
  assert.equal(blockedNpcFrame.primary, null);
});

test('venue entry input guard requires key release before accepting next interact and indoor HUD keeps counter hint + independent exit', () => {
  const guard = createVenueEntryInputGuard();
  assert.equal(guard.canAcceptInteract(), true);
  guard.markEntered(1000);
  assert.equal(guard.canAcceptInteract(), false);
  assert.equal(guard.canAcceptInteract({ isRepeat: true }), false);
  guard.markInputReleased();
  assert.equal(guard.canAcceptInteract(), true);
  assert.equal(guard.canAcceptInteract({ isRepeat: true }), false);

  const indoorWaiting = streetPlayControls({
    venue: {
      venue: { name: '悦方茶饮店', kind: 'tea', portalId: 'yuefang-tea' },
      inside: true,
      station: null,
      atExit: false,
      allowIndependentExit: true,
      counterHint: true,
      counterDirection: '正前方',
      counterDistance: 4.2,
    },
  });
  assert.match(indoorWaiting.line, /正前方/);
  assert.match(indoorWaiting.line, /4 米/);
  const exitBtn = indoorWaiting.buttons.find(b => b.action === 'venue-exit');
  assert.ok(exitBtn, 'independent exit button should be present inside venue');
  assert.equal(exitBtn.key, false);

  const atExitOnly = streetPlayControls({
    venue: {
      venue: { name: '悦方茶饮店', kind: 'tea', portalId: 'yuefang-tea' },
      inside: true,
      station: null,
      atExit: true,
      allowIndependentExit: true,
    },
  });
  assert.equal(atExitOnly.buttons.find(b => b.action === 'venue-exit')?.key, true);
});

test('fishing hints cover outside direction/distance, inside no-gear prompt, inside with-gear cast, and reachable-only NPC hints', () => {
  const player = { x: 0, y: 0, z: 0, yaw: 0 };
  const outsideHint = describeNearestInteractableHint({
    player,
    fishingTarget: { name: '杜甫江阁钓点', point: { x: 0, y: 0, z: -22 }, radius: 4, hasPaidGear: false },
  });
  assert.match(outsideHint, /正前方/);
  assert.match(outsideHint, /22 米/);

  const insideNoGear = describeNearestInteractableHint({
    player,
    fishingTarget: { name: '杜甫江阁钓点', point: { x: 0, y: 0, z: -2 }, radius: 4, hasPaidGear: false },
  });
  assert.match(insideNoGear, /租购鱼竿与饵料/);

  const insideWithGear = describeNearestInteractableHint({
    player,
    fishingTarget: { name: '杜甫江阁钓点', point: { x: 0, y: 0, z: -2 }, radius: 4, hasPaidGear: true },
  });
  assert.match(insideWithGear, /蓄力甩竿/);

  // Unreachable NPC filtered out
  const filteredNpcHint = describeNearestInteractableHint({
    player,
    npcs: [{ id: 'behind-wall', position: { x: 0, y: 0, z: -3 } }],
    canReachNpc: () => false,
  });
  assert.match(filteredNpcHint, /走近一位路人/);

  assert.match(resolveDistrictNpcGreeting({ district: '坡子街' }), /坡子街|火宫殿/);
  assert.match(resolveDistrictNpcGreeting({ district: '橘子洲' }), /橘子洲|湘江/);
});

test('delivery run cleaner enforces once-only settlement per runId and canComplete overrides blocked route text', () => {
  const cleaner = createDeliveryRunCleaner();
  assert.equal(cleaner.tryClaimSettlement('run-abc'), true);
  assert.equal(cleaner.tryClaimSettlement('run-abc'), false);
  assert.equal(cleaner.hasSettled('run-abc'), true);

  let routeCleared = false;
  let blockedCleared = false;
  let taxiReset = false;
  const cleaned = cleaner.cleanupRun('run-abc', {
    activeRouteRunId: 'run-abc',
    taxiDefaultRunId: 'run-abc',
    clearRoute: () => { routeCleared = true; },
    clearBlocked: () => { blockedCleared = true; },
    resetTaxiDefault: () => { taxiReset = true; },
  });
  assert.equal(cleaned.routeCleared, true);
  assert.equal(routeCleared, true);
  assert.equal(blockedCleared, true);
  assert.equal(taxiReset, true);

  const readyText = routeProgressText({
    remainingMeters: 2,
    estimatedSeconds: 2,
    phase: 'walking',
    stopReason: { code: 'vehicle-collision', message: '前方有车辆' },
    canComplete: true,
  });
  assert.match(readyText, /已抵达交货点/);
  assert.doesNotMatch(readyText, /车辆/);
});

test('taxi destination list merges map target, major hubs, and nearby 120-4200m by ID; preflight validates all 5 states + stale discard', () => {
  const start = { x: 0, y: 0, z: 0 };
  const pois = [
    { id: 'pozi', name: '坡子街', district: '天心区', world: { x: 500, z: 200 } },
    { id: 'orange', name: '橘子洲', district: '岳麓区', world: { x: -1200, z: 400 } },
    { id: 'yuelu', name: '岳麓书院', district: '岳麓区', world: { x: -3100, z: 800 } },
    { id: 'far-spot', name: '远郊公园', district: '望城区', world: { x: 9500, z: 0 } },
  ];
  const merged = buildTaxiDestinationList({
    start,
    route: { requestPoi: { id: 'pozi', name: '坡子街', world: { x: 500, z: 200 } } },
    pois,
  });
  const ids = merged.map(d => d.id);
  assert.equal(new Set(ids).size, ids.length, 'destinations must be deduplicated by id');
  assert.ok(ids.includes('pozi'));
  assert.ok(ids.includes('orange'));
  assert.ok(ids.includes('yuelu'));

  const searchedFar = buildTaxiDestinationList({ start, pois, query: '远郊' });
  assert.equal(searchedFar.length, 1);
  assert.equal(searchedFar[0].outOfServiceRange, true);
  assert.match(searchedFar[0].outOfRangeReason, /超出/);

  assert.equal(evaluateTaxiPreflight({ checking: true }).status, 'checking');
  assert.equal(evaluateTaxiPreflight({ position: start, destination: pois[0], pickupRoute: null }).status, 'pickup-unavailable');
  assert.equal(evaluateTaxiPreflight({ position: start, destination: pois[3] }).status, 'unreachable');
  assert.equal(evaluateTaxiPreflight({ position: start, destination: pois[0], balance: 5, estimatedFare: 12 }).status, 'insufficient-funds');
  assert.equal(evaluateTaxiPreflight({ position: start, destination: pois[0], balance: 50, estimatedFare: 12 }).status, 'ready');
  const staleMoved = evaluateTaxiPreflight({
    position: { x: 10, y: 0, z: 0 },
    originSnapshot: { x: 0, y: 0, z: 0 },
    destination: pois[0],
  });
  assert.equal(staleMoved.status, 'stale');
  assert.equal(staleMoved.discard, true);
});

test('metro search entries, viewport vs total counts, brand category suggestions, and district+building label work cleanly', () => {
  const metroEntries = buildMetroSearchEntries(SURFACE_METRO_EXITS);
  assert.ok(metroEntries.length > 0);
  assert.equal(metroEntries[0].metroRideOpen, false);
  assert.match(metroEntries[0].serviceNote, /乘车暂未开放/);
  assert.ok(metroEntries[0].aliases.includes('地铁'));

  const markers = layoutMetroMarkers(SURFACE_METRO_EXITS.slice(0, 4), {
    project: (x, z) => [100 + (x - SURFACE_METRO_EXITS[0].x) * 0.05, 100 + (z - SURFACE_METRO_EXITS[0].z) * 0.05],
    width: 300,
    height: 300,
  });
  const counts = summarizeMetroMarkerCounts(SURFACE_METRO_EXITS, markers);
  assert.equal(counts.totalExits, SURFACE_METRO_EXITS.length);
  assert.equal(counts.rideOpen, false);
  assert.match(formatMetroClusterLabel(3, 'zh', { totalExits: 8 }), /视窗 3 口 \/ 共 8 口/);

  const teaSuggestion = suggestCategoryForBrandQuery('茶颜悦色');
  assert.equal(teaSuggestion?.suggestedQuery, '茶饮');
  const noodleSuggestion = suggestCategoryForBrandQuery('公交新村粉店');
  assert.equal(noodleSuggestion?.suggestedQuery, '米粉');

  const poziLabel = formatDistrictAndBuildingLabel({
    districtName: '坡子街',
    nearbyBuilding: { name: '火宫殿牌坊' },
  });
  assert.equal(poziLabel, '坡子街 · 火宫殿牌坊');
});

test('time-of-day copy replaces morning copy, clock minute subscription syncs HUD & phone, and overlay hides location capsule', () => {
  assert.equal(formatTimeOfDayCopy(7), '晨光');
  assert.equal(formatTimeOfDayCopy(13), '日光');
  assert.equal(formatTimeOfDayCopy(18), '暮色');
  assert.equal(formatTimeOfDayCopy(22), '夜色');
  assert.equal(replaceMorningLightCopy('湘江晨光正好', 21.5), '湘江夜色正好');

  const clockSub = createClockMinuteSubscription();
  const hudTicks = [];
  const phoneTicks = [];
  clockSub.subscribe(s => hudTicks.push(s.formatted));
  clockSub.subscribe(s => phoneTicks.push(s.formatted));
  clockSub.publish({ hour: 12.5, weather: 'clear' });
  clockSub.publish({ hour: 12.501, weather: 'clear' }); // same minute -> deduplicated
  clockSub.publish({ hour: 12.52, weather: 'clear' }); // next minute -> both notified
  assert.deepEqual(hudTicks, phoneTicks);
  assert.equal(hudTicks.length, 2);

  // Minimal DOM mock for overlay capsule, friends dedupe, walk-hint dismiss, phone pause hint
  const makeEl = (id) => ({
    id,
    hidden: false,
    dataset: {},
    attrs: {},
    children: [],
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    querySelector() { return null; },
    append(child) { this.children.push(child); },
    prepend(child) { this.children.unshift(child); },
  });
  const topbar = makeEl('topbar');
  const walkHint = makeEl('walk-hint');
  const phoneShell = makeEl('smartphone-shell');
  const f1 = makeEl('friends-button');
  const f2 = makeEl('friends-dup');
  const mockDoc = {
    getElementById: (id) => ({ topbar, 'walk-hint': walkHint, 'smartphone-shell': phoneShell })[id] ?? null,
    querySelectorAll: () => [f1, f2],
    createElement: (tag) => makeEl(tag),
  };

  syncOverlayLocationCapsule(mockDoc, true);
  assert.equal(topbar.dataset.overlayHidden, 'true');
  syncOverlayLocationCapsule(mockDoc, false);
  assert.equal(topbar.dataset.overlayHidden, undefined);

  assert.equal(deduplicateFriendsEntries(mockDoc), 1);
  assert.equal(f2.hidden, true);

  assert.equal(ensureWalkHintDismissible(mockDoc), true);
  assert.equal(walkHint.children.length, 1);
  walkHint.children[0].onclick();
  assert.equal(walkHint.hidden, true);

  const pauseHint = syncPhoneMovementPauseHint(mockDoc, true);
  assert.ok(pauseHint);
  assert.equal(pauseHint.hidden, false);
  assert.match(pauseHint.textContent, /暂停移动/);
});
