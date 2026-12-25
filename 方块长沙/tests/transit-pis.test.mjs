import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { loadMetroNetwork } from '../src/metro-network.mjs';
import {
  PIS_STYLES,
  ANNOUNCEMENT_PHASES,
  localize,
  buildAnnouncement,
  computeNextArrivals,
  layoutPisBoard,
  rasterizeToDots,
  createPisTexture,
  describeForScreenReader,
} from '../src/transit-pis.mjs';

const MINI_METRO_JSON = {
  schemaVersion: 'changsha-transit/v1',
  lines: [
    {
      id: 'line-1',
      ref: '1',
      name: '长沙地铁1号线',
      nameEn: 'Line 1',
      colour: '#E60012',
      stopIds: ['l1:s1', 'l1:s2', 'l1:s3'],
      directions: [
        {
          id: 'line-1:fwd',
          name: '1号线 南门口 → 开福寺',
          from: '南门口',
          to: '开福寺',
          stopIds: ['l1:s1', 'l1:s2', 'l1:s3'],
          segmentMeters: [1100, 1400],
        },
        {
          id: 'line-1:rev',
          name: '1号线 开福寺 → 南门口',
          from: '开福寺',
          to: '南门口',
          stopIds: ['l1:s3', 'l1:s2', 'l1:s1'],
          segmentMeters: [1400, 1100],
        },
      ],
    },
    {
      id: 'line-2',
      ref: '2',
      name: '长沙地铁2号线',
      nameEn: 'Line 2',
      colour: '#00AFEC',
      stopIds: ['l2:s1', 'l2:s2'],
      directions: [
        {
          id: 'line-2:fwd',
          name: '2号线 橘子洲 → 五一广场',
          from: '橘子洲',
          to: '五一广场',
          stopIds: ['l2:s1', 'l2:s2'],
          segmentMeters: [1200],
        },
      ],
    },
  ],
  stops: [
    { id: 'l1:s1', lineId: 'line-1', name: '南门口', nameEn: 'Nanmenkou', x: 0, z: 1000, inPlayableChunk: true },
    { id: 'l1:s2', lineId: 'line-1', name: '五一广场', nameEn: 'Wuyi Square', x: 0, z: 0, inPlayableChunk: true },
    { id: 'l1:s3', lineId: 'line-1', name: '开福寺', nameEn: 'Kaifu Temple', x: 0, z: -1200, inPlayableChunk: true },
    { id: 'l2:s1', lineId: 'line-2', name: '橘子洲', nameEn: 'Juzizhou', x: -1200, z: 0, inPlayableChunk: true },
    { id: 'l2:s2', lineId: 'line-2', name: '五一广场', nameEn: 'Wuyi Square', x: 12, z: 8, inPlayableChunk: true },
  ],
};

const MINI_BUS_LINES = [
  { id: 'bus:1', ref: '大科城1', name: '大科城1号线', nameEn: 'Dakecheng 1', colour: '#1E6FD9', to: '高叶塘', toEn: 'Gaoyetang', stopsAway: 1, provenance: 'authored-local' },
  { id: 'bus:2', ref: '大科城2', name: '大科城2号线', nameEn: 'Dakecheng 2', colour: '#1E6FD9', to: '猴子石大桥西', toEn: 'Houzishi Bridge W', stopsAway: 3, provenance: 'authored-local' },
  { id: 'bus:3', ref: '旅1', name: '立珊专线', nameEn: 'Lishan Express', colour: '#2F855A', to: '长沙火车站', toEn: 'Changsha Railway Stn', stopsAway: 5, provenance: 'authored-local' },
  { id: 'bus:4', ref: '12路', name: '12路', nameEn: 'Bus 12', colour: '#0D9488', to: '高桥大市场', toEn: 'Gaoqiao Market', stopsAway: 2, provenance: 'estimated' },
];

