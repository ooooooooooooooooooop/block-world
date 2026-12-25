import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import streetLifeCatalog from '../data/street-life.json' with { type: 'json' };
import { streetLifePlacesForMap, filterPlacesForVisit } from '../src/city-experience.mjs';
import { dockVehicleKind, findNearestSharedDock } from '../src/shared-dock-locator.mjs';
import {
  quoteMilkTeaOrder,
  resolveMilkTeaShop,
  canPickupMilkTea,
  buildDrinkOrderTicket,
} from '../src/changsha-milktea.mjs';
import {
  getNightMarketStall,
  quoteNightMarketOrder,
  quoteNightMarketCombo,
  recordNightMarketPickup,
  advanceNightMarketPickup,
  buildNightMarketFoodSpec,
} from '../src/night-market.mjs';
import { createFoodPlay } from '../src/food-play.mjs';
import {
  createEconomyCoreWallet,
  createFoodPurchaseHandoff,
} from '../src/food-purchase-handoff.mjs';
import {
  ECONOMY_CODES,
  createEconomyState,
  purchase,
  selectFishingGear,
  beginFishingCast,
  keepCatch,
  sellCatch,
  debitFoodOrder,
} from '../src/economy-core.mjs';
import { FISHING_ROD_RENTAL_SKU } from '../src/economy-catalog.mjs';
import { streetPlayControls } from '../src/game-hud.mjs';
import { createEconomyUi } from '../src/economy-ui.mjs';
import { collectStreetInteractionCandidates } from '../src/nearby-interaction.mjs';
import { resolveUnifiedInteractionFrame, reverifyUnifiedCandidate } from '../src/actor-interaction.mjs';

const appSource = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');

function createFakeEconomyDoc() {
  const nodes = new Map();
  let activeElement = null;
  function makeNode(id) {
    const listeners = new Map();
    const node = {
      id,
      hidden: true,
      innerHTML: '',
      textContent: '',
      dataset: {},
      classList: { toggle() {}, add() {}, remove() {} },
      focus() { activeElement = node; },
      setAttribute() {},
      getAttribute() { return null; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
    };
    return node;
  }
  const doc = {
    get activeElement() { return activeElement; },
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, makeNode(id));
      return nodes.get(id);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  return { doc, nodes, getActive: () => activeElement, setActive: el => { activeElement = el; } };
}

test('WP-H 接线契约：app.mjs 复用 dockVehicleKind、注入 getStreetMiniPlaces、强付费钓具与候选透传且零新增 PointLight', () => {
  assert.match(appSource, /import\s*\{[^}]*\bdockVehicleKind\b[^}]*\}\s*from\s*'\.\/shared-dock-locator\.mjs'/);
  assert.doesNotMatch(appSource, /const\s+dockKinds\s*=\s*new\s+Map/);
  assert.match(appSource, /getStreetMiniPlaces\s*:\s*\(\)\s*=>\s*streetLifeMapPlaces/);
  assert.match(appSource, /method==='beginFishingCast'\)request=\{\.\.\.request,requirePaidGear:true\}/);
  assert.match(appSource, /method==='selectFishingGear'[\s\S]{0,400}requirePaidGear\s*:\s*true/);
  assert.match(appSource, /streetCandidates\s*:\s*Array\.isArray\(streetSnap\?\.candidates\)/);
  assert.match(appSource, /explicitSelection/);
  assert.match(appSource, /quoteTea\s*:/);
  assert.match(appSource, /quoteSnack\s*:/);
  assert.match(appSource, /streetAction\('interact',undefined,true,primary\?\.spotId\?\?null\)/);
  assert.doesNotMatch(appSource, /new\s+(?:THREE\.)?PointLight\s*\(/);
});

