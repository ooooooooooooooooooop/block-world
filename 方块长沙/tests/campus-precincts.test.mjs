import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import poisData from '../data/pois.json' with { type: 'json' };
import { compileBuildingAppearance } from '../src/building-appearance.mjs';
import {
  CAMPUS_PRECINCTS,
  listCampusPrecincts,
  getCampusPrecinct,
  findNearestCampus,
  isInsideCampusZone,
  getCampusScheduleMood,
  validateCampusLayout,
} from '../src/campus-precincts.mjs';
import {
  CAMPUS_CANTEEN_MENU,
  CAMPUS_SHOP_CATALOG,
  FACILITY_KINDS,
  listCanteenMenu,
  listCampusShopItems,
  quoteCampusPurchase,
  buildFacilityBlueprint,
  createCampusFacilityDescriptors,
  buildCampusFacilities,
} from '../src/campus-facilities.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const EXPECTED_POI_IDS = [
  'osm-node-3933408807',
  'osm-node-12082074791',
  'osm-node-4619022539',
  'osm-node-5344997561',
  'osm-way-382796824',
  'osm-node-9954538711',
];

const poiMap = new Map(poisData.records.map(r => [r.id, r]));

test('校园片区真实锚定 data/pois.json 坐标且覆盖全部 6 个已核实校园 POI', () => {
  const precincts = listCampusPrecincts();
  assert.ok(precincts.length >= 3, '至少覆盖 3 个真实锚定校园片区');
  assert.equal(precincts, CAMPUS_PRECINCTS);

  const referencedPoiIds = new Set();
  for (const precinct of precincts) {
    assert.equal(precinct.sourceType, 'authored-local');
    assert.equal(precinct.estimated, true);
    assert.equal(precinct.openAccess, true);
    assert.equal(precinct.unlockRequired, false);
    assert.equal(precinct.gateRestriction, 'none');

    const primaryPoi = poiMap.get(precinct.poiId);
    assert.ok(primaryPoi, `主锚点 ${precinct.poiId} 必须存在于 data/pois.json`);
    assert.deepEqual(precinct.anchorWorld, primaryPoi.world);
    referencedPoiIds.add(precinct.poiId);

    for (const sub of precinct.subAnchors) {
      const subPoi = poiMap.get(sub.poiId);
      assert.ok(subPoi, `关联锚点 ${sub.poiId} 必须存在于 data/pois.json`);
      assert.deepEqual(sub.anchorWorld, subPoi.world);
      referencedPoiIds.add(sub.poiId);
    }
  }

  for (const id of EXPECTED_POI_IDS) {
    assert.ok(referencedPoiIds.has(id), `应包含已核实校园 POI: ${id}`);
  }
});

test('校园建筑立面完全兼容 building-appearance.mjs 且全部显式标注 authored-local + estimated', () => {
  const requiredBuildingKinds = new Set([
    'teaching-building',
    'canteen',
    'campus-shop',
    'sports-equipment-room',
    'guardhouse',
  ]);
  const requiredZoneKinds = [
    'track-field',
    'basketball-courts',
    'fitness-bar-area',
    'bike-shed',
    'blackboard-plaza',
    'flag-platform',
  ];

  for (const precinct of listCampusPrecincts()) {
    const bKinds = new Set(precinct.buildings.map(b => b.kind));
    for (const k of requiredBuildingKinds) {
      assert.ok(bKinds.has(k), `${precinct.id} 缺少建筑类型 ${k}`);
    }
    assert.ok(
      bKinds.has('library') || bKinds.has('history-hall'),
      `${precinct.id} 需包含图书馆或校史馆`,
    );

    for (const b of precinct.buildings) {
      assert.equal(b.sourceType, 'authored-local');
      assert.equal(b.estimated, true);
      assert.equal(b.openAccess, true, `${precinct.id}:${b.id} 必须显式 openAccess === true`);
      assert.equal(b.unlockRequired, false, `${precinct.id}:${b.id} 必须显式 unlockRequired === false`);
      assert.ok(b.footprint.width > 0 && b.footprint.depth > 0 && b.heightMeters > 0);

      const compiled = compileBuildingAppearance(b.appearance, {
        baseMeters: 0,
        topMeters: b.heightMeters,
      });
      assert.equal(compiled.source, 'authored-local');
      assert.equal(compiled.dimensionsEstimated, true);
      assert.ok(compiled.bands.length >= 3);
      assert.equal(compiled.bands[0].minHeight, 0);
      assert.ok(Math.abs(compiled.bands.at(-1).maxHeight - b.heightMeters) < 1e-6);
    }

    const zKinds = new Set(precinct.zones.map(z => z.kind));
    for (const zk of requiredZoneKinds) {
      assert.ok(zKinds.has(zk), `${precinct.id} 缺少功能区 ${zk}`);
    }
    for (const z of precinct.zones) {
      assert.equal(z.sourceType, 'authored-local');
      assert.equal(z.estimated, true);
      assert.equal(z.openAccess, true, `${precinct.id}:${z.id} 必须显式 openAccess === true`);
      assert.equal(z.unlockRequired, false, `${precinct.id}:${z.id} 必须显式 unlockRequired === false`);
      assert.ok(z.width > 0 && z.depth > 0);
    }
  }
});

