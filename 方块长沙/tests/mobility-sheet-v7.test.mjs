import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildSharedRideSheet,
  buildTaxiSheet,
  classifySharedDistanceTier,
  describeBilling,
  describeSharedRateRule,
} from '../src/mobility-sheet-ui.mjs';
import { quoteTaxiFare } from '../src/taxi-service.mjs';

function sharedRideActions(sheet) {
  const buttons = sheet.queryAll(n => n.tagName === 'BUTTON');
  assert.deepEqual(buttons.slice(0, 2).map(b => b.dataset.mobilitySelect), ['bike', 'ebike']);
  return buttons.slice(2);
}

function createMockDocument() {
  function makeNode(tag) {
    let innerHtmlWriteCount = 0;
    const node = {
      tagName: tag.toUpperCase(),
      className: '',
      classList: { add: (...names) => { node.className += ' ' + names.join(' '); } },
      children: [],
      attributes: new Map(),
      dataset: {},
      disabled: false,
      type: '',
      onclick: null,
      _textContent: '',
      get textContent() {
        return this._textContent;
      },
      set textContent(val) {
        this._textContent = String(val);
      },
      get innerHTML() {
        return '';
      },
      set innerHTML(_val) {
        innerHtmlWriteCount += 1;
        throw new Error('innerHTML must not be used');
      },
      get innerHtmlWrites() {
        return innerHtmlWriteCount;
      },
      setAttribute(name, value) {
        this.attributes.set(name, String(value));
      },
      getAttribute(name) {
        return this.attributes.get(name) ?? null;
      },
      append(...items) {
        for (const item of items) this.children.push(item);
      },
      appendChild(item) {
        this.children.push(item);
        return item;
      },
      queryAll(predicate) {
        const out = [];
        const walk = cur => {
          if (predicate(cur)) out.push(cur);
          for (const child of cur.children ?? []) walk(child);
        };
        walk(this);
        return out;
      },
    };
    return node;
  }

  return {
    createElement(tag) {
      return makeNode(tag);
    },
    createElementNS(_ns, tag) {
      return makeNode(tag);
    },
  };
}

const readLayer = name => {
  const css = readFileSync('styles.css', 'utf8');
  const m = css.match(new RegExp(`/\\* V7:BEGIN ${name} \\*/([\\s\\S]*?)/\\* V7:END ${name} \\*/`));
  return m ? m[1] : readFileSync(`styles-v7/${name}.css`, 'utf8');
};

test('buildSharedRideSheet: empty candidate disables primary button with in-world prompt', () => {
  const doc = createMockDocument();
  const root = buildSharedRideSheet(doc, {
    candidate: null,
    nearShop: false,
    t: s => s,
  });

  const buttons = sharedRideActions(root);
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].disabled, true);
  assert.equal(buttons[0].textContent, '走近停放点或已停放的车辆再扫码。');

  const pill = root.queryAll(n => n.className.includes('v7-mobility-pill'))[0];
  assert.equal(pill.dataset.status, 'empty');
  assert.equal(pill.textContent, '无车');
});

test('buildSharedRideSheet: nearShop controls dealership pickup button and callbacks work', () => {
  const doc = createMockDocument();
  let rode = 0;
  let pickedUp = 0;
  const candidate = {
    vehicleKind: 'scooter',
    label: '野路·打工电驴',
    batteryPercent: 86,
    distance: 2.2,
    shared: true,
    quote: { hourlyRate: 4 },
  };

  const withDealer = buildSharedRideSheet(doc, {
    candidate,
    nearShop: true,
    selected: 'scooter',
    t: s => s,
    onRide: () => { rode += 1; },
    onDealerPickup: () => { pickedUp += 1; },
  });

  const buttons = sharedRideActions(withDealer);
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].disabled, false);
  assert.equal(buttons[0].textContent, '扫码骑走');
  assert.equal(buttons[1].textContent, '车行提车');
  buttons[0].onclick();
  buttons[1].onclick();
  assert.equal(rode, 1);
  assert.equal(pickedUp, 1);

  const withoutDealer = buildSharedRideSheet(doc, {
    candidate,
    nearShop: false,
    selected: 'scooter',
    t: s => s,
  });
  assert.equal(sharedRideActions(withoutDealer).length, 1);

  const bikeSelected = buildSharedRideSheet(doc, {
    candidate,
    nearShop: true,
    selected: 'bike',
    t: s => s,
  });
  assert.equal(sharedRideActions(bikeSelected).length, 1);
});

