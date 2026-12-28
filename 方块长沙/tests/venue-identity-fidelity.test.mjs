import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import {
  classifyRetail,
  classifyRetailKind,
  resolveRetailArchetypeId,
  COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE,
  CONVENIENCE_MART_ARCHETYPE,
} from '../src/world/retail-classifier.mjs';
import {
  computeBuildingEntrance,
  isPointInPolygon2D,
  worldToEntranceLocal,
  entranceLocalToWorld,
  ENTRANCE_BASIS,
} from '../src/world/retail-frontage.mjs';
import { createBuildingDirectory } from '../src/world/building-directory.mjs';
import {
  ARCHETYPE_IDS,
  resolveBuildingDirectory,
} from '../src/building-directory-resolver.mjs';
import {
  CHANGSHA_INTERIOR_ARCHETYPES,
  buildChangshaRoomLayout,
  verifyRoomLayoutConnectivity,
  getChangshaInteriorArchetype,
} from '../src/changsha-building-interiors.mjs';
import {
  createOsmBuildingVenueSpec,
  ensureChangshaBuildingInteriors,
  isMedicalBuilding,
} from '../src/venue-registry.mjs';
import { createVenueInstance } from '../src/venue-runtime.mjs';
import {
  buildNamedCommercialBuildingSignCandidates,
  createAlignedOsmSignGroup,
} from '../src/shopfront-kit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');

function loadJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(APP_ROOT, relPath), 'utf8'));
}

const CHUNK_3_0 = loadJson('data/chunks/-3_0.json');
const CHUNK_10_3 = loadJson('data/chunks/-10_-3.json');
const CHUNK_5_0 = loadJson('data/chunks/-5_0.json');
const REAL_POIS = loadJson('data/pois.json');

function findBuilding(chunk, id) {
  const b = chunk.buildings.find(item => String(item.id) === String(id));
  assert.ok(b, `expected building ${id} in chunk ${chunk.key}`);
  return b;
}

function polygonBBoxSpan(poly) {
  const xs = poly.map(p => p[0]);
  const zs = poly.map(p => p[1]);
  return {
    widthM: Math.round((Math.max(...xs) - Math.min(...xs)) * 10) / 10,
    depthM: Math.round((Math.max(...zs) - Math.min(...zs)) * 10) / 10,
    cx: (Math.max(...xs) + Math.min(...xs)) / 2,
    cz: (Math.max(...zs) + Math.min(...zs)) / 2,
  };
}

await ensureChangshaBuildingInteriors();

const SPRING_MALL = findBuilding(CHUNK_3_0, '645931098');
const HEIWADO_MALL = findBuilding(CHUNK_3_0, '52072595');
const XINJIAYI_MART = findBuilding(CHUNK_10_3, '656938141');
const SCENIC_MART = findBuilding(CHUNK_5_0, '1025997512');