test('所有校园片区内部建筑与功能区无负尺寸、无重叠、满足净空要求', () => {
  for (const precinct of listCampusPrecincts()) {
    const result = validateCampusLayout(precinct, 2.0);
    assert.equal(result.ok, true, `${precinct.id} 布局冲突: ${result.issues.join(', ')}`);
  }
});

function computeDescriptorWorldXZBounds(desc) {
  const parentMatrix = new THREE.Matrix4();
  const localMatrix = new THREE.Matrix4();
  const worldMatrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  pos.set(desc.worldPosition.x, desc.worldPosition.y ?? 0, desc.worldPosition.z);
  euler.set(0, desc.yaw ?? 0, 0);
  quat.setFromEuler(euler);
  scale.set(1, 1, 1);
  parentMatrix.compose(pos, quat, scale);

  const unitBox = new THREE.Box3(
    new THREE.Vector3(-0.5, -0.5, -0.5),
    new THREE.Vector3(0.5, 0.5, 0.5),
  );
  const totalBox = new THREE.Box3();
  const partBox = new THREE.Box3();

  for (const part of desc.blueprint?.parts ?? []) {
    const [px, py, pz] = part.position;
    const [rx, ry, rz] = part.rotation ?? [0, 0, 0];
    pos.set(px, py, pz);
    euler.set(rx, ry, rz);
    quat.setFromEuler(euler);
    if (part.shape === 'cylinder') {
      const [rTop, rBot, h] = part.size;
      const d = Math.max(rTop, rBot) * 2;
      scale.set(d, h, d);
    } else {
      const [sx, sy, sz] = part.size;
      scale.set(sx, sy, sz);
    }
    localMatrix.compose(pos, quat, scale);
    worldMatrix.multiplyMatrices(parentMatrix, localMatrix);
    partBox.copy(unitBox).applyMatrix4(worldMatrix);
    totalBox.union(partBox);
  }

  return {
    minX: totalBox.min.x,
    maxX: totalBox.max.x,
    minZ: totalBox.min.z,
    maxZ: totalBox.max.z,
  };
}