test('WP-H × WP-B：双车型地图合并去重、图标区分、精确检索与异型近架不替代', () => {
  const streetPlaces = streetLifePlacesForMap(streetLifeCatalog, { fishMarketSpotId: 'dufu-fishing' });
  const ids = streetPlaces.map(p => p.id);
  assert.equal(new Set(ids).size, ids.length, '街点地图列表不应有重复 id');

  const bikes = filterPlacesForVisit(streetPlaces, '共享单车');
  const ebikes = filterPlacesForVisit(streetPlaces, '共享电单车');
  const allShared = filterPlacesForVisit(streetPlaces, '共享出行');
  assert.ok(bikes.length > 0 && bikes.every(p => p.vehicleKind === 'shared-bike'));
  assert.ok(ebikes.length > 0 && ebikes.every(p => p.vehicleKind === 'shared-ebike'));
  assert.ok(allShared.some(p => p.vehicleKind === 'shared-bike') && allShared.some(p => p.vehicleKind === 'shared-ebike'));

  const dockByAnchor = new Map(
    streetLifeCatalog.spots
      .map(s => [s.id, dockVehicleKind(s.kind) ?? dockVehicleKind(s.interactionKind)])
      .filter(([, kind]) => Boolean(kind)),
  );
  const glyph = place => {
    const kind = place?.vehicleKind ?? dockByAnchor.get(place?.streetAnchorId) ?? dockVehicleKind(place?.kind);
    return kind === 'shared-bike' ? '🚲' : kind === 'shared-ebike' ? '🛵' : '📍';
  };
  assert.equal(glyph(bikes[0]), '🚲');
  assert.equal(glyph(ebikes[0]), '🛵');

  // 异型近架不得替代目标车型，且 active 按 id 覆盖旧 catalog
  const nearestBike = findNearestSharedDock({
    from: { x: 0, z: 0 },
    vehicleKind: 'shared-bike',
    activeDocks: [{ id: 'd-ebike', kind: 'scooter-dock', x: 1, z: 0 }],
    catalogDocks: [
      { id: 'd-ebike', kind: 'bike-dock', x: 1, z: 0 },
      { id: 'd-bike', kind: 'bike-dock', x: 25, z: 0 },
    ],
  });
  assert.equal(nearestBike?.id, 'd-bike');
  assert.equal(nearestBike?.vehicleKind, 'shared-bike');
});

