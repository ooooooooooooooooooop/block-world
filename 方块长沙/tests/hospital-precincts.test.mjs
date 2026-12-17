import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';

import { WUYI } from '../src/wuyi-data.mjs';
import {
  HOSPITAL_PRECINCTS,
  AMBULANCE_CLEARANCE_STANDARDS,
  ACCESSIBLE_RAMP_STANDARDS,
  listHospitalPrecincts,
  findNearestHospital,
  validateEmergencyClearance,
} from '../src/hospital-precincts.mjs';
import {
  HOSPITAL_FACILITY_KINDS,
  HOSPITAL_FACILITY_SPECS,
  HOSPITAL_CONVENIENCE_CATALOG,
  listHospitalServices,
  getHospitalServiceById,
  calculateServiceOrderTotal,
  createHospitalFacilityKit,
} from '../src/hospital-facilities.mjs';

test('3 类院区节点完整且诚实标注 OSM 锚点与 authored-local estimated 标记', () => {
  const precincts = listHospitalPrecincts();
  assert.ok(precincts.length >= 3);

  const categories = new Set(precincts.map((p) => p.category));
  assert.ok(categories.has('specialty-dental'));
  assert.ok(categories.has('general-hospital'));
  assert.ok(categories.has('community-health-station'));

  // 五一广场口腔专科院区锚定 OSM building 273260415
  const dental = precincts.find((p) => p.id === 'wuyi-stomatological-hospital');
  assert.ok(dental);
  assert.equal(dental.osmBuildingId, '273260415');
  assert.equal(dental.sourceType, 'osm-building');
  assert.equal(dental.estimated, false);
  assert.deepEqual(dental.footprintPolygon, WUYI.features['273260415'].polygon);

  // OSM 273260415 院区内部的本地急诊/设施布局必须单独显式标注 estimated: true 与 sourceType: 'authored-local'
  assert.ok(dental.emergencyLayout, 'OSM 273260415 必须包含 emergencyLayout 布局对象');
  assert.equal(dental.emergencyLayout.sourceType, 'authored-local');
  assert.equal(dental.emergencyLayout.estimated, true);
  assert.equal(dental.mainEntrance.sourceType, 'authored-local');
  assert.equal(dental.mainEntrance.estimated, true);
  assert.equal(dental.ambulanceBay.sourceType, 'authored-local');
  assert.equal(dental.ambulanceBay.estimated, true);
  assert.equal(dental.emergencyCrossSign.sourceType, 'authored-local');
  assert.equal(dental.emergencyCrossSign.estimated, true);
  for (const ramp of dental.accessibleRamps) {
    assert.equal(ramp.sourceType, 'authored-local');
    assert.equal(ramp.estimated, true);
  }
  for (const bollard of dental.bollards) {
    assert.equal(bollard.sourceType, 'authored-local');
    assert.equal(bollard.estimated, true);
  }
  for (const obs of dental.obstacles) {
    assert.equal(obs.sourceType, 'authored-local');
    assert.equal(obs.estimated, true);
  }
  assert.ok(dental.facilities.length > 0);
  for (const fac of dental.facilities) {
    assert.equal(fac.sourceType, 'authored-local', `${fac.id} 必须标注 authored-local`);
    assert.equal(fac.estimated, true, `${fac.id} 必须标注 estimated: true`);
  }

  // 其余综合医院与街坊社区卫生服务站必须显式标注 sourceType: 'authored-local', estimated: true
  const nonOsm = precincts.filter((p) => p.id !== 'wuyi-stomatological-hospital');
  assert.ok(nonOsm.length >= 2);
  for (const p of nonOsm) {
    assert.equal(p.sourceType, 'authored-local', `${p.id} 必须标注 authored-local`);
    assert.equal(p.estimated, true, `${p.id} 必须标注 estimated: true`);
    assert.equal(p.osmBuildingId, null);
  }
});