test('田径跑道真实几何周长与标称一致（大学城至少 2 所 400m 标准跑道，300m 紧凑操场误差 < 1%）', () => {
  let university400Count = 0;

  for (const precinct of listCampusPrecincts()) {
    const trackZone = precinct.zones.find(z => z.kind === 'track-field');
    assert.ok(trackZone, `${precinct.id} 必须包含田径操场`);
    const bundle = createCampusFacilityDescriptors(precinct);
    assert.ok(bundle);
    const trackDesc = bundle.descriptors.find(d => d.blueprint?.kind === 'track-field');
    assert.ok(trackDesc, `${precinct.id} 必须生成田径场设施描述符`);

    // 从实际渲染构件（直道长度与第 1 道内沿分道线）独立反算真实几何周长
    const northStraight = trackDesc.blueprint.parts.find(p => p.role === 'track-straight-north');
    const innerLaneLine = trackDesc.blueprint.parts.find(p => p.role === 'lane-line-n-0');
    assert.ok(northStraight && innerLaneLine, `${precinct.id} 缺少直道或内道分道线构件`);

    const straightLen = northStraight.size[0];
    const innerRadius = Math.abs(innerLaneLine.position[2]);
    const lane1RunRadius = innerRadius + 0.3;
    const lane1RunPerimeter = 2 * straightLen + 2 * Math.PI * lane1RunRadius;

    const nominal = trackZone.details.trackLengthMeters;
    assert.equal(trackDesc.blueprint.geometry.nominalLengthMeters, nominal);
    assert.ok(
      Math.abs(trackDesc.blueprint.geometry.lane1PerimeterMeters - lane1RunPerimeter) < 0.05,
      `${precinct.id} 元数据周长与实体构件反算周长不一致`,
    );

    if (nominal === 400) {
      assert.ok(
        lane1RunPerimeter >= 398 && lane1RunPerimeter <= 402,
        `${precinct.id} 标称 400m 跑道实跑周长应位于 [398, 402]m，实测 ${lane1RunPerimeter.toFixed(2)}m`,
      );
      if (precinct.campusType === 'university') {
        university400Count++;
      }
    } else if (nominal === 300) {
      assert.ok(
        lane1RunPerimeter >= 298 && lane1RunPerimeter <= 302,
        `${precinct.id} 标称 300m 跑道实跑周长应位于 [298, 302]m，实测 ${lane1RunPerimeter.toFixed(2)}m`,
      );
    } else {
      assert.fail(`${precinct.id} 未知标称跑道长度: ${nominal}`);
    }
  }

  assert.ok(university400Count >= 2, `大学城片区至少 2 所拥有真实 400m 标准跑道，当前 ${university400Count}`);

  // 独立调用 buildFacilityBlueprint('track-field') 默认也应为标准 400m
  const defaultTrack = buildFacilityBlueprint('track-field');
  assert.ok(defaultTrack.geometry.lane1PerimeterMeters >= 398 && defaultTrack.geometry.lane1PerimeterMeters <= 402);
  const compactTrack = buildFacilityBlueprint('track-field', { trackLengthMeters: 300 });
  assert.ok(compactTrack.geometry.lane1PerimeterMeters >= 298 && compactTrack.geometry.lane1PerimeterMeters <= 302);
});

