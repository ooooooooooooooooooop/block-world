// 跨模块世界不变量毫秒级测试（无 DOM、无浏览器、无网络、无定时等待）。
// 边界说明：本测试直接调用生产纯函数与真实街景/商业数据，核对锚点存在性、目标构造与服务半径几何不变量；
// UI 焦点管理、路网连通性、避障与自动步行（autoWalk）仍须由真实浏览器运行（如 R16 fast-gate）验证，不能由纯函数替代。

import assert from 'node:assert/strict';
import { test } from 'node:test';
import streetLife from '../data/street-life.json' with { type: 'json' };
import { buildCommerceRouteTarget, MAX_COMMERCE_INTERACTION_RADIUS } from '../src/commerce-route-target.mjs';
import { isNearNightMarketStall, NIGHT_MARKET_STALL } from '../src/night-market.mjs';
import { foodCounter, isNearFoodCounter, isNearMilkTeaShop, MILK_TEA_BRANDS } from '../src/changsha-milktea.mjs';

const AXIAL_DIRECTIONS = Object.freeze([
  ['+x', 1, 0],
  ['-x', -1, 0],
  ['+z', 0, 1],
  ['-z', 0, -1],
]);

// 可精确表示的二进制步进，用于验证超界与边界附近行为。
const EXACT_OVERFLOW_STEP = 0.125;

function assertCommerceReachabilityInvariant({ shop, spots, isNear, localizedName = shop?.name }) {
  const target = buildCommerceRouteTarget({ shop, spots, localizedName });
  assert.ok(target, `expected route target for shop=${shop?.id} anchor=${shop?.anchorId ?? shop?.id}`);
  assert.equal(target.id, `commerce:${shop.id}`);
  assert.equal(target.name, localizedName);
  assert.ok(Number.isFinite(target.world.x) && Number.isFinite(target.world.z), `non-finite target world for ${shop.id}`);
  assert.ok(
    Number.isFinite(target.interactionRadius) && target.interactionRadius > 0 &&
    target.interactionRadius <= MAX_COMMERCE_INTERACTION_RADIUS,
    `unexpected interactionRadius=${target.interactionRadius} for ${shop.id}`,
  );
  assert.equal(isNear(target.world), true, `target center for ${shop.id} must satisfy service predicate`);
  for (const [axis, dx, dz] of AXIAL_DIRECTIONS) {
    const edgePos = {
      x: target.world.x + dx * target.interactionRadius,
      z: target.world.z + dz * target.interactionRadius,
    };
    assert.equal(
      isNear(edgePos),
      true,
      `target interactionRadius boundary (${axis}, r=${target.interactionRadius}) for ${shop.id} must satisfy service predicate`,
    );
  }
  return target;
}

test('真实夜市摊位锚点、目标构造与服务边界不变量', () => {
  const anchor = streetLife.spots.find(spot => spot.id === NIGHT_MARKET_STALL.anchorId);
  assert.ok(anchor, `missing real street-life anchor: ${NIGHT_MARKET_STALL.anchorId}`);
  const counter = foodCounter(NIGHT_MARKET_STALL.anchorId, NIGHT_MARKET_STALL.name);
  assert.ok(counter);
  assert.equal(counter.x, anchor.x);
  assert.equal(counter.z, anchor.z);
  assert.equal(counter.radiusMeters, 5);
  assert.equal(NIGHT_MARKET_STALL.radiusMeters, 10);

  const target = assertCommerceReachabilityInvariant({
    shop: NIGHT_MARKET_STALL,
    spots: streetLife.spots,
    isNear: pos => isNearNightMarketStall(pos, NIGHT_MARKET_STALL.id) && isNearFoodCounter(pos, NIGHT_MARKET_STALL),
  });
  assert.deepEqual(target.world, { x: anchor.x, z: anchor.z });
  assert.equal(target.interactionRadius, MAX_COMMERCE_INTERACTION_RADIUS);

  // 真实服务边界（<= radiusMeters）与超界（> radiusMeters），使用精确可表示轴向偏移。
  for (const [axis, dx, dz] of AXIAL_DIRECTIONS) {
    const onBoundary = {
      x: NIGHT_MARKET_STALL.x + dx * NIGHT_MARKET_STALL.radiusMeters,
      z: NIGHT_MARKET_STALL.z + dz * NIGHT_MARKET_STALL.radiusMeters,
    };
    const exactDist = Math.hypot(onBoundary.x - NIGHT_MARKET_STALL.x, onBoundary.z - NIGHT_MARKET_STALL.z);
    if (exactDist <= NIGHT_MARKET_STALL.radiusMeters) {
      assert.equal(
        isNearNightMarketStall(onBoundary, NIGHT_MARKET_STALL.id),
        true,
        `night market boundary ${axis} should be inside range`,
      );
    }
    const justInside = {
      x: NIGHT_MARKET_STALL.x + dx * (NIGHT_MARKET_STALL.radiusMeters - EXACT_OVERFLOW_STEP),
      z: NIGHT_MARKET_STALL.z + dz * (NIGHT_MARKET_STALL.radiusMeters - EXACT_OVERFLOW_STEP),
    };
    assert.equal(
      isNearNightMarketStall(justInside, NIGHT_MARKET_STALL.id),
      true,
      `night market near-boundary ${axis} should be inside range`,
    );
    const outside = {
      x: NIGHT_MARKET_STALL.x + dx * (NIGHT_MARKET_STALL.radiusMeters + EXACT_OVERFLOW_STEP),
      z: NIGHT_MARKET_STALL.z + dz * (NIGHT_MARKET_STALL.radiusMeters + EXACT_OVERFLOW_STEP),
    };
    assert.equal(
      isNearNightMarketStall(outside, NIGHT_MARKET_STALL.id),
      false,
      `night market outside ${axis} should be out of range`,
    );
  }
});