test('retail-classifier: explicit OSM shop tags keep atomic subtype, mall/department_store never become convenience, area never overrides tag', () => {
  assert.equal(classifyRetail({ tags: { shop: 'mall' } }).retailClass, 'mall');
  assert.equal(classifyRetail({ tags: { shop: 'department_store' } }).retailClass, 'department_store');
  assert.equal(classifyRetail({ tags: { shop: 'convenience' } }).retailClass, 'convenience');
  assert.equal(classifyRetail({ tags: { shop: 'supermarket' } }).retailClass, 'supermarket');

  for (const sub of ['clothes', 'books', 'electronics', 'chemist', 'florist']) {
    const r = classifyRetail({ tags: { shop: sub } });
    assert.equal(r.retailClass, 'retail', `shop=${sub} maps to neutral retail`);
    assert.equal(r.shopSubtype, sub, `shop=${sub} atomic subtype preserved`);
    assert.notEqual(r.archetypeId, CONVENIENCE_MART_ARCHETYPE);
  }

  // Explicit mall/department_store wins even when name contains tea/noodle or 百货 words.
  assert.equal(classifyRetailKind({ tags: { shop: 'mall' }, name: '某茶颜粉面百货' }), 'mall');
  assert.equal(classifyRetailKind({ tags: { shop: 'department_store' }, name: '咖啡便利百货大楼' }), 'department_store');
  assert.equal(resolveRetailArchetypeId({ tags: { shop: 'mall' } }), COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE);

  // Large 54.1x66m convenience store must stay convenience despite mall-sized footprint.
  const martTags = XINJIAYI_MART.assetSource.tags;
  const bigMart = classifyRetail({ tags: martTags, name: XINJIAYI_MART.name, polygon: XINJIAYI_MART.polygon });
  assert.equal(bigMart.retailClass, 'convenience');
  assert.equal(bigMart.explicitShopTag, true);
  assert.equal(bigMart.basis, 'osm-shop-tag');
  assert.ok(bigMart.confidence >= 0.95);
  assert.ok(['large', 'hall'].includes(bigMart.spatialScale), 'spatialScale records large area purely as metadata');
  assert.ok(bigMart.footprint.areaM2 > 3000);

  // Generic 百货 name without shop tag -> department_store semantic at lower confidence, never convenience.
  const genericDept = classifyRetail({ name: '某某中心百货' });
  assert.equal(genericDept.retailClass, 'department_store');
  assert.equal(genericDept.basis, 'name-semantic');
  assert.ok(genericDept.confidence < bigMart.confidence);
  assert.notEqual(genericDept.retailClass, 'convenience');

  // 100% generic rules: no hardcoded brand/store-name special cases in classifier source.
  const classifierSrc = fs.readFileSync(path.join(APP_ROOT, 'src/world/retail-classifier.mjs'), 'utf8');
  for (const brandWord of ['春天', '平和堂', '新佳宜', '友阿', '步步高']) {
    assert.equal(classifierSrc.includes(brandWord), false, `classifier must not hardcode store brand ${brandWord}`);
  }

  // Fault / boundary inputs never throw and never fabricate convenience.
  for (const bad of [null, undefined, {}, { tags: null }, { shop: 'no' }, { tags: { shop: '' } }]) {
    const r = classifyRetail(bad);
    assert.equal(typeof r.retailClass, 'string');
    assert.notEqual(r.retailClass, 'convenience');
  }
});

