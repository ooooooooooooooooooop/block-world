import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CHANGSHA_COMMERCIAL_DISTRICTS,
  CHANGSHA_MALL_FLOOR_DIRECTORY,
  alignRealDistrictAndMallPois,
  classifyPoiCommercialCategory,
  getCommercialDistrictById,
  getMallDirectoryById,
} from '../src/changsha-commercial-districts.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const POIS_JSON_PATH = path.join(PROJECT_ROOT, 'data', 'pois.json');
const WORLD_MANIFEST_PATH = path.join(PROJECT_ROOT, 'data', 'world-manifest.json');
const MODULE_PATH = path.join(PROJECT_ROOT, 'src', 'changsha-commercial-districts.mjs');

const realPoisJson = JSON.parse(fs.readFileSync(POIS_JSON_PATH, 'utf8'));
const realWorldManifest = JSON.parse(fs.readFileSync(WORLD_MANIFEST_PATH, 'utf8'));
const realPoiById = new Map(realPoisJson.records.map((r) => [r.id, r]));

test('CHANGSHA_COMMERCIAL_DISTRICTS 覆盖长沙 8 大核心商圈且深度冻结、零硬编码坐标', () => {
  assert.equal(Object.isFrozen(CHANGSHA_COMMERCIAL_DISTRICTS), true);
  assert.equal(CHANGSHA_COMMERCIAL_DISTRICTS.length, 8);

  const expectedIds = [
    'wuyi-huangxing',
    'pozi-taiping',
    'xiangjiang-haixin-dufu',
    'yuelu-lushannan',
    'hexi-fisherman-binjiang',
    'meixihu',
    'dongtang-houjiatang',
    'wanjiali',
  ];
  assert.deepEqual(
    CHANGSHA_COMMERCIAL_DISTRICTS.map((d) => d.id),
    expectedIds,
  );

  for (const district of CHANGSHA_COMMERCIAL_DISTRICTS) {
    assert.equal(Object.isFrozen(district), true);
    assert.equal(Object.isFrozen(district.anchorMatchKeywords), true);
    assert.equal(Object.isFrozen(district.anchorMatchKeywords.primary), true);
    assert.equal(district.coordinateSource, 'unmapped');
    assert.equal('world' in district, false);
    assert.equal('position' in district, false);
    assert.equal('lat' in district, false);
    assert.equal('lon' in district, false);
    assert.equal(district.typicalSpendRangeCny.unit, 'CNY');
    assert.ok(district.typicalSpendRangeCny.min > 0);
    assert.ok(district.typicalSpendRangeCny.max > district.typicalSpendRangeCny.min);
    assert.equal(getCommercialDistrictById(district.id), district);
  }

  assert.equal(getCommercialDistrictById('non-existent'), null);
  assert.equal(getCommercialDistrictById(null), null);
});

test('CHANGSHA_MALL_FLOOR_DIRECTORY 深度冻结、显式标注 floorPlanProvenance 且覆盖典型楼层业态', () => {
  assert.equal(Object.isFrozen(CHANGSHA_MALL_FLOOR_DIRECTORY), true);
  assert.ok(CHANGSHA_MALL_FLOOR_DIRECTORY.length >= 10);

  for (const mall of CHANGSHA_MALL_FLOOR_DIRECTORY) {
    assert.equal(Object.isFrozen(mall), true);
    assert.equal(Object.isFrozen(mall.floors), true);
    assert.equal(mall.floorPlanProvenance, 'changsha-mall-typology');
    assert.equal(mall.coordinateSource, 'unmapped');
    assert.equal('world' in mall, false);
    assert.equal('position' in mall, false);
    assert.ok(getCommercialDistrictById(mall.districtId), `mall ${mall.id} references valid district`);
    assert.ok(mall.floors.length >= 3);
    for (const floor of mall.floors) {
      assert.equal(Object.isFrozen(floor), true);
      assert.equal(Object.isFrozen(floor.categories), true);
      assert.equal(Object.isFrozen(floor.highlights), true);
      assert.ok(floor.level.length > 0);
      assert.ok(floor.zoneName.length > 0);
    }
    assert.equal(getMallDirectoryById(mall.id), mall);
  }

  // 验证 IFS 包含完整的 B2/B1/1F/2F-4F/5F-7F 典型综合体楼层结构
  const ifs = getMallDirectoryById('changsha-ifs');
  assert.ok(ifs);
  const ifsLevels = ifs.floors.map((f) => f.level);
  for (const level of ['B2', 'B1', '1F', '2F', '3F', '4F', '5F', '6F', '7F']) {
    assert.ok(ifsLevels.includes(level), `IFS should contain floor ${level}`);
  }
  assert.equal(ifs.floors.find((f) => f.level === 'B2').metroDirect, true);
  assert.equal(getMallDirectoryById('unknown-mall'), null);
});