test('真实奶茶铺全量锚点、目标构造与服务边界不变量', () => {
  assert.ok(MILK_TEA_BRANDS.length > 0, 'MILK_TEA_BRANDS must not be empty');
  for (const shop of MILK_TEA_BRANDS) {
    const anchor = streetLife.spots.find(spot => spot.id === shop.anchorId);
    assert.ok(anchor, `missing real street-life anchor for milk tea shop=${shop.id} anchor=${shop.anchorId}`);
    const counter = foodCounter(shop.anchorId, shop.name);
    assert.ok(counter);
    assert.equal(counter.x, anchor.x);
    assert.equal(counter.z, anchor.z);
    assert.equal(shop.radiusMeters, 5);

    const target = assertCommerceReachabilityInvariant({
      shop,
      spots: streetLife.spots,
      isNear: pos => isNearMilkTeaShop(pos, shop.id) && isNearFoodCounter(pos, shop),
    });
    assert.deepEqual(target.world, { x: anchor.x, z: anchor.z });
    assert.equal(target.interactionRadius, MAX_COMMERCE_INTERACTION_RADIUS);

    for (const [axis, dx, dz] of AXIAL_DIRECTIONS) {
      const onBoundary = {
        x: shop.x + dx * shop.radiusMeters,
        z: shop.z + dz * shop.radiusMeters,
      };
      const exactDist = Math.hypot(onBoundary.x - shop.x, onBoundary.z - shop.z);
      if (exactDist <= shop.radiusMeters) {
        assert.equal(
          isNearMilkTeaShop(onBoundary, shop.id),
          true,
          `milk tea ${shop.id} boundary ${axis} should be inside range`,
        );
      }
      const justInside = {
        x: shop.x + dx * (shop.radiusMeters - EXACT_OVERFLOW_STEP),
        z: shop.z + dz * (shop.radiusMeters - EXACT_OVERFLOW_STEP),
      };
      assert.equal(
        isNearMilkTeaShop(justInside, shop.id),
        true,
        `milk tea ${shop.id} near-boundary ${axis} should be inside range`,
      );
      const outside = {
        x: shop.x + dx * (shop.radiusMeters + EXACT_OVERFLOW_STEP),
        z: shop.z + dz * (shop.radiusMeters + EXACT_OVERFLOW_STEP),
      };
      assert.equal(
        isNearMilkTeaShop(outside, shop.id),
        false,
        `milk tea ${shop.id} outside ${axis} should be out of range`,
      );
    }
  }
});

test('目标构造函数默认 anchorId、半径优先级、显式小值与截断上限', () => {
  const spots = [
    { id: 'spot-a', x: 10, z: 20, interactionRadius: 3.5, radiusMeters: 3.0, radius: 2.5 },
    { id: 'spot-b', x: 30, z: 40, radiusMeters: 2.75, radius: 2.0 },
    { id: 'spot-c', x: 50, z: 60, radius: 1.5 },
    { id: 'spot-d', x: 70, z: 80 },
  ];

  // 默认 anchorId = shop.id，且 shop.radiusMeters 优先级最高；显式小值保留。
  const t1 = buildCommerceRouteTarget({
    shop: { id: 'spot-a', name: 'A店', radiusMeters: 2.25 },
    spots,
    localizedName: 'Shop A',
  });
  assert.deepEqual(t1, {
    id: 'commerce:spot-a',
    name: 'Shop A',
    world: { x: 10, z: 20 },
    interactionRadius: 2.25,
  });

  // 缺省 shop.radiusMeters 时按 spot.interactionRadius > spot.radiusMeters > spot.radius 回退。
  assert.equal(buildCommerceRouteTarget({ shop: { id: 'shop-1', anchorId: 'spot-a', name: 'A' }, spots }).interactionRadius, 3.5);
  assert.equal(buildCommerceRouteTarget({ shop: { id: 'shop-2', anchorId: 'spot-b', name: 'B' }, spots }).interactionRadius, 2.75);
  assert.equal(buildCommerceRouteTarget({ shop: { id: 'shop-3', anchorId: 'spot-c', name: 'C' }, spots }).interactionRadius, 1.5);

  // 全缺省时回退到 4.2；超限值截断到 4.2；非正或非有限半径回退到 4.2。
  assert.equal(buildCommerceRouteTarget({ shop: { id: 'spot-d', name: 'D' }, spots }).interactionRadius, 4.2);
  assert.equal(buildCommerceRouteTarget({ shop: { id: 'spot-d', name: 'D', radiusMeters: 10 }, spots }).interactionRadius, 4.2);
  assert.equal(buildCommerceRouteTarget({ shop: { id: 'spot-d', name: 'D', radiusMeters: 4.2 }, spots }).interactionRadius, 4.2);
  for (const invalidRadius of [0, -1, NaN, Infinity, -Infinity]) {
    const target = buildCommerceRouteTarget({
      shop: { id: 'spot-d', name: 'D', radiusMeters: invalidRadius },
      spots,
    });
    assert.equal(target.interactionRadius, 4.2, `invalid radius=${invalidRadius} must fallback to 4.2`);
  }
});