test('full mapping chain: 春天百货 645931098 & 平和堂百货 52072595 map to commercial-public-entry and non-16x14x3.3 interior', () => {
  assert.equal(SPRING_MALL.assetSource.tags.shop, 'mall');
  assert.equal(HEIWADO_MALL.assetSource.tags.shop, 'mall');

  for (const b of [SPRING_MALL, HEIWADO_MALL]) {
    const span = polygonBBoxSpan(b.polygon);
    const dir = resolveBuildingDirectory({ building: b });
    assert.equal(dir.retailClass, 'mall');
    assert.equal(dir.recommendedArchetypeId, ARCHETYPE_IDS.COMMERCIAL_PUBLIC_ENTRY);
    assert.equal(dir.recommendedArchetypeId, 'commercial-public-entry');
    assert.notEqual(dir.recommendedArchetypeId, ARCHETYPE_IDS.SHOP_CONVENIENCE_MART);

    // Nearby ground-floor tea POI must NOT override the building's own explicit shop=mall tag.
    const teaPois = [{ id: 'nearby-tea-1', name: '附近茶饮店', x: span.cx, z: span.cz, tags: { shop: 'tea', amenity: 'cafe' } }];
    const dirWithNearbyPoi = resolveBuildingDirectory({ building: b, pois: teaPois, maxDistanceM: 35 });
    assert.equal(dirWithNearbyPoi.recommendedArchetypeId, 'commercial-public-entry');

    const entrance = computeBuildingEntrance(b, { roads: CHUNK_3_0.roads, buildings: CHUNK_3_0.buildings });
    const spec = createOsmBuildingVenueSpec({
      id: `osm-${b.id}`,
      buildingName: b.name,
      archetypeId: dir.recommendedArchetypeId,
      tags: b.assetSource.tags,
      footprintWidthM: span.widthM,
      footprintDepthM: span.depthM,
      doorWorld: { x: entrance.doorCenter.x, y: entrance.doorCenter.y, z: entrance.doorCenter.z, yaw: entrance.yaw },
    });

    assert.ok(spec, `spec built for ${b.id}`);
    assert.equal(spec.archetypeId, 'commercial-public-entry');
    assert.notEqual(spec.kind, 'convenience');
    assert.notEqual(spec.category, 'convenience');
    assert.equal(spec.kind, 'mall');
    assert.ok(!(spec.interior.width === 16 && spec.interior.depth === 14 && spec.interior.height === 3.3), 'must not be 16x14x3.3 convenience box');
    assert.ok(spec.interior.width > 16 && spec.interior.depth > 14 && spec.interior.height > 3.3);
    assert.ok(spec.interior.width <= span.widthM && spec.interior.depth <= span.depthM, 'interior constrained by real building outline');
    assert.equal(spec.isReasonableSimplification, true);
    assert.ok(typeof spec.fidelityNote === 'string' && spec.fidelityNote.includes('合理简化'), 'explicit reasonable-simplification fidelityNote');
    assert.ok(spec.roomLayout.rooms.every(room => !/1F-|B\d|品牌专柜|商户专柜/.test(room.fixtures.map(f => f.nameZh).join(' '))), 'no fabricated floor numbers or tenant brands');

    // Connectivity + 3D scene build with 0 PointLight and clean dispose.
    const layout = buildChangshaRoomLayout({ archetypeId: 'commercial-public-entry', footprintWidthM: span.widthM, footprintDepthM: span.depthM });
    assert.equal(verifyRoomLayoutConnectivity(layout).allReachable, true);
    const instance = createVenueInstance(THREE, { venue: spec });
    let pointLights = 0;
    instance.scene.traverse(node => { if (node.isPointLight) pointLights++; });
    assert.equal(pointLights, 0, 'new archetype must have 0 PointLight');
    instance.dispose();
    assert.equal(instance.disposed, true);

    // Explicit tag protection in createOsmBuildingVenueSpec even if stale archetype passed.
    const protectedSpec = createOsmBuildingVenueSpec({
      id: `osm-protected-${b.id}`,
      buildingName: b.name,
      archetypeId: 'shop-convenience-mart',
      tags: b.assetSource.tags,
      footprintWidthM: span.widthM,
      footprintDepthM: span.depthM,
      doorWorld: spec.doorWorld,
    });
    assert.equal(protectedSpec.archetypeId, 'commercial-public-entry');
    assert.notEqual(protectedSpec.kind, 'convenience');
  }

  // shop=department_store explicitly maps through ARCHETYPE_IDS too.
  const deptDir = resolveBuildingDirectory({ building: { id: 'dept-test', name: '某百货', x: 0, z: 0, tags: { building: 'retail', shop: 'department_store' } } });
  assert.equal(deptDir.recommendedArchetypeId, ARCHETYPE_IDS.COMMERCIAL_PUBLIC_ENTRY);

  // Pure buildingKind=commercial without shop tag also avoids the old convenience fallback (resolver line 983).
  const genericComm = resolveBuildingDirectory({ building: { id: 'comm-generic', name: '商务楼底商', x: 0, z: 0, tags: { building: 'commercial' } } });
  assert.equal(genericComm.buildingKind, 'commercial');
  assert.equal(genericComm.recommendedArchetypeId, ARCHETYPE_IDS.COMMERCIAL_PUBLIC_ENTRY);

  // Generic city building-directory engine surfaces unified retail fields without altering buildingKind.
  const spatialDir = createBuildingDirectory();
  spatialDir.indexChunk(CHUNK_3_0.key, CHUNK_3_0.buildings);
  const springSpan = polygonBBoxSpan(SPRING_MALL.polygon);
  const hits = spatialDir.queryNearby({ x: springSpan.cx, z: springSpan.cz, maxDistanceM: 40, limit: 16 });
  const springHit = hits.find(h => String(h.id) === '645931098');
  assert.ok(springHit, 'spatial building directory returns 春天百货');
  assert.equal(springHit.buildingKind, 'mall');
  assert.equal(springHit.retailClass, 'mall');
  assert.equal(springHit.retailArchetypeId, 'commercial-public-entry');
  assert.equal(springHit.retailBasis, 'osm-shop-tag');
});