function createMockCanvasFactory() {
  const created = [];
  const createCanvas = (width, height) => {
    const ops = [];
    const ctx = {
      fillStyle: '#000000',
      strokeStyle: '#000000',
      font: '16px sans-serif',
      textBaseline: 'middle',
      textAlign: 'left',
      globalAlpha: 1,
      save() { ops.push({ op: 'save' }); },
      restore() { ops.push({ op: 'restore' }); },
      clearRect(x, y, w, h) { ops.push({ op: 'clearRect', x, y, w, h }); },
      fillRect(x, y, w, h) { ops.push({ op: 'fillRect', x, y, w, h, fillStyle: this.fillStyle, alpha: this.globalAlpha }); },
      beginPath() { ops.push({ op: 'beginPath' }); },
      arc(x, y, r, s, e) { ops.push({ op: 'arc', x, y, r, s, e, fillStyle: this.fillStyle, alpha: this.globalAlpha }); },
      fill() { ops.push({ op: 'fill', fillStyle: this.fillStyle, alpha: this.globalAlpha }); },
      fillText(text, x, y) { ops.push({ op: 'fillText', text: String(text), x, y, fillStyle: this.fillStyle, alpha: this.globalAlpha }); },
      measureText(text) { return { width: String(text).length * 10 }; },
    };
    const canvas = {
      width,
      height,
      ops,
      getContext(kind) { return kind === '2d' ? ctx : null; },
    };
    created.push(canvas);
    return canvas;
  };
  return { createCanvas, created };
}

test('localize returns bilingual strings with interpolation and guards invalid input', () => {
  assert.equal(localize('approachingAlert', 'zh'), '列车即将进站，请注意安全');
  assert.equal(localize('approachingAlert', 'en-US'), 'Train approaching. Please stand back.');
  assert.equal(localize('transferHint', 'zh', { lines: '2号线' }), '可换乘2号线。');
  assert.equal(localize('transferHint', 'en', { lines: 'Line 2' }), 'Transfer to Line 2.');
  assert.equal(localize(null, 'zh'), '');
  assert.equal(localize('unknownKey', null), 'unknownKey');
  assert.deepEqual(PIS_STYLES, ['lcd-platform', 'led-strip', 'bus-eboard']);
  assert.deepEqual(ANNOUNCEMENT_PHASES, ['departing', 'approaching', 'arrived']);
});

test('buildAnnouncement matches metro-ride-session phrasing, resolves transfers, terminus, doorSide=null, and dialect toggle', () => {
  const network = loadMetroNetwork(MINI_METRO_JSON);

  // Departing from Nanmenkou -> next is Wuyi Square (transfer to Line 2)
  const dep = buildAnnouncement({
    network,
    lineId: 'line-1',
    direction: 'line-1:fwd',
    currentStopId: 'l1:s1',
    phase: 'departing',
    locale: 'zh',
  });
  assert.equal(dep.doorSide, null);
  assert.equal(dep.isTerminus, false);
  assert.equal(dep.lineColour, '#E60012');
  assert.match(dep.zh, /^本次列车开往开福寺，下一站五一广场。可换乘2号线。$/);
  assert.match(dep.en, /^This train is bound for Kaifu Temple\. Next station: Wuyi Square\. Transfer to Line 2\.$/);
  assert.equal(dep.transfers.length, 1);
  assert.equal(dep.transfers[0].lineId, 'line-2');
  assert.equal(dep.transfers[0].colour, '#00AFEC');
  assert.equal('dialect' in dep, false);
  assert.ok(dep.ssmlLike.includes('<s lang="zh-CN">') && dep.ssmlLike.includes('<s lang="en-US">'));

  // Arrived at Wuyi Square with English locale priority & Changsha dialect enabled
  const arr = buildAnnouncement({
    network: MINI_METRO_JSON, // raw JSON auto-loaded via loadMetroNetwork
    lineId: 'line-1',
    direction: 'fwd',
    currentStopId: 'l1:s2',
    phase: 'arrived',
    locale: 'en',
    changshaDialect: true,
  });
  assert.equal(arr.doorSide, null);
  assert.match(arr.zh, /列车已到达五一广场站，请从车门下车。可换乘2号线。/);
  assert.match(arr.en, /We have arrived at Wuyi Square\. Please mind the gap\. Transfer to Line 2\./);
  assert.equal(arr.dialect?.provenance, 'authored-local');
  assert.ok(arr.dialect?.text.includes('五一广场'));
  assert.ok(arr.ssmlLike.indexOf('lang="en-US"') < arr.ssmlLike.indexOf('lang="zh-CN"'));
  assert.ok(arr.ssmlLike.includes('data-provenance="authored-local"'));

  // Terminus approaching & arrived include belongings reminder
  const termApp = buildAnnouncement({
    network,
    lineId: 'line-1',
    direction: 'line-1:fwd',
    currentStopId: 'l1:s2',
    phase: 'approaching',
    locale: 'zh',
  });
  assert.match(termApp.zh, /终点站开福寺.*请带好随身物品/);
  assert.match(termApp.en, /terminus, Kaifu Temple.*belongings/i);

  const termArr = buildAnnouncement({
    network,
    lineId: 'line-1',
    direction: 'line-1:fwd',
    currentStopId: 'l1:s3',
    phase: 'arrived',
    locale: 'zh',
  });
  assert.equal(termArr.isTerminus, true);
  assert.equal(termArr.doorSide, null);
  assert.match(termArr.zh, /终点站开福寺.*请带好随身物品/);

  // Defensive null / invalid input
  const safe = buildAnnouncement(null);
  assert.equal(safe.doorSide, null);
  assert.deepEqual(safe.transfers, []);
});

