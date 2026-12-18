import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  STOREFRONT_PROVENANCE,
  STOREFRONT_STYLE_PALETTES,
  hasVerifiedOsmSource,
  classifyStorefrontPalette,
  computeStorefrontEmissiveIntensity,
  buildAlignedStorefrontSigns,
} from '../src/real-storefront-signs.mjs';

const REAL_POIS_PATH = new URL('../data/pois.json', import.meta.url);
const MODULE_SOURCE_PATH = new URL('../src/real-storefront-signs.mjs', import.meta.url);

const REAL_POIS_JSON = JSON.parse(fs.readFileSync(REAL_POIS_PATH, 'utf8'));
const REAL_POI_RECORDS = REAL_POIS_JSON.records;
const REAL_POI_BY_ID = new Map(REAL_POI_RECORDS.map((r) => [r.id, r]));

test('STOREFRONT_STYLE_PALETTES defines all 8 Changsha archetypes and is deeply frozen', () => {
  const expectedKeys = [
    'tea_coffee',
    'dining_snack',
    'convenience_mart',
    'pharmacy_medical',
    'bank_finance',
    'mall_plaza',
    'residential_gate',
    'civic_institution',
  ];

  assert.equal(Object.isFrozen(STOREFRONT_STYLE_PALETTES), true);
  for (const key of expectedKeys) {
    const palette = STOREFRONT_STYLE_PALETTES[key];
    assert.ok(palette, `missing palette ${key}`);
    assert.equal(palette.id, key);
    assert.equal(Object.isFrozen(palette), true, `palette ${key} must be frozen`);
    assert.match(palette.backgroundHex, /^#[0-9a-f]{6}$/i);
    assert.match(palette.textHex, /^#[0-9a-f]{6}$/i);
    assert.match(palette.accentHex, /^#[0-9a-f]{6}$/i);
    assert.ok(palette.emissiveBase > 0 && palette.emissiveBase <= 0.65, `low-overexposure emissiveBase for ${key}`);
    assert.ok(palette.signHeightM > 0 && palette.minWidthM > 0 && palette.maxWidthM >= palette.minWidthM);
  }

  assert.throws(() => {
    STOREFRONT_STYLE_PALETTES.tea_coffee.backgroundHex = '#ffffff';
  }, TypeError);
});

test('classifyStorefrontPalette maps all 8 archetypes accurately without mutating input', () => {
  const cases = [
    [{ name: '茶颜悦色(黄兴南路店)', category: '饮品', tags: { amenity: 'cafe' } }, 'tea_coffee'],
    [{ name: '周记粉店', category: '湘菜小吃', tags: { amenity: 'restaurant' } }, 'dining_snack'],
    [{ name: '芙蓉兴盛便利超市', category: '便利店', tags: { shop: 'convenience' } }, 'convenience_mart'],
    [{ name: '老百姓大药房', category: '药房', tags: { amenity: 'pharmacy' } }, 'pharmacy_medical'],
    [{ name: '长沙银行营业部', category: '金融', tags: { amenity: 'bank' } }, 'bank_finance'],
    [{ name: '长沙国金中心IFS', category: '购物中心', tags: { shop: 'mall' } }, 'mall_plaza'],
    [{ name: '湘江世纪城小区', category: '住宅', tags: { landuse: 'residential' } }, 'residential_gate'],
    [{ name: '湖南省博物馆', category: '博物馆', tags: { tourism: 'museum' } }, 'civic_institution'],
    [{ name: '中南大学湘雅医院', category: '医院', tags: { amenity: 'hospital' } }, 'civic_institution'],
  ];

  for (const [poi, expectedId] of cases) {
    const originalName = poi.name;
    const palette = classifyStorefrontPalette(poi);
    assert.equal(palette.id, expectedId, `expected ${poi.name} -> ${expectedId}, got ${palette.id}`);
    assert.equal(palette, STOREFRONT_STYLE_PALETTES[expectedId]);
    assert.equal(poi.name, originalName, 'must never alter original POI name');
  }
});

test('real pois.json integration: 100% real names & coordinates, zero fabrication, zero conversion error', () => {
  const fromArray = buildAlignedStorefrontSigns({
    pois: REAL_POI_RECORDS,
    maxSigns: 600,
    hour: 19.05,
    weather: 'clear',
    minSpacingM: 10,
  });
  const fromRootObject = buildAlignedStorefrontSigns({
    pois: REAL_POIS_JSON,
    maxSigns: 600,
    hour: 19.05,
    weather: 'clear',
    minSpacingM: 10,
  });

  assert.ok(fromArray.length > 0, 'should emit signs from real pois.json');
  assert.equal(fromArray.length, fromRootObject.length, 'accepting raw pois.json object matches records array');

  const locatedCount = REAL_POI_RECORDS.filter(
    (r) =>
      hasVerifiedOsmSource(r) &&
      typeof r.name === 'string' &&
      r.name.trim() &&
      r.world &&
      Number.isFinite(r.world.x) &&
      Number.isFinite(r.world.z),
  ).length;
  const allLocatedWithWorld = REAL_POI_RECORDS.filter(
    (r) => typeof r.name === 'string' && r.name.trim() && r.world && Number.isFinite(r.world.x) && Number.isFinite(r.world.z),
  ).length;
  assert.equal(locatedCount, allLocatedWithWorld, '100% of located records in real pois.json must pass OSM provenance check');
  assert.ok(fromArray.length <= locatedCount, 'cannot emit more signs than real located POIs');

  const seenIds = new Set();
  for (const sign of fromArray) {
    const source = REAL_POI_BY_ID.get(sign.poiId);
    assert.ok(source, `emitted poiId ${sign.poiId} must exist in real pois.json`);
    assert.equal(sign.displayName, source.name.trim(), 'displayName must match real OSM POI name verbatim');
    assert.equal(sign.worldX, source.world.x, 'worldX must match real POI world.x');
    assert.equal(sign.worldZ, source.world.z, 'worldZ must match real POI world.z');
    assert.equal(sign.provenance, STOREFRONT_PROVENANCE);
    assert.equal(sign.provenance, 'osm-poi-aligned');
    assert.equal(seenIds.has(sign.poiId), false, 'no duplicate poiId');
    seenIds.add(sign.poiId);
    assert.ok(sign.signWidthM >= sign.palette.minWidthM && sign.signWidthM <= sign.palette.maxWidthM);
    assert.equal(sign.signHeightM, sign.palette.signHeightM);
    assert.ok(sign.emissiveIntensity > 0 && sign.emissiveIntensity <= 0.65);
  }
});

test('real pois.json chunkBounds filtering & anti-overlap spacing enforcement', () => {
  const coreBounds = { minX: -4500, maxX: 4500, minZ: -4500, maxZ: 4500 };
  const minSpacingM = 12;
  const signs = buildAlignedStorefrontSigns({
    pois: REAL_POI_RECORDS,
    chunkBounds: coreBounds,
    maxSigns: 48,
    hour: 19.05,
    weather: 'clear',
    minSpacingM,
  });

  assert.ok(signs.length > 0 && signs.length <= 48, `expected 1..48 core signs, got ${signs.length}`);

  for (let i = 0; i < signs.length; i++) {
    const a = signs[i];
    assert.ok(a.worldX >= coreBounds.minX && a.worldX <= coreBounds.maxX);
    assert.ok(a.worldZ >= coreBounds.minZ && a.worldZ <= coreBounds.maxZ);

    for (let j = i + 1; j < signs.length; j++) {
      const b = signs[j];
      const dist = Math.hypot(a.worldX - b.worldX, a.worldZ - b.worldZ);
      const required = Math.max(minSpacingM, (a.signWidthM + b.signWidthM) * 0.65);
      assert.ok(
        dist >= required - 1e-9,
        `signs ${a.displayName} and ${b.displayName} too close: ${dist.toFixed(2)}m < ${required.toFixed(2)}m`,
      );
    }
  }
});

test('skips unnamed, unlocated, non-finite, and overlapping POIs deterministically', () => {
  const synthetic = [
    { id: 'unnamed-1', name: '', x: 0, z: 0, source: 'osm' },
    { id: 'unnamed-2', name: '   ', x: 20, z: 0, source: 'osm' },
    { id: 'unnamed-3', x: 40, z: 0, source: 'osm' },
    { id: 'null-world', name: '无坐标店铺', world: null, source: 'osm' },
    { id: 'nan-coord', name: '坏坐标店铺', x: Number.NaN, z: 10, source: 'osm' },
    { id: 'shop-a', name: '太平街茶馆', category: '茶饮', x: 100, z: 100, osmType: 'node', osmId: 1001, tags: { amenity: 'cafe' } },
    // Duplicate ID
    { id: 'shop-a', name: '太平街茶馆', category: '茶饮', x: 100, z: 100, osmType: 'node', osmId: 1001, tags: { amenity: 'cafe' } },
    // Too close to shop-a (2m away) -> should be deduplicated by anti-overlap
    { id: 'shop-b', name: '邻近小店', category: '小吃', x: 102, z: 100, osmType: 'node', osmId: 1002, tags: { amenity: 'fast_food' } },
    // Far enough away (30m) -> should be kept
    { id: 'shop-c', name: '岳麓大药房', category: '药房', x: 130, z: 100, osmType: 'node', osmId: 1003, tags: { amenity: 'pharmacy' } },
  ];

  const run1 = buildAlignedStorefrontSigns({ pois: synthetic, maxSigns: 10, hour: 20, weather: 'clear', minSpacingM: 10 });
  const run2 = buildAlignedStorefrontSigns({ pois: synthetic, maxSigns: 10, hour: 20, weather: 'clear', minSpacingM: 10 });

  assert.deepEqual(run1, run2, 'output must be deterministic');
  assert.equal(run1.length, 2);
  assert.deepEqual(
    run1.map((s) => s.poiId).sort(),
    ['shop-a', 'shop-c'],
  );
});

test('strictly rejects fabricated, estimated, or unverified POIs without OSM provenance', () => {
  const unverifiedPois = [
    { id: 'fake-1', name: '虚构茶饮店', world: { x: 10, z: 20 } },
    { id: 'fake-2', name: '无来源小吃店', x: 50, z: 60, tags: { amenity: 'fast_food' } },
    { id: 'node/999001', name: '估算坐标店', world: { x: 90, z: 100 }, source: 'osm', estimated: true },
    { id: 'node/999002', name: '伪造门店', world: { x: 130, z: 140 }, osmId: 999002, fabricated: true },
    {
      id: 'fake-3',
      name: '位置估算店',
      world: { x: 170, z: 180 },
      position: { osmType: 'node', osmId: 999003, estimated: true },
    },
    { id: 'bad-id-nan', name: 'NaN编号店', world: { x: 200, z: 210 }, osmType: 'node', osmId: Number.NaN },
    { id: 'bad-id-inf', name: 'Infinity编号店', world: { x: 220, z: 230 }, osmType: 'way', osmId: Number.POSITIVE_INFINITY },
    { id: 'bad-id-neg', name: '负数编号店', world: { x: 240, z: 250 }, osmType: 'node', osmId: -42 },
    { id: 'bad-id-zero', name: '零编号店', world: { x: 260, z: 270 }, osmType: 'relation', osmId: 0 },
    { id: 'bad-id-float', name: '小数编号店', world: { x: 280, z: 290 }, osmType: 'node', osmId: 12.5 },
    { id: 'bad-type-fake', name: '虚假类型店', world: { x: 300, z: 310 }, osmType: 'fake', osmId: 1001 },
    { id: 'bad-type-upper', name: '大写类型店', world: { x: 320, z: 330 }, osmType: 'NODE', osmId: 1002 },
    { id: 'bad-pos-id', name: '位置坏编号店', world: { x: 340, z: 350 }, position: { osmType: 'node', osmId: Number.NaN } },
    { id: 'bad-pos-type', name: '位置假类型店', world: { x: 360, z: 370 }, position: { osmType: 'fake', osmId: 1003 } },
    {
      id: 'bypass-top-type-with-tags',
      name: '顶层假类型绕过店',
      world: { x: 380, z: 390 },
      osmType: 'fake',
      position: { osmTags: { amenity: 'cafe', name: '顶层假类型绕过店' } },
    },
    {
      id: 'bypass-top-nan-id-with-tags',
      name: '顶层NaN编号绕过店',
      world: { x: 400, z: 410 },
      osmId: Number.NaN,
      position: { osmTags: { amenity: 'restaurant', name: '顶层NaN编号绕过店' } },
    },
  ];

  for (const poi of unverifiedPois) {
    assert.equal(hasVerifiedOsmSource(poi), false, `must reject unverified/fabricated POI ${poi.id}`);
  }

  // Positive check: strict lowercase osmType + positive integer / digit-string osmId passes
  assert.equal(hasVerifiedOsmSource({ osmType: 'node', osmId: 12345 }), true);
  assert.equal(hasVerifiedOsmSource({ osmType: 'way', osmId: '67890' }), true);
  assert.equal(hasVerifiedOsmSource({ position: { osmType: 'relation', osmId: 999 } }), true);

  const signs = buildAlignedStorefrontSigns({
    pois: unverifiedPois,
    maxSigns: 20,
    hour: 19.05,
    weather: 'clear',
    minSpacingM: 10,
  });
  assert.equal(signs.length, 0, 'unverified/fabricated POIs must emit 0 storefront signs');
});

test('buildAlignedStorefrontSigns handles null and non-object options without throwing', () => {
  for (const badOptions of [null, undefined, 'invalid', 42, true]) {
    const result = buildAlignedStorefrontSigns(badOptions);
    assert.deepEqual(result, []);
    assert.equal(Object.isFrozen(result), true);
  }
});

test('day/night and weather emissiveIntensity curve prevents noon glow and rain/fog overexposure', () => {
  const palette = STOREFRONT_STYLE_PALETTES.mall_plaza;

  const noonClear = computeStorefrontEmissiveIntensity({ hour: 12, weather: 'clear', palette });
  const noonRain = computeStorefrontEmissiveIntensity({ hour: 12, weather: 'rain', palette });
  const blueHourClear = computeStorefrontEmissiveIntensity({ hour: 19.05, weather: 'clear', palette });
  const blueHourFog = computeStorefrontEmissiveIntensity({ hour: 19.05, weather: 'fog', palette });
  const blueHourRain = computeStorefrontEmissiveIntensity({ hour: 19.05, weather: 'rain', palette });
  const nightClear = computeStorefrontEmissiveIntensity({ hour: 21, weather: 'clear', palette });
  const nightMist = computeStorefrontEmissiveIntensity({ hour: 21, weather: 'mist', palette });
  const nightRain = computeStorefrontEmissiveIntensity({ hour: 21, weather: 'rain', palette });

  assert.equal(noonClear, 0, 'noon must have 0 emissive');
  assert.equal(noonRain, 0, 'noon rain must have 0 emissive');
  assert.ok(blueHourClear > 0.2 && blueHourClear <= 0.65, `19.05h blue hour should glow softly, got ${blueHourClear}`);
  assert.ok(nightClear >= blueHourClear && nightClear <= 0.65, `night clear should glow softly, got ${nightClear}`);
  assert.ok(blueHourFog < blueHourClear, 'fog attenuates blue hour emissive');
  assert.ok(blueHourRain < blueHourClear, 'rain attenuates blue hour emissive');
  assert.ok(nightMist < nightClear, 'mist attenuates night emissive');
  assert.ok(nightRain < nightClear, 'rain attenuates night emissive');
});

test('source guard: zero PointLight, zero requestAnimationFrame, zero tourist check-in phrasing', () => {
  const src = fs.readFileSync(MODULE_SOURCE_PATH, 'utf8');
  assert.equal(/\bPointLight\b/.test(src), false, 'must contain zero PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(src), false, 'must contain zero requestAnimationFrame');
  assert.equal(/打卡|明信片|印章|游客摆拍/.test(src), false, 'must contain zero tourist check-in/postcard/stamp phrasing');
});