test('convenience counterexamples: 新佳宜 656938141 (54.1x66m) and 橘子洲景区便利店 1025997512 stay convenience', () => {
  const xSpan = polygonBBoxSpan(XINJIAYI_MART.polygon);
  assert.ok(Math.abs(xSpan.widthM - 54.1) < 0.2 && Math.abs(xSpan.depthM - 66) < 0.2, `real span ~54.1x66, got ${xSpan.widthM}x${xSpan.depthM}`);

  for (const [b, chunk] of [[XINJIAYI_MART, CHUNK_10_3], [SCENIC_MART, CHUNK_5_0]]) {
    assert.equal(b.assetSource.tags.shop, 'convenience');
    const r = classifyRetail(b);
    assert.equal(r.retailClass, 'convenience');
    assert.equal(r.kind, 'convenience');

    const dir = resolveBuildingDirectory({ building: b });
    assert.equal(dir.recommendedArchetypeId, ARCHETYPE_IDS.SHOP_CONVENIENCE_MART);
    assert.equal(dir.retailClass, 'convenience');

    const span = polygonBBoxSpan(b.polygon);
    const entrance = computeBuildingEntrance(b, { roads: chunk.roads, buildings: chunk.buildings });
    const spec = createOsmBuildingVenueSpec({
      id: `osm-mart-${b.id}`,
      buildingName: b.name,
      archetypeId: dir.recommendedArchetypeId,
      tags: b.assetSource.tags,
      footprintWidthM: span.widthM,
      footprintDepthM: span.depthM,
      doorWorld: { x: entrance.doorCenter.x, y: entrance.doorCenter.y, z: entrance.doorCenter.z, yaw: entrance.yaw },
    });
    assert.equal(spec.kind, 'convenience');
    assert.equal(spec.archetypeId, 'shop-convenience-mart');
    assert.ok(spec.interior.width <= 16 && spec.interior.depth <= 14);

    // Guard in createOsmBuildingVenueSpec: explicit convenience is never coerced into public-entry.
    const guardSpec = createOsmBuildingVenueSpec({
      id: `osm-mart-guard-${b.id}`,
      buildingName: b.name,
      archetypeId: 'commercial-public-entry',
      tags: b.assetSource.tags,
      footprintWidthM: span.widthM,
      footprintDepthM: span.depthM,
      doorWorld: spec.doorWorld,
    });
    assert.equal(guardSpec.archetypeId, 'shop-convenience-mart');
    assert.equal(guardSpec.kind, 'convenience');
  }
});

