import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createNavigationFocusController,
  deliveryPickupTarget,
  resolveHudNavigation,
} from '../src/game-hud.mjs';
import { DELIVERY_ROUTES } from '../src/delivery-routes.mjs';

test('无名普通目标（空名/纯空白/缺名）绝不生成裸「方向 · 直距 XX 米」文案', () => {
  const state = { x: 0, z: 0, yaw: 0 };
  const focus = createNavigationFocusController();

  for (const badName of ['', '   ', null, undefined]) {
    focus.selectPlace({ id: 'ghost-target', name: badName, world: { x: 0, z: 352 } });
    const nav = resolveHudNavigation({
      state,
      inside: false,
      navFocus: focus.snapshot(),
      route: null,
      deliveryTarget: null,
      tracked: null,
    });
    assert.equal(nav.bearing, '');
    assert.equal(nav.goal, null);
    assert.equal(nav.source, 'none');
  }

  focus.clearPlace();
  const unnamedRouteNav = resolveHudNavigation({
    state,
    inside: false,
    navFocus: focus.snapshot(),
    route: {
      reachable: true,
      poiId: 'ghost-route',
      targetId: 'ghost-route',
      requestPoi: { id: 'ghost-route', name: '  ', world: { x: 0, z: 352 } },
    },
    deliveryTarget: null,
    tracked: null,
  });
  assert.equal(unnamedRouteNav.bearing, '');
  assert.equal(unnamedRouteNav.goal, null);
  assert.equal(unnamedRouteNav.source, 'none');

  const unnamedTrackedNav = resolveHudNavigation({
    state,
    inside: false,
    navFocus: focus.snapshot(),
    route: null,
    deliveryTarget: null,
    tracked: { id: 'unnamed-track', short: '  ', world: { x: 0, z: 352 }, label: '南', distance: 352 },
  });
  assert.equal(unnamedTrackedNav.bearing, '');
  assert.equal(unnamedTrackedNav.goal, null);
  assert.equal(unnamedTrackedNav.source, 'none');
});

test('已关注的具名独立地点与具名普通路线正常显示，取消后可干净清理', () => {
  const state = { x: 0, z: 0, yaw: 0 };
  const focus = createNavigationFocusController();
  const tracked = {
    id: 'poi-dufu-pavilion',
    short: '杜甫江阁',
    world: { x: 0, z: 352 },
    label: '南',
    distance: 352,
  };

  const trackedNav = resolveHudNavigation({
    state,
    inside: false,
    navFocus: focus.snapshot(),
    route: null,
    deliveryTarget: null,
    tracked,
  });
  assert.equal(trackedNav.source, 'tracked');
  assert.equal(trackedNav.goal?.id, 'poi-dufu-pavilion');
  assert.match(trackedNav.bearing, /杜甫江阁/);
  assert.match(trackedNav.bearing, /352/);

  focus.selectPlace({ id: 'poi-ifs', name: '长沙国金中心', world: { x: 120, z: 0 } });
  const placeNav = resolveHudNavigation({
    state,
    inside: false,
    navFocus: focus.snapshot(),
    route: {
      reachable: true,
      poiId: 'poi-ifs',
      targetId: 'poi-ifs',
      requestPoi: { id: 'poi-ifs', name: '长沙国金中心', world: { x: 120, z: 0 } },
    },
    deliveryTarget: null,
    tracked,
  });
  assert.equal(placeNav.source, 'place');
  assert.equal(placeNav.name, '长沙国金中心');
  assert.match(placeNav.bearing, /^长沙国金中心 · .*直距/);

  focus.clearPlace();
  const clearedNav = resolveHudNavigation({
    state,
    inside: false,
    navFocus: focus.snapshot(),
    route: null,
    deliveryTarget: null,
    tracked: null,
  });
  assert.equal(clearedNav.bearing, '');
  assert.equal(clearedNav.goal, null);
});

