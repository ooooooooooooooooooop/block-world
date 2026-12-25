import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createEconomyUi } from '../src/economy-ui.mjs';
import { getNightMarketStall, NIGHT_MARKET_STALL, quoteNightMarketOrder } from '../src/night-market.mjs';
import { collectStreetInteractionCandidates } from '../src/nearby-interaction.mjs';

const appSource = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
const worldSource = readFileSync(new URL('../src/world.mjs', import.meta.url), 'utf8');

function extractFn(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `Missing function signature: ${signature}`);
  const braceStart = source.indexOf('{', start);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  for (let i = braceStart; i < source.length; i += 1) {
    const ch = source[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inDouble && !inTemplate && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inTemplate && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === '`') {
      inTemplate = !inTemplate;
      continue;
    }
    if (inSingle || inDouble || inTemplate) continue;
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unterminated function: ${signature}`);
}

test('Redteam P0: openStreetLifeDetail 兼容 offer 与 work，有效跑腿单打开手机配送，过期/非法项拒绝并刷新 HUD', () => {
  const fnSrc = extractFn(appSource, 'function openStreetLifeDetail(kind,id)');

  let hudUpdates = 0;
  let deliveryClicks = 0;
  let openMapCalls = 0;
  let toggleClicks = 0;
  let phoneOpen = false;
  let phoneShellEnabled = true;

  const deliveryBtn = {
    click() {
      deliveryClicks += 1;
    },
  };
  const shell = {
    get open() {
      return phoneOpen;
    },
    querySelector(sel) {
      return sel === '[data-phone-app="delivery"]' ? deliveryBtn : null;
    },
    close() {
      phoneOpen = false;
    },
  };
  const toggle = {
    click() {
      toggleClicks += 1;
      phoneOpen = true;
    },
  };

  const sandbox = {
    hud: { update() { hudUpdates += 1; } },
    world: { getState: () => ({ x: 0, z: 0 }) },
    streetLifeHudSnapshot: () => ({
      offers: [{ id: 'offer-wuyi-1', title: '五一广场急送' }],
      places: [],
    }),
    $: id => {
      if (id === 'smartphone-shell') return phoneShellEnabled ? shell : null;
      if (id === 'phone-toggle') return toggle;
      return null;
    },
    phoneOS: { openApp() {} },
    syncPhoneApps: () => {},
    mapCategoryFilter: 'all',
    selectedPoi: 'old',
    selectedMetro: 'old',
    visible: () => false,
    renderPoiList: () => {},
    openMap: () => { openMapCalls += 1; },
    getReadOnlyMapPlaces: () => [],
    MILK_TEA_BRANDS: [],
    NOODLE_SHOPS: [],
    SERVICE_SHOPS: [],
  };

  const openStreetLifeDetail = runInNewContext(`${fnSrc}\nopenStreetLifeDetail`, sandbox);

  // 正例 1：game-hud.mjs 传入 kind='offer'，手机关闭时自动打开并点击配送入口
  const offerRes = { ...openStreetLifeDetail('offer', 'offer-wuyi-1') };
  assert.deepEqual(offerRes, { ok: true, kind: 'work', id: 'offer-wuyi-1', opened: 'phone-delivery' });
  assert.equal(toggleClicks, 1);
  assert.equal(deliveryClicks, 1);
  assert.equal(phoneOpen, true);

  // 正例 2：原 kind='work' 继续兼容
  const workRes = { ...openStreetLifeDetail('work', 'offer-wuyi-1') };
  assert.deepEqual(workRes, { ok: true, kind: 'work', id: 'offer-wuyi-1', opened: 'phone-delivery' });
  assert.equal(deliveryClicks, 2);

  // 正例 3：无手机壳时 kind='offer' 回退打开地图工作列表
  phoneShellEnabled = false;
  const fallbackRes = { ...openStreetLifeDetail('offer', 'offer-wuyi-1') };
  assert.deepEqual(fallbackRes, { ok: true, kind: 'work', id: 'offer-wuyi-1', opened: 'map-work-list' });
  assert.equal(sandbox.mapCategoryFilter, 'work');
  assert.equal(openMapCalls, 1);

  // 反例 1：过期/不存在的跑腿单返回 expired 并刷新 HUD
  phoneShellEnabled = true;
  const expiredRes = { ...openStreetLifeDetail('offer', 'offer-expired-999') };
  assert.deepEqual(expiredRes, { ok: false, kind: 'work', id: 'offer-expired-999', expired: true, refreshed: true });
  assert.equal(hudUpdates, 1);

  // 反例 2：未知 kind 或空 id 拒绝并刷新 HUD
  const unknownRes = { ...openStreetLifeDetail('unknown-kind', 'offer-wuyi-1') };
  assert.deepEqual(unknownRes, { ok: false, kind: 'unknown-kind', id: 'offer-wuyi-1', expired: true, refreshed: true });
  const emptyIdRes = { ...openStreetLifeDetail('offer', '') };
  assert.deepEqual(emptyIdRes, { ok: false, kind: 'offer', id: '', expired: true, refreshed: true });
  assert.equal(hudUpdates, 3);
});

test('Redteam P1: world.mjs streetCandidateList 缓存键包含 player.z，沿南北 Z 轴移动立即失效不返回过期候选', () => {
  const fnSrc = extractFn(worldSource, 'function streetCandidateList()');
  assert.match(fnSrc, /\$\{player\.x\}[\s\S]*\$\{player\.z\}/, 'streetCandidateList 缓存键必须同时包含 player.x 与 player.z');

  let nearbyCalls = 0;
  const spots = [
    { id: 'north-stall', kind: 'tofu', interactionKind: 'food-stinky-tofu', label: '北侧摊位', x: 0, y: 10, z: -3, width: 2, depth: 1.4, yaw: 0 },
    { id: 'south-stall', kind: 'tofu', interactionKind: 'food-stinky-tofu', label: '南侧摊位', x: 0, y: 10, z: -15, width: 2, depth: 1.4, yaw: 0 },
  ];

  const sandbox = {
    stepClock: 42,
    spatialRevision: 7,
    photoMode: false,
    RIVER_FISHING_RANGE_M: 5,
    FOOD_PLAY_RADIUS: 4.5,
    streetCandidateListCache: { key: null, value: [] },
    player: { x: 0, z: 0, groundY: 10, yaw: 0, jumpOffset: 0 },
    riding: () => false,
    bodyWalk: () => ({ allowed: true }),
    collectStreetInteractionCandidates,
    streetLife: {
      findNearbyStreetLife(px, pz, radius) {
        nearbyCalls += 1;
        return spots.filter(s => Math.hypot(s.x - px, s.z - pz) <= radius + 2);
      },
    },
  };

  const streetCandidateList = runInNewContext(`${fnSrc}\nstreetCandidateList`, sandbox);

  // 初次查询 (x=0, z=0) 命中 north-stall
  const first = streetCandidateList();
  assert.deepEqual(first.map(c => c.id), ['north-stall']);
  assert.equal(nearbyCalls, 1);

  // 同坐标重复查询命中缓存
  const cached = streetCandidateList();
  assert.equal(cached, first);
  assert.equal(nearbyCalls, 1);

  // stepClock / spatialRevision / player.x / player.groundY / player.yaw 全部不变，仅 player.z 沿南北轴移动
  sandbox.player.z = -12;
  const movedZ = streetCandidateList();
  assert.deepEqual(movedZ.map(c => c.id), ['south-stall']);
  assert.equal(nearbyCalls, 2);

  // 骑行或跳跃态返回空数组且不覆写有效缓存
  sandbox.player.jumpOffset = 0.5;
  assert.equal(streetCandidateList().length, 0);
  assert.equal(nearbyCalls, 2);
  sandbox.player.jumpOffset = 0;
  assert.deepEqual(streetCandidateList().map(c => c.id), ['south-stall']);
  assert.equal(nearbyCalls, 2);
});

test('Redteam P1: economy-ui quoteSnack 动态绑定当前 stallId 与 quoteId 校验，阻断跨摊/未知摊/过期与变更报价', async () => {
  const taiping = getNightMarketStall('taiping-tofu');
  const huangxing = getNightMarketStall('huangxing-tofu');
  assert.ok(taiping && huangxing);
  assert.notEqual(taiping.id, NIGHT_MARKET_STALL.id);
  assert.notEqual(huangxing.id, taiping.id);

  function createHarness({ customQuoteSnack = null } = {}) {
    const submitted = [];
    const quoteCalls = [];
    const events = {};
    const section = {};
    const doc = { activeElement: null };
    const location = {
      atShop: true,
      atNightMarket: true,
      nightMarketStallId: taiping.id,
      hour: 20,
      weather: 'clear',
    };
    const panel = {
      innerHTML: '',
      addEventListener(type, listener) { events[type] = listener; },
      querySelector: selector => (selector === '#city-food-counter' ? section : null),
      querySelectorAll: () => [],
      focus() { doc.activeElement = panel; },
    };

    const ui = createEconomyUi({
      doc,
      shopPanel: panel,
      getLocationContext: () => location,
      getPricingContext: () => ({ hour: location.hour, weather: location.weather }),
      quoteSnack: req => {
        quoteCalls.push(req);
        return customQuoteSnack ? customQuoteSnack(req) : quoteNightMarketOrder(req);
      },
      onNightMarketPickup: async () => ({ ok: true }),
      onFoodOrder: async (kind, order) => {
        submitted.push({ kind, order });
        return { ok: true };
      },
    });
    ui.render({ balance: 100, inventory: {} });
    return { ui, submitted, quoteCalls, location, panel };
  }

  // 正例：非坡子街摊位（taiping-tofu）动态透传 stallId、playerPos 与 quoteId
  let quoteSeq = 0;
  const fixedQuoteId = { value: 'snack-q-1' };
  const h1 = createHarness({
    customQuoteSnack: req => {
      quoteSeq += 1;
      const base = quoteNightMarketOrder(req);
      return base.ok ? { ...base, quoteId: fixedQuoteId.value, expiresAt: Date.now() + 60_000 } : base;
    },
  });
  await h1.ui.handleAction('open-food', 'night-market');
  assert.equal(h1.quoteCalls.length, 1);
  assert.equal(h1.quoteCalls[0].stallId, 'taiping-tofu');
  assert.equal(h1.quoteCalls[0].playerPos.x, taiping.x);
  assert.equal(h1.quoteCalls[0].playerPos.z, taiping.z);
  assert.match(h1.panel.innerHTML, /10 长沙币/);

  const buyOk = await h1.ui.handleAction('buy-food', 'night-market');
  assert.equal(buyOk.ok, true);
  assert.equal(h1.submitted.length, 1);
  assert.equal(h1.submitted[0].order.stallId, 'taiping-tofu');
  assert.equal(h1.submitted[0].order.quoteId, 'snack-q-1');
  assert.ok(quoteSeq >= 2);

  // 反例 1：跨摊切换（从 taiping-tofu 走到 huangxing-tofu 未重新确认直接下单）必须拦截，确认后再成功
  const h2 = createHarness();
  await h2.ui.handleAction('open-food', 'night-market');
  h2.location.nightMarketStallId = huangxing.id;
  const crossRes = await h2.ui.handleAction('buy-food', 'night-market');
  assert.equal(crossRes.ok, false);
  assert.equal(crossRes.code, 'NIGHT_MARKET_STALL_MISMATCH');
  assert.equal(h2.submitted.length, 0);

  // setError 触发 render() 刷新到 huangxing-tofu 后，二次确认放行并绑定 huangxing-tofu
  const confirmNewStall = await h2.ui.handleAction('buy-food', 'night-market');
  assert.equal(confirmNewStall.ok, true);
  assert.equal(h2.submitted.length, 1);
  assert.equal(h2.submitted[0].order.stallId, 'huangxing-tofu');

  // 反例 2：quoteSnack 返回跨摊污染报价（请求 taiping-tofu 却返回 pozi-tofu）必须拦截
  const h3 = createHarness({
    customQuoteSnack: req => ({
      ...quoteNightMarketOrder({ ...req, stallId: NIGHT_MARKET_STALL.id, playerPos: NIGHT_MARKET_STALL }),
      stallId: NIGHT_MARKET_STALL.id,
    }),
  });
  await h3.ui.handleAction('open-food', 'night-market');
  const pollutedRes = await h3.ui.handleAction('buy-food', 'night-market');
  assert.equal(pollutedRes.ok, false);
  assert.equal(pollutedRes.code, 'NIGHT_MARKET_STALL_MISMATCH');
  assert.equal(h3.submitted.length, 0);

  // 反例 3：quoteId 变化与过期报价均拦截
  let dynamicQuoteId = 'q-alpha';
  let dynamicExpiresAt = Date.now() + 60_000;
  const h4 = createHarness({
    customQuoteSnack: req => {
      const base = quoteNightMarketOrder(req);
      return base.ok ? { ...base, quoteId: dynamicQuoteId, expiresAt: dynamicExpiresAt } : base;
    },
  });
  await h4.ui.handleAction('open-food', 'night-market');
  dynamicQuoteId = 'q-beta';
  const changedIdRes = await h4.ui.handleAction('buy-food', 'night-market');
  assert.equal(changedIdRes.ok, false);
  assert.equal(changedIdRes.code, 'quote_changed');
  assert.equal(h4.submitted.length, 0);

  dynamicExpiresAt = Date.now() - 1000;
  const expiredRes = await h4.ui.handleAction('buy-food', 'night-market');
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.code, 'quote_changed');
  assert.equal(h4.submitted.length, 0);

  // 反例 4：未知摊位拒绝，绝不静默回退到 NIGHT_MARKET_STALL
  const h5 = createHarness();
  h5.location.nightMarketStallId = 'non-existent-stall';
  await h5.ui.handleAction('open-food', 'night-market');
  const unknownStallRes = await h5.ui.handleAction('buy-food', 'night-market');
  assert.equal(unknownStallRes.ok, false);
  assert.equal(unknownStallRes.code, 'UNKNOWN_NIGHT_MARKET_STALL');
  assert.equal(h5.submitted.length, 0);
});