test('retail-frontage: stable, yaw-decoupled, outward normal, honest basis, indoor/outdoor transform roundtrip, fault handling', () => {
  const b = SPRING_MALL;
  const roads = CHUNK_3_0.roads;
  const e1 = computeBuildingEntrance(b, { roads, buildings: CHUNK_3_0.buildings, playerYaw: 0 });
  const e2 = computeBuildingEntrance(b, { roads, buildings: CHUNK_3_0.buildings, playerYaw: Math.PI * 0.77 });
  const e3 = computeBuildingEntrance({ ...b, polygon: [...b.polygon].reverse() }, { roads: [...roads].reverse(), buildings: CHUNK_3_0.buildings, playerYaw: -1.9 });

  assert.deepEqual(e1.doorCenter, e2.doorCenter);
  assert.deepEqual(e1.doorCenter, e3.doorCenter, 'door position independent of polygon winding and road array order');
  assert.deepEqual(e1.outwardNormal, e2.outwardNormal);
  assert.deepEqual(e1.outwardNormal, e3.outwardNormal);
  assert.equal(e1.yaw, e3.yaw);

  // Honest derived provenance: never claimed as measured GPS.
  assert.equal(e1.basis, ENTRANCE_BASIS.FACADE_ROAD_DERIVED);
  assert.equal(e1.basis, 'facade-road-derived');
  assert.equal(e1.estimated, true);
  assert.equal(e1.isEstimate, true);
  assert.equal(e1.measuredGps, false);
  assert.equal(e1.surveyGrade, false);

  // Outward normal truly points outside the footprint; inward goes inside.
  assert.equal(isPointInPolygon2D(e1.outsidePoint.x, e1.outsidePoint.z, b.polygon), false);
  assert.equal(isPointInPolygon2D(e1.insidePoint.x, e1.insidePoint.z, b.polygon), true);

  // Indoor/outdoor local transform roundtrip and decoupling.
  const back = entranceLocalToWorld(e1, ...Object.values(worldToEntranceLocal(e1, e1.outsidePoint.x, e1.outsidePoint.z)));
  assert.ok(Math.hypot(back.x - e1.outsidePoint.x, back.z - e1.outsidePoint.z) < 0.01);

  // Explicit OSM entrance node -> basis 'osm-entrance', estimated=false (still surveyGrade=false).
  const wallMid = e1.doorCenter;
  const osmE = computeBuildingEntrance(b, {
    roads,
    osmEntrances: [{ x: wallMid.x + e1.outwardNormal.x * 0.3, z: wallMid.z + e1.outwardNormal.z * 0.3, tags: { entrance: 'yes' } }],
  });
  assert.equal(osmE.basis, ENTRANCE_BASIS.OSM_ENTRANCE);
  assert.equal(osmE.basis, 'osm-entrance');
  assert.equal(osmE.estimated, false);
  assert.equal(osmE.surveyGrade, false, 'OSM node position is map data, not survey-grade GPS');

  // Fault samples: degenerate polygon without explicit entrance throws; with explicit entrance degrades honestly.
  assert.throws(() => computeBuildingEntrance({ id: 'bad', polygon: [[0, 0], [1, 1]] }, { roads }), RangeError);
  const pointOnly = computeBuildingEntrance({ id: 'pt', polygon: [[0, 0], [1, 1]] }, { osmEntrances: [{ x: 12, z: -4 }] });
  assert.equal(pointOnly.basis, 'osm-entrance');
  assert.equal(pointOnly.doorCenter.x, 12);
});