test('computeNextArrivals wraps cleanly across zero and enforces approx/约 provenance', () => {
  // Negative nowS wrapping across 0
  const neg = computeNextArrivals({ headwayS: 300, offsetS: 0, nowS: -10, count: 3, provenance: 'estimated' });
  assert.equal(neg.length, 3);
  assert.equal(neg[0].etaS, 10);
  assert.equal(neg[0].arrivingSoon, true);
  assert.equal(neg[0].approx, true);
  assert.ok(neg[0].labelZh.startsWith('约'));
  assert.ok(neg[0].labelEn.startsWith('~'));
  assert.equal(neg[1].etaS, 310);
  assert.equal(neg[1].labelZh, '约6分钟');
  assert.equal(neg[2].etaS, 610);

  // Exact boundary wrap (nowS === headwayS)
  const exact = computeNextArrivals({ headwayS: 180, offsetS: 0, nowS: 360, count: 2, provenance: 'authored-local' });
  assert.equal(exact[0].etaS, 0);
  assert.equal(exact[0].approx, true);
  assert.equal(exact[1].etaS, 180);

  // Measured provenance sets approx: false without 约 prefix
  const live = computeNextArrivals({ headwayS: 240, offsetS: 60, nowS: 120, count: 1, provenance: 'measured' });
  assert.equal(live[0].etaS, 180);
  assert.equal(live[0].approx, false);
  assert.equal(live[0].labelZh, '3分钟');
  assert.equal(live[0].labelEn, '3 min');

  // Defensive invalid inputs
  assert.deepEqual(computeNextArrivals({ headwayS: 0, nowS: 10 }), []);
  assert.deepEqual(computeNextArrivals({ headwayS: Number.NaN, nowS: 10 }), []);
  assert.deepEqual(computeNextArrivals({ headwayS: -60, nowS: 10 }), []);
  assert.deepEqual(computeNextArrivals(null), []);
  const nanNow = computeNextArrivals({ headwayS: 120, offsetS: Number.NaN, nowS: Number.NaN, count: 1 });
  assert.equal(nanNow.length, 1);
  assert.equal(nanNow[0].etaS, 0);
});

