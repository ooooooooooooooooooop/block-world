import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRouteLifecycle,
  normalizeReachableFallback,
  formatDestinationHint,
} from '../src/app/route-lifecycle.mjs';
import {
  mergePlaceEntries,
  rankPlacesByQuery,
  evaluateCrossCategoryHint,
} from '../src/app/place-search.mjs';

test('R15 WP-B: route lifecycle request-generation toast ownership & cancellation', () => {
  const events = [];
  const lc = createRouteLifecycle({
    showToast: (msg, meta) => events.push({ type: 'show', msg, id: meta.requestId }),
    clearToast: () => events.push({ type: 'clear' }),
    cancelPlan: () => events.push({ type: 'cancel' }),
  });

  const r1 = lc.beginPlanning('规划 1');
  const r2 = lc.beginPlanning('规划 2');
  assert.equal(lc.isCurrent(r1), false);
  assert.equal(lc.isCurrent(r2), true);

  // Late callback from r1 must NOT clear r2's toast
  lc.finishPlanning(r1);
  assert.equal(lc.currentToastOwnerId(), r2);
  assert.equal(events.filter(e => e.type === 'clear').length, 0);

  // r2 finishes normally and clears its own toast
  lc.finishPlanning(r2);
  assert.equal(lc.currentToastOwnerId(), null);
  assert.equal(events.filter(e => e.type === 'clear').length, 1);

  // Settlement invalidates active planning & clears toast
  const r3 = lc.beginPlanning('规划 3');
  lc.invalidateForSettlement();
  assert.equal(lc.isCurrent(r3), false);
  assert.equal(lc.currentToastOwnerId(), null);
  assert.equal(events.filter(e => e.type === 'cancel').length, 1);

  // Successful ride boarding also invalidates stale requests
  const r4 = lc.beginPlanning('规划 4');
  lc.invalidateForRide();
  assert.equal(lc.isCurrent(r4), false);
  assert.equal(events.filter(e => e.type === 'cancel').length, 2);
});

test('R15 WP-B: fallback preserves elevation (y/layer) & natural destination hints replace dev copy', () => {
  const fb = normalizeReachableFallback(
    {
      reason: 'target-final-leg-blocked',
      lastReachableDistance: 14.5,
      lastReachablePoint: { x: -100, y: 3.2, z: 240, layer: 'ground', reason: 'pillar' },
    },
    { id: 'xiangjiang-stage-fishing', name: '湘江钓台' },
  );
  assert.equal(fb.y, 3.2);
  assert.equal(fb.layer, 'ground');
  assert.equal(fb.reason, 'target-final-leg-blocked');
  assert.equal(fb.pointReason, 'pillar');
  assert.equal(fb.targetId, 'xiangjiang-stage-fishing');

  const hintIdle = formatDestinationHint({ targetSnapDistance: 39 });
  assert.doesNotMatch(hintIdle, /来源地图点|39\s*米/);
  assert.match(hintIdle, /沿步道走到附近/);

  const hintWalking = formatDestinationHint({ targetSnapDistance: 39 }, { alreadyWalking: true });
  assert.match(hintWalking, /最后一段请步行/);
});

test('R15 WP-B: place search merges same-ID aliases, prioritizes exact name, and emits cross-category hint', () => {
  const merged = mergePlaceEntries([
    { id: 'street:wuyi-tea', name: '五一茶', category: 'tea', aliases: ['茶亭'] },
    { id: 'street:wuyi-tea', name: '湘韵茶铺', fullName: '湘韵茶铺', category: 'drink', aliases: ['幽兰'] },
    { id: 'poi:other', name: '湘韵茶铺旁小吃', category: 'food', aliases: [] },
  ]);
  assert.equal(merged.length, 2);
  const tea = merged.find(p => p.id === 'street:wuyi-tea');
  assert.equal(tea.name, '湘韵茶铺');
  assert.ok(tea.aliases.includes('五一茶'));
  assert.ok(tea.aliases.includes('茶亭'));
  assert.ok(tea.aliases.includes('幽兰'));

  const ranked = rankPlacesByQuery(merged, '湘韵茶铺');
  assert.equal(ranked[0].id, 'street:wuyi-tea');

  const cross = evaluateCrossCategoryHint({
    allMatchesCount: 2,
    activeCategory: 'food',
    query: '钓鱼',
  });
  assert.equal(cross.kind, 'cross-category');
  assert.equal(cross.message, '当前【餐饮】分类无结果，点击切回全部分类搜索');

  // Global zero matches must NOT produce a fake cross-category hint
  const none = evaluateCrossCategoryHint({
    allMatchesCount: 0,
    activeCategory: 'food',
    query: '不存在的神秘地点',
  });
  assert.equal(none, null);
});