test('WP-H × WP-C × WP-F：多分店茶饮 quoteKey 桥接、1:1 物价扣款、跨店隔离、过期拦截与面板焦点恢复', async () => {
  const southTea = resolveMilkTeaShop('youlan', 'wuyi-south-tea');
  const juzizhouTea = resolveMilkTeaShop('orange-isle', 'juzizhou-tea');
  const wuyiMain = resolveMilkTeaShop('youlan');
  assert.ok(southTea && juzizhouTea && wuyiMain);
  assert.notEqual(southTea.anchorId, wuyiMain.anchorId);

  // 兰香拿铁 17 + 大杯 3 + 珍珠 2 = 22 元
  const quote = quoteMilkTeaOrder({
    shopId: 'youlan',
    anchorId: 'wuyi-south-tea',
    drinkId: 'orchid-latte',
    size: 'large',
    sweetness: 'full',
    ice: 'normal',
    toppings: ['brown-pearl'],
    pricingContext: { weather: 'clear', timeBand: 'afternoon', playerPos: { x: southTea.x, y: 0, z: southTea.z } },
  });
  assert.equal(quote.ok, true);
  assert.equal(quote.amount, 22);
  assert.equal(quote.branchId, 'wuyi-south-tea');
  assert.ok(typeof quote.quoteKey === 'string' && quote.quoteKey.length > 0);

  // 站在五一母店坐标为橘子洲分店下单必须被拒绝（绝不送回五一）
  let state = { ...createEconomyState(), balance: 100 };
  const crossBranch = debitFoodOrder(state, {
    operationId: 'tea-cross-1',
    kind: 'milk-tea',
    order: {
      shopId: 'orange-isle',
      anchorId: 'juzizhou-tea',
      drinkId: 'dancong-lemon',
      size: 'medium',
      sweetness: 'full',
      ice: 'normal',
      toppings: [],
    },
    playerPosition: () => ({ x: wuyiMain.x, y: 0, z: wuyiMain.z }),
  });
  assert.equal(crossBranch.ok, false);
  assert.equal(crossBranch.code, 'OUT_OF_SHOP_RANGE');
  assert.equal(state.balance, 100);

  // 在 wuyi-south-tea 以同一 quoteContext + quoteKey 正常扣款 22 元
  const paid = debitFoodOrder(state, {
    operationId: 'tea-south-1',
    kind: 'milk-tea',
    order: {
      shopId: 'youlan',
      anchorId: 'wuyi-south-tea',
      drinkId: 'orchid-latte',
      size: 'large',
      sweetness: 'full',
      ice: 'normal',
      toppings: ['brown-pearl'],
      quoteContext: quote.quoteContext,
      quoteKey: quote.quoteKey,
    },
    playerPosition: () => ({ x: southTea.x, y: 0, z: southTea.z }),
  });
  assert.equal(paid.ok, true);
  assert.equal(paid.snapshot.balance, 78);

  // 过期/篡改 quoteKey 被拒绝且不扣款
  const stale = debitFoodOrder(paid.snapshot, {
    operationId: 'tea-south-stale',
    kind: 'milk-tea',
    order: {
      shopId: 'youlan',
      anchorId: 'wuyi-south-tea',
      drinkId: 'orchid-latte',
      size: 'large',
      sweetness: 'full',
      ice: 'normal',
      toppings: ['brown-pearl'],
      quoteContext: quote.quoteContext,
      quoteKey: 'expired-quote-key',
    },
    playerPosition: () => ({ x: southTea.x, y: 0, z: southTea.z }),
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'STALE_QUOTE');
  assert.equal(paid.snapshot.balance, 78);

  // 杯签保留分店信息，取茶校验拒绝跨店取茶
  const ticket = buildDrinkOrderTicket({
    brand: 'youlan',
    anchorId: 'wuyi-south-tea',
    drinkId: 'orchid-latte',
    size: 'large',
    toppings: ['brown-pearl'],
  });
  assert.equal(ticket.branchId, 'wuyi-south-tea');
  assert.equal(canPickupMilkTea(quote, 'wuyi-south-tea', { x: southTea.x, z: southTea.z }), true);
  assert.equal(canPickupMilkTea(quote, 'wuyi-tea', { x: wuyiMain.x, z: wuyiMain.z }), false);

  // WP-F 消费面板打开分店茶铺、桥接 quoteTea(quoteKey -> quoteId)、关闭恢复焦点
  const { doc, nodes, getActive } = createFakeEconomyDoc();
  let triggerFocused = false;
  const trigger = { id: 'street-btn', focus() { triggerFocused = true; } };
  const submitted = [];
  const ui = createEconomyUi({
    doc,
    available: true,
    getPricingContext: () => ({ hour: 15, weather: 'clear' }),
    getLocationContext: () => ({ foodAnchorId: 'wuyi-south-tea', foodShops: ['wuyi-south-tea'] }),
    quoteTea: req => {
      const q = quoteMilkTeaOrder(req);
      return q?.ok && q.quoteKey != null && q.quoteId == null ? { ...q, quoteId: q.quoteKey } : q;
    },
    onFoodOrder: async (kind, req) => {
      submitted.push({ kind, req });
      return { ok: true, code: ECONOMY_CODES.OK, snapshot: paid.snapshot };
    },
  });
  ui.render(paid.snapshot, { available: true, errorCode: null });
  assert.equal(ui.openTeaMenu('wuyi-south-tea', trigger), true);
  assert.equal(nodes.get('shop-panel').hidden, false);
  assert.match(nodes.get('shop-panel').innerHTML, /data-tea-anchor="wuyi-south-tea"/);
  const buyRes = await ui.handleAction('buy-food', 'milk-tea');
  assert.equal(buyRes.ok, true);
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].req.anchorId, 'wuyi-south-tea');
  assert.ok(typeof submitted[0].req.quoteId === 'string' && submitted[0].req.quoteId.length > 0);
  ui.close('shop');
  assert.equal(triggerFocused, true);
  assert.equal(getActive(), nodes.get('shop-panel'));
});