test('layoutPisBoard supports lcd-platform, led-strip, bus-eboard pagination, data colour, and reducedMotion', () => {
  const arrivals = computeNextArrivals({ headwayS: 240, offsetS: 0, nowS: 220, count: 2, provenance: 'estimated' });

  // LCD platform: data colour preserved, zh/en alternates with nowS, approaching alert blinks
  const lcdZh = layoutPisBoard({
    style: 'lcd-platform',
    lines: [{ id: 'line-2', ref: '2', name: '2号线', nameEn: 'Line 2', colour: '#00AFEC', terminus: '梅溪湖西', terminusEn: 'Meixi Lake West' }],
    arrivals,
    locale: 'zh',
    nowS: 0.2,
    approaching: true,
    reducedMotion: false,
    stationName: '五一广场',
    stationNameEn: 'Wuyi Square',
  });
  assert.equal(lcdZh.activeLang, 'zh');
  assert.equal(lcdZh.rows[0].colour, '#00AFEC');
  assert.equal(lcdZh.rows[0].colourSource, 'data');
  assert.equal(lcdZh.alertRow.textZh, '列车即将进站，请注意安全');
  assert.equal(lcdZh.alertRow.blink, true);
  assert.equal(lcdZh.alertRow.visible, true);

  // At nowS = 4.6: activeLang flips to 'en' and blink toggles off (floor(4.6*2)=9 odd)
  const lcdEn = layoutPisBoard({
    style: 'lcd-platform',
    lines: [{ id: 'line-2', ref: '2', name: '2号线', nameEn: 'Line 2', colour: '#00AFEC', terminus: '梅溪湖西', terminusEn: 'Meixi Lake West' }],
    arrivals,
    locale: 'zh',
    nowS: 4.6,
    approaching: true,
    reducedMotion: false,
  });
  assert.equal(lcdEn.activeLang, 'en');
  assert.equal(lcdEn.alertRow.visible, false);

  // reducedMotion: alert stays steady visible & never blinks
  for (const t of [0.1, 0.6, 1.1, 4.6]) {
    const rm = layoutPisBoard({
      style: 'lcd-platform',
      lines: [{ id: 'line-1', ref: '1', colour: '#E60012' }],
      arrivals,
      nowS: t,
      approaching: true,
      reducedMotion: true,
    });
    assert.equal(rm.alertRow.blink, false);
    assert.equal(rm.alertRow.visible, true);
    assert.equal(rm.activeLang, 'zh');
  }

  // Bus e-board: multi-line rotation and "即将到站 / 约 N 站"
  const busP0 = layoutPisBoard({
    style: 'bus-eboard',
    lines: MINI_BUS_LINES,
    nowS: 0,
    pageSize: 2,
    cyclePeriodS: 4,
  });
  assert.equal(busP0.pagination.totalPages, 2);
  assert.equal(busP0.pagination.pageIndex, 0);
  assert.equal(busP0.rows.length, 2);
  assert.equal(busP0.rows[0].statusZh, '即将到站');
  assert.equal(busP0.rows[1].statusZh, '约3站');
  assert.equal(busP0.rows[0].colour, '#1E6FD9');

  const busP1 = layoutPisBoard({
    style: 'bus-eboard',
    lines: MINI_BUS_LINES,
    nowS: 4.5,
    pageSize: 2,
    cyclePeriodS: 4,
  });
  assert.equal(busP1.pagination.pageIndex, 1);
  assert.equal(busP1.rows[0].lineId, 'bus:3');
  assert.equal(busP1.rows[0].statusZh, '约5站');

  // LED strip & null defense
  const led = layoutPisBoard({ style: 'led-strip', lines: [{ id: 'line-1', ref: '1', colour: '#E60012', terminus: '金盆丘' }], arrivals });
  assert.equal(led.rows[0].kind, 'led-marquee');
  const fallback = layoutPisBoard(null);
  assert.equal(fallback.style, 'lcd-platform');
});

test('rasterizeToDots produces deterministic dot matrices for 2D arrays and RGBA buffers', () => {
  const grid = [
    [1, 1, 0, 0],
    [1, 1, 0, 0],
    [0, 0, 1, 1],
    [0, 0, 1, 1],
  ];
  const r1 = rasterizeToDots(grid, { pitch: 2, threshold: 0.5 });
  const r2 = rasterizeToDots(grid, { pitch: 2, threshold: 0.5 });
  assert.deepEqual(r1, r2);
  assert.equal(r1.cols, 2);
  assert.equal(r1.rows, 2);
  assert.equal(r1.activeCount, 2);
  assert.deepEqual(r1.matrix, [[true, false], [false, true]]);

  const rgba = {
    width: 2,
    height: 1,
    data: new Uint8ClampedArray([255, 255, 255, 255, 10, 10, 10, 255]),
  };
  const rRgba = rasterizeToDots(rgba, { pitch: 1, threshold: 0.5 });
  assert.equal(rRgba.activeCount, 1);
  assert.equal(rRgba.dots[0].on, true);
  assert.equal(rRgba.dots[1].on, false);

  // Defensive null / NaN
  const empty = rasterizeToDots(null, { pitch: Number.NaN, threshold: Number.NaN });
  assert.equal(empty.cols, 0);
  assert.deepEqual(empty.dots, []);
});

