import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ARCHETYPE_IDS,
  BUILDING_KINDS,
  UPPER_FLOOR_USAGES,
  PROVENANCE_TYPES,
  createBuildingDirectoryIndex,
  resolveBuildingDirectory,
} from '../src/building-directory-resolver.mjs';
import { toWorld } from '../src/geo.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const POIS_PATH = path.join(PROJECT_ROOT, 'data', 'pois.json');
const CHUNK_PATH = path.join(PROJECT_ROOT, 'data', 'chunks', '-4_1.json');
const SOURCE_PATH = path.join(PROJECT_ROOT, 'src', 'building-directory-resolver.mjs');

const ALL_ARCHETYPE_VALUES = new Set(Object.values(ARCHETYPE_IDS));
const ALL_KIND_VALUES = new Set(BUILDING_KINDS);
const ALL_UPPER_VALUES = new Set(UPPER_FLOOR_USAGES);
const ALL_PROVENANCE_VALUES = new Set(PROVENANCE_TYPES);

test('source redlines: zero PointLight and zero requestAnimationFrame', () => {
  const source = fs.readFileSync(SOURCE_PATH, 'utf8');
  assert.equal(/\bPointLight\b/.test(source), false, 'must not contain PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(source), false, 'must not contain requestAnimationFrame');
});

test('real data integration: data/pois.json + data/chunks/-4_1.json resolves real Changsha buildings with zero fabrication', () => {
  const poisJson = JSON.parse(fs.readFileSync(POIS_PATH, 'utf8'));
  const chunkJson = JSON.parse(fs.readFileSync(CHUNK_PATH, 'utf8'));

  const poiIndex = createBuildingDirectoryIndex(poisJson, { cellSizeM: 60 });
  assert.equal(Object.isFrozen(poiIndex), true);
  assert.ok(poiIndex.count > 300, `expected >300 located POIs, got ${poiIndex.count}`);
  assert.ok(poiIndex.cellCount > 50, `expected >50 spatial cells, got ${poiIndex.cellCount}`);

  const buildings = chunkJson.buildings;
  assert.ok(Array.isArray(buildings) && buildings.length > 300);

  const byId = new Map();
  let verifiedPoiCount = 0;
  let buildingTagCount = 0;
  let inferredCount = 0;
  let namedCount = 0;
  let communityCount = 0;

  const knownRealNames = new Set();
  for (const r of poisJson.records) {
    if (r?.name) knownRealNames.add(r.name.trim());
  }
  for (const b of buildings) {
    if (b?.name) knownRealNames.add(b.name.trim());
    const tName = b?.assetSource?.tags?.name;
    if (tName) knownRealNames.add(tName.trim());
  }

  for (const building of buildings) {
    const dir = resolveBuildingDirectory({ building, poiIndex, maxDistanceM: 35 });
    byId.set(String(building.id), dir);

    assert.equal(Object.isFrozen(dir), true);
    assert.equal(Object.isFrozen(dir.groundFloorShops), true);
    assert.ok(ALL_KIND_VALUES.has(dir.buildingKind), `invalid buildingKind: ${dir.buildingKind}`);
    assert.ok(ALL_UPPER_VALUES.has(dir.upperFloorUsage), `invalid upperFloorUsage: ${dir.upperFloorUsage}`);
    assert.ok(ALL_ARCHETYPE_VALUES.has(dir.recommendedArchetypeId), `invalid archetype: ${dir.recommendedArchetypeId}`);
    assert.ok(ALL_PROVENANCE_VALUES.has(dir.provenance), `invalid provenance: ${dir.provenance}`);
    assert.equal(typeof dir.summaryZh, 'string');
    assert.equal(typeof dir.summaryEn, 'string');
    assert.ok(dir.summaryZh.length > 0);
    assert.ok(dir.summaryEn.length > 0);

    // Honesty invariant: every returned buildingName / communityName MUST exist verbatim in real OSM data
    if (dir.buildingName !== null) {
      namedCount += 1;
      assert.ok(knownRealNames.has(dir.buildingName), `fabricated buildingName detected: ${dir.buildingName}`);
    }
    if (dir.communityName !== null) {
      communityCount += 1;
      assert.ok(knownRealNames.has(dir.communityName), `fabricated communityName detected: ${dir.communityName}`);
    }

    if (dir.provenance === 'osm-verified-poi') verifiedPoiCount += 1;
    else if (dir.provenance === 'osm-building-tag') buildingTagCount += 1;
    else inferredCount += 1;
  }

  // Verify specific real Changsha landmarks, communities, offices, schools, and unnamed buildings in -4_1.json
  const dufu = byId.get('1304229071');
  assert.equal(dufu.buildingName, '杜甫江阁');
  assert.equal(dufu.buildingKind, 'historic');
  assert.equal(dufu.provenance, 'osm-verified-poi');

  const tianfugong = byId.get('1540012982');
  assert.equal(tianfugong.buildingName, '天符宫');
  assert.equal(tianfugong.buildingKind, 'historic');
  assert.equal(tianfugong.provenance, 'osm-verified-poi');

  // Building 1554877910 has name:null in chunk, matched to real OSM POI 梅公馆旧址 at 0.61m
  const meigongguan = byId.get('1554877910');
  assert.equal(meigongguan.buildingName, '梅公馆旧址');
  assert.equal(meigongguan.buildingKind, 'historic');
  assert.equal(meigongguan.provenance, 'osm-verified-poi');

  // Real residential community in -4_1.json
  const jingtai = byId.get('779016932');
  assert.equal(jingtai.buildingName, '景泰雅苑');
  assert.equal(jingtai.communityName, '景泰雅苑');
  assert.equal(jingtai.buildingKind, 'residential');
  assert.equal(jingtai.provenance, 'osm-building-tag');

  // Real office building in -4_1.json
  const cdb = byId.get('646859580');
  assert.equal(cdb.buildingName, '国家开发银行');
  assert.equal(cdb.buildingKind, 'office');
  assert.equal(cdb.recommendedArchetypeId, ARCHETYPE_IDS.OFFICE_TOWER_LOBBY);
  assert.equal(cdb.provenance, 'osm-building-tag');

  // Real civic school buildings
  assert.equal(byId.get('467250135').buildingName, '科学馆');
  assert.equal(byId.get('467250135').buildingKind, 'civic');
  assert.equal(byId.get('646383985').buildingName, '湘郡培粹实验中学');
  assert.equal(byId.get('646383985').buildingKind, 'civic');

  // Real bar/pub venue
  const pub = byId.get('1540023608');
  assert.equal(pub.buildingName, '可可清吧');
  assert.equal(pub.buildingKind, 'commercial');
  assert.equal(pub.recommendedArchetypeId, ARCHETYPE_IDS.SHOP_MILKTEA_BAR);

  // Unnamed generic building=yes without nearby POI must honestly return null & osm-tags-inferred
  const unnamed = byId.get('1554824411');
  assert.equal(unnamed.buildingName, null);
  assert.equal(unnamed.communityName, null);
  assert.equal(unnamed.groundFloorShops.length, 0);
  assert.equal(unnamed.provenance, 'osm-tags-inferred');

  // Parks / living_street POIs (e.g. 澄池, 西文庙坪) must NOT pollute groundFloorShops
  assert.equal(byId.get('467250135').groundFloorShops.length, 0);
  assert.equal(byId.get('779016899').groundFloorShops.length, 0);

  assert.ok(verifiedPoiCount >= 3, `expected >=3 osm-verified-poi hits, got ${verifiedPoiCount}`);
  assert.ok(buildingTagCount >= 10, `expected >=10 osm-building-tag hits, got ${buildingTagCount}`);
  assert.ok(inferredCount > 200, `expected >200 osm-tags-inferred unnamed buildings, got ${inferredCount}`);
  assert.ok(namedCount >= 15, `expected >=15 named buildings, got ${namedCount}`);
  assert.ok(communityCount >= 1, `expected >=1 community hit, got ${communityCount}`);
});

test('ground-floor shops: distance sorting, deduplication, 8-shop cap, mixed-use summary, and non-shop filtering', () => {
  const building = {
    id: 'w-mixed-1',
    baseDatum: { x: 100, z: 200 },
    height: 28,
    tags: {
      building: 'apartments',
      'building:levels': '9',
      'addr:housename': '芙蓉花园',
    },
  };

  const pois = [
    // Closest shop
    { id: 'p1', name: '茶颜悦色', x: 104, z: 200, tags: { amenity: 'cafe' } },
    // Duplicate name farther away (should be deduplicated)
    { id: 'p1-dup', name: '茶颜悦色', x: 112, z: 200, tags: { amenity: 'cafe' } },
    // Second closest shop
    { id: 'p2', name: '老长沙粉馆', x: 100, z: 207, tags: { amenity: 'restaurant' } },
    // Non-shop park POI nearby (must NOT enter groundFloorShops)
    { id: 'p-park', name: '口袋公园', x: 102, z: 202, category: '公园', tags: { leisure: 'park' } },
    // More shops to test sorting and cap at 8
    { id: 'p3', name: '芙蓉兴盛便利店', x: 110, z: 200, tags: { shop: 'convenience' } },
    { id: 'p4', name: '阿强理发店', x: 113, z: 200, tags: { shop: 'hairdresser' } },
    { id: 'p5', name: '糖油粑粑小吃店', x: 115, z: 200, tags: { amenity: 'fast_food' } },
    { id: 'p6', name: '老百姓大药房', x: 118, z: 200, tags: { amenity: 'pharmacy' } },
    { id: 'p7', name: '蜜雪冰城', x: 120, z: 200, tags: { shop: 'tea' } },
    { id: 'p8', name: '街角水果店', x: 122, z: 200, tags: { shop: 'greengrocer' } },
    { id: 'p9', name: '第九家面包房', x: 125, z: 200, tags: { shop: 'bakery' } },
    { id: 'p10', name: '超出范围门店', x: 160, z: 200, tags: { shop: 'supermarket' } },
  ];

  const poiIndex = createBuildingDirectoryIndex(pois, { cellSizeM: 30 });
  const dir = resolveBuildingDirectory({ building, poiIndex, maxDistanceM: 35 });

  assert.equal(dir.buildingName, '芙蓉花园');
  assert.equal(dir.communityName, '芙蓉花园');
  assert.equal(dir.buildingKind, 'mixed-use');
  assert.equal(dir.upperFloorUsage, 'residential');
  assert.equal(dir.provenance, 'osm-verified-poi');
  assert.equal(dir.recommendedArchetypeId, ARCHETYPE_IDS.SHOP_MILKTEA_BAR);

  assert.equal(dir.groundFloorShops.length, 8);
  assert.deepEqual(
    dir.groundFloorShops.map((s) => s.name),
    [
      '茶颜悦色',
      '老长沙粉馆',
      '芙蓉兴盛便利店',
      '阿强理发店',
      '糖油粑粑小吃店',
      '老百姓大药房',
      '蜜雪冰城',
      '街角水果店',
    ],
  );

  for (let i = 0; i < dir.groundFloorShops.length; i += 1) {
    const shop = dir.groundFloorShops[i];
    assert.equal(Object.isFrozen(shop), true);
    assert.equal(shop.floor, '1F');
    assert.equal(shop.provenance, 'osm-poi');
    if (i > 0) {
      assert.ok(shop.distanceMeters >= dir.groundFloorShops[i - 1].distanceMeters);
    }
  }

  assert.equal(dir.groundFloorShops[0].archetypeId, ARCHETYPE_IDS.SHOP_MILKTEA_BAR);
  assert.equal(dir.groundFloorShops[1].archetypeId, ARCHETYPE_IDS.SHOP_NOODLE_HOUSE);
  assert.equal(dir.groundFloorShops[2].archetypeId, ARCHETYPE_IDS.SHOP_CONVENIENCE_MART);
  assert.equal(dir.groundFloorShops[3].archetypeId, ARCHETYPE_IDS.SHOP_STREET_BARBER);

  assert.ok(dir.summaryZh.includes('底层：茶颜悦色、老长沙粉馆等 8 家真实门店'));
  assert.ok(dir.summaryZh.includes('楼上：住宅'));
  assert.ok(dir.summaryEn.includes('Ground: 茶颜悦色, 老长沙粉馆 (8 OSM shops)'));
  assert.ok(dir.summaryEn.includes('Upper: Residential'));
});

test('all 8 canonical interior archetypes map accurately', () => {
  const cases = [
    {
      label: 'shop-milktea-bar',
      building: { x: 0, z: 0, tags: { building: 'retail', amenity: 'cafe', name: '茶颜悦色' } },
      expected: ARCHETYPE_IDS.SHOP_MILKTEA_BAR,
    },
    {
      label: 'shop-noodle-house',
      building: { x: 0, z: 0, tags: { building: 'retail', amenity: 'restaurant', name: '周记粉店' } },
      expected: ARCHETYPE_IDS.SHOP_NOODLE_HOUSE,
    },
    {
      label: 'shop-convenience-mart',
      building: { x: 0, z: 0, tags: { building: 'retail', shop: 'convenience', name: '芙蓉兴盛' } },
      expected: ARCHETYPE_IDS.SHOP_CONVENIENCE_MART,
    },
    {
      label: 'shop-street-barber',
      building: { x: 0, z: 0, tags: { building: 'retail', shop: 'hairdresser', name: '街头理发屋' } },
      expected: ARCHETYPE_IDS.SHOP_STREET_BARBER,
    },
    {
      label: 'office-tower-lobby',
      building: { x: 0, z: 0, height: 60, tags: { building: 'office', name: '湘江金融大厦' } },
      expected: ARCHETYPE_IDS.OFFICE_TOWER_LOBBY,
    },
    {
      label: 'changsha-old-walkup-2br',
      building: { x: 0, z: 0, height: 15, tags: { building: 'residential', 'building:levels': '5' } },
      expected: ARCHETYPE_IDS.OLD_WALKUP_2BR,
    },
    {
      label: 'changsha-modern-highrise-3br',
      building: { x: 0, z: 0, height: 54, tags: { building: 'apartments', 'building:levels': '18' } },
      expected: ARCHETYPE_IDS.MODERN_HIGHRISE_3BR,
    },
    {
      label: 'changsha-riverview-flat',
      building: { x: 0, z: 0, height: 48, tags: { building: 'apartments', name: '湘江江景公寓' } },
      expected: ARCHETYPE_IDS.RIVERVIEW_FLAT,
    },
  ];

  for (const c of cases) {
    const dir = resolveBuildingDirectory({ building: c.building });
    assert.equal(dir.recommendedArchetypeId, c.expected, `case ${c.label} failed`);
  }
});

test('spatial grid index O(1) query matches linear scan across negative/positive cell boundaries and WGS84 lon/lat POIs', () => {
  const pois = [];
  for (let i = 0; i < 400; i += 1) {
    const x = ((i * 73) % 1000) - 500;
    const z = ((i * 137) % 1000) - 500;
    pois.push({
      id: `grid-poi-${i}`,
      name: `测试门店${i}`,
      x,
      z,
      tags: { shop: 'convenience' },
    });
  }

  // Also add a WGS84 lon/lat-only POI (no x/z)
  const wgsLon = 112.975;
  const wgsLat = 28.195;
  const projected = toWorld(wgsLon, wgsLat);
  pois.push({
    id: 'wgs-poi-1',
    name: '五一广场茶饮店',
    lon: wgsLon,
    lat: wgsLat,
    tags: { shop: 'tea' },
  });

  const poiIndex = createBuildingDirectoryIndex(pois, { cellSizeM: 60 });
  assert.equal(poiIndex.count, 401);

  const probePoints = [
    { x: -180, z: -120 }, // exact cell boundary
    { x: 0, z: 0 },
    { x: 245.5, z: -61.2 },
    { x: projected.x + 5, z: projected.z - 3 },
  ];

  const reusableOut = [];
  for (const pt of probePoints) {
    const building = { id: `probe-${pt.x}_${pt.z}`, x: pt.x, z: pt.z, tags: { building: 'yes' } };
    const indexedRes = resolveBuildingDirectory({ building, poiIndex, maxDistanceM: 45 });
    const linearRes = resolveBuildingDirectory({ building, pois, maxDistanceM: 45 });

    assert.deepEqual(indexedRes.groundFloorShops, linearRes.groundFloorShops);
    assert.equal(indexedRes.buildingName, linearRes.buildingName);
    assert.equal(indexedRes.provenance, linearRes.provenance);

    const outRef = poiIndex.queryRadius(pt.x, pt.z, 45, reusableOut);
    assert.equal(outRef, reusableOut, 'queryRadius must reuse caller-provided out array');
  }

  // Verify WGS84 POI matched accurately via polygon centroid fallback on building
  const wgsBuilding = {
    id: 'wgs-bldg',
    polygon: [
      [projected.x - 4, projected.z - 4],
      [projected.x + 4, projected.z - 4],
      [projected.x + 4, projected.z + 4],
      [projected.x - 4, projected.z + 4],
    ],
    tags: { building: 'yes' },
  };
  const wgsDir = resolveBuildingDirectory({ building: wgsBuilding, poiIndex, maxDistanceM: 20 });
  assert.equal(wgsDir.groundFloorShops.length, 1);
  assert.equal(wgsDir.groundFloorShops[0].name, '五一广场茶饮店');
  assert.equal(wgsDir.groundFloorShops[0].distanceMeters, 0);
  assert.equal(wgsDir.recommendedArchetypeId, ARCHETYPE_IDS.SHOP_MILKTEA_BAR);
});

test('invalid and missing inputs degrade gracefully without throwing and never fabricate names', () => {
  const invalidIndex = createBuildingDirectoryIndex(null, { cellSizeM: -50 });
  assert.equal(invalidIndex.count, 0);
  assert.equal(invalidIndex.cellSizeM, 60);
  assert.deepEqual(invalidIndex.queryRadius(NaN, Infinity, -10), []);

  const badCalls = [
    resolveBuildingDirectory(),
    resolveBuildingDirectory(null),
    resolveBuildingDirectory({ building: null }),
    resolveBuildingDirectory({ building: {} }),
    resolveBuildingDirectory({ building: { x: NaN, z: Infinity }, poiIndex: invalidIndex, maxDistanceM: -10 }),
    resolveBuildingDirectory({ building: { tags: { residential: 'urban' } }, pois: [null, {}, { name: '', x: 0, z: 0 }] }),
  ];

  for (const dir of badCalls) {
    assert.equal(Object.isFrozen(dir), true);
    assert.equal(dir.buildingName, null);
    assert.equal(dir.communityName, null);
    assert.deepEqual(dir.groundFloorShops, []);
    assert.ok(ALL_KIND_VALUES.has(dir.buildingKind));
    assert.ok(ALL_ARCHETYPE_VALUES.has(dir.recommendedArchetypeId));
  }
});
