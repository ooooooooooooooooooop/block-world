import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSharedRideSheet,
  updateSharedRideMeter,
} from '../src/mobility-sheet-ui.mjs';
import {
  SHARED_MOBILITY_RATES,
  quoteSharedRideFee,
} from '../src/economy-catalog.mjs';
import { getLocale, setLocale } from '../src/i18n.mjs';

function createMockDocument() {
  const doc = {
    activeElement: null,
    createElement(tag) {
      return makeNode(tag);
    },
    createElementNS(_ns, tag) {
      return makeNode(tag);
    },
  };

  function makeNode(tag) {
    const node = {
      tagName: tag.toUpperCase(),
      className: '',
      children: [],
      attributes: new Map(),
      dataset: {},
      disabled: false,
      type: '',
      onclick: null,
      _textContent: '',
      get textContent() {
        if (this.children.length > 0 && !this._textContent) {
          return this.children.map(c => c.textContent).join('');
        }
        return this._textContent;
      },
      set textContent(val) {
        this._textContent = String(val);
      },
      get innerHTML() {
        return '';
      },
      set innerHTML(_val) {
        throw new Error('innerHTML must not be used');
      },
      focus() {
        doc.activeElement = this;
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

  return doc;
}

const STARTED_AT = 1_800_000_000_000;

test('riding away from dock with no candidate prioritizes park-and-return over empty & dealership', () => {
  const doc = createMockDocument();
  let parked = 0;
  const sharedRide = { rideId: 'ride-ebike-1', kind: 'shared-ebike', startedAt: STARTED_AT };

  const sheet = buildSharedRideSheet(doc, {
    candidate: null,
    nearShop: true,
    selected: 'scooter',
    mobility: { mode: 'ride', vehicleKind: 'scooter', distanceRidden: 42_500 },
    sharedRide,
    nowMs: STARTED_AT + 120_000,
    t: s => s,
    onPark: () => { parked += 1; },
  });

  assert.equal(sheet.dataset.sheet, 'shared-ride');
  assert.equal(sheet.dataset.rideId, 'ride-ebike-1');

  const title = sheet.queryAll(n => n.tagName === 'H3')[0];
  assert.equal(title.textContent, SHARED_MOBILITY_RATES['shared-ebike'].name);

  const pill = sheet.queryAll(n => n.className.includes('v7-mobility-pill'))[0];
  assert.equal(pill.dataset.status, 'riding');
  assert.equal(pill.textContent, '骑行中');

  const buttons = sheet.queryAll(n => n.tagName === 'BUTTON');
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].dataset.mobilityAction, 'park');
  assert.equal(buttons[0].disabled, false);
  assert.equal(buttons[0].textContent, '停车还车');

  buttons[0].onclick();
  assert.equal(parked, 1);

  const durationEl = sheet.queryAll(n => n.dataset.rideDuration === 'true')[0];
  const feeEl = sheet.queryAll(n => n.dataset.rideFee === 'true')[0];
  assert.match(durationEl.textContent, /02:00/);
  assert.match(feeEl.textContent, new RegExp(`\\b${quoteSharedRideFee('shared-ebike', 120_000, 0)}\\b`));
});

test('estimated fee across billing boundaries (before / exact / after) matches quoteSharedRideFee exactly', () => {
  const cases = [
    { kind: 'shared-bike', boundaryMs: SHARED_MOBILITY_RATES['shared-bike'].intervalMs },
    { kind: 'shared-ebike', boundaryMs: SHARED_MOBILITY_RATES['shared-ebike'].intervalMs },
    { kind: 'shared-car', boundaryMs: SHARED_MOBILITY_RATES['shared-car'].intervalMs * 4 },
  ];

  for (const { kind, boundaryMs } of cases) {
    const doc = createMockDocument();
    const sharedRide = { rideId: `ride-${kind}`, kind, startedAt: STARTED_AT };

    // Initial render at boundary - 1 ms, with huge cumulative mobility.distanceRidden that must be ignored
    const beforeMs = boundaryMs - 1;
    const sheet = buildSharedRideSheet(doc, {
      candidate: null,
      mobility: { mode: 'ride', vehicleKind: kind, distanceRidden: 99_999 },
      sharedRide,
      nowMs: STARTED_AT + beforeMs,
      t: s => s,
    });

    const feeEl = sheet.queryAll(n => n.dataset.rideFee === 'true')[0];
    assert.equal(feeEl.textContent, `预计费用 ${quoteSharedRideFee(kind, beforeMs, 0)} 长沙币`);

    // Exact boundary
    assert.equal(updateSharedRideMeter(sheet, { sharedRide, nowMs: STARTED_AT + boundaryMs }), true);
    assert.equal(feeEl.textContent, `预计费用 ${quoteSharedRideFee(kind, boundaryMs, 0)} 长沙币`);

    // After boundary (+1 ms)
    const afterMs = boundaryMs + 1;
    assert.equal(updateSharedRideMeter(sheet, { sharedRide, nowMs: STARTED_AT + afterMs }), true);
    assert.equal(feeEl.textContent, `预计费用 ${quoteSharedRideFee(kind, afterMs, 0)} 长沙币`);
  }
});

test('busy disables park button and blocks duplicate clicks', () => {
  const doc = createMockDocument();
  let calls = 0;

  const sheet = buildSharedRideSheet(doc, {
    candidate: null,
    mobility: { mode: 'ride', vehicleKind: 'scooter' },
    sharedRide: { rideId: 'ride-busy', kind: 'shared-ebike', startedAt: STARTED_AT },
    nowMs: STARTED_AT + 60_000,
    busy: true,
    t: s => s,
    onPark: () => { calls += 1; },
  });

  const parkBtn = sheet.queryAll(n => n.dataset.mobilityAction === 'park')[0];
  assert.equal(parkBtn.disabled, true);
  assert.equal(parkBtn.getAttribute('aria-busy'), 'true');
  parkBtn.onclick?.();
  assert.equal(calls, 0);
});

test('owned vehicle renders Park button only and never spoofs shared billing', () => {
  const doc = createMockDocument();
  let parked = 0;

  const sheet = buildSharedRideSheet(doc, {
    candidate: null,
    nearShop: true,
    selected: 'scooter',
    mobility: { mode: 'ride', vehicleKind: 'scooter', distanceRidden: 5000 },
    sharedRide: null,
    nowMs: STARTED_AT + 600_000,
    t: s => s,
    onPark: () => { parked += 1; },
  });

  const title = sheet.queryAll(n => n.tagName === 'H3')[0];
  assert.equal(title.textContent, '野路·打工电驴');

  const buttons = sheet.queryAll(n => n.tagName === 'BUTTON');
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].dataset.mobilityAction, 'park');
  assert.equal(buttons[0].textContent, '停车');
  assert.doesNotMatch(buttons[0].textContent, /还车/);

  buttons[0].onclick();
  assert.equal(parked, 1);

  assert.equal(sheet.queryAll(n => n.dataset.sharedRideMeter === 'true').length, 0);
  const allText = sheet.queryAll(() => true).map(n => n._textContent).join(' ');
  assert.match(allText, /自有车辆/);
  assert.doesNotMatch(allText, /预计费用|已用时长|起步|续费|里程费/);

  assert.equal(
    updateSharedRideMeter(sheet, {
      sharedRide: { rideId: 'foreign-ride', kind: 'shared-ebike', startedAt: STARTED_AT },
      nowMs: STARTED_AT + 1_000_000,
    }),
    false
  );
});