test('WP-H × WP-D：多摊小吃拼单明细、跨摊取餐拦截、热气与逐口消耗及同意交付守卫', () => {
  const huangxing = getNightMarketStall('huangxing-tofu');
  const pozi = getNightMarketStall('pozi-tofu');
  assert.ok(huangxing && pozi);
  assert.notEqual(huangxing.id, pozi.id);

  // 6 片 10 元、10 片 15 元，拼单逐项明细
  const smallTofu = quoteNightMarketOrder({
    stallId: 'huangxing-tofu',
    itemId: 'stinky-tofu',
    portionId: 'small',
    hour: 20,
    playerPos: huangxing,
  });
  const largeTofu = quoteNightMarketOrder({
    stallId: 'huangxing-tofu',
    itemId: 'stinky-tofu',
    portionId: 'large',
    hour: 20,
    playerPos: huangxing,
  });
  assert.equal(smallTofu.ok, true);
  assert.equal(smallTofu.amount, 10);
  assert.equal(largeTofu.ok, true);
  assert.equal(largeTofu.amount, 15);

  const combo = quoteNightMarketCombo({
    stallId: 'huangxing-tofu',
    items: [
      { itemId: 'stinky-tofu', portionId: 'large' },
      { itemId: 'sugar-oil-baba', portionId: 'three' },
    ],
    hour: 20,
    playerPos: huangxing,
  });
  assert.equal(combo.ok, true);
  assert.equal(combo.items.length, 2);
  assert.equal(combo.amount, combo.items.reduce((s, item) => s + item.unitPrice, 0));

  // 黄兴摊位出票，坡子街取餐被拒（防串摊），原摊位取餐成功且重复取餐幂等
  let state = { ...createEconomyState(), balance: 100 };
  const rec = recordNightMarketPickup(state, largeTofu, 'nm-hx-1');
  assert.equal(rec.ok, true);
  assert.equal(rec.ticket.steam, 0);

  const wrongStall = advanceNightMarketPickup(rec.snapshot, {
    operationId: 'nm-hx-1',
    action: 'pickup',
    stallId: 'pozi-tofu',
    playerPos: pozi,
  });
  assert.equal(wrongStall.ok, false);
  assert.equal(wrongStall.code, 'NIGHT_MARKET_STALL_MISMATCH');

  const picked = advanceNightMarketPickup(rec.snapshot, {
    operationId: 'nm-hx-1',
    action: 'pickup',
    stallId: 'huangxing-tofu',
    playerPos: huangxing,
  });
  assert.equal(picked.ok, true);
  assert.equal(picked.ticket.status, 'picked_up');
  assert.equal(picked.ticket.steam, 1);

  const replayPickup = advanceNightMarketPickup(picked.snapshot, {
    operationId: 'nm-hx-1',
    action: 'pickup',
    stallId: 'huangxing-tofu',
    playerPos: huangxing,
  });
  assert.equal(replayPickup.ok, true);
  assert.equal(replayPickup.replayed, true);

  // 逐口余量变化与整份交付同意守卫
  const spec = buildNightMarketFoodSpec(picked.ticket, { stallId: 'huangxing-tofu' });
  assert.equal(spec.ok, true);
  const foodPlay = createFoodPlay();
  assert.equal(foodPlay.hold(spec), true);
  assert.equal(foodPlay.deliver({ id: 'friend-1', consent: false }), false, '未同意不可交付');
  assert.equal(foodPlay.bite(), true);
  assert.equal(foodPlay.deliver({ id: 'friend-1', consent: true }), false, '已咬过不可整份交付');

  const foodPlay2 = createFoodPlay();
  assert.equal(foodPlay2.hold(spec), true);
  assert.equal(foodPlay2.deliver({ id: 'friend-1', consent: true }), true, '完整份且对方同意可整份交付');
});