test('buildTaxiSheet: renders quote billing, disables request when active, and toggles cancel', () => {
  const doc = createMockDocument();
  let requested = 0;
  let cancelled = 0;

  const idleSheet = buildTaxiSheet(doc, {
    quote: { startFare: 8, baseKm: 2, perKm: 2 },
    state: { status: 'idle', tierLabel: '巡游出租车' },
    t: s => s,
    onRequest: () => { requested += 1; },
    onCancel: () => { cancelled += 1; },
  });

  const idleButtons = idleSheet.queryAll(n => n.tagName === 'BUTTON');
  assert.equal(idleButtons.length, 1);
  assert.equal(idleButtons[0].disabled, false);
  idleButtons[0].onclick();
  assert.equal(requested, 1);
  const idleBilling = idleSheet.queryAll(n => n.className.includes('v7-mobility-billing'))[0];
  assert.match(idleBilling.textContent, /8/);

  const boardingSheet = buildTaxiSheet(doc, {
    quote: { startFare: 10 },
    state: { status: 'boarding', line: '车辆已到达' },
    t: s => s,
    onRequest: () => { requested += 1; },
    onCancel: () => { cancelled += 1; },
  });
  const boardingButtons = boardingSheet.queryAll(n => n.tagName === 'BUTTON');
  assert.equal(boardingButtons.length, 2);
  assert.equal(boardingButtons[0].disabled, true);
  boardingButtons[1].onclick();
  assert.equal(cancelled, 1);

  const ridingSheet = buildTaxiSheet(doc, {
    quote: { fareYuan: 16, distanceKm: 3.5 },
    state: { status: 'riding', line: '计价器 · 3.50 km · 16 长沙币' },
    t: s => s,
  });
  const ridingButtons = ridingSheet.queryAll(n => n.tagName === 'BUTTON');
  assert.equal(ridingButtons.length, 1);
  assert.equal(ridingButtons[0].disabled, true);
});

test('describeBilling: formats existing quotes stably without inventing unprovided amounts', () => {
  const realFare = quoteTaxiFare({ distanceMeters: 3500, hour: 12, tier: 'taxi' });
  assert.equal(describeBilling(realFare, s => s), `${realFare} 长沙币`);

  const startOnly = describeBilling({ startFare: 8 }, s => s);
  assert.equal(startOnly, '起步价 8 长沙币');
  assert.doesNotMatch(startOnly, /\b(10|12|14|20)\b/);

  const tiered = describeBilling({ baseFare: 10, baseKm: 2, perKm: 2 }, s => s);
  assert.equal(tiered, '起步价 10 长沙币 · 含 2 km · 超出 2 长沙币/km');

  const rental = describeBilling({ singleRentalPrice: 12, dayRentalPrice: 35 }, s => s);
  assert.equal(rental, '单次 12 长沙币 · 日租 35 长沙币');

  const empty = describeBilling({}, s => s);
  assert.doesNotMatch(empty, /\d/);
  assert.equal(describeBilling(null, s => s), '');
});

test('textContent-only DOM construction & CSS dual-source & redline checks', () => {
  const doc = createMockDocument();
  const xss = '<img src=x onerror=alert(1)>';
  const sheet = buildSharedRideSheet(doc, {
    candidate: { vehicleKind: 'bike', label: xss, shared: false },
    t: s => s,
  });
  const title = sheet.queryAll(n => n.tagName === 'H3')[0];
  assert.equal(title.textContent, xss);

  const src = readFileSync('src/mobility-sheet-ui.mjs', 'utf8');
  assert.equal(src.includes('innerHTML'), false);
  assert.equal(src.includes('requestAnimationFrame'), false);
  assert.equal(src.includes('PointLight'), false);

  const css = readLayer('mobility-sheet');
  assert.match(css, /--v7-gold/);
  assert.match(css, /--v7-font-num/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /prefers-reduced-motion/);
});

