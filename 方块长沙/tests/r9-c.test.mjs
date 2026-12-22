import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAP_TOUCH_HIT_SIZE,
  MAP_CATEGORY_META,
  classifyMapPlaceCategory,
  buildHitRect,
  createLabelCollisionGrid,
  isSameLocationCluster,
  pickCityMapMarker,
  roadStyleForScale,
  createMapController,
} from '../src/app-map.mjs';
import { drawMapNavigation } from '../src/map-navigation.mjs';
import { productionPlaces } from '../src/city-experience.mjs';
import { bindHomeMenu } from '../src/home-menu.mjs';
import { EN } from '../src/i18n-en.mjs';

const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const stylesCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const appSrc = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
const appMapSrc = readFileSync(new URL('../src/app-map.mjs', import.meta.url), 'utf8');

test('WP-C: tourist visited/unvisited/stamp remnants are completely removed from city map UI', () => {
  const legendMatch = indexHtml.match(/<div class="map-navigation-legend"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(legendMatch, 'expected #map-navigation-legend in index.html');
  assert.doesNotMatch(legendMatch[1], /已到访|未到访|passport-visited|passport-unvisited|✓/);
  assert.match(legendMatch[1], /餐饮/);
  assert.match(legendMatch[1], /工作/);
  assert.match(legendMatch[1], /交通/);
  assert.match(legendMatch[1], /商店/);
  assert.match(legendMatch[1], /休闲/);

  assert.doesNotMatch(appMapSrc, /ui\.visited|stamped|'✓'/);
  const visualsStart = appSrc.indexOf('function appendPoiVisuals(');
  const visualsEnd = appSrc.indexOf('\nconst mapCount=', visualsStart);
  assert.ok(visualsStart > 0 && visualsEnd > visualsStart);
  const visualsBody = appSrc.slice(visualsStart, visualsEnd);
  assert.doesNotMatch(visualsBody, /poi-stamp-badge|已盖章|待盖章|is-silhouette/);
});

test('WP-C: all production places (299 catalog + runtime scenes = 302+) classify cleanly into unified vector categories without dropouts', () => {
  const raw = JSON.parse(readFileSync(new URL('../data/pois.json', import.meta.url), 'utf8'));
  const prod = productionPlaces(raw.records);
  assert.ok(prod.length >= 299, `expected at least 299 catalog production places, got ${prod.length}`);
  assert.ok(raw.records.length >= 302, `expected at least 302 total POI records, got ${raw.records.length}`);
  const counts = {};
  for (const p of prod) {
    const cat = classifyMapPlaceCategory(p);
    assert.ok(Object.hasOwn(MAP_CATEGORY_META, cat), `unexpected category ${cat} for ${p.id}`);
    counts[cat] = (counts[cat] || 0) + 1;
  }
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), prod.length);
  assert.equal(classifyMapPlaceCategory({ name: '茶颜悦色', category: '饮品' }), 'food');
  assert.equal(classifyMapPlaceCategory({ name: '顺路配送驿站', category: '配送' }), 'work');
  assert.equal(classifyMapPlaceCategory({ name: '五一广场地铁站', category: '交通' }), 'transit');
  assert.equal(classifyMapPlaceCategory({ name: '黄兴路步行街', category: '步行街' }), 'shop');
  assert.equal(classifyMapPlaceCategory({ name: '橘子洲公园', category: '公园' }), 'leisure');
});

test('WP-C: touch hitboxes are >= 44 CSS px and decoupled from compact visual markers', () => {
  const hit = buildHitRect(100, 120);
  assert.ok(hit.width >= 44 && hit.height >= 44);
  assert.equal(hit.width, MAP_TOUCH_HIT_SIZE);
  assert.equal(hit.x, 100 - 22);
  assert.equal(hit.y, 120 - 22);

  const m1 = { id: 'a', rect: { x: 92, y: 92, width: 16, height: 16 }, hitRect: buildHitRect(100, 100) };
  const m2 = { id: 'b', rect: { x: 112, y: 92, width: 16, height: 16 }, hitRect: buildHitRect(120, 100), place: { id: 'sel' } };
  // Tap at (82, 100) is outside visual 16x16 box of m1, but inside 44x44 touch hitRect
  assert.equal(pickCityMapMarker([m1, m2], 82, 100), m1);
  // Tap between m1 and m2 prefers selected place
  assert.equal(pickCityMapMarker([m1, m2], 108, 100), m2);
});