test('真实方块长沙/data/pois.json 联测：精准对齐已有实测坐标且严禁伪造未测绘坐标', () => {
  const resultFromObj = alignRealDistrictAndMallPois({ pois: realPoisJson });
  const resultFromArr = alignRealDistrictAndMallPois({ pois: realPoisJson.records });

  assert.deepEqual(resultFromObj.summary, resultFromArr.summary);
  assert.equal(resultFromObj.coordinatePolicy, 'real-poi-only-no-fabrication');
  assert.equal(resultFromObj.summary.totalInputPois, realPoisJson.records.length);
  assert.equal(resultFromObj.summary.invalidInputPois, 0);
  assert.equal(resultFromObj.summary.totalDistricts, 8);
  assert.equal(resultFromObj.summary.mappedDistricts, 7);
  assert.equal(resultFromObj.summary.unmappedDistricts, 1);

  const byDistrictId = new Map(resultFromObj.districts.map((d) => [d.id, d]));
  const byMallId = new Map(resultFromObj.malls.map((m) => [m.id, m]));

  // 7 大在 data/pois.json 中拥有真实世界坐标的商圈必须命中真实 POI
  const expectedMappedDistricts = [
    'wuyi-huangxing',
    'pozi-taiping',
    'xiangjiang-haixin-dufu',
    'yuelu-lushannan',
    'hexi-fisherman-binjiang',
    'meixihu',
    'dongtang-houjiatang',
  ];
  for (const id of expectedMappedDistricts) {
    const d = byDistrictId.get(id);
    assert.ok(d, `district ${id} exists`);
    assert.equal(d.coordinateSource, 'poi-world', `district ${id} should resolve from poi-world`);
    assert.ok(d.anchorPoi && realPoiById.has(d.anchorPoi.id), `district ${id} anchor comes from pois.json`);
    const realAnchor = realPoiById.get(d.anchorPoi.id);
    assert.equal(d.world.x, realAnchor.world.x);
    assert.equal(d.world.z, realAnchor.world.z);
    assert.ok(d.matchedPoiCount >= 1, `district ${id} should align at least 1 real POI`);

    // 校验每一条代表 POI 的名称与坐标均 100% 真实出自 data/pois.json
    for (const rep of d.representativePois) {
      const orig = realPoiById.get(rep.id);
      assert.ok(orig, `representative POI ${rep.id} must exist in pois.json`);
      assert.equal(rep.name, orig.name);
      assert.equal(rep.world.x, orig.world.x);
      assert.equal(rep.world.z, orig.world.z);
      assert.equal(rep.coordinateSource, 'poi-world');
    }
  }

  // 五一广场商圈应诚实记录国金中心、黄兴南路步行街等在 pois.json 中无坐标的记录
  const wuyi = byDistrictId.get('wuyi-huangxing');
  assert.equal(wuyi.anchorPoi.name, '五一广场');
  const wuyiUnmappedNames = wuyi.matchedUnmappedPois.map((p) => p.name);
  assert.ok(wuyiUnmappedNames.includes('国金中心'));
  assert.ok(wuyiUnmappedNames.includes('黄兴南路步行街'));

  // 东塘/侯家塘商圈在 pois.json 中真实命中「长沙摩天轮」坐标
  const dongtang = byDistrictId.get('dongtang-houjiatang');
  assert.equal(dongtang.anchorPoi.name, '长沙摩天轮');

  // 万家丽商圈在当前 pois.json 无测绘记录，必须显式返回 unmapped 且绝不伪造坐标
  const wanjiali = byDistrictId.get('wanjiali');
  assert.equal(wanjiali.coordinateSource, 'unmapped');
  assert.equal(wanjiali.world, null);
  assert.equal(wanjiali.position, null);
  assert.equal(wanjiali.anchorPoi, null);
  assert.equal(wanjiali.matchedPoiCount, 0);

  // 国金中心在 pois.json 中有记录但 world: null，因此商场必须显式返回 unmapped 且记录 matchedUnmappedPois
  const ifsMall = byMallId.get('changsha-ifs');
  assert.equal(ifsMall.coordinateSource, 'unmapped');
  assert.equal(ifsMall.world, null);
  assert.equal(ifsMall.position, null);
  assert.ok(ifsMall.matchedUnmappedPois.some((p) => p.name === '国金中心'));

  // 渔人码头在 pois.json 中有实测坐标，对应商场群应成功对齐
  const fishermanMall = byMallId.get('fisherman-wharf-binjiang');
  assert.equal(fishermanMall.coordinateSource, 'poi-world');
  assert.equal(fishermanMall.anchorPoi.name, '长沙渔人码头旅游景区');
  assert.ok(fishermanMall.matchedPoiCount >= 1);
});