test('错误 ID、缺失锚点与无效或非有限坐标处理', () => {
  // 缺失锚点与非法输入
  assert.equal(buildCommerceRouteTarget({ shop: { id: 'missing', name: '无锚点' }, spots: streetLife.spots }), null);
  assert.equal(buildCommerceRouteTarget({ shop: { id: 'youlan', anchorId: 'missing-anchor', name: '错锚点' }, spots: streetLife.spots }), null);
  assert.equal(buildCommerceRouteTarget({ shop: { id: '', anchorId: 'pozi-tofu', name: '空ID' }, spots: streetLife.spots }), null);
  assert.equal(buildCommerceRouteTarget({ shop: null, spots: streetLife.spots }), null);
  assert.equal(buildCommerceRouteTarget({ shop: NIGHT_MARKET_STALL, spots: null }), null);

  // 非有限坐标锚点
  for (const badSpot of [
    { id: 'bad-nan', x: NaN, z: 0 },
    { id: 'bad-inf', x: Infinity, z: 0 },
    { id: 'bad-ninf', x: 0, z: -Infinity },
    { id: 'bad-undef', x: 0, z: undefined },
  ]) {
    assert.equal(
      buildCommerceRouteTarget({ shop: { id: badSpot.id, name: '坏坐标' }, spots: [badSpot] }),
      null,
      `non-finite spot ${badSpot.id} must return null`,
    );
  }

  // 服务谓词对错误 ID 与非有限坐标
  assert.equal(foodCounter('non-existent-anchor', '不存在'), null);
  assert.equal(isNearNightMarketStall({ x: NIGHT_MARKET_STALL.x, z: NIGHT_MARKET_STALL.z }, 'wuyi-tea'), false);
  assert.equal(isNearMilkTeaShop({ x: MILK_TEA_BRANDS[0].x, z: MILK_TEA_BRANDS[0].z }, 'unknown-milk-tea'), false);
  for (const badPos of [null, undefined, { x: NaN, z: 0 }, { x: Infinity, z: 0 }, { x: 0, z: -Infinity }]) {
    assert.equal(isNearNightMarketStall(badPos), false);
    assert.equal(isNearMilkTeaShop(badPos, MILK_TEA_BRANDS[0].id), false);
    assert.equal(isNearFoodCounter(badPos, NIGHT_MARKET_STALL), false);
  }
});

test('反例测试：人为错位锚点与过大导航半径可被断言准确识别', () => {
  // 反例 1：锚点被人为偏移 20 米，导致导航目标与真实夜市摊位错位。
  const misalignedSpots = streetLife.spots.map(spot => (
    spot.id === NIGHT_MARKET_STALL.anchorId
      ? { ...spot, x: spot.x + 20, z: spot.z }
      : spot
  ));
  assert.throws(
    () => assertCommerceReachabilityInvariant({
      shop: NIGHT_MARKET_STALL,
      spots: misalignedSpots,
      isNear: pos => isNearNightMarketStall(pos, NIGHT_MARKET_STALL.id),
    }),
    /must satisfy service predicate/,
  );

  // 反例 2：服务半径过小（2m），而导航目标未传小半径导致停靠半径为 4.2m，停靠边界点落在服务范围之外。
  const tightCounter = {
    id: 'tight-shop',
    anchorId: 'wuyi-tea',
    name: '狭小柜台',
    x: streetLife.spots.find(spot => spot.id === 'wuyi-tea').x,
    z: streetLife.spots.find(spot => spot.id === 'wuyi-tea').z,
    radiusMeters: 2,
  };
  const wideTargetShop = { id: 'tight-shop', anchorId: 'wuyi-tea', name: '狭小柜台' };
  assert.throws(
    () => assertCommerceReachabilityInvariant({
      shop: wideTargetShop,
      spots: streetLife.spots,
      isNear: pos => isNearFoodCounter(pos, tightCounter),
    }),
    /target interactionRadius boundary/,
  );
});