test('updateSharedRideMeter updates in place without losing focus and ignores mismatched rideId', () => {
  const doc = createMockDocument();
  const rideA = { rideId: 'ride-A', kind: 'shared-ebike', startedAt: STARTED_AT };

  const sheet = buildSharedRideSheet(doc, {
    candidate: null,
    mobility: { mode: 'ride', vehicleKind: 'scooter' },
    sharedRide: rideA,
    nowMs: STARTED_AT + 65_000,
    t: s => s,
  });

  const parkBtn = sheet.queryAll(n => n.dataset.mobilityAction === 'park')[0];
  const durationEl = sheet.queryAll(n => n.dataset.rideDuration === 'true')[0];
  const feeEl = sheet.queryAll(n => n.dataset.rideFee === 'true')[0];
  const initialChildren = [...sheet.children];

  parkBtn.focus();
  assert.equal(doc.activeElement, parkBtn);
  assert.equal(durationEl.textContent, '已用时长 01:05');
  assert.equal(feeEl.textContent, '预计费用 3 长沙币');

  // Matching rideId updates locally and preserves focus & DOM identity
  const updated = updateSharedRideMeter(sheet, {
    sharedRide: rideA,
    nowMs: STARTED_AT + 900_001,
  });
  assert.equal(updated, true);
  assert.equal(doc.activeElement, parkBtn);
  assert.deepEqual(sheet.children, initialChildren);
  assert.equal(durationEl.textContent, '已用时长 15:00');
  assert.equal(feeEl.textContent, '预计费用 6 长沙币');

  // Mismatched rideId does not mutate DOM
  const ignored = updateSharedRideMeter(sheet, {
    sharedRide: { rideId: 'ride-B', kind: 'shared-car', startedAt: STARTED_AT },
    nowMs: STARTED_AT + 7_200_000,
  });
  assert.equal(ignored, false);
  assert.equal(doc.activeElement, parkBtn);
  assert.equal(durationEl.textContent, '已用时长 15:00');
  assert.equal(feeEl.textContent, '预计费用 6 长沙币');
});