test('WP-H × WP-E：付费钓具强门禁、单份扣耗、拉力状态提示与防重复售鱼', () => {
  let state = { ...createEconomyState(), balance: 100 };
  // requirePaidGear: true 拒绝零价兼容项
  const freeBlocked = selectFishingGear(state, {
    operationId: 'gear-free-1',
    rodSku: 'default-rod',
    baitSku: 'default-bait',
    requirePaidGear: true,
  });
  assert.equal(freeBlocked.ok, false);

  // 租竿 10 元 + 普通饵 10 元/20 份 = 首付 20 元
  const buyRod = purchase(state, { operationId: 'buy-rent-1', sku: FISHING_ROD_RENTAL_SKU, quantity: 1 });
  assert.equal(buyRod.ok, true);
  const buyBait = purchase(buyRod.snapshot, { operationId: 'buy-bait-1', sku: 'plain-bait-pack', quantity: 1 });
  assert.equal(buyBait.ok, true);
  assert.equal(buyBait.snapshot.balance, 80);
  assert.equal(buyBait.snapshot.inventory['plain-bait-pack'], 20);

  const equip = selectFishingGear(buyBait.snapshot, {
    operationId: 'equip-paid-1',
    rodSku: FISHING_ROD_RENTAL_SKU,
    baitSku: 'plain-bait-pack',
    requirePaidGear: true,
  });
  assert.equal(equip.ok, true);

  const cast = beginFishingCast(equip.snapshot, {
    operationId: 'cast-paid-1',
    castId: 'cast-1',
    spotId: 'dufu-fishing',
    requirePaidGear: true,
  });
  assert.equal(cast.ok, true);
  assert.equal(cast.snapshot.inventory['plain-bait-pack'], 19, '成功开竿仅消耗 1 份鱼饵');
  assert.equal(cast.snapshot.balance, 80, '开竿不再重复扣款');

  // HUD 拉力与急冲提示
  const fightControls = streetPlayControls({
    spot: { id: 'dufu-fishing', interactionKind: 'river-fishing' },
    river: {
      ruleVersion: 2,
      phase: 'fighting',
      rod: { tension: 0.9, safeMin: 0.28, safeMax: 0.72, stamina: 0.5 },
      hudCue: { telegraph: 'surge-incoming', surgeBeat: 'windup' },
    },
  });
  assert.match(fightControls.line, /鱼尾沉水/);
  assert.match(fightControls.line, /线绷紧/);

  // 入篓与售鱼防重复入账
  const kept = keepCatch(cast.snapshot, {
    catchId: 'cast-1',
    speciesId: 'topmouth-culter',
    weightG: 620,
    lengthCm: 36,
  });
  assert.equal(kept.ok, true);
  const sold1 = sellCatch(kept.snapshot, { operationId: 'sell-1', catchId: 'cast-1' });
  assert.equal(sold1.ok, true);
  assert.ok(sold1.snapshot.balance > kept.snapshot.balance);
  const sold2 = sellCatch(sold1.snapshot, { operationId: 'sell-2', catchId: 'cast-1' });
  assert.equal(sold2.ok, false);
  assert.equal(sold2.code, ECONOMY_CODES.DUPLICATE_SETTLEMENT);
  assert.equal(sold2.snapshot.balance, sold1.snapshot.balance);
});