test('所有内置院区默认通过急诊泊位、坡道（<=1:12）、防撞柱与自发光标识净空校验', () => {
  for (const precinct of HOSPITAL_PRECINCTS) {
    const result = validateEmergencyClearance(precinct);
    assert.equal(result.valid, true, `${precinct.id} 校验失败: ${JSON.stringify(result.issues)}`);
    assert.equal(result.checks.ambulanceBay, true);
    assert.equal(result.checks.ramps, true);
    assert.equal(result.checks.bollards, true);
    assert.equal(result.checks.signage, true);
    assert.equal(precinct.emergencyCrossSign.emissive, true);
    assert.equal(precinct.emergencyCrossSign.pointLightCount, 0);
  }
});

test('validateEmergencyClearance 精确拦截救护车泊位净空不足、石墩/长椅阻挡与坡道超限', () => {
  const base = structuredClone(HOSPITAL_PRECINCTS.find((p) => p.id === 'xiangjiang-general-hospital'));

  // 1. 救护车泊位宽度不足 3.5m
  const narrowBay = structuredClone(base);
  narrowBay.ambulanceBay.clearanceWidthMeters = 3.1;
  const r1 = validateEmergencyClearance(narrowBay);
  assert.equal(r1.valid, false);
  assert.equal(r1.checks.ambulanceBay, false);
  assert.ok(r1.issues.some((i) => i.code === 'BAY_WIDTH_TOO_NARROW'));

  // 2. 救护车泊位高度不足 3.2m
  const lowBay = structuredClone(base);
  lowBay.ambulanceBay.clearanceHeightMeters = 2.8;
  const r2 = validateEmergencyClearance(lowBay);
  assert.equal(r2.valid, false);
  assert.ok(r2.issues.some((i) => i.code === 'BAY_HEIGHT_TOO_LOW'));

  // 3. 石墩侵入救护车泊位矩形
  const stoneBlocked = structuredClone(base);
  stoneBlocked.obstacles.push({
    id: 'blocking-stone-pier',
    kind: 'stone-pier',
    label: '违规石墩',
    x: stoneBlocked.ambulanceBay.centerX,
    z: stoneBlocked.ambulanceBay.centerZ,
    radius: 0.4,
  });
  const r3 = validateEmergencyClearance(stoneBlocked);
  assert.equal(r3.valid, false);
  assert.equal(r3.checks.ambulanceBay, false);
  assert.ok(r3.issues.some((i) => i.code === 'AMBULANCE_BAY_BLOCKED'));

  // 4. 长椅侵入救护车泊位边缘缓冲
  const benchBlocked = structuredClone(base);
  benchBlocked.obstacles.push({
    id: 'blocking-bench',
    kind: 'bench',
    label: '违规候诊长椅',
    x: benchBlocked.ambulanceBay.centerX + 1.8,
    z: benchBlocked.ambulanceBay.centerZ,
    width: 1.8,
    depth: 0.55,
  });
  const r4 = validateEmergencyClearance(benchBlocked);
  assert.equal(r4.valid, false);
  assert.ok(r4.issues.some((i) => i.code === 'AMBULANCE_BAY_BLOCKED'));

  // 5. 无障碍缓坡道坡度超过 1:12（如 1:8）
  const steepRamp = structuredClone(base);
  steepRamp.accessibleRamps[0].riseMeters = 1.0;
  steepRamp.accessibleRamps[0].runMeters = 8.0; // 1:8 > 1:12
  const r5 = validateEmergencyClearance(steepRamp);
  assert.equal(r5.valid, false);
  assert.equal(r5.checks.ramps, false);
  assert.ok(r5.issues.some((i) => i.code === 'RAMP_SLOPE_EXCEEDED'));

  // 6. 坡道净宽不足 1.2m
  const narrowRamp = structuredClone(base);
  narrowRamp.accessibleRamps[0].widthMeters = 0.9;
  const r6 = validateEmergencyClearance(narrowRamp);
  assert.equal(r6.valid, false);
  assert.ok(r6.issues.some((i) => i.code === 'RAMP_WIDTH_TOO_NARROW'));

  // 7. 坡道起终点重合（水平长度为 0）必须拦截（即使 runMeters 字段仍为正数）
  const zeroRunRamp = structuredClone(base);
  zeroRunRamp.accessibleRamps[0].end = { ...zeroRunRamp.accessibleRamps[0].start };
  const r7 = validateEmergencyClearance(zeroRunRamp);
  assert.equal(r7.valid, false);
  assert.equal(r7.checks.ramps, false);
  assert.ok(r7.issues.some((i) => i.code === 'INVALID_RAMP_GEOMETRY'));

  // 8. AED 立柱等院区设施放置在救护车泊位中心必须拦截
  const aedInBay = structuredClone(base);
  aedInBay.facilities.push({
    id: 'bad-aed-in-bay',
    kind: 'aed-pillar',
    x: aedInBay.ambulanceBay.centerX,
    z: aedInBay.ambulanceBay.centerZ,
    yaw: 0,
  });
  const r8 = validateEmergencyClearance(aedInBay);
  assert.equal(r8.valid, false);
  assert.equal(r8.checks.ambulanceBay, false);
  assert.ok(r8.issues.some((i) => i.code === 'AMBULANCE_BAY_BLOCKED' && i.targetId === 'bad-aed-in-bay'));

  // 8b. 院区设施侵入无障碍坡道也必须拦截
  const signOnRamp = structuredClone(base);
  const ramp0 = signOnRamp.accessibleRamps[0];
  signOnRamp.facilities.push({
    id: 'bad-sign-on-ramp',
    kind: 'medical-signage',
    x: (ramp0.start.x + ramp0.end.x) / 2,
    z: (ramp0.start.z + ramp0.end.z) / 2,
    yaw: 0,
  });
  const r8b = validateEmergencyClearance(signOnRamp);
  assert.equal(r8b.valid, false);
  assert.equal(r8b.checks.ramps, false);
  assert.ok(r8b.issues.some((i) => i.code === 'RAMP_BLOCKED' && i.targetId === 'bad-sign-on-ramp'));

  // 9. 净空宽度/长度/高度为 NaN / Infinity / 0 / 负数时必须严格拦截（严禁静默回退）
  const invalidDimensionCases = [
    ['clearanceWidthMeters', NaN],
    ['clearanceWidthMeters', Infinity],
    ['clearanceWidthMeters', -4],
    ['clearanceWidthMeters', 0],
    ['clearanceLengthMeters', NaN],
    ['clearanceLengthMeters', -9],
    ['clearanceHeightMeters', NaN],
    ['clearanceHeightMeters', Infinity],
    ['clearanceHeightMeters', -3.5],
    ['width', NaN],
    ['length', -1],
  ];
  for (const [field, badVal] of invalidDimensionCases) {
    const mutated = structuredClone(base);
    mutated.ambulanceBay[field] = badVal;
    const res = validateEmergencyClearance(mutated);
    assert.equal(res.valid, false, `${field}=${String(badVal)} 必须被拦截`);
    assert.equal(res.checks.ambulanceBay, false, `${field}=${String(badVal)} ambulanceBay 必须为 false`);
    assert.ok(res.issues.some((i) => i.code === 'INVALID_BAY_DIMENSIONS'));
  }

  // 验证标准常量
  assert.equal(AMBULANCE_CLEARANCE_STANDARDS.minWidthMeters, 3.5);
  assert.equal(AMBULANCE_CLEARANCE_STANDARDS.minHeightMeters, 3.2);
  assert.ok(Math.abs(ACCESSIBLE_RAMP_STANDARDS.maxSlopeRatio - 1 / 12) < 1e-10);
});