test('OSM 商业门店空间对齐：按 maxMallRadiusM 精准归组并生成楼层分布视图', () => {
  const samplePois = [
    // IFS 锚点与周边真实业态门店（仅用于验证算法，坐标为测试局部样本）
    { id: 'osm-ifs', name: '长沙国金中心IFS', category: '商场', world: { x: 1000, z: 2000 } },
    { id: 'osm-ifs-tea', name: '茶颜悦色(国金店)', category: '茶饮', world: { x: 1020, z: 2015 } },
    { id: 'osm-ifs-super', name: 'Ole精品超市', category: '超市', world: { x: 990, z: 1980 } },
    { id: 'osm-ifs-book', name: '西西弗书店', category: '书店', world: { x: 1035, z: 2010 } },
    { id: 'osm-ifs-dining', name: '费大厨辣椒炒肉', category: '湘菜餐厅', world: { x: 1010, z: 2040 } },
    { id: 'osm-ifs-cinema', name: '百丽宫影城', category: '电影院', world: { x: 1050, z: 2050 } },
    { id: 'osm-ifs-far', name: '五一周边老字号米粉店', category: '小吃', world: { x: 1260, z: 2000 } }, // 260m > 120m
    // 万家丽锚点与门店
    { id: 'osm-wjl', name: '万家丽国际购物广场', category: '购物广场', world: { x: 5000, z: 5000 } },
    { id: 'osm-wjl-snack', name: '万家丽地下臭豆腐档口', category: '小吃', world: { x: 5040, z: 5020 } },
  ];

  const aligned = alignRealDistrictAndMallPois({ pois: samplePois, maxMallRadiusM: 120 });
  const ifs = aligned.malls.find((m) => m.id === 'changsha-ifs');
  const wjl = aligned.malls.find((m) => m.id === 'wanjiali-international-mall');
  const wuyi = aligned.districts.find((d) => d.id === 'wuyi-huangxing');
  const wanjialiDistrict = aligned.districts.find((d) => d.id === 'wanjiali');

  assert.equal(ifs.coordinateSource, 'poi-world');
  assert.equal(ifs.matchedPoiCount, 6); // 锚点 + 5 家 <= 120m 门店，排除 260m 外米粉店
  assert.equal(ifs.matchedStoreCount, 6);
  assert.equal(ifs.representativeStores.some((s) => s.id === 'osm-ifs-far'), false);

  const floorMap = new Map(ifs.floorDistribution.map((f) => [f.level, f]));
  assert.equal(floorMap.get('B2').matchedStoreCount, 1); // Ole精品超市
  assert.equal(floorMap.get('B1').matchedStoreCount, 1); // 茶颜悦色
  assert.equal(floorMap.get('1F').matchedStoreCount, 1); // IFS mall 锚点
  assert.equal(floorMap.get('3F').matchedStoreCount, 1); // 西西弗书店 (3F categories 含 bookstore)
  assert.equal(floorMap.get('5F').matchedStoreCount, 1); // 费大厨
  assert.equal(floorMap.get('6F').matchedStoreCount, 1); // 百丽宫影城

  // 260m 外的米粉店虽超出商场 120m 半径，但仍落入五一商圈默认 900m 半径内
  assert.equal(wuyi.coordinateSource, 'poi-world');
  assert.equal(wuyi.matchedPoiCount, 7);
  assert.ok(wuyi.representativePois.some((p) => p.id === 'osm-ifs-far'));

  assert.equal(wjl.coordinateSource, 'poi-world');
  assert.equal(wjl.matchedPoiCount, 2);
  assert.equal(wanjialiDistrict.coordinateSource, 'poi-world');
  assert.equal(wanjialiDistrict.matchedPoiCount, 2);
});