test('createPisTexture advances marquee by speed*dt, draws dual-layer LED glow & LCD colour blocks, and disposes idempotently', () => {
  const { createCanvas, created } = createMockCanvasFactory();
  const ledTex = createPisTexture({
    createCanvas,
    style: 'led-strip',
    width: 256,
    height: 64,
    scrollSpeedPxPerSec: 60,
  });
  assert.ok(ledTex.texture instanceof THREE.CanvasTexture);
  assert.equal(ledTex.getScrollOffset(), 0);

  const ledBoard = layoutPisBoard({
    style: 'led-strip',
    lines: [{ id: 'line-1', ref: '1', colour: '#E60012', terminus: '金盆丘' }],
    nowS: 0,
  });
  ledTex.render(ledBoard, 0.5);
  assert.equal(ledTex.getScrollOffset(), 30);
  ledTex.render(ledBoard, Number.NaN);
  assert.equal(ledTex.getScrollOffset(), 30);
  ledTex.render(ledBoard, -2);
  assert.equal(ledTex.getScrollOffset(), 30);

  // Verify dual-layer dot glow: both halo (alpha < 1) and core (alpha === 1) fills occurred
  const ledOps = created[0].ops;
  assert.ok(ledOps.some((o) => o.op === 'fill' && o.alpha < 0.5 && o.fillStyle === '#E60012'));
  assert.ok(ledOps.some((o) => o.op === 'fill' && o.alpha === 1 && o.fillStyle === '#E60012'));

  // LCD platform texture uses line colour block + high-contrast white text
  const lcdTex = createPisTexture({
    createCanvas,
    style: 'lcd-platform',
    width: 512,
    height: 160,
  });
  const lcdBoard = layoutPisBoard({
    style: 'lcd-platform',
    lines: [{ id: 'line-2', ref: '2', name: '2号线', colour: '#00AFEC', terminus: '梅溪湖西' }],
    arrivals: computeNextArrivals({ headwayS: 300, nowS: 100, count: 1 }),
  });
  lcdTex.render(lcdBoard, 0.25);
  const lcdOps = created[1].ops;
  assert.ok(lcdOps.some((o) => o.op === 'fillRect' && o.fillStyle === '#00AFEC'));
  assert.ok(lcdOps.some((o) => o.op === 'fillText' && o.fillStyle === '#FFFFFF'));

  // Idempotent dispose releases texture and zeroes canvas dimensions
  ledTex.dispose();
  assert.equal(ledTex.isDisposed(), true);
  assert.equal(created[0].width, 0);
  assert.equal(created[0].height, 0);
  ledTex.dispose();
  ledTex.render(ledBoard, 1.0);
  assert.equal(ledTex.getScrollOffset(), 30);

  lcdTex.dispose();
});

test('describeForScreenReader produces accessible bilingual plain text and guards null', () => {
  const board = layoutPisBoard({
    style: 'lcd-platform',
    lines: [{ id: 'line-1', ref: '1', name: '1号线', nameEn: 'Line 1', colour: '#E60012', terminus: '开福寺', terminusEn: 'Kaifu Temple' }],
    arrivals: computeNextArrivals({ headwayS: 300, nowS: 290, count: 1, provenance: 'estimated' }),
    approaching: true,
    stationName: '五一广场',
    stationNameEn: 'Wuyi Square',
  });
  const srZh = describeForScreenReader(board, 'zh');
  assert.ok(srZh.includes('五一广场'));
  assert.ok(srZh.includes('列车即将进站，请注意安全'));
  assert.ok(srZh.includes('约'));

  const srEn = describeForScreenReader(board, 'en');
  assert.ok(srEn.includes('Wuyi Square'));
  assert.ok(srEn.includes('Train approaching. Please stand back.'));
  assert.ok(srEn.includes('~'));

  assert.equal(describeForScreenReader(null, 'zh'), '当前暂无导视信息。');
  assert.equal(describeForScreenReader(null, 'en'), 'No transit display information available.');
});