test('全部校园实体部件（含牌坊碑亭、教学楼外廊阶梯翼、所有建筑与功能区）精确 AABB 无重叠且满足 ≥ 2.0m 净空', () => {
  for (const precinct of listCampusPrecincts()) {
    const bundle = createCampusFacilityDescriptors(precinct);
    assert.ok(bundle);

    const entities = [];

    // 1. 全部建筑实体（教学楼合并其附着的外廊与阶梯教室翼楼部件）
    const corridorDesc = bundle.descriptors.find(d => d.blueprint?.kind === 'teaching-corridor');
    const corridorBox = corridorDesc ? computeDescriptorWorldXZBounds(corridorDesc) : null;

    for (const b of precinct.buildings) {
      const halfW = b.footprint.width / 2;
      const halfD = b.footprint.depth / 2;
      const box = {
        id: `building:${b.id}`,
        minX: b.worldCenter.x - halfW,
        maxX: b.worldCenter.x + halfW,
        minZ: b.worldCenter.z - halfD,
        maxZ: b.worldCenter.z + halfD,
      };
      if (b.kind === 'teaching-building' && corridorBox) {
        box.minX = Math.min(box.minX, corridorBox.minX);
        box.maxX = Math.max(box.maxX, corridorBox.maxX);
        box.minZ = Math.min(box.minZ, corridorBox.minZ);
        box.maxZ = Math.max(box.maxZ, corridorBox.maxZ);
      }
      entities.push(box);
    }

    // 2. 独立校门牌坊与校训碑亭（基于真实 Three.js 部件矩阵计算精确 AABB）
    const archwayDesc = bundle.descriptors.find(d => d.blueprint?.kind === 'archway');
    assert.ok(archwayDesc);
    entities.push({
      id: `facility:${archwayDesc.id}`,
      ...computeDescriptorWorldXZBounds(archwayDesc),
    });

    // 3. 全部功能区及其挂载设施（校验设施真实部件 AABB 完整落于所属功能区内，再并入全局实体列表）
    for (const z of precinct.zones) {
      const zoneBox = {
        id: `zone:${z.id}`,
        minX: z.worldCenter.x - z.width / 2,
        maxX: z.worldCenter.x + z.width / 2,
        minZ: z.worldCenter.z - z.depth / 2,
        maxZ: z.worldCenter.z + z.depth / 2,
      };
      const mountedDesc = bundle.descriptors.find(d => d.id === `${precinct.id}:${z.id}`);
      if (mountedDesc) {
        const partBounds = computeDescriptorWorldXZBounds(mountedDesc);
        assert.ok(
          partBounds.minX >= zoneBox.minX - 0.5 &&
          partBounds.maxX <= zoneBox.maxX + 0.5 &&
          partBounds.minZ >= zoneBox.minZ - 0.5 &&
          partBounds.maxZ <= zoneBox.maxZ + 0.5,
          `${precinct.id}:${z.id} 设施部件超出所属功能区边界`,
        );
        zoneBox.minX = Math.min(zoneBox.minX, partBounds.minX);
        zoneBox.maxX = Math.max(zoneBox.maxX, partBounds.maxX);
        zoneBox.minZ = Math.min(zoneBox.minZ, partBounds.minZ);
        zoneBox.maxZ = Math.max(zoneBox.maxZ, partBounds.maxZ);
      }
      entities.push(zoneBox);
    }

    // 4. 两两精确 AABB 无重叠且净空 >= 2.0m
    for (let i = 0; i < entities.length; i++) {
      for (let j = i + 1; j < entities.length; j++) {
        const a = entities[i];
        const b = entities[j];
        const gapX = Math.max(a.minX - b.maxX, b.minX - a.maxX);
        const gapZ = Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ);
        const sep = Math.max(gapX, gapZ);
        assert.ok(
          sep >= 2.0 - 1e-6,
          `${precinct.id} 实体精确 AABB 重叠或净空不足: ${a.id} vs ${b.id} (sep=${sep.toFixed(3)}m)`,
        );
      }
    }
  }
});

test('校园查询 API（findNearestCampus / isInsideCampusZone / getCampusScheduleMood）正常工作', () => {
  const hunnu = getCampusPrecinct('yuelu-hunnu');
  assert.ok(hunnu);

  const near = findNearestCampus({ x: hunnu.anchorWorld.x + 5, z: hunnu.anchorWorld.z - 3 }, 50);
  assert.ok(near);
  assert.equal(near.precinct.id, 'yuelu-hunnu');
  assert.equal(near.insidePrecinct, true);
  assert.ok(near.distanceMeters < 10);

  // 通过关联锚点（湖南师大老校门）也能命中对应大学片区
  const oldGate = poiMap.get('osm-node-12082074791');
  const nearOldGate = findNearestCampus(oldGate.world, 30);
  assert.ok(nearOldGate);
  assert.equal(nearOldGate.precinct.id, 'yuelu-hunnu');
  assert.equal(nearOldGate.nearestAnchor.poiId, 'osm-node-12082074791');

  // 超出半径返回 null
  assert.equal(findNearestCampus({ x: 99999, z: 99999 }, 100), null);

  // 功能区判定
  const track = hunnu.zones.find(z => z.kind === 'track-field');
  assert.equal(isInsideCampusZone(track.worldCenter, hunnu.id, 'track-field'), true);
  assert.equal(isInsideCampusZone(track.worldCenter, hunnu.id, 'bike-shed'), false);
  assert.equal(isInsideCampusZone(hunnu.anchorWorld, hunnu.id), true);

  // 课间铃声与时段氛围
  const morning = getCampusScheduleMood(7.2, 'yuelu-hunnu');
  assert.equal(morning.fallback, false);
  assert.equal(morning.phaseId, 'early-morning-read');
  assert.equal(morning.bellActive, true);

  const lunch = getCampusScheduleMood(12.2);
  assert.equal(lunch.phaseId, 'lunch-rush');
  assert.equal(lunch.crowdLevel, 'peak');

  const night = getCampusScheduleMood(23.5);
  assert.equal(night.phaseId, 'late-night-quiet');
  assert.equal(night.bellActive, false);

  // 跨日负小时/超 24 小时归一化
  const wrapped = getCampusScheduleMood(31.2);
  assert.equal(wrapped.phaseId, 'early-morning-read');
});

