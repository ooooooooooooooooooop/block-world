import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDeliveryRunCleaner,
  deliveryHudTarget,
  resolveCounterRelativeDirection,
  streetPlayControls,
} from '../src/game-hud.mjs';
import {
  describeVehiclePriceDelta,
  createEconomyUi,
  mountVehicleComparison,
} from '../src/economy-ui.mjs';
import { createEconomyState, purchase } from '../src/economy-core.mjs';
import { quoteProduct, quoteSharedRideFee, SHARED_MOBILITY_RATES } from '../src/economy-catalog.mjs';
import { getDeliveryRoute, quoteDeliveryRoute } from '../src/delivery-routes.mjs';
import { DEFAULT_LOCALE, setLocale } from '../src/i18n.mjs';

test('WP-C: counterDirection vector object, missing, and malformed values never render [object Object] in zh/en', () => {
  const hospital = { id: 'hospital-1', name: '长沙市中心医院', kind: 'civic', portalId: 'p-hosp' };

  // Vector object facing ahead (yaw = 0 -> forward is (0, -1))
  const ahead = streetPlayControls({
    yaw: 0,
    venue: {
      venue: hospital,
      inside: true,
      station: null,
      atExit: false,
      allowIndependentExit: true,
      counterHint: true,
      counterDirection: { x: 0, z: -1, yaw: 0, distance: 4.2, position: { x: 0, z: -4.2 } },
    },
  });
  assert.doesNotMatch(ahead.line, /\[object Object\]/);
  assert.match(ahead.line, /前方服务柜台/);
  assert.match(ahead.line, /约 4 米/);
  assert.match(ahead.line, /靠近办理/);

  // Right, left, behind vectors
  assert.equal(resolveCounterRelativeDirection({ x: 1, z: 0 }, 0), '右侧');
  assert.equal(resolveCounterRelativeDirection({ x: -1, z: 0 }, 0), '左侧');
  assert.equal(resolveCounterRelativeDirection({ x: 0, z: 1 }, 0), '后方');

  // Missing headingYaw or invalid/empty object omits direction cleanly
  const noYaw = streetPlayControls({
    venue: {
      venue: hospital,
      inside: true,
      station: null,
      atExit: false,
      counterHint: true,
      counterDirection: { x: 0, z: -1 },
    },
  });
  assert.equal(noYaw.line, '服务柜台 · 靠近办理');
  assert.doesNotMatch(noYaw.line, /\[object Object\]/);

  const emptyObj = streetPlayControls({
    yaw: 0,
    venue: {
      venue: hospital,
      inside: true,
      station: null,
      atExit: false,
      counterHint: true,
      counterDirection: {},
    },
  });
  assert.equal(emptyObj.line, '服务柜台 · 靠近办理');

  // English locale check for both vector object and missing direction
  try {
    setLocale('en');
    const enAhead = streetPlayControls({
      yaw: 0,
      venue: {
        venue: hospital,
        inside: true,
        station: null,
        atExit: false,
        counterHint: true,
        counterDirection: { x: 0, z: -1, distance: 3.1 },
      },
    });
    assert.doesNotMatch(enAhead.line, /\[object Object\]/);
    assert.equal(enAhead.line, 'Ahead service counter · ~3 m · Walk closer');

    const enFallback = streetPlayControls({
      venue: {
        venue: hospital,
        inside: true,
        station: null,
        atExit: false,
        counterHint: true,
        counterDirection: { bad: true },
      },
    });
    assert.equal(enFallback.line, 'Service counter · Walk closer');
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test('WP-C: indoor counter service owns unique [E] key while exit stays independently clickable, and far-from-counter gives [E] to exit', () => {
  const teaShop = { id: 'tea-1', name: '湘韵茶铺', kind: 'tea', archetypeId: 'shop-milktea-bar', portalId: 'p-tea' };
  const controls = streetPlayControls({
    venue: {
      venue: teaShop,
      inside: true,
      station: { id: 'order' },
      atExit: true,
      allowIndependentExit: true,
    },
  });
  const serviceBtn = controls.buttons.find(b => b.action === 'venue-service');
  const exitBtn = controls.buttons.find(b => b.action === 'venue-exit');
  assert.ok(serviceBtn, 'counter service button must be rendered');
  assert.ok(exitBtn, 'exit button must be rendered');
  assert.equal(serviceBtn.key, true, 'venue-service must own the unique [E] badge near counter');
  assert.equal(exitBtn.key, false, 'venue-exit must remain independently clickable without stealing [E]');
  assert.equal(controls.buttons.filter(b => b.key === true).length, 1);

  // Away from door with station present still gives venue-service [E]
  const nearCounterOnly = streetPlayControls({
    venue: {
      venue: teaShop,
      inside: true,
      station: { id: 'order' },
      atExit: false,
      allowIndependentExit: true,
    },
  });
  assert.equal(nearCounterOnly.buttons.find(b => b.action === 'venue-service')?.key, true);
  assert.equal(nearCounterOnly.buttons.find(b => b.action === 'venue-exit')?.key, false);

  // Away from counter (no station) gives venue-exit [E]
  const noStation = streetPlayControls({
    venue: {
      venue: teaShop,
      inside: true,
      station: null,
      atExit: false,
      allowIndependentExit: true,
    },
  });
  assert.equal(noStation.buttons.find(b => b.action === 'venue-exit')?.key, true);
  assert.equal(noStation.buttons.filter(b => b.key === true).length, 1);
});

test('WP-C: deliveryHudTarget consumes WP-A stageSnapshot and createDeliveryRunCleaner preserves failed/unrelated runs', () => {
  const route = getDeliveryRoute('wuyi-walk-starter');
  const run = { runId: 'run-14', routeId: route.routeId, status: 'active', nextCheckpoint: 0 };
  const dropoff = route.checkpoints.at(-1);
  const target = deliveryHudTarget(
    { x: route.pickup.x, y: route.pickup.y, z: route.pickup.z, yaw: 0 },
    run,
    route,
    {
      stageSnapshot: {
        runId: 'run-14',
        routeId: route.routeId,
        stage: 'dropoff',
        isDropoff: true,
        revision: 7,
        point: dropoff,
        remainingMeters: 42,
      },
    },
  );
  assert.equal(target.runId, 'run-14');
  assert.equal(target.stage, 'dropoff');
  assert.equal(target.revision, 7);
  assert.equal(target.isDropoff, true);
  assert.deepEqual(target.point, dropoff);
  assert.equal(target.remainingMeters, 42);

  const cleaner = createDeliveryRunCleaner();
  let routeCleared = 0;
  const failed = cleaner.cleanupRun('run-14', {
    ok: false,
    clearRoute: () => { routeCleared += 1; },
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.routeCleared, false);
  assert.equal(routeCleared, 0);

  const unrelated = cleaner.cleanupRun('run-14', {
    ok: true,
    activeRouteRunId: 'run-99',
    clearRoute: () => { routeCleared += 1; },
  });
  assert.equal(unrelated.ok, true);
  assert.equal(unrelated.routeCleared, false);
  assert.equal(routeCleared, 0);

  const matched = cleaner.cleanupRun('run-14', {
    ok: true,
    activeRouteRunId: 'run-14',
    clearRoute: () => { routeCleared += 1; },
  });
  assert.equal(matched.ok, true);
  assert.equal(matched.routeCleared, true);
  assert.equal(routeCleared, 1);
});

test('WP-C: ledger labels Real time Beijing Time, shared bike rate matches 2 coins/30min, and vehicle channel delta matches deduction', () => {
  // 1) Shared bike start fare consistency
  assert.equal(quoteSharedRideFee('shared-bike', 1), 2);
  assert.equal(SHARED_MOBILITY_RATES['shared-bike'].intervalFee, 2);

  // 2) Vehicle channel delta explanation & actual purchase deduction match (3880 -> 4074, 2499 -> 2624 at late-night +5%)
  const lateNight = { hour: 23, weather: 'clear' };
  const roadBikeQuote = quoteProduct('road-bike', lateNight);
  const scooterQuote = quoteProduct('scooter', lateNight);
  assert.equal(roadBikeQuote, 4074);
  assert.equal(scooterQuote, 2624);

  const roadDelta = describeVehiclePriceDelta(3880, roadBikeQuote, lateNight);
  assert.match(roadDelta, /3880/);
  assert.match(roadDelta, /4074/);
  assert.match(roadDelta, /夜间 \+5%/);

  const state0 = { ...createEconomyState(), balance: 10000 };
  const buyScooter = purchase(state0, { operationId: 'buy-scooter-night', sku: 'scooter', expectedUnitPrice: scooterQuote }, lateNight);
  assert.equal(buyScooter.ok, true);
  assert.equal(buyScooter.snapshot.balance, 10000 - scooterQuote);
  assert.equal(buyScooter.snapshot.ledger.at(-1).amount, -2624);

  // 3) Phone comparison shows shared-bike actual rate (no 1.5 / 按小时) & dynamic channel note
  const compareContainer = {
    innerHTML: '',
    querySelector: () => ({ value: '', onchange: null, innerHTML: '' }),
  };
  mountVehicleComparison(compareContainer);
  assert.match(compareContainer.innerHTML, /2 长沙币\/30 分钟/);
  assert.doesNotMatch(compareContainer.innerHTML, /按小时计费/);
  assert.match(compareContainer.innerHTML, /±15%/);

  // 4) Ledger renders 现实时间·北京时间 and preserves original ISO timestamp
  const sampleAt = Date.UTC(2026, 11, 23, 2, 30, 0);
  const inventoryPanel = { innerHTML: '', hidden: false, addEventListener() {}, querySelector: () => null };
  const shopPanel = { innerHTML: '', hidden: true, addEventListener() {}, querySelector: () => null };
  const ui = createEconomyUi({
    doc: { addEventListener() {}, getElementById: () => null },
    shopPanel,
    inventoryPanel,
    getPricingContext: () => lateNight,
  });
  ui.render({
    balance: 5000,
    inventory: {},
    equipment: {},
    fishBasket: {},
    ledger: [{ at: sampleAt, kind: 'delivery', label: '配送结算', amount: 8, balanceAfter: 5008 }],
  }, { available: true });
  assert.match(inventoryPanel.innerHTML, /现实时间·北京时间/);
  assert.match(inventoryPanel.innerHTML, /data-ledger-timezone="Asia\/Shanghai"/);
  assert.match(inventoryPanel.innerHTML, new RegExp(new Date(sampleAt).toISOString().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(shopPanel.innerHTML, /4074/);
  assert.match(shopPanel.innerHTML, /车行基准价 3880 长沙币 → 门店实价 4074 长沙币/);
  assert.match(shopPanel.innerHTML, /2 长沙币\/30 分钟/);
  assert.doesNotMatch(shopPanel.innerHTML, /1\.5/);
});

test('WP-C: delivery routes pricing calibration keeps display and quote identical', () => {
  for (const id of ['wuyi-walk-starter', 'fuqing-street', 'yichang-street', 'xuetangpo-road']) {
    const route = getDeliveryRoute(id);
    const singleQuote = quoteDeliveryRoute(route, { cargoTier: 'single' });
    assert.equal(singleQuote.reward, route.reward);
    assert.ok(singleQuote.reward >= 8 && singleQuote.reward <= 12, `${id}: ${singleQuote.reward}`);
  }
});