test('reducedMotion renders LED approaching alert and primary marquee text visibly inside [0, width]', () => {
  const { createCanvas, created } = createMockCanvasFactory();
  const width = 320;
  const ledTex = createPisTexture({
    createCanvas,
    style: 'led-strip',
    width,
    height: 64,
    scrollSpeedPxPerSec: 60,
  });

  const alertBoard = layoutPisBoard({
    style: 'led-strip',
    lines: [{ id: 'line-1', ref: '1', colour: '#E60012', terminus: '金盆丘' }],
    approaching: true,
    reducedMotion: true,
    nowS: 0,
  });
  ledTex.render(alertBoard, 0);
  ledTex.render(alertBoard, 1.5);
  assert.equal(ledTex.getScrollOffset(), 0);

  const alertTextOps = created[0].ops.filter((o) => o.op === 'fillText');
  assert.ok(alertTextOps.length >= 3);
  for (const op of alertTextOps) {
    assert.ok(op.x >= 0 && op.x < width, `Expected fillText x in [0, ${width}), got ${op.x}`);
    assert.notEqual(op.x, width);
    assert.equal(op.text, '列车即将进站，请注意安全');
  }
  assert.ok(alertTextOps.some((o) => o.alpha === 1 && o.x === 8));

  // Primary body text under reducedMotion also stays anchored inside visible bounds
  created[0].ops.length = 0;
  const bodyBoard = layoutPisBoard({
    style: 'led-strip',
    lines: [{ id: 'line-1', ref: '1', colour: '#E60012', terminus: '金盆丘' }],
    approaching: false,
    reducedMotion: true,
    nowS: 0,
  });
  ledTex.render(bodyBoard, 2.0);
  const bodyTextOps = created[0].ops.filter((o) => o.op === 'fillText');
  assert.ok(bodyTextOps.length >= 3);
  for (const op of bodyTextOps) {
    assert.ok(op.x >= 0 && op.x < width, `Expected body fillText x in [0, ${width}), got ${op.x}`);
  }
  assert.ok(bodyTextOps.some((o) => o.alpha === 1 && o.x === 8));

  ledTex.dispose();
});

test('bus-eboard strictly matches arrivals by lineId/lineRef/routeId without cross-line leakage', () => {
  const busLines = [
    { id: 'bus:a', ref: 'A路', routeId: 'route-a', name: 'A路', colour: '#1E6FD9', to: '五一广场' },
    { id: 'bus:b', ref: 'B路', routeId: 'route-b', name: 'B路', colour: '#2F855A', to: '长沙火车站' },
  ];

  // Only B line has arrival (7 stops); A line must NOT inherit B line's 7 stops
  const onlyB = layoutPisBoard({
    style: 'bus-eboard',
    lines: busLines,
    arrivals: [{ lineId: 'bus:b', stopsAway: 7, approx: false }],
    nowS: 0,
    pageSize: 3,
  });
  assert.equal(onlyB.rows[0].lineId, 'bus:a');
  assert.equal(onlyB.rows[0].stopsAway, null);
  assert.equal(onlyB.rows[0].statusZh, '暂无到站信息');
  assert.equal(onlyB.rows[0].statusEn, 'No arrival info');
  assert.equal(onlyB.rows[1].lineId, 'bus:b');
  assert.equal(onlyB.rows[1].stopsAway, 7);
  assert.equal(onlyB.rows[1].statusZh, '7站');

  // Matching by lineRef and routeId works precisely; unkeyed arrival does not leak
  const byRefAndRoute = layoutPisBoard({
    style: 'bus-eboard',
    lines: busLines,
    arrivals: [
      { stopsAway: 9 },
      { routeId: 'route-a', stopsAway: 4, approx: true },
      { lineRef: 'B路', stopsAway: 6, approx: false },
    ],
    nowS: 0,
    pageSize: 3,
  });
  assert.equal(byRefAndRoute.rows[0].stopsAway, 4);
  assert.equal(byRefAndRoute.rows[0].statusZh, '约4站');
  assert.equal(byRefAndRoute.rows[1].stopsAway, 6);
  assert.equal(byRefAndRoute.rows[1].statusZh, '6站');
});