test('shopfront-kit: named commercial building candidates generate exact-name signs at unified anchors without duplicate boards', () => {
  const commercialPair = [SPRING_MALL, HEIWADO_MALL];
  const handles = buildNamedCommercialBuildingSignCandidates({
    buildings: commercialPair,
    roads: CHUNK_3_0.roads,
    pois: REAL_POIS,
  });

  assert.equal(handles.candidates.length, 2);
  const names = handles.candidates.map(c => c.name).sort();
  assert.deepEqual(names, ['平和堂百货', '春天百货']);
  for (const c of handles.candidates) {
    assert.equal(c.displayName ?? c.name, c.name);
    assert.equal(c.entranceBasis, 'facade-road-derived');
    assert.equal(c.entranceEstimated, true);
    const anchor = handles.preResolvedAnchors.get(c.id);
    assert.ok(anchor, 'preResolvedAnchor keyed by candidate id exists');
    assert.equal(anchor.mountKind, 'wall');
    assert.equal(anchor.yaw, c.entranceAnchor.yaw);
  }

  // Dedup against existing POI by name proximity and by OSM id; duplicate building entries collapse.
  const springEntrance = computeBuildingEntrance(SPRING_MALL, { roads: CHUNK_3_0.roads });
  const existingSpringPoi = {
    id: 'poi-spring-fake-id-not-matching',
    osmType: 'way',
    osmId: '645931098',
    name: '春天百货',
    category: 'mall',
    world: { x: springEntrance.doorCenter.x + 15, y: 62, z: springEntrance.doorCenter.z },
    position: { osmType: 'way', osmId: '645931098', x: springEntrance.doorCenter.x + 15, z: springEntrance.doorCenter.z },
  };
  const dedupByName = buildNamedCommercialBuildingSignCandidates({
    buildings: [...commercialPair, SPRING_MALL], // duplicated spring record in input
    roads: CHUNK_3_0.roads,
    pois: [...REAL_POIS.records, existingSpringPoi],
  });
  assert.equal(dedupByName.candidates.length, 1, '春天百货 covered by existing POI and input duplicates removed');
  assert.equal(dedupByName.candidates[0].name, '平和堂百货');
  assert.ok(dedupByName.stats.duplicatePoi >= 1);

  // Full 3D group with real data/pois.json: previously neither mall name appeared; now both appear once at unified anchors.
  const chunkBounds = { minX: -3200, maxX: -2600, minZ: 0, maxZ: 600 };
  const groundY = () => 60;
  const poiOnlyGroup = createAlignedOsmSignGroup({
    THREE, pois: REAL_POIS, chunkBounds, maxSigns: 24, originX: -3200, originZ: 0, sampleGroundY: groundY,
  });
  assert.equal(poiOnlyGroup.signs.filter(s => s.displayName === '春天百货' || s.displayName === '平和堂百货').length, 0);
  poiOnlyGroup.dispose();

  const groupHandle = createAlignedOsmSignGroup({
    THREE,
    pois: REAL_POIS,
    commercialBuildings: [...commercialPair, SPRING_MALL], // duplicate input must not double-render
    chunkBounds,
    maxSigns: 24,
    originX: -3200,
    originZ: 0,
    sampleGroundY: groundY,
    roads: CHUNK_3_0.roads,
    buildings: CHUNK_3_0.buildings,
  });

  const springSigns = groupHandle.signs.filter(s => s.displayName === '春天百货');
  const heiwadoSigns = groupHandle.signs.filter(s => s.displayName === '平和堂百货');
  assert.equal(springSigns.length, 1);
  assert.equal(heiwadoSigns.length, 1);

  for (const s of [...springSigns, ...heiwadoSigns]) {
    assert.equal(s.provenance, 'osm-building-facade');
    assert.equal(s.mesh.userData.provenance, 'osm-building-facade');
    assert.equal(s.mesh.userData.entranceBasis, 'facade-road-derived');
    assert.equal(s.mesh.userData.entranceEstimated, true);
    assert.equal(s.mesh.userData.mountKind, 'wall');
    const expected = handles.preResolvedAnchors.get(s.poiId);
    assert.ok(expected, `unified preResolvedAnchor found for ${s.poiId}`);
    assert.ok(Math.abs(s.mesh.userData.mountWorldX - expected.worldX) < 1e-3, 'sign reuses unified entrance mount anchor X');
    assert.ok(Math.abs(s.mesh.userData.mountWorldZ - expected.worldZ) < 1e-3, 'sign reuses unified entrance mount anchor Z');
  }

  let pointLights = 0;
  groupHandle.group.traverse(node => { if (node.isPointLight) pointLights++; });
  assert.equal(pointLights, 0);
  groupHandle.dispose();

  // When a matching POI exists in pois.json, POI sign wins and building candidate does not double-render or swap names.
  const withPoiGroup = createAlignedOsmSignGroup({
    THREE,
    pois: [existingSpringPoi],
    commercialBuildings: commercialPair,
    chunkBounds,
    maxSigns: 24,
    originX: -3200,
    originZ: 0,
    sampleGroundY: groundY,
    roads: CHUNK_3_0.roads,
  });
  assert.equal(withPoiGroup.signs.filter(s => s.displayName === '春天百货').length, 1);
  assert.equal(withPoiGroup.signs.find(s => s.displayName === '春天百货').provenance, 'osm-poi-aligned');
  assert.equal(withPoiGroup.signs.filter(s => s.displayName === '平和堂百货').length, 1);
  withPoiGroup.dispose();

  // Unnamed / non-commercial / fabricated-name-free behavior and default-off compatibility.
  const invalidOnly = buildNamedCommercialBuildingSignCandidates({
    buildings: [
      { id: 'u1', name: '', polygon: SPRING_MALL.polygon, tags: { shop: 'mall' } },
      { id: 'r1', name: '某纯住宅楼', polygon: SPRING_MALL.polygon, tags: { building: 'residential' } },
      { id: 'bad', name: '坏轮廓商场', polygon: [[0, 0], [1, 1]], tags: { shop: 'mall' } },
    ],
    pois: [],
  });
  assert.equal(invalidOnly.candidates.length, 0, 'unnamed, residential, and invalid-polygon records never fabricate building signs');
});