test('WP-H × WP-G：近距双摊候选透传 spotId/serviceId、显式选摊命中与过期不串摊', () => {
  const spots = [
    { id: 'pozi-tofu', kind: 'tofu', interactionKind: 'food-stinky-tofu', serviceId: 'stinky-tofu', label: '坡子街炸豆腐', x: 10, y: 0, z: -2 },
    { id: 'pozi-noodles', kind: 'noodles', interactionKind: 'food-noodles', serviceId: 'changsha-noodles', label: '坡子街粉铺', x: 12.95, y: 0, z: -2 },
  ];
  const from = { x: 11.2, y: 0, z: 0 };
  const candidates = collectStreetInteractionCandidates({
    from,
    streetSpots: spots,
    yaw: 0,
    canReach: () => true,
  });
  assert.equal(candidates.length, 2);

  // 显式选择次候选 pozi-noodles，必须精准命中且保留 spotId / serviceId
  const frame = resolveUnifiedInteractionFrame({
    from,
    yaw: 0,
    streetCandidate: candidates[0],
    streetCandidates: candidates,
    explicitSelection: { spotId: 'pozi-noodles', action: 'street-interact', expiresAtSec: 20 },
    nowSec: 10,
  });
  assert.equal(frame.primary?.spotId, 'pozi-noodles');
  assert.equal(frame.primary?.serviceId, 'changsha-noodles');
  assert.equal(frame.candidates.filter(c => c.kind === 'street-stall').length, 2);

  // 当选中摊位失效/移出范围时，reverifyUnifiedCandidate 绝不串摊到隔壁摊位或随机 NPC
  const freshWithoutNoodles = resolveUnifiedInteractionFrame({
    from,
    yaw: 0,
    streetCandidate: candidates[0],
    streetCandidates: [candidates[0]],
    npc: { id: 'npc-1', name: '路人', x: 11.2, y: 0, z: -1 },
    nowSec: 11,
  });
  const check = reverifyUnifiedCandidate(frame.primary, freshWithoutNoodles, { nowSec: 11 });
  assert.equal(check.ok, false);
  assert.equal(check.stale, true);
  assert.equal(check.refreshedCandidate, null);
});