test('default headless fallback canvas resets ops on each render clearRect and clears ops on dispose', () => {
  const tex = createPisTexture({
    style: 'led-strip',
    width: 320,
    height: 64,
    scrollSpeedPxPerSec: 48,
  });
  const canvas = tex.texture.image;
  assert.ok(Array.isArray(canvas._ops));

  const board = layoutPisBoard({
    style: 'led-strip',
    lines: [{ id: 'line-1', ref: '1', colour: '#E60012', terminus: '金盆丘' }],
    nowS: 0,
  });

  tex.render(board, 0.1);
  const singleFrameOps = canvas._ops.length;
  assert.ok(singleFrameOps > 0);
  assert.equal(canvas._ops[0].op, 'clearRect');

  for (let i = 0; i < 10; i++) {
    tex.render(board, 0.1);
  }
  assert.equal(canvas._ops.length, singleFrameOps);

  tex.dispose();
  assert.equal(canvas._ops.length, 0);
  assert.equal(canvas.width, 0);
  assert.equal(canvas.height, 0);
});

test('src/transit-pis.mjs complies with engine redlines, DOM isolation, and banned-vocabulary rules', () => {
  const src = readFileSync(new URL('../src/transit-pis.mjs', import.meta.url), 'utf8');
  const forbiddenTokens = [
    ['request', 'AnimationFrame'].join(''),
    ['Point', 'Light'].join(''),
    ['set', 'Interval'].join(''),
    ['set', 'Timeout'].join(''),
  ];
  for (const token of forbiddenTokens) {
    assert.equal(src.includes(token), false, `Forbidden token found in src/transit-pis.mjs: ${token}`);
  }
  assert.doesNotMatch(src, /\b(?:window|document)\b/);
  for (const legacyWord of ['漫游', '旅游', '游客', '出门逛长沙', '自由游玩体验']) {
    assert.equal(src.includes(legacyWord), false, `Banned legacy phrase found: ${legacyWord}`);
  }
});

test('WP-V084-TYPO-LEAK: dialect display strings never leak authored-local while internal provenance fields remain intact', () => {
  const enDialectDep = localize('dialectDeparting', 'en', { next: 'Wuyi Square' });
  assert.equal(enDialectDep, 'Changsha dialect announcement: next stop Wuyi Square.');
  assert.doesNotMatch(enDialectDep, /authored-local/i);

  const dialectKeys = ['dialectDeparting', 'dialectTransfer', 'dialectArrived', 'dialectTerminus'];
  for (const locale of ['zh', 'en']) {
    for (const key of dialectKeys) {
      const text = localize(key, locale, { next: 'Wuyi Square', station: 'Wuyi Square', lines: 'Line 2' });
      assert.doesNotMatch(text, /authored-local/i, `User-facing ${locale}.${key} leaked authored-local: ${text}`);
    }
  }

  for (const phase of ['departing', 'approaching', 'arrived']) {
    const ann = buildAnnouncement({
      network: MINI_METRO_JSON,
      lineId: 'line-1',
      direction: 'fwd',
      currentStopId: phase === 'arrived' ? 'l1:s2' : 'l1:s1',
      phase,
      locale: 'en',
      changshaDialect: true,
    });
    assert.doesNotMatch(ann.zh, /authored-local/i);
    assert.doesNotMatch(ann.en, /authored-local/i);
    assert.doesNotMatch(ann.dialect?.text ?? '', /authored-local/i);
    assert.equal(ann.dialect?.provenance, 'authored-local');
    assert.equal(ann.provenance?.dialect, 'authored-local');
    assert.ok(ann.ssmlLike.includes('data-provenance="authored-local"'));
  }
});