test('three-way archetype parity: world.mjs, classifyRetail and building-directory-resolver agree on supermarket & name-only 便利店', () => {
  const worldSrc = fs.readFileSync(path.join(APP_ROOT, 'src/world.mjs'), 'utf8');
  const fnStart = worldSrc.indexOf('function resolveOsmBuildingArchetype(building){');
  const fnEnd = worldSrc.indexOf('function resolveOsmBuildingDoorWorld(', fnStart);
  assert.ok(fnStart >= 0 && fnEnd > fnStart, 'resolveOsmBuildingArchetype located in world.mjs');
  const worldResolveArchetype = new Function(
    'classifyRetail', 'isMedicalBuilding',
    `${worldSrc.slice(fnStart, fnEnd)}\nreturn resolveOsmBuildingArchetype;`,
  )(classifyRetail, isMedicalBuilding);

  const cases = [
    { id: 'sup-1', name: '某生活超市', tags: { building: 'retail', shop: 'supermarket' }, expected: CONVENIENCE_MART_ARCHETYPE },
    { id: 'sup-2', name: '纯标签超市', tags: { shop: 'supermarket' }, expected: CONVENIENCE_MART_ARCHETYPE },
    { id: 'conv-yes', name: '社区便利店', tags: { building: 'retail', shop: 'yes' }, expected: CONVENIENCE_MART_ARCHETYPE },
    { id: 'conv-bld', name: '街角便利店', tags: { building: 'retail' }, expected: CONVENIENCE_MART_ARCHETYPE },
    { id: 'mall-spring', name: SPRING_MALL.name, tags: { ...SPRING_MALL.assetSource.tags }, expected: COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE },
    { id: 'mall-heiwado', name: HEIWADO_MALL.name, tags: { ...HEIWADO_MALL.assetSource.tags }, expected: COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE },
  ];
  for (const c of cases) {
    const b = { ...c, x: 0, z: 0, polygon: [[-6, -6], [6, -6], [6, 6], [-6, 6]] };
    const worldArchetype = worldResolveArchetype(b);
    const classifierArchetype = classifyRetail(b).archetypeId;
    const directoryArchetype = resolveBuildingDirectory({ building: b, pois: [] }).recommendedArchetypeId;
    assert.equal(worldArchetype, c.expected, `${c.id}: world.mjs archetype`);
    assert.equal(classifierArchetype, c.expected, `${c.id}: classifyRetail archetypeId`);
    assert.equal(directoryArchetype, c.expected, `${c.id}: building-directory-resolver recommendedArchetypeId`);
    assert.equal(resolveRetailArchetypeId(b), c.expected, `${c.id}: resolveRetailArchetypeId`);
  }
});