test('配送任务保留完整语义，不受普通地点无名清理规则误伤', () => {
  const state = { x: 0, z: 0, yaw: 0 };
  const focus = createNavigationFocusController();
  const order = DELIVERY_ROUTES[0];
  const deliveryTarget = deliveryPickupTarget(state, order);

  focus.selectDelivery({ poiId: 'delivery:pickup', name: order.name });
  const nav = resolveHudNavigation({
    state,
    inside: false,
    navFocus: focus.snapshot(),
    route: null,
    deliveryTarget,
    tracked: null,
  });
  assert.equal(nav.source, 'delivery');
  assert.equal(nav.deliveryTarget, deliveryTarget);
  assert.equal(nav.goal, null);
  assert.match(nav.bearing, new RegExp(order.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(nav.bearing, /直距/);

  // 即使 activeTarget.name 为空，配送仍应回退到 deliveryTarget.secondaryLine / title 保持有效语义
  focus.selectDelivery({ poiId: 'delivery:pickup', name: '' });
  const fallbackDeliveryNav = resolveHudNavigation({
    state,
    inside: false,
    navFocus: focus.snapshot(),
    route: null,
    deliveryTarget,
    tracked: null,
  });
  assert.equal(fallbackDeliveryNav.source, 'delivery');
  assert.equal(fallbackDeliveryNav.deliveryTarget, deliveryTarget);
  assert.ok(fallbackDeliveryNav.bearing.length > 0);
});

test('目标 ID 校验：仅当前目标匹配时才报告已到达，旧 targetId/poiId 不误判到达', () => {
  const focus = createNavigationFocusController();
  focus.selectPlace({ id: 'poi-dufu', name: '杜甫江阁', world: { x: 0, z: 10 } });
  const route = {
    reachable: true,
    poiId: 'poi-dufu',
    targetId: 'target-v2',
    requestPoi: { id: 'poi-dufu', name: '杜甫江阁', world: { x: 0, z: 10 } },
  };

  const matched = resolveHudNavigation({
    state: { x: 0, z: 9, yaw: 0, arrived: true, targetId: 'target-v2' },
    inside: false,
    navFocus: focus.snapshot(),
    route,
    deliveryTarget: null,
    tracked: null,
  });
  assert.equal(matched.arrived, true);
  assert.match(matched.bearing, /杜甫江阁 · 已到达/);

  const staleTargetId = resolveHudNavigation({
    state: { x: 0, z: 9, yaw: 0, arrived: true, targetId: 'target-v1' },
    inside: false,
    navFocus: focus.snapshot(),
    route,
    deliveryTarget: null,
    tracked: null,
  });
  assert.equal(staleTargetId.arrived, false);
  assert.doesNotMatch(staleTargetId.bearing, /已到达/);

  const mismatchedPoiId = resolveHudNavigation({
    state: { x: 0, z: 9, yaw: 0, arrived: true, targetId: 'target-v2' },
    inside: false,
    navFocus: focus.snapshot(),
    route: { ...route, poiId: 'poi-other' },
    deliveryTarget: null,
    tracked: null,
  });
  assert.equal(mismatchedPoiId.arrived, false);
});

test('室内状态保持不变，不输出室外导航 goal', () => {
  const focus = createNavigationFocusController();
  focus.selectPlace({ id: 'poi-dufu', name: '杜甫江阁', world: { x: 0, z: 352 } });
  const indoor = resolveHudNavigation({
    state: { x: 0, z: 0, yaw: 0 },
    inside: true,
    navFocus: focus.snapshot(),
    route: {
      reachable: true,
      poiId: 'poi-dufu',
      targetId: 'poi-dufu',
      requestPoi: { id: 'poi-dufu', name: '杜甫江阁', world: { x: 0, z: 352 } },
    },
    deliveryTarget: null,
    tracked: null,
  });
  assert.equal(indoor.inside, true);
  assert.match(indoor.bearing, /室内 · 第一人称/);
  assert.equal(indoor.goal, undefined);
});