test('支持使用 worldManifest.origin 对仅有真实 lon/lat 的 POI 进行平面投影并诚实标注来源', () => {
  // 使用真实 pois.json 中五一广场的 position（去掉 world 字段）验证投影一致性
  const realWuyi = realPoisJson.records.find((r) => r.name === '五一广场');
  assert.ok(realWuyi?.position && realWuyi?.world);

  const positionOnlyPoi = {
    id: realWuyi.id,
    name: realWuyi.name,
    category: realWuyi.category,
    position: { ...realWuyi.position },
  };

  // 不提供 worldManifest 时，仅有 position 无法算平面米距离，商圈保持 unmapped
  const withoutManifest = alignRealDistrictAndMallPois({ pois: [positionOnlyPoi] });
  assert.equal(withoutManifest.districts.find((d) => d.id === 'wuyi-huangxing').coordinateSource, 'unmapped');

  // 提供真实 worldManifest 时，诚实投影并标注 poi-position-projected
  const withManifest = alignRealDistrictAndMallPois({
    pois: [positionOnlyPoi],
    worldManifest: realWorldManifest,
  });
  const wuyi = withManifest.districts.find((d) => d.id === 'wuyi-huangxing');
  assert.equal(wuyi.coordinateSource, 'poi-position-projected');
  assert.ok(Math.abs(wuyi.world.x - realWuyi.world.x) < 15);
  assert.ok(Math.abs(wuyi.world.z - realWuyi.world.z) < 15);
});

test('非法与边界输入容错且不抛出异常', () => {
  const emptyRes = alignRealDistrictAndMallPois();
  assert.equal(emptyRes.summary.totalInputPois, 0);
  assert.equal(emptyRes.summary.mappedDistricts, 0);
  assert.equal(emptyRes.summary.mappedMalls, 0);
  assert.equal(emptyRes.maxMallRadiusM, 120);

  for (const badOptions of [null, undefined, 'invalid', 123, false]) {
    const safeRes = alignRealDistrictAndMallPois(badOptions);
    assert.equal(safeRes.summary.totalInputPois, 0);
    assert.equal(safeRes.summary.mappedDistricts, 0);
    assert.equal(safeRes.summary.mappedMalls, 0);
    assert.equal(safeRes.maxMallRadiusM, 120);
  }

  const dirtyRes = alignRealDistrictAndMallPois({
    pois: [
      null,
      undefined,
      42,
      {},
      { name: '   ' },
      { id: 'bad-coord', name: '国金中心', world: { x: NaN, z: Infinity } },
    ],
    maxMallRadiusM: -50,
    maxDistrictRadiusM: Number.NaN,
  });
  assert.equal(dirtyRes.summary.totalInputPois, 6);
  assert.equal(dirtyRes.summary.validInputPois, 1);
  assert.equal(dirtyRes.summary.invalidInputPois, 5);
  assert.equal(dirtyRes.summary.mappedDistricts, 0);
  assert.equal(dirtyRes.maxMallRadiusM, 120);

  assert.equal(classifyPoiCommercialCategory(null), 'other');
  assert.equal(classifyPoiCommercialCategory({ name: '老长沙臭豆腐' }), 'snack');
  assert.equal(classifyPoiCommercialCategory({ name: '岳麓书社书店' }), 'bookstore');
  assert.equal(classifyPoiCommercialCategory({ name: '万达影城' }), 'cinema');
});

test('红线守卫：零 PointLight、零 requestAnimationFrame、零伪造经纬度、零游客打卡/明信片/印章/教程话术', () => {
  const source = fs.readFileSync(MODULE_PATH, 'utf8');

  assert.equal(/PointLight/.test(source), false, 'must not contain PointLight');
  assert.equal(/requestAnimationFrame/.test(source), false, 'must not contain requestAnimationFrame');
  assert.equal(/打卡|明信片|印章|新手引导|新手教程|强制教程/.test(source), false, 'must not contain forbidden tourist/tutorial copy');

  // 严禁在模块源码中硬编码长沙经纬度（如 112.x / 113.x / 28.x）
  assert.equal(/\b112\.\d{2,}/.test(source), false, 'must not hardcode Changsha longitude 112.xx');
  assert.equal(/\b113\.\d{2,}/.test(source), false, 'must not hardcode Changsha longitude 113.xx');
  assert.equal(/\b28\.\d{2,}/.test(source), false, 'must not hardcode Changsha latitude 28.xx');
});