test('WP-C: screen-grid label collision avoidance and same-location cluster detection work accurately', () => {
  const grid = createLabelCollisionGrid(400, 300, 16);
  const r1 = { x: 40, y: 40, width: 80, height: 16 };
  assert.equal(grid.canPlace(r1), true);
  grid.occupy(r1);
  assert.equal(grid.canPlace({ x: 50, y: 44, width: 60, height: 16 }), false);
  assert.equal(grid.canPlace({ x: 160, y: 40, width: 60, height: 16 }), true);
  assert.equal(grid.canPlace({ x: 380, y: 40, width: 60, height: 16 }), false);

  assert.equal(isSameLocationCluster([
    { id: '1', world: { x: 100, z: 200 } },
    { id: '2', world: { x: 104, z: 203 } },
  ]), true);
  assert.equal(isSameLocationCluster([
    { id: '1', world: { x: 100, z: 200 } },
    { id: '2', world: { x: 240, z: 200 } },
  ]), false);
});

test('WP-C: road widths scale dynamically with zoom and route draws white halo over navigation stroke', () => {
  const farPrimary = roadStyleForScale('primary', 0.005);
  const nearPrimary = roadStyleForScale('primary', 0.08);
  assert.ok(nearPrimary.width > farPrimary.width, 'primary road width should grow when zooming in');
  assert.ok(nearPrimary.casingWidth > nearPrimary.width, 'major road should include outer casing');

  const strokes = [];
  const ctx = {
    lineCap: '', lineJoin: '', strokeStyle: '', fillStyle: '', lineWidth: 0,
    save() {}, restore() {}, setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {},
    stroke() { strokes.push({ style: this.strokeStyle, width: this.lineWidth }); },
    fill() {},
  };
  drawMapNavigation(ctx, [[[10, 10], [80, 80]]], [[[0, 0], [10, 10]]]);
  const whiteIdx = strokes.findIndex(s => s.style === '#ffffff' && s.width >= 6);
  const routeIdx = strokes.findIndex(s => s.style === '#d94e2a');
  assert.ok(whiteIdx >= 0 && routeIdx > whiteIdx, 'route should draw white outer halo before colored route stroke');
});

test('WP-C: locatePlayer centers map on current player pose', () => {
  const ui = {
    $: () => ({ getBoundingClientRect: () => ({ width: 800, height: 500 }) }),
    mapView: { cx: 0, cz: 0, scale: 0.01 },
    visible: () => false,
    appSuspended: true,
    world: { getMapPose: () => ({ x: -1200, z: 340, yaw: 0.5 }) },
  };
  const controller = createMapController(ui);
  assert.equal(controller.locatePlayer(0.06), true);
  assert.equal(ui.mapView.cx, -1200);
  assert.equal(ui.mapView.cz, 340);
  assert.equal(ui.mapView.scale, 0.06);
});