test('shared-ride sheet shows nearestVehicle when no vehicle is in range and triggers onRefresh', () => {
  const doc = createMockDocument();
  let refreshed = 0;
  const sheet = buildSharedRideSheet(doc, {
    candidate: {
      nearestVehicle: { label: '共享电驴停放点', direction: '东', distance: 42 },
    },
    onRefresh: () => { refreshed += 1; },
    t: s => s,
  });
  const hint = sheet.queryAll(n => n.className?.includes?.('v7-mobility-hint'))[0];
  assert.ok(hint, 'hint element should render');
  assert.match(hint.textContent, /共享电驴停放点/);
  assert.match(hint.textContent, /东/);
  assert.match(hint.textContent, /42 米/);

  const refreshBtn = sheet.queryAll(n => n.dataset?.mobilityAction === 'refresh')[0];
  assert.ok(refreshBtn, 'refresh button should render');
  assert.equal(refreshBtn.disabled, false, 'refresh button must be enabled when onRefresh is provided');
  refreshBtn.onclick();
  assert.equal(refreshed, 1);

  const appSrc = readFileSync('src/app.mjs', 'utf8');
  assert.match(appSrc, /onRefresh:\s*\(\)\s*=>\s*\{/);
  assert.match(appSrc, /getNearestVehicle/);
});

test('getNearestVehicle delegates to findNearestSharedDock and excludes mobility.parked', () => {
  const worldSrc = readFileSync('src/world.mjs', 'utf8');
  const start = worldSrc.indexOf('function getNearestVehicle(maxRadius=250,vehicleKind=null)');
  const end = worldSrc.indexOf('function streetCandidate()', start);
  assert.ok(start >= 0 && end > start, 'getNearestVehicle must exist in world.mjs');
  const fnBlock = worldSrc.slice(start, end);
  assert.match(fnBlock, /findNearestSharedDock/);
  assert.doesNotMatch(fnBlock, /mobility\.parked/, 'owned/parked vehicles must not be mixed into shared dock lookup');
});

test('buildSharedRideSheet distinguishes unloaded, empty, out-of-range with rate, and insufficient-balance', () => {
  const doc = createMockDocument();

  const unloaded = buildSharedRideSheet(doc, { loaded: false, onRefresh: () => {}, t: s => s });
  assert.equal(unloaded.dataset.mode, 'unloaded');
  assert.equal(unloaded.queryAll(n => n.className.includes('v7-mobility-pill'))[0].dataset.status, 'loading');
  assert.match(unloaded.queryAll(n => n.tagName === 'H3')[0].textContent, /加载中/);

  const zeroBalance = buildSharedRideSheet(doc, {
    candidate: {
      vehicleKind: 'scooter',
      label: '共享电驴',
      shared: true,
      distance: 1.5,
      quote: { hourlyRate: 4 },
    },
    balance: 0,
    loaded: true,
    t: s => s,
  });
  assert.equal(zeroBalance.dataset.mode, 'insufficient-balance');
  const zeroBtn = sharedRideActions(zeroBalance)[0];
  assert.equal(zeroBtn.disabled, true);

  const appSrc = readFileSync('src/app.mjs', 'utf8');
  assert.match(appSrc, /phoneEconomy\?\.balance/);
  assert.doesNotMatch(appSrc, /phoneEconomy\?\.coins/);
  assert.match(appSrc, /isSpawnChunkHydrated/);

  const worldSrc = readFileSync('src/world.mjs', 'utf8');
  assert.match(worldSrc, /isSpawnChunkHydrated:\s*\{\s*value:\s*\(\)\s*=>\s*(?:spawnChunkHydrated|isSpawnChunkReady\(\))\s*\}/);

  const hydratedWithVehicle = buildSharedRideSheet(doc, {
    candidate: {
      vehicleKind: 'scooter',
      label: '共享电驴',
      shared: true,
      distance: 1.5,
      quote: { hourlyRate: 4 },
    },
    balance: 10,
    loaded: true,
    onRide: () => {},
    t: s => s,
  });
  assert.notEqual(hydratedWithVehicle.dataset.mode, 'unloaded');
  assert.equal(hydratedWithVehicle.queryAll(n => n.dataset?.mobilityAction === 'ride')[0].disabled, false);

  const empty = buildSharedRideSheet(doc, { candidate: null, loaded: true, onRefresh: () => {}, t: s => s });
  assert.equal(empty.dataset.mode, 'empty');
  assert.equal(empty.queryAll(n => n.className.includes('v7-mobility-pill'))[0].dataset.status, 'empty');
  assert.equal(empty.queryAll(n => n.className.includes('v7-mobility-hint'))[0].textContent, '当前未找到所选车型的可用停放点，可切换车型或刷新。');

  const outOfRange = buildSharedRideSheet(doc, {
    candidate: { nearestVehicle: { label: '共享电单车', direction: '东北', distance: 38, vehicleKind: 'scooter', shared: true } },
    onRefresh: () => {},
    t: s => s,
  });
  assert.equal(outOfRange.dataset.mode, 'out-of-range');
  assert.equal(outOfRange.queryAll(n => n.className.includes('v7-mobility-pill'))[0].dataset.status, 'out-of-range');
  assert.match(outOfRange.queryAll(n => n.className.includes('v7-mobility-hint'))[0].textContent, /东北/);
  assert.match(outOfRange.queryAll(n => n.className.includes('v7-mobility-hint'))[0].textContent, /38 米/);
  assert.ok(outOfRange.queryAll(n => n.className.includes('v7-mobility-billing'))[0], 'out-of-range should show rate');

  const lowBalance = buildSharedRideSheet(doc, {
    candidate: { vehicleKind: 'scooter', label: '共享电单车', distance: 1.5, shared: true },
    balance: 0,
    requiredFare: 2,
    onRide: () => {},
    t: s => s,
  });
  assert.equal(lowBalance.dataset.mode, 'insufficient-balance');
  assert.equal(lowBalance.queryAll(n => n.className.includes('v7-mobility-pill'))[0].dataset.status, 'insufficient-balance');
  const btn = lowBalance.queryAll(n => n.dataset?.mobilityAction === 'ride')[0];
  assert.equal(btn.disabled, true);
  assert.match(btn.textContent, /余额不足/);
});

test('R14 WP-C: unrounded distance tiers (3/3.01/50/50.01/59/195m/unknown), onTrackNearest payload, and shared-bike start fare', () => {
  assert.equal(classifySharedDistanceTier(3), 'scannable');
  assert.equal(classifySharedDistanceTier(3.01), 'nearby');
  assert.equal(classifySharedDistanceTier(50), 'nearby');
  assert.equal(classifySharedDistanceTier(50.01), 'far');
  assert.equal(classifySharedDistanceTier(59), 'far');
  assert.equal(classifySharedDistanceTier(195), 'far');
  assert.equal(classifySharedDistanceTier(null), 'unknown');
  assert.equal(classifySharedDistanceTier(NaN), 'unknown');

  const doc = createMockDocument();
  // Exact 3m is scannable
  const at3 = buildSharedRideSheet(doc, {
    candidate: { vehicleKind: 'bike', label: '丑团单车', distance: 3, shared: true },
    balance: 10,
    onRide: () => {},
    t: s => s,
  });
  assert.equal(at3.dataset.mode, 'ready');
  assert.equal(at3.dataset.distanceTier, 'scannable');

  // Exact 50m is nearby
  const at50 = buildSharedRideSheet(doc, {
    candidate: { nearestVehicle: { id: 'dock-50', x: 10, z: 20, label: '五一单车停放点', distance: 50, vehicleKind: 'bike' } },
    onRefresh: () => {},
    t: s => s,
  });
  assert.equal(at50.dataset.distanceTier, 'nearby');
  assert.match(at50.queryAll(n => n.tagName === 'H3')[0].textContent, /附近/);

  // 50.01m, 59m, 195m must NOT say 附近有车 / 附近有停放点, only exact distance
  for (const dist of [50.01, 59, 195]) {
    let tracked = null;
    const sheet = buildSharedRideSheet(doc, {
      candidate: {
        nearestVehicle: {
          id: `dock-${dist}`,
          x: -2800,
          z: 120,
          label: '拜拜电单车停放点',
          interactionRadius: 3.5,
          distance: dist,
          vehicleKind: 'scooter',
          source: 'catalog',
        },
      },
      onRefresh: () => {},
      onTrackNearest: payload => { tracked = payload; },
      t: s => s,
    });
    assert.equal(sheet.dataset.distanceTier, 'far');
    const title = sheet.queryAll(n => n.tagName === 'H3')[0].textContent;
    assert.doesNotMatch(title, /附近/);
    assert.match(title, new RegExp(`${Math.round(dist)} 米`));
    const trackBtn = sheet.queryAll(n => n.dataset?.mobilityAction === 'track-nearest')[0];
    assert.ok(trackBtn);
    trackBtn.onclick();
    assert.equal(tracked.id, `dock-${dist}`);
    assert.equal(tracked.x, -2800);
    assert.equal(tracked.z, 120);
    assert.equal(tracked.label, '拜拜电单车停放点');
    assert.equal(tracked.interactionRadius, 3.5);
  }

  // Unknown distance must NOT report nearby
  const unknownDist = buildSharedRideSheet(doc, {
    candidate: { nearestVehicle: { id: 'dock-u', label: '未知距离车' } },
    onRefresh: () => {},
    t: s => s,
  });
  assert.equal(unknownDist.dataset.distanceTier, 'unknown');
  assert.doesNotMatch(unknownDist.queryAll(n => n.tagName === 'H3')[0].textContent, /附近/);

  // Shared bike start fare matches actual settlement (2 coins / 30 min, no 1.5 conflict)
  const bikeRule = describeSharedRateRule('shared-bike', { t: s => s });
  assert.match(bikeRule, /2 长沙币/);
  assert.match(bikeRule, /30 分钟/);
  assert.doesNotMatch(bikeRule, /1\.5/);
});