test('1:1 现实长沙高校食堂与小卖部整数定价（1 长沙币 = 1 元人民币）', () => {
  assert.equal(CAMPUS_CANTEEN_MENU.exchangeRate, 1);
  assert.equal(CAMPUS_SHOP_CATALOG.exchangeRate, 1);

  for (const item of [...listCanteenMenu(), ...listCampusShopItems()]) {
    assert.equal(Number.isInteger(item.priceYuan), true, `${item.id} 价格必须为整数`);
    assert.ok(item.priceYuan >= 1, `${item.id} 价格必须为正整数`);
    assert.equal(item.priceCoins, item.priceYuan, `${item.id} 必须严格 1:1 映射`);
  }

  // 核对关键现实标杆价位
  const vegs = listCanteenMenu('vegetable');
  assert.ok(vegs.every(v => v.priceCoins >= 2 && v.priceCoins <= 3));
  const meats = listCanteenMenu('meat');
  assert.ok(meats.every(m => m.priceCoins >= 5 && m.priceCoins <= 8));

  const combo = listCanteenMenu('combo').find(i => i.id === 'combo-two-meat-one-veg');
  assert.equal(combo?.priceCoins, 12);
  const water = listCampusShopItems('drink').find(i => i.id === 'drink-iced-water');
  assert.equal(water?.priceCoins, 2);
  const sausage = listCampusShopItems('snack').find(i => i.id === 'snack-campus-sausage');
  assert.equal(sausage?.priceCoins, 3);

  const quote = quoteCampusPurchase([
    { id: 'combo-two-meat-one-veg', qty: 1 },
    { id: 'drink-iced-water', qty: 1 },
    { id: 'snack-campus-sausage', qty: 2 },
  ]);
  assert.equal(quote.ok, true);
  assert.equal(quote.totalYuan, 20);
  assert.equal(quote.totalCoins, 20);
});

test('所有校园设施蓝图几何尺寸均为正有限数且 0 PointLight', () => {
  for (const kind of FACILITY_KINDS) {
    const bp = buildFacilityBlueprint(kind);
    assert.ok(bp, `蓝图 ${kind} 构建失败`);
    assert.equal(bp.sourceType, 'authored-local');
    assert.equal(bp.estimated, true);
    assert.equal(bp.pointLights, 0);
    assert.ok(bp.parts.length >= 8, `蓝图 ${kind} 应包含精细子构件`);
    for (const part of bp.parts) {
      assert.equal(part.position.length, 3);
      assert.equal(part.size.length, 3);
      assert.ok(part.position.every(Number.isFinite));
      assert.ok(part.size.every(v => Number.isFinite(v) && v > 0), `${kind}:${part.role} 存在非正尺寸`);
    }
  }
});

test('Three.js 校园设施构建（含 InstancedMesh 批处理、透明篮板、0 PointLight）与幂等 dispose() 零残留', () => {
  const built = buildCampusFacilities(THREE, 'yuelu-hunnu', { heightAt: () => 0 });
  assert.equal(built.ok, true);
  assert.ok(built.root instanceof THREE.Group);
  assert.equal(built.stats.pointLightCount, 0);
  assert.ok(built.stats.partCount > 150, '应包含丰富的精细校园构件实例');
  assert.ok(built.stats.instancedBatchCount > 5, '应使用 InstancedMesh 批处理共享材质构件');
  assert.ok(built.root.children.length > 0);

  let foundPointLight = 0;
  let foundTransparentBackboard = false;
  built.root.traverse(obj => {
    if (obj.isPointLight || obj.type === 'PointLight') {
      foundPointLight++;
    }
    if (obj.material && obj.material.transparent && obj.material.opacity < 0.6) {
      foundTransparentBackboard = true;
    }
  });
  assert.equal(foundPointLight, 0, '场景图内严禁出现任何 PointLight');
  assert.equal(foundTransparentBackboard, true, '篮球场应包含透明篮板材质');

  // 幂等 dispose()
  built.dispose();
  assert.equal(built.stats.disposed, true);
  assert.equal(built.root.children.length, 0);
  assert.doesNotThrow(() => built.dispose());
  assert.doesNotThrow(() => built.dispose());
});