test('WP-H × WP-D 端到端：真实 wallet + handoff 多摊下单/取餐扣款、跨摊购餐与跨摊取餐拦截', async () => {
  const pozi = getNightMarketStall('pozi-tofu');
  const taiping = getNightMarketStall('taiping-tofu');
  const huangxing = getNightMarketStall('huangxing-tofu');
  assert.ok(pozi && taiping && huangxing);

  const wallet = createEconomyCoreWallet({ ...createEconomyState(), balance: 100 });
  const foodPlay = createFoodPlay();
  const handoff = createFoodPurchaseHandoff({ foodPlay, wallet });

  // 1) 三摊各自坐标两步下单 + 取餐全部成功并准确扣款（10 + 10 + 15 = 35 元）
  const cases = [
    { opId: 'nm-e2e-pozi', stallId: 'pozi-tofu', pos: pozi, portionId: 'small', expectedCost: 10, useAnchorId: false },
    { opId: 'nm-e2e-taiping', stallId: 'taiping-tofu', pos: taiping, portionId: 'small', expectedCost: 10, useAnchorId: true },
    { opId: 'nm-e2e-huangxing', stallId: 'huangxing-tofu', pos: huangxing, portionId: 'large', expectedCost: 15, useAnchorId: false },
  ];

  let expectedBalance = 100;
  for (const c of cases) {
    const order = {
      ...(c.useAnchorId ? { anchorId: c.stallId } : { stallId: c.stallId }),
      itemId: 'stinky-tofu',
      portionId: c.portionId,
      spiceId: 'medium',
      extras: [],
    };
    const buyRes = await handoff.purchaseNightMarket({
      operationId: c.opId,
      order,
      hour: 20,
      playerPos: c.pos,
      immediatePickup: false,
    });
    expectedBalance -= c.expectedCost;
    assert.equal(buyRes.ok, true, `${c.stallId} 下单应成功`);
    assert.equal(buyRes.chargedYuan, c.expectedCost);
    assert.equal(buyRes.balanceAfter, expectedBalance);
    assert.equal(wallet.getBalance(), expectedBalance);
    assert.equal(buyRes.ticket?.order?.stallId, c.stallId);
    assert.equal(buyRes.ticket?.status, 'pending');

    const pickRes = await handoff.pickupNightMarket({
      operationId: c.opId,
      ...(c.useAnchorId ? { anchorId: c.stallId } : { stallId: c.stallId }),
      playerPos: c.pos,
    });
    assert.equal(pickRes.ok, true, `${c.stallId} 原摊取餐应成功`);
    assert.equal(pickRes.ticket?.status, 'picked_up');
    assert.equal(pickRes.order?.stallId, c.stallId);
    assert.ok(foodPlay.getState().held, `${c.stallId} 取餐后应进入手持态`);

    // 吃完释放双手，供下一摊位继续验证
    while (foodPlay.getState().held) {
      const eatRes = await handoff.consumeHeld();
      assert.equal(eatRes.ok, true);
    }
    assert.equal(wallet.getState().nightMarketTickets?.[`night-market:${c.opId}`]?.status, 'eaten');
  }

  // 2) 在 pozi-tofu 坐标购买 huangxing-tofu 被拒（OUT_OF_SHOP_RANGE），余额不变
  const balanceBeforeReject = wallet.getBalance();
  const outOfRangeBuy = await handoff.purchaseNightMarket({
    operationId: 'nm-e2e-cross-buy',
    order: {
      stallId: 'huangxing-tofu',
      itemId: 'stinky-tofu',
      portionId: 'small',
      spiceId: 'mild',
      extras: [],
    },
    hour: 20,
    playerPos: pozi,
    immediatePickup: false,
  });
  assert.equal(outOfRangeBuy.ok, false);
  assert.equal(outOfRangeBuy.code, 'OUT_OF_SHOP_RANGE');
  assert.equal(wallet.getBalance(), balanceBeforeReject);

  // 3) 拿着 huangxing-tofu 票站在 pozi-tofu 坐标取餐被拒（NIGHT_MARKET_STALL_MISMATCH）
  const hxTicketBuy = await handoff.purchaseNightMarket({
    operationId: 'nm-e2e-cross-pick',
    order: {
      stallId: 'huangxing-tofu',
      itemId: 'stinky-tofu',
      portionId: 'small',
      spiceId: 'mild',
      extras: [],
    },
    hour: 20,
    playerPos: huangxing,
    immediatePickup: false,
  });
  assert.equal(hxTicketBuy.ok, true);
  assert.equal(hxTicketBuy.ticket?.order?.stallId, 'huangxing-tofu');
  assert.equal(wallet.getBalance(), balanceBeforeReject - 10);

  const wrongStallPickup = await handoff.pickupNightMarket({
    operationId: 'nm-e2e-cross-pick',
    stallId: 'pozi-tofu',
    playerPos: pozi,
  });
  assert.equal(wrongStallPickup.ok, false);
  assert.equal(wrongStallPickup.code, 'NIGHT_MARKET_STALL_MISMATCH');
  assert.equal(foodPlay.getState().held, null);
  assert.equal(wallet.getState().nightMarketTickets?.['night-market:nm-e2e-cross-pick']?.status, 'pending');

  // 缺省 stallId（默认坡子街）站在坡子街拿黄兴票同样拒绝，严禁放宽防跨摊规则
  const defaultStallPickup = await handoff.pickupNightMarket({
    operationId: 'nm-e2e-cross-pick',
    playerPos: pozi,
  });
  assert.equal(defaultStallPickup.ok, false);
  assert.equal(defaultStallPickup.code, 'NIGHT_MARKET_STALL_MISMATCH');
  assert.equal(foodPlay.getState().held, null);

  // 回到 huangxing-tofu 原摊位即可正常取餐
  const validPickup = await handoff.pickupNightMarket({
    operationId: 'nm-e2e-cross-pick',
    stallId: 'huangxing-tofu',
    playerPos: huangxing,
  });
  assert.equal(validPickup.ok, true);
  assert.equal(validPickup.ticket?.status, 'picked_up');
  assert.equal(validPickup.order?.stallId, 'huangxing-tofu');
});