test('WP-C: dual-platform entry copy is unified to 进入世界 for new saves and 继续游玩 for existing saves', () => {
  assert.match(indexHtml, /<button id="start-button" type="button">进入世界<\/button>/);
  assert.doesNotMatch(indexHtml, /<button id="start-button"[^>]*>单人游戏<\/button>/);

  const prevStorage = globalThis.localStorage;
  let stored = null;
  globalThis.localStorage = { getItem: () => stored };
  const startBtn = { textContent: '' };
  const doc = {
    getElementById: id => (id === 'start-button' ? startBtn : null),
    querySelector: () => null,
  };
  try {
    const menu = bindHomeMenu({ document: doc, buildInfo: { cityDescriptors: [{ id: 'changsha' }] }, showPanel() {} });
    assert.equal(startBtn.textContent, '进入世界');
    stored = JSON.stringify({ savedAt: '2026-12-22T00:00:00Z' });
    menu.locale();
    assert.equal(startBtn.textContent, '继续游玩');
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

test('WP-C: mobile direct map, collapsible sheet, keyboard nav, and cross-WP hooks (A/B/D/F) are wired', () => {
  // HTML controls
  assert.match(indexHtml, /<canvas id="city-map" tabindex="0"/);
  assert.match(indexHtml, /id="map-locate-me"/);
  assert.match(indexHtml, /id="map-route-banner"/);
  assert.match(indexHtml, /id="map-sheet-toggle"/);
  assert.match(indexHtml, /id="map-category-filters"/);
  assert.match(indexHtml, /id="map-cluster-picker"/);
  assert.match(indexHtml, /id="help-recover-button"/);

  // Phone one-tap direct map (non-split) + split-view preserved + phone close re-verifies delivery
  assert.match(appSrc, /if\(appId==='map'&&!inSplitView\)\{[\s\S]*?closePhone\(\);\s*void openMap\(null,toggle\);/);
  assert.match(appSrc, /canMove:\(\)=>!graphicsPaused&&!appSuspended&&explorationVisible\(\)/);
  assert.match(appSrc, /listen\(shell,'close',\(\)=>\{[\s\S]*?scooterSession\.sampleDelivery\?\.\(\);[\s\S]*?scooterSession\.advanceDelivery\?\.\(\);/);

  // WP-B world.recoverNearby wired into help panel & phone settings + production reachability verification
  assert.match(appSrc, /world\.recoverNearby\(\)/);
  assert.match(appSrc, /result\.reason==='already-safe'/);
  assert.match(appSrc, /verifyTargetReachable:true,interactionRadius,maxTargetSnapDistance/);
  assert.match(appSrc, /help-recover-button/);
  assert.match(appSrc, /inside-venue/);
  assert.match(appSrc, /riding-vehicle/);

  // WP-A & WP-F delivery primary interact + taxi balance/serviceAvailable + shared-ride onTrackNearest
  assert.match(appSrc, /function tryPrimaryDeliveryInteract\(\)/);
  assert.match(appSrc, /if\(tryPrimaryDeliveryInteract\(\)\)return;/);
  assert.match(appSrc, /buildTaxiSheet\(document,\{[\s\S]*?balance:sheetBalance,serviceAvailable/);
  assert.match(appSrc, /buildSharedRideSheet\(document,\{[\s\S]*?trackingNearest,[\s\S]*?onTrackNearest:/);

  // WP-D converged startup frame budget (desktop 10-12ms, mobile 7-10ms) + real startup progress
  assert.match(appSrc, /minBudgetMs:isMobileDevice\?7:10,maxBudgetMs:isMobileDevice\?10:12/);
  assert.match(appSrc, /startup\.subscribe\?\.\(syncStartupProgress\)/);
  assert.match(appSrc, /startup\.getProgress\?\.\(\)/);

  // WP-F delivery CSS priority & pricing tag
  assert.match(stylesCss, /#delivery-action\[data-delivery-priority="primary"\]/);
  assert.match(stylesCss, /#delivery-cancel\[data-delivery-priority="secondary"\]/);
  assert.match(stylesCss, /\.delivery-offer-pricing/);

  // i18n coverage for new Chinese labels
  for (const key of [
    '餐饮', '工作', '交通', '商店', '休闲', '收藏',
    '定位', '收起附近地点', '展开附近地点', '★ 已收藏', '☆ 收藏地点',
    '安全脱困（回到附近安全地面）', '当前位置已处于开阔安全处，无需脱困。',
    '已脱离卡点，移动至附近安全位置。', '已脱离卡点，移至附近安全地面。',
    '目的地偏离可步行道路过远，暂时无法直达。', '目的地末段存在障碍阻挡，暂时无法直达。',
  ]) {
    assert.ok(typeof EN[key] === 'string' && EN[key].length > 0, `missing EN translation for "${key}"`);
  }
});