test('findNearestHospital 正常检索与半径过滤', () => {
  const hit = findNearestHospital({ x: -2630, z: 112 }, 100);
  assert.ok(hit);
  assert.equal(hit.precinct.id, 'wuyi-stomatological-hospital');
  assert.ok(hit.distanceMeters < 5);

  const hitArray = findNearestHospital([-2925, 0, -135], 50);
  assert.ok(hitArray);
  assert.equal(hitArray.precinct.id, 'taiping-community-health-station');

  const outOfRange = findNearestHospital({ x: 0, z: 0 }, 100);
  assert.equal(outOfRange, null);
});

test('9 类医院便民设施构件均可精细构建，0 PointLight，无 rAF，dispose() 幂等零残留', () => {
  assert.equal(HOSPITAL_FACILITY_KINDS.length, 9);

  // 确认源码中严禁引入 requestAnimationFrame 与 PointLight
  const precinctsSrc = fs.readFileSync(new URL('../src/hospital-precincts.mjs', import.meta.url), 'utf8');
  const facilitiesSrc = fs.readFileSync(new URL('../src/hospital-facilities.mjs', import.meta.url), 'utf8');
  for (const src of [precinctsSrc, facilitiesSrc]) {
    assert.equal(/\brequestAnimationFrame\s*\(/.test(src), false, '严禁调用 requestAnimationFrame');
    assert.equal(/\bnew\s+THREE\.PointLight\b/.test(src), false, '严禁创建 PointLight');
  }

  const kit = createHospitalFacilityKit();
  const root = new THREE.Group();

  for (const kind of HOSPITAL_FACILITY_KINDS) {
    assert.ok(HOSPITAL_FACILITY_SPECS[kind], `缺少设施规格: ${kind}`);
    const g = kit.buildFacility(kind);
    assert.ok(g instanceof THREE.Group, `${kind} 应返回 THREE.Group`);
    assert.ok(g.children.length >= 4, `${kind} 必须为多部件精细构件，拒绝单盒毛坯`);
    root.add(g);
  }

  for (const precinct of HOSPITAL_PRECINCTS) {
    const pGroup = kit.buildPrecinctGroup(precinct);
    assert.ok(pGroup instanceof THREE.Group);
    root.add(pGroup);
  }

  let pointLightCount = 0;
  let emissiveMeshCount = 0;
  const instancedMeshes = [];
  root.traverse((obj) => {
    if (obj.isPointLight || obj.type === 'PointLight') {
      pointLightCount += 1;
    }
    if (obj.isMesh && obj.material && obj.material.emissive && obj.material.emissiveIntensity > 0) {
      emissiveMeshCount += 1;
    }
    if (obj.isInstancedMesh) {
      instancedMeshes.push(obj);
    }
  });

  assert.equal(pointLightCount, 0, 'PointLight 新增数量必须严格为 0');
  assert.ok(emissiveMeshCount > 0, '夜间急诊红十字/医疗蓝导视应启用 emissive 自发光');
  assert.equal(instancedMeshes.length, HOSPITAL_PRECINCTS.length, '每个院区应创建防撞柱 InstancedMesh');
  assert.ok(kit.stats().geometryCount > 0);
  assert.ok(kit.stats().materialCount > 0);
  assert.equal(kit.stats().instancedMeshCount, HOSPITAL_PRECINCTS.length);

  // 监测防撞柱 InstancedMesh.dispose() 调用次数
  const instancedDisposeCalls = new Map();
  for (const inst of instancedMeshes) {
    instancedDisposeCalls.set(inst, 0);
    const origDispose = inst.dispose.bind(inst);
    inst.dispose = () => {
      instancedDisposeCalls.set(inst, instancedDisposeCalls.get(inst) + 1);
      origDispose();
    };
  }

  // 幂等 dispose() 校验：材质、几何体、InstancedMesh、场景子节点全部零残留
  kit.dispose();
  assert.equal(kit.disposed, true);
  assert.equal(kit.stats().geometryCount, 0);
  assert.equal(kit.stats().materialCount, 0, 'dispose() 后材质引用数必须严格为 0');
  assert.equal(kit.stats().instancedMeshCount, 0, 'dispose() 后 InstancedMesh 引用数必须严格为 0');
  assert.equal(kit.stats().instanceCount, 0);
  assert.equal(root.children.length, 0, 'dispose() 后应清空并解绑已构建的场景子节点');
  for (const inst of instancedMeshes) {
    assert.equal(instancedDisposeCalls.get(inst), 1, '每个防撞柱 InstancedMesh 必须被释放恰好一次');
  }
  assert.equal(kit.buildFacility('aed-pillar'), null);
  assert.equal(kit.buildPrecinctGroup(HOSPITAL_PRECINCTS[0]), null);
  assert.doesNotThrow(() => kit.dispose());
  for (const inst of instancedMeshes) {
    assert.equal(instancedDisposeCalls.get(inst), 1, '重复 dispose() 必须幂等，不得二次释放');
  }
});

test('1:1 现实长沙物价便民服务与商品目录定价准确且无惩罚机制', () => {
  const expectedPrices = new Map([
    ['医用外科口罩包', 5],
    ['创可贴与碘伏棉签', 6],
    ['清凉油/风油精', 8],
    ['藿香正气水', 12],
    ['社区基础体检/量血压', 15],
    ['便民轮椅临时借用', 0],
  ]);

  assert.equal(HOSPITAL_CONVENIENCE_CATALOG.length, expectedPrices.size);
  for (const item of HOSPITAL_CONVENIENCE_CATALOG) {
    assert.equal(Number.isInteger(item.price), true, `${item.name} 必须为整数定价`);
    assert.equal(item.price, expectedPrices.get(item.name));
    assert.equal(item.punitive, false);
  }

  const order = calculateServiceOrderTotal([
    { id: 'surgical-mask-pack', quantity: 2 },
    { id: 'huoxiang-zhengqi', quantity: 1 },
    { id: 'wheelchair-free-loan', quantity: 1 },
  ]);
  assert.ok(order);
  assert.equal(order.totalCoins, 5 * 2 + 12 + 0);
  assert.equal(getHospitalServiceById('basic-blood-pressure-check')?.price, 15);
  assert.equal(listHospitalServices({ free: true }).length, 1);
});

test('所有对外函数对 null / 非对象 / NaN / Infinity 入参严格防御且不抛 TypeError', () => {
  const badInputs = [null, undefined, 0, NaN, Infinity, -Infinity, 'str', true, [], {}, { x: NaN, z: 10 }, { x: 10, z: Infinity }];

  assert.doesNotThrow(() => {
    for (const bad of badInputs) {
      listHospitalPrecincts(bad);
      assert.equal(findNearestHospital(bad), null);
      const rRadius = findNearestHospital({ x: -2630, z: 112 }, bad);
      if (bad === undefined || bad === Infinity) {
        assert.equal(rRadius?.precinct?.id, 'wuyi-stomatological-hospital');
      } else {
        assert.equal(rRadius, null);
      }
      const valRes = validateEmergencyClearance(bad);
      assert.equal(valRes.valid, false);
      listHospitalServices(bad);
      assert.equal(getHospitalServiceById(bad), null);
      assert.equal(calculateServiceOrderTotal(bad), null);
    }
    assert.equal(calculateServiceOrderTotal([{ id: 'surgical-mask-pack', quantity: NaN }]), null);
    assert.equal(calculateServiceOrderTotal([{ id: 'surgical-mask-pack', quantity: 0 }]), null);
    assert.equal(calculateServiceOrderTotal([null]), null);

    const kit = createHospitalFacilityKit();
    assert.equal(kit.buildFacility(null), null);
    assert.equal(kit.buildFacility('non-existent'), null);
    assert.equal(kit.buildPrecinctGroup(null), null);
    kit.dispose();
  });
});
