import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildTransitRideCard,
  buildHomeLivingCard,
  buildPrecinctActivityCard,
} from '../src/expansion-panels-ui.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

function createMockDocument() {
  let innerHtmlWriteCount = 0;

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
      setAttribute(name, value) {
        this.attributes.set(name, String(value));
      },
      getAttribute(name) {
        return this.attributes.get(name) ?? null;
      },
      append(...items) {
        for (const item of items) {
          if (item) this.children.push(item);
        }
      },
      appendChild(item) {
        if (item) this.children.push(item);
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
      allText() {
        const parts = [];
        const walk = cur => {
          if (cur._textContent) parts.push(cur._textContent);
          for (const child of cur.children ?? []) walk(child);
        };
        walk(this);
        return parts.join(' ');
      },
    };
    return node;
  }

  return {
    get innerHtmlWrites() {
      return innerHtmlWriteCount;
    },
    createElement(tag) {
      return makeNode(tag);
    },
    createElementNS(_ns, tag) {
      return makeNode(tag);
    },
  };
}

test('buildTransitRideCard: idle state renders 1:1 Changsha fares and triggers boarding callbacks', () => {
  const doc = createMockDocument();
  let busCalls = 0;
  let metroCalls = 0;
  let maglevCalls = 0;

  const card = buildTransitRideCard(doc, {
    snapshot: { mode: 'none', active: false, status: 'idle' },
    onBoardBus: () => { busCalls += 1; },
    onBoardMetro: () => { metroCalls += 1; },
    onStartMaglev: () => { maglevCalls += 1; },
    t: s => s,
    formatCoins: n => `${n} 长沙币`,
  });

  assert.equal(doc.innerHtmlWrites, 0);
  const text = card.allText();
  assert.match(text, /2 长沙币/);
  assert.match(text, /按站/);
  assert.match(text, /10 元/);
  assert.match(text, /20 元/);

  const buttons = card.queryAll(n => n.tagName === 'BUTTON');
  buttons.find(b => b.dataset.action === 'board-bus').onclick();
  buttons.find(b => b.dataset.action === 'board-metro').onclick();
  buttons.find(b => b.dataset.action === 'start-maglev').onclick();

  assert.equal(busCalls, 1);
  assert.equal(metroCalls, 1);
  assert.equal(maglevCalls, 1);
});

test('buildTransitRideCard: active metro ride displays bilingual PIS, route strip, fare and skip/alight actions', () => {
  const doc = createMockDocument();
  const skipped = [];
  const alighted = [];

  const snapshot = {
    mode: 'metro',
    active: true,
    status: 'running',
    lineId: '2',
    lineName: '2号线',
    direction: '光达',
    currentStopName: '橘子洲',
    nextStopName: '五一广场',
    fare: { amountYuan: 2 },
    pis: {
      zh: '下一站：五一广场，可换乘 1 号线。',
      en: 'Next stop: Wuyi Square. Transfer to Line 1.',
      isArriving: false,
      routeStrip: [
        { stationId: 's1', name: '溁湾镇', state: 'passed' },
        { stationId: 's2', name: '橘子洲', state: 'current' },
        { stationId: 's3', name: '五一广场', state: 'next' },
      ],
    },
  };

  const card = buildTransitRideCard(doc, {
    snapshot,
    onSkipStop: s => skipped.push(s.lineId),
    onAlight: s => alighted.push(s.currentStopName),
    t: s => s,
    formatCoins: n => `${n} 元`,
  });

  const text = card.allText();
  assert.match(text, /2号线/);
  assert.match(text, /橘子洲/);
  assert.match(text, /五一广场/);
  assert.match(text, /Next stop: Wuyi Square/);
  assert.match(text, /2 元/);

  const chips = card.queryAll(n => n.className.includes('v7-exp-stop-chip'));
  assert.equal(chips.length, 3);
  assert.equal(chips[1].dataset.state, 'current');

  const skipBtn = card.queryAll(n => n.dataset?.action === 'skip-stop')[0];
  const alightBtn = card.queryAll(n => n.dataset?.action === 'alight')[0];
  skipBtn.onclick();
  alightBtn.onclick();

  assert.deepEqual(skipped, ['2']);
  assert.deepEqual(alighted, ['橘子洲']);
});