test('所有对外函数对 null / undefined / 非对象 / NaN / Infinity 严格防御且不抛 TypeError', () => {
  const badInputs = [null, undefined, NaN, Infinity, -Infinity, '', 123, 'invalid', [], {}, { x: NaN, z: 0 }, { x: 0, z: Infinity }];

  for (const bad of badInputs) {
    assert.doesNotThrow(() => getCampusPrecinct(bad));
    assert.doesNotThrow(() => findNearestCampus(bad, bad));
    assert.doesNotThrow(() => isInsideCampusZone(bad, bad, bad));
    assert.doesNotThrow(() => getCampusScheduleMood(bad, bad));
    assert.doesNotThrow(() => validateCampusLayout(bad, bad));
    assert.doesNotThrow(() => listCanteenMenu(bad));
    assert.doesNotThrow(() => listCampusShopItems(bad));
    assert.doesNotThrow(() => quoteCampusPurchase(bad));
    assert.doesNotThrow(() => buildFacilityBlueprint(bad, bad));
    assert.doesNotThrow(() => createCampusFacilityDescriptors(bad));
    assert.doesNotThrow(() => buildCampusFacilities(bad, bad, bad));
  }

  assert.equal(findNearestCampus(null), null);
  assert.equal(findNearestCampus({ x: NaN, z: 1 }), null);
  assert.equal(findNearestCampus({ x: 0, z: 0 }, -5), null);
  assert.equal(isInsideCampusZone(null, 'yuelu-hunnu', 'track-field'), false);
  assert.equal(getCampusScheduleMood(NaN).fallback, true);
  assert.equal(quoteCampusPurchase([{ id: 'drink-iced-water', qty: NaN }]).ok, false);
  assert.equal(quoteCampusPurchase([{ id: 'drink-iced-water', qty: -1 }]).ok, false);
  assert.equal(buildCampusFacilities(null, 'yuelu-hunnu').ok, false);
  assert.equal(buildCampusFacilities(THREE, null).ok, false);

  // 含 null / 非对象元素的 zones 与 buildings 数组绝不抛 TypeError
  const malformedPrecincts = [
    { id: 'bad-zones', anchorWorld: { x: 0, y: 0, z: 0 }, zones: [null, undefined, 123, 'str', {}] },
    { id: 'bad-buildings', anchorWorld: { x: 0, y: 0, z: 0 }, buildings: [null, undefined, 42, 'bad', {}] },
    {
      id: 'bad-both',
      anchorWorld: { x: 10, y: 0, z: 20 },
      buildings: [null, { kind: 'teaching-building', worldCenter: null }],
      zones: [null, { id: 'z1', kind: 'track-field', worldCenter: null }, { id: 'z2', kind: 'flag-platform', worldCenter: { x: NaN, z: 0 } }],
    },
  ];
  for (const p of malformedPrecincts) {
    assert.doesNotThrow(() => {
      const desc = createCampusFacilityDescriptors(p);
      assert.ok(desc && Array.isArray(desc.descriptors));
    });
    assert.doesNotThrow(() => {
      const built = buildCampusFacilities(THREE, p);
      assert.equal(built.ok, true);
      built.dispose();
    });
    assert.doesNotThrow(() => {
      const layout = validateCampusLayout(p);
      assert.equal(layout.ok, false);
    });
  }
});

test('静态源码红线：严禁出现 PointLight 或 requestAnimationFrame', () => {
  for (const rel of ['src/campus-precincts.mjs', 'src/campus-facilities.mjs']) {
    const code = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    assert.equal(/\bPointLight\b/.test(code), false, `${rel} 不得引入 PointLight`);
    assert.equal(/\brequestAnimationFrame\b/.test(code), false, `${rel} 不得引入 requestAnimationFrame`);
  }
});