test('pre-scan shows complete 1:1 pricing rules in both Chinese and English instead of vague placeholder', t => {
  const prevLocale = getLocale();
  t.after(() => setLocale(prevLocale));

  const candidates = [
    { kind: 'shared-bike', candidate: { vehicleKind: 'bike', label: '丑团单车', shared: true } },
    { kind: 'shared-ebike', candidate: { vehicleKind: 'scooter', label: '拜拜电单车', shared: true } },
    { kind: 'shared-car', candidate: { vehicleKind: 'shared-car', label: '来活分时汽车', shared: true } },
  ];

  // Chinese
  setLocale('zh-CN');
  for (const { kind, candidate } of candidates) {
    const doc = createMockDocument();
    const sheet = buildSharedRideSheet(doc, { candidate, t: s => s });
    const billing = sheet.queryAll(n => n.className.includes('v7-mobility-billing'))[0].textContent;
    const rate = SHARED_MOBILITY_RATES[kind];
    const intervalMin = Math.round(rate.intervalMs / 60_000);
    const startFare = quoteSharedRideFee(kind, 1);

    assert.doesNotMatch(billing, /按平台计费规则结算/);
    assert.match(billing, new RegExp(String(startFare)));
    assert.match(billing, new RegExp(String(intervalMin)));
    assert.match(billing, new RegExp(String(rate.intervalFee)));
    if (rate.perKm > 0) {
      assert.match(billing, new RegExp(`里程费.*${rate.perKm}.*/km`));
    }
  }

  // English
  setLocale('en');
  for (const { kind, candidate } of candidates) {
    const doc = createMockDocument();
    const sheet = buildSharedRideSheet(doc, { candidate });
    const billing = sheet.queryAll(n => n.className.includes('v7-mobility-billing'))[0].textContent;
    const rate = SHARED_MOBILITY_RATES[kind];
    const intervalMin = Math.round(rate.intervalMs / 60_000);
    const startFare = quoteSharedRideFee(kind, 1);

    assert.doesNotMatch(billing, /Standard shared rate/);
    assert.match(billing, new RegExp(String(startFare)));
    assert.match(billing, new RegExp(`${intervalMin}\\s*min`));
    assert.match(billing, new RegExp(String(rate.intervalFee)));
    if (rate.perKm > 0) {
      assert.match(billing, new RegExp(`Mileage.*${rate.perKm}.*/km`));
    }
  }
});

test('walking with no candidate renders normal empty state with ride selector intact', () => {
  const doc = createMockDocument();
  const sheet = buildSharedRideSheet(doc, {
    candidate: null,
    nearShop: false,
    mobility: { mode: 'walk', vehicleKind: 'bike' },
    sharedRide: null,
    t: s => s,
  });

  const pill = sheet.queryAll(n => n.className.includes('v7-mobility-pill'))[0];
  assert.equal(pill.dataset.status, 'empty');
  assert.equal(pill.textContent, '无车');

  const buttons = sheet.queryAll(n => n.tagName === 'BUTTON');
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].dataset.mobilityAction, 'ride');
  assert.equal(buttons[0].disabled, true);
});