test('buildHomeLivingCard: renders furniture controls, dialect slip, 5-note chime, and snack wheel', () => {
  const doc = createMockDocument();
  const events = [];

  const card = buildHomeLivingCard(doc, {
    homeState: { mounted: true, homeId: 'wuyi-loft' },
    placements: [
      { instanceId: 'p1', furnitureId: 'floor-lamp', state: 'off' },
      { instanceId: 'p2', furnitureId: 'oscillating-fan', state: 'on' },
    ],
    inventory: [
      { furnitureId: 'fabric-sofa', quantity: 1 },
    ],
    toysState: {
      dialect: {
        id: 'baman',
        phrase: '霸蛮',
        pinyin: 'bà mán',
        meaning: '不管多难也要硬扛着做下去的那股倔劲',
        scene: '五一广场早高峰挤地铁时心里默念',
      },
      chime: { lastNoteIndex: 2, lastNote: '角' },
      spinner: { selectedSlice: '坡子街臭豆腐' },
    },
    onToggleInteract: id => events.push(['toggle', id]),
    onMove: id => events.push(['move', id]),
    onRemove: id => events.push(['remove', id]),
    onPlace: fId => events.push(['place', fId]),
    onDrawDialect: () => events.push(['dialect']),
    onPluckChime: (idx, note) => events.push(['chime', idx, note]),
    onSpinSnack: () => events.push(['snack']),
    t: s => s,
    formatCoins: n => `${n} 长沙币`,
  });

  assert.equal(doc.innerHtmlWrites, 0);
  const text = card.allText();
  assert.match(text, /落地灯/);
  assert.match(text, /259 长沙币/);
  assert.match(text, /开灯/);
  assert.match(text, /关闭风扇\/设备/);
  assert.match(text, /布艺三人沙发/);
  assert.match(text, /2699 长沙币/);
  assert.match(text, /霸蛮/);
  assert.match(text, /命中夜宵：坡子街臭豆腐/);

  card.queryAll(n => n.dataset?.action === 'toggle-interact')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'move-furniture')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'remove-furniture')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'place-furniture')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'draw-dialect')[0].onclick();

  const chimeBtns = card.queryAll(n => n.dataset?.action === 'pluck-chime');
  assert.equal(chimeBtns.length, 5);
  assert.deepEqual(chimeBtns.map(b => b.textContent), ['宫', '商', '角', '徵', '羽']);
  assert.equal(chimeBtns[2].dataset.active, 'true');
  chimeBtns[4].onclick();

  card.queryAll(n => n.dataset?.action === 'spin-snack')[0].onclick();

  assert.deepEqual(events, [
    ['toggle', 'p1'],
    ['move', 'p1'],
    ['remove', 'p1'],
    ['place', 'fabric-sofa'],
    ['dialect'],
    ['chime', 4, '羽'],
    ['snack'],
  ]);
});

test('buildPrecinctActivityCard: renders campus sports & 1:1 canteen menu and triggers callbacks', () => {
  const doc = createMockDocument();
  let shots = 0;
  let runs = 0;

  const card = buildPrecinctActivityCard(doc, {
    nearbyPrecinct: {
      id: 'hnu-yuelu',
      name: '湖南大学 · 岳麓山片区',
      kind: 'campus',
      distanceMeters: 42.4,
    },
    onShootBasketball: () => { shots += 1; },
    onRunTrack400m: () => { runs += 1; },
    t: s => s,
    formatCoins: n => `${n} 元`,
  });

  const text = card.allText();
  assert.match(text, /湖南大学/);
  assert.match(text, /42 m/);
  assert.match(text, /紫菜蛋花汤/);
  assert.match(text, /清炒长沙红菜薹/);
  assert.match(text, /2 元/);

  card.queryAll(n => n.dataset?.action === 'shoot-basketball')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'run-track-400m')[0].onclick();
  assert.equal(shots, 1);
  assert.equal(runs, 1);
});

test('buildPrecinctActivityCard: renders hospital free experiences & 1:1 supplies', () => {
  const doc = createMockDocument();
  const triggered = [];
  const quoted = [];

  const card = buildPrecinctActivityCard(doc, {
    nearbyPrecinct: {
      id: 'xiangya-3',
      name: '湘雅三医院便民区',
      kind: 'hospital',
      distanceMeters: 18,
    },
    onTriggerHospitalExperience: expId => triggered.push(expId),
    onQuoteHospitalSupply: itemId => quoted.push(itemId),
    t: s => s,
    formatCoins: n => `${n} 元`,
  });

  const text = card.allText();
  assert.match(text, /免费自助量血压/);
  assert.match(text, /免费便民轮椅体验/);
  assert.match(text, /冰凉退热贴/);
  assert.match(text, /12 元/);

  card.queryAll(n => n.dataset?.action === 'trigger-hospital-experience')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'quote-hospital-supply')[0].onclick();
  assert.equal(triggered.length, 1);
  assert.equal(quoted.length, 1);
});

test('WP-E8 redlines: zero innerHTML, zero PointLight, zero rAF, zero tourist/tutorial copy, valid v7 CSS', () => {
  const jsSrc = readFileSync(resolve(ROOT, 'src/expansion-panels-ui.mjs'), 'utf8');
  const cssSrc = readFileSync(resolve(ROOT, 'styles-v7/expansion-panels.css'), 'utf8');

  assert.doesNotMatch(jsSrc, /innerHTML/);
  assert.doesNotMatch(jsSrc, /PointLight/);
  assert.doesNotMatch(jsSrc, /requestAnimationFrame/);
  assert.doesNotMatch(jsSrc, /打卡|拍照奖励|新手引导|强制解锁|明信片|印章/);

  assert.match(cssSrc, /--v7-surface-1/);
  assert.match(cssSrc, /--v7-gold/);
  assert.match(cssSrc, /@supports\s*\(\s*backdrop-filter\s*:/);
  assert.match(cssSrc, /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);
  assert.match(cssSrc, /@media\s*\(\s*prefers-reduced-transparency\s*:\s*reduce\s*\)/);
  assert.match(cssSrc, /@media\s*\(\s*forced-colors\s*:\s*active\s*\)/);
  assert.match(cssSrc, /min-height:\s*44px/);
  assert.match(cssSrc, /overflow-x:\s*hidden/);
});
