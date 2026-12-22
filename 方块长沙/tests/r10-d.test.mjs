import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  filterPlacesForVisit,
  hasMapPosition,
  productionPlaces,
  registeredPlacesForMap,
  streetLifePlacesForMap,
  summarizeMapPlaces,
} from '../src/city-experience.mjs';
import {
  drawMetroMarkers,
  formatMetroClusterLabel,
  layoutMetroMarkers,
} from '../src/metro-map-layer.mjs';
import { SURFACE_METRO_EXITS } from '../src/wuyi-metro-exits.mjs';
import { resolveOfficeLobbyDirectory } from '../src/changsha-building-interiors.mjs';
import { VENUES } from '../src/venue-registry.mjs';
import { EN } from '../src/i18n-en.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const poisJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/pois.json'), 'utf8'));
const streetLifeJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/street-life.json'), 'utf8'));
const appSrc = fs.readFileSync(path.join(rootDir, 'src/app.mjs'), 'utf8');
const appMapSrc = fs.readFileSync(path.join(rootDir, 'src/app-map.mjs'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const cssSrc = fs.readFileSync(path.join(rootDir, 'styles.css'), 'utf8');

test('WP-D: unified map places deduplicate cleanly and summarize base/scene/streetLife/referenceOnly consistently', () => {
  const baseRecords = productionPlaces(poisJson.records);
  const streetPlaces = streetLifePlacesForMap(streetLifeJson, { fishMarketSpotId: 'dufu-fishing' });
  assert.ok(streetPlaces.length >= 10, 'real street-life spots should populate map search catalog');

  const fakeSceneBindings = [
    {
      objectId: 'osm:way/999000111',
      name: '示例测试公共建筑',
      renderedRoots: 1,
      anchors: [{ role: 'entrance', public: true, world: { x: -2800, z: 100 } }],
      representatives: [{ role: 'representative', world: { x: -2800, z: 100 } }],
    },
  ];
  const merged = registeredPlacesForMap(baseRecords, fakeSceneBindings, [], streetPlaces);
  const idSet = new Set(merged.map(p => p.id));
  assert.equal(idSet.size, merged.length, 'merged map places must have unique IDs');

  const summary = summarizeMapPlaces(merged);
  assert.equal(summary.total, merged.length);
  assert.equal(summary.located + summary.referenceOnly, summary.total);
  assert.equal(summary.baseCount + summary.sceneCount + summary.streetLifeCount, summary.total);
  assert.equal(summary.sceneCount, 1);
  assert.equal(summary.streetLifeCount, streetPlaces.length);
  assert.ok(summary.located >= baseRecords.filter(hasMapPosition).length + streetPlaces.length);
});

test('WP-D: searching fishing, rod, bait, fish market, tea, and noodles returns real street-life anchors with accurate capabilities', () => {
  const baseRecords = productionPlaces(poisJson.records);
  const streetPlaces = streetLifePlacesForMap(streetLifeJson, { fishMarketSpotId: 'dufu-fishing' });
  const unified = registeredPlacesForMap(baseRecords, [], [], streetPlaces);

  const dufuRaw = streetLifeJson.spots.find(s => s.id === 'dufu-fishing');
  assert.ok(dufuRaw, 'dufu-fishing must exist in street-life.json');

  for (const query of ['钓鱼', '鱼竿', '饵料', '收购', '收鱼']) {
    const hits = filterPlacesForVisit(unified, query);
    assert.ok(hits.length > 0, `query "${query}" should return results`);
    const dufu = hits.find(p => p.id === 'street:dufu-fishing');
    assert.ok(dufu, `query "${query}" should include street:dufu-fishing`);
    assert.deepEqual(dufu.world, { x: dufuRaw.x, z: dufuRaw.z }, 'map anchor must match real street-life spot coordinates');
  }

  // Distinguish fishing-only spot vs fishing + tackle + fish market spot
  const fishingHits = filterPlacesForVisit(unified, '钓鱼');
  const stageSpot = fishingHits.find(p => p.id === 'street:xiangjiang-stage-fishing');
  assert.ok(stageSpot, 'xiangjiang-stage-fishing should appear for fishing search');
  assert.deepEqual(stageSpot.serviceCapabilities, ['fishing']);
  const marketHits = filterPlacesForVisit(unified, '收购');
  assert.ok(!marketHits.some(p => p.id === 'street:xiangjiang-stage-fishing'), 'fishing-only spot must not falsely claim fish-market capability');

  // Searching tea should rank real tea shop ahead of unrelated parks like 茶山公园
  const teaHits = filterPlacesForVisit(unified, '茶');
  assert.ok(teaHits.length > 0);
  assert.equal(teaHits[0].sourceKind, 'street-life', 'real tea shop should rank first when searching 茶');
  assert.ok(/茶/.test(teaHits[0].name));

  // Searching noodles should return real noodle shops
  const noodleHits = filterPlacesForVisit(unified, '米粉');
  assert.ok(noodleHits.some(p => p.id === 'street:taiping-noodles'));

  // Boundary: non-existent query returns empty array cleanly
  const emptyHits = filterPlacesForVisit(unified, '不存在的虚拟地点_xyz_999');
  assert.deepEqual(emptyHits, []);
});

test('WP-D: metro aggregation uses readable zh/en labels and unified blue palette', () => {
  assert.equal(formatMetroClusterLabel(2, 'zh'), '2 个地铁口');
  assert.equal(formatMetroClusterLabel(2, 'en'), '2 metro exits');

  const transform = scale => (x, z) => [(x + 3000) * scale + 20, (z - 80) * scale + 20];
  const farZh = layoutMetroMarkers(SURFACE_METRO_EXITS, { width: 400, height: 200, project: transform(0.03), locale: 'zh' });
  assert.equal(farZh[0].label, '6 个地铁口');
  assert.ok(farZh[0].rect.width >= 54, 'cluster badge width should accommodate readable Chinese label');

  const calls = [];
  const ctx = new Proxy({}, {
    get(_, name) {
      return (...args) => calls.push([name, ...args]);
    },
    set(_, prop, val) {
      calls.push(['set', prop, val]);
      return true;
    },
  });
  drawMetroMarkers(ctx, farZh, { width: 400, height: 200, font: '10px sans-serif' });
  assert.ok(calls.some(([op, prop, val]) => op === 'set' && prop === 'fillStyle' && val === '#2464a3'));

  // CSS legend must also use unified blue instead of legacy red #983640
  assert.match(cssSrc, /\.metro-legend-symbol\{[^}]*background:#2464a3/);
  assert.doesNotMatch(cssSrc, /\.metro-legend-symbol\{[^}]*background:#983640/);
});

test('WP-D: mobile portrait removes phone-in-phone bezel, blocks touch controls bleed-through, fixes map drawer & welcome button jump', () => {
  // 1. Portrait phone fullscreen without heavy outer bezel
  assert.match(
    cssSrc,
    /@media\s*\(max-width:\s*640px\)\s*and\s*\(orientation:\s*portrait\)\s*\{[\s\S]*?#smartphone-shell\s*\{[\s\S]*?width:\s*100vw;[\s\S]*?height:\s*100dvh;[\s\S]*?border:\s*0;[\s\S]*?border-radius:\s*0;/,
    'portrait phone shell should be borderless fullscreen'
  );
  // 2. Touch controls completely hidden when inert or phone open
  assert.match(cssSrc, /\[data-phone-open="true"\]\s*#touch-controls\s*\{[^}]*display:\s*none\s*!important/);
  assert.match(appSrc, /document\.documentElement\.dataset\.phoneOpen\s*=\s*phoneOpen\s*\?\s*'true'\s*:\s*''/);

  // 3. Mobile map zoom buttons >= 44px and legend leaves right clearance
  assert.match(cssSrc, /#map-panel\s+\.map-zoom\s+button\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/);
  assert.match(cssSrc, /#map-panel\s+\.map-navigation-legend\s*\{[^}]*max-width:\s*calc\(100%\s*-\s*72px\)/);
  assert.match(cssSrc, /#map-panel\s+\.map-category-filters\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*overflow-x:\s*auto;/);

  // 4. Welcome boot progress & status reserve fixed height (prevent vertical button jump <= 1px)
  assert.match(
    cssSrc,
    /\.welcome-boot-progress\[hidden\],\s*#welcome\[data-boot-state="ready"\]\s+\.welcome-boot-progress\s*\{[^}]*visibility:\s*hidden;/,
    'welcome boot progress should use visibility:hidden instead of display:none to avoid vertical layout shift'
  );
  assert.match(
    cssSrc,
    /#welcome-boot-status\s*\{[^}]*min-height:\s*1\.4em;\s*height:\s*1\.4em;/,
    'welcome boot status should reserve constant height'
  );
});

test('WP-D: cross-WP wiring for WP-B, WP-C, WP-E, WP-F and i18n-en dictionary completeness', () => {
  // WP-B: single distance metric (remainingMeters), targetId, lastReachablePoint, route-recover button
  assert.match(appSrc, /travel\?\.remainingMeters/);
  assert.match(appSrc, /targetId:\s*p\.id/);
  assert.match(appSrc, /result\.lastReachablePoint/);
  assert.match(htmlSrc, /id="route-recover"/);
  assert.match(appSrc, /triggerNearbyRecovery\(\)/);

  // First map open defaults to centering on current player location
  assert.match(appSrc, /mapController\?\.locatePlayer\?\.\(0\.055\)/);
  assert.match(appMapSrc, /layoutMetroMarkers\(SURFACE_METRO_EXITS/);

  // WP-C: taxi insufficient balance -> onOpenDelivery, office lobby directory -> resolveOfficeLobbyDirectory + locateAction
  assert.match(appSrc, /onOpenDelivery:\s*\(\)\s*=>\s*\{[\s\S]*?phoneOS\.openApp\('delivery'\)/);
  assert.match(appSrc, /openOfficeLobbyDirectoryPanel\(/);
  const xiangcha = resolveOfficeLobbyDirectory({
    buildingName: '湘茶大厦',
    buildingPos: { x: -2800, z: 50 },
    venues: VENUES,
  });
  assert.equal(xiangcha.isRetail, false);
  assert.ok(xiangcha.nearbyShops.length > 0 && xiangcha.nearbyShops[0].locateAction);

  // WP-E: focus restored to #world canvas after loading mask hides
  assert.match(appSrc, /\$\('loading'\)\.hidden=true;\$\('welcome'\)\.hidden=true;[\s\S]*?\$\('world'\)\?\.focus\?\.\(\{preventScroll:true\}\)/);

  // WP-F: character creator top-silhouette & visible skin swatch label styles
  assert.match(cssSrc, /#character-editor\s+\.sample-shirt\[data-top-silhouette\]/);
  assert.match(cssSrc, /#character-panel-body\s+\.workshop-colors\s*>\s*p\s*\{[^}]*position:\s*static;/);

  // i18n-en completeness for newly added strings
  for (const key of ['安全脱困', '清空筛选', '前往最近可达点', '周边真实营业门店']) {
    assert.ok(typeof EN[key] === 'string' && EN[key].length > 0, `missing EN entry for ${key}`);
  }
});
