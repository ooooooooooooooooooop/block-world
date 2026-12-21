import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { resolveBuildingAsset, sourceColour, facadeAtlasPixels } from '../src/building-assets.mjs';
import { resolveBuildingDimensions, validateBuildingHeightEvidence } from '../src/building-dimensions.mjs';
import { resolveWuyiHeight } from '../src/wuyi-heights.mjs';
import { resolveBuildingMaterials, createBuildingMaterialPalette } from '../src/building-materials.mjs';
import { createCityMaterial } from '../src/city-materials.mjs';
import { createPixelPalette, extractFacadeReferences, surfacePixels } from '../src/pixel-surfaces.mjs';
import {
  applyFacadeUV,
  createBuildingGeometry,
  createBuildingKit,
  selectFacadeProfile,
  useFacadeAtlas,
} from '../src/building-facade.mjs';
import {
  FACADE_LOOK_MAX_FLOORS,
  FACADE_LOOK_MAX_UINT24,
  FACADE_NIGHT_CLASS,
  FACADE_SIGN_COLORS,
  FACADE_SIGN_EMISSION,
  FACADE_NIGHT_OCCUPANCY,
  FACADE_SWATCHES,
  FACADE_WINDOW_SALTS,
  canonicalFootprintKey,
  createDistrictFacadeContext,
  districtSwatch,
  fnv1a24,
  evaluateWindowLight,
  footprintMetrics,
  packFacadeVertexMetadata,
  resolveFacadeLook,
  unpackFacadeVertexMetadata,
  encodeOfficeSeed,
  evaluateFacadeDetail,
  windowHash,
} from '../src/building-facade-look.mjs';
import { mergeStaticMeshes } from '../src/world.mjs';
import { SCENIC_COMPOUNDS } from '../src/scenic-compounds-data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = { key: '0_0', originX: 0, originZ: 0 };
const RECT_RING = [[0, 0], [18, 0], [18, 12], [0, 12], [0, 0]];

test('district palette uses the full source footprint and frozen heights across all production chunks', t => {
  const readData = file => JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));
  const manifest = readData('data/world-manifest.json');
  const districtContext = createDistrictFacadeContext({
    districts:readData('data/district-boundaries.geojson'),
    waterBodies:readData('data/water-bodies.json'),
    origin:manifest.origin,
  });
  const heightEvidence = validateBuildingHeightEvidence(readData('data/building-height-evidence.json'));
  const names = districtContext.districts.map(({name})=>name);
  assert.equal(names.length, 6);
  assert.ok(districtContext.riverSegments.length > 100);
  const matrix = () => Object.fromEntries([...names,'未归区'].map(name=>[name,Array(16).fill(0)]));
  const instances = matrix(), sources = matrix(), seen = new Map(), defaultKeys = new Set();
  const heightBands = new Map();
  let total = 0, crossChunkSample = null;
  for (const chunkName of Object.keys(manifest.chunks).sort()) {
    const chunk = readData(manifest.chunks[chunkName]);
    for (const building of chunk.buildings) {
      const key = building.assetSource.key;
      const asset = resolveBuildingAsset(building);
      const dimensions = resolveWuyiHeight(building,heightEvidence);
      const {district,swatch,seed,heightBand,protected:isProtected} = resolveFacadeLook(building,asset,dimensions,{districtContext});
      const name = district??'未归区';
      const look = {district,swatch,seed};
      assert.equal(seed, fnv1a24(key));
      if (isProtected || asset.family==='shelter') assert.equal(swatch,0,key);
      if (building.heightSource==='default-estimate' && dimensions.heightMeters===6 &&
          dimensions.decision!=='external-height-estimate') {
        defaultKeys.add(key);
      }
      instances[name][swatch]++;
      const prior = seen.get(key);
      if (prior) {
        assert.deepEqual(look,prior.look,key);
        if (!crossChunkSample && building.sourceFootprint && prior.chunkName!==chunkName) crossChunkSample=key;
      } else {
        sources[name][swatch]++;
        seen.set(key,{look,chunkName});
      }
      if (!isProtected && swatch>0) {
        if (!heightBands.has(heightBand)) heightBands.set(heightBand,new Set());
        heightBands.get(heightBand).add(swatch);
      }
      total++;
    }
  }
  assert.equal(total,28_031);
  assert.equal(seen.size,26_010);
  assert.equal(defaultKeys.size,8_917);
  assert.ok(crossChunkSample);
  for (const name of names) assert.ok(sources[name].some(count=>count>0),name);
  for (let swatch=10;swatch<16;swatch++) assert.ok(names.some(name=>sources[name][swatch]>0),`slot ${swatch}`);
  for (const [heightBand,swatches] of heightBands) assert.ok(swatches.size>=3,heightBand);
  t.diagnostic(JSON.stringify({crossChunkSample,instances,sources}));
});

test('district rules use inclusive river and business thresholds, and strict low-rise threshold', () => {
  const districts = [{id:'1',name:'天心区',polygons:[{polygon:[[-5,-5],[2000,-5],[2000,2000],[-5,2000]],holes:[]}]}];
  const ctx = createDistrictFacadeContext({districts,waterBodies:{bodies:[
    {sourceKey:'relation/8727387',surface:{points:[[0,5,0],[0,5,1000]]}},
  ]}});
  const choice = (x,heightMeters,family='commercial',tags={},isProtected=false) =>
    districtSwatch({key:'way/123',anchor:{x,z:500},heightMeters,family,tags,protected:isProtected},ctx).swatch;
  assert.equal(choice(900,24),12);
  assert.ok(choice(900.01,24)<10);
  assert.equal(choice(900,23.99),10+(fnv1a24('way/123')&1));
  assert.equal(choice(900,24,'commercial',{building:'school'}),12);
  assert.equal(choice(900.01,24,'residential',{building:'dormitory'}),13);
  assert.equal(choice(900,24,'commercial',{'building:colour':'red'}),0);
  assert.equal(choice(900,24,'commercial',{},true),0);
  assert.equal(choice(900,24,'shelter'),0);
});

function loadManifestMeta() {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'data', 'texture-manifest.json'), 'utf8'));
  const variants = Object.create(null);
  const bandMaps = Object.create(null);
  for (const facade of manifest.facades) {
    if (typeof facade.baseFamily !== 'string' || !Number.isInteger(facade.profileIndex)) continue;
    (variants[facade.baseFamily] ??= []).push(facade.profileIndex);
    const bands = (bandMaps[facade.baseFamily] ??= new Map());
    const band = typeof facade.heightBand === 'string' ? facade.heightBand : null;
    if (!bands.has(facade.profileIndex) || (bands.get(facade.profileIndex) == null && band != null)) {
      bands.set(facade.profileIndex, band);
    }
  }
  const variantProfiles = Object.create(null);
  for (const family of Object.keys(variants)) {
    variants[family] = [...new Set(variants[family])].sort((a, b) => a - b);
    variantProfiles[family] = variants[family].map((profileIndex) => ({
      profileIndex,
      heightBand: bandMaps[family].get(profileIndex) ?? null,
    }));
  }
  const references = extractFacadeReferences(manifest.facades, manifest.atlas.columns * manifest.atlas.rows);
  return { rows: manifest.atlas.rows, variants, variantProfiles, references };
}

function makeBuilding(id, tags = {}, extra = {}) {
  return {
    id,
    height: 54,
    polygon: RECT_RING,
    assetSource: { key: `way/${id}`, tags: { building: 'yes', ...tags } },
    ...extra,
  };
}

test('Yanghu cannot use either historic facade through either selection path', () => {
  const meta = loadManifestMeta();
  const heightEvidence = validateBuildingHeightEvidence(JSON.parse(readFileSync(
    path.join(ROOT, 'data/building-height-evidence.json'), 'utf8')));
  const options = { facadeRows: meta.rows, facadeVariants: meta.variantProfiles, facadeReferences: meta.references };
  let foundReportedBuilding = false;
  for (const key of ['-7_8', '-6_8', '-7_9', '-6_9']) {
    const { buildings } = JSON.parse(readFileSync(path.join(ROOT, `data/chunks/${key}.json`), 'utf8'));
    for (const building of buildings) {
      const asset = resolveBuildingAsset(building);
      const dimensions = resolveWuyiHeight(building, heightEvidence);
      const base = selectFacadeProfile(building, asset, meta.variantProfiles, dimensions);
      const look = resolveFacadeLook(building, asset, dimensions, { ...options, fallbackProfileIndex: base });
      assert.ok(![22, 23].includes(base), asset.sourceKey);
      assert.ok(![22, 23].includes(look.profileIndex), asset.sourceKey);
      if (asset.sourceKey === 'way/1546058187') {
        foundReportedBuilding = true;
        assert.equal(look.profileIndex, 14);
        assert.equal(resolveFacadeLook(building, asset, dimensions, {
          facadeRows: meta.rows, fallbackProfileIndex: 22,
        }).profileIndex, asset.profile.index);
      }
    }
  }
  assert.ok(foundReportedBuilding);
});

test('historic profiles retain their own source buildings and mapped street footprints', () => {
  const variants = { commercial: [22, 23] };
  for (const [id, profile] of [['chaozong-historic-street', 22], ['taiping-historic-street', 23]]) {
    const site = SCENIC_COMPOUNDS.sites.find(site => site.id === id);
    const claim = site.claims.historicBuildings[0];
    const tagged = makeBuilding('heritage', { building: 'commercial' }, {
      height: 6, polygon: claim.sourceRegion.polygon,
      assetSource: { key: claim.sourceKey, tags: { building: 'commercial' } },
    });
    const insideMappedStreet = makeBuilding('street-outline', { building: 'commercial' }, {
      height: 6, sourceFootprint: site.sourceRegion,
    });
    for (const building of [tagged, insideMappedStreet]) {
      const asset = resolveBuildingAsset(building);
      const selected = selectFacadeProfile(building, asset, variants);
      assert.equal(selected, profile, id);
      assert.equal(resolveFacadeLook(building, asset, null, {
        facadeRows: 12, facadeVariants: variants, fallbackProfileIndex: selected,
      }).profileIndex, profile, id);
    }
  }
});

test('1. 来源保护：显式/不可解析 colour/material、materialRoles 与屋面覆盖保持原 profile 与白天立面且不篡改源标签', () => {
  const meta = loadManifestMeta();
  const surfaces = createPixelPalette();
  const kit = createBuildingKit({
    surfaces,
    facadeRows: meta.rows,
    facadeVariants: meta.variantProfiles,
    facadeReferences: meta.references,
    enhancedFacades: true,
  });

  const protectedCases = [
    makeBuilding('prot-colour-hex', { 'building:colour': '#c8a888' }),
    makeBuilding('prot-colour-unparseable', { 'building:colour': 'purple-ish' }),
    makeBuilding('prot-colour-null', { 'building:colour': null }),
    makeBuilding('prot-material-mapped', { 'building:material': 'brick' }),
    makeBuilding('prot-material-null', { 'building:material': null }),
    makeBuilding('prot-material-unparseable', { 'building:material': 'unmapped_stone' }),
    makeBuilding('prot-custom-roles', {}, {
      materialRoles: {
        wall: { colour: '#dddddd', colourSource: { state: 'reference-estimate', source: 'photo' } },
      },
    }),
  ];

  for (const building of protectedCases) {
    const before = JSON.stringify(building);
    const dimensions = resolveBuildingDimensions(building);
    const { geometry } = createBuildingGeometry(building, ENTRY, dimensions);
    const mesh = kit.create(building, geometry, 0, ENTRY, dimensions);

    assert.equal(JSON.stringify(building), before, 'source building object must not be mutated');
    assert.equal(mesh.userData.building.facadeLook.protected, true);
    assert.equal(mesh.userData.building.facadeLook.swatch, 0, 'protected building must use neutral swatch 0');
    assert.equal(
      mesh.userData.building.facadeLook.profileIndex,
      mesh.userData.building.facadeLook.baseProfileIndex,
      'protected building must keep original profileIndex',
    );
    assert.match(mesh.userData.building.facadeLook.basis, /render-presentation-selection/);
    geometry.dispose();
  }

  // 显式屋面颜色或屋面材质覆盖时，保留原图块组
  const roofCases = [
    makeBuilding('prot-roof-colour', { 'roof:colour': 'red' }),
    makeBuilding('prot-roof-material', { 'roof:material': 'metal' }),
    makeBuilding('prot-roof-override', {}, {
      materialRoles: {
        roof: { colour: '#3366aa', colourSource: { state: 'reference-estimate', source: 'aerial' } },
      },
    }),
  ];
  for (const building of roofCases) {
    const asset = resolveBuildingAsset(building);
    const dimensions = resolveBuildingDimensions(building);
    const baseProfile = selectFacadeProfile(building, asset, meta.variantProfiles, dimensions);
    const look = resolveFacadeLook(building, asset, dimensions, {
      facadeRows: meta.rows,
      facadeVariants: meta.variantProfiles,
      facadeReferences: meta.references,
      fallbackProfileIndex: baseProfile,
    });
    assert.equal(look.roofProtected, true);
    assert.equal(look.profileIndex, baseProfile, 'explicit roof tag/override must retain original profile');
  }

  kit.dispose();
  surfaces.dispose();
});

test('2. 高层 unknown 与色样分布：真实分块 >=40m unknown 在双图集路径均命中 >=2 个有效 profile、跨块一致且同档存在色差', () => {
  const meta = loadManifestMeta();
  const proceduralRefs = facadeAtlasPixels({ separateRoles: true }).references;
  const chunkDir = path.join(ROOT, 'data', 'chunks');
  const chunkFiles = readdirSync(chunkDir).filter((f) => f.endsWith('.json')).sort();

  const tallUnknowns = [];
  for (const file of chunkFiles) {
    const chunk = JSON.parse(readFileSync(path.join(chunkDir, file), 'utf8'));
    for (const building of chunk.buildings ?? []) {
      const asset = resolveBuildingAsset(building);
      if (asset.family !== 'unknown') continue;
      const dimensions = resolveBuildingDimensions(building);
      if (!(dimensions.heightMeters >= 40)) continue;
      const tags = asset.tags ?? {};
      if (Object.hasOwn(tags, 'building:colour') || Object.hasOwn(tags, 'building:material') || Object.hasOwn(tags, 'roof:colour') || Object.hasOwn(tags, 'roof:material')) continue;
      tallUnknowns.push({ building, asset, dimensions });
    }
    if (tallUnknowns.length >= 60) break;
  }
  assert.ok(tallUnknowns.length >= 10, `expected >=10 real >=40m unknown buildings, found ${tallUnknowns.length}`);

  const externalProfiles = new Set();
  const proceduralProfiles = new Set();
  const highSwatches = new Set();
  const externalValidSet = new Set([18, 19, 24, 31]);
  const proceduralValidSet = new Set([0, 1, 4]);

  for (const { building, asset, dimensions } of tallUnknowns) {
    const extLook = resolveFacadeLook(building, asset, dimensions, {
      facadeRows: meta.rows,
      facadeVariants: meta.variantProfiles,
      facadeReferences: meta.references,
      fallbackProfileIndex: 0,
    });
    assert.ok(externalValidSet.has(extLook.profileIndex), `unexpected external high unknown profile ${extLook.profileIndex}`);
    externalProfiles.add(extLook.profileIndex);
    highSwatches.add(extLook.swatch);

    const procLook = resolveFacadeLook(building, asset, dimensions, {
      facadeRows: 3,
      facadeVariants: null,
      facadeReferences: proceduralRefs,
      fallbackProfileIndex: 0,
    });
    assert.ok(proceduralValidSet.has(procLook.profileIndex), `unexpected procedural high unknown profile ${procLook.profileIndex}`);
    proceduralProfiles.add(procLook.profileIndex);
  }

  assert.ok(externalProfiles.size >= 2, `external atlas must hit >=2 profiles for >=40m unknown, got ${[...externalProfiles]}`);
  assert.ok(proceduralProfiles.size >= 2, `procedural atlas must hit >=2 profiles for >=40m unknown, got ${[...proceduralProfiles]}`);
  assert.ok(highSwatches.size >= 2, `same height band must exhibit swatch variety, got ${[...highSwatches]}`);

  // 验证色样线性乘数严格在 [0.88, 1.10] 且存在真实色差
  const swatchColors = [...highSwatches].map((idx) => FACADE_SWATCHES[idx].wall.join(','));
  assert.ok(new Set(swatchColors).size >= 2);
  for (const sw of FACADE_SWATCHES) {
    for (const c of sw.wall) assert.ok(c >= 0.88 && c <= 1.10, `wall multiplier out of [0.88,1.10]: ${c}`);
  }

  // 跨块一致性：同一建筑被分块裁剪后共享 sourceFootprint，应得到完全一致的 look 与墙段顶点编码
  const outline = { polygon: [[1000, 100], [1050, 100], [1050, 120], [1000, 120], [1000, 100]] };
  const chunkA = {
    id: 'cross-chunk-tower',
    height: 60,
    polygon: [[1000, 100], [1024, 100], [1024, 120], [1000, 120], [1000, 100]],
    sourceFootprint: outline,
    assetSource: { key: 'way/cross-chunk-tower', tags: { building: 'yes' } },
  };
  const chunkB = {
    ...chunkA,
    polygon: [[1024, 100], [1050, 100], [1050, 120], [1024, 120], [1024, 100]],
  };
  const surfaces = createPixelPalette();
  const kit = createBuildingKit({
    surfaces,
    facadeRows: meta.rows,
    facadeVariants: meta.variantProfiles,
    facadeReferences: meta.references,
    enhancedFacades: true,
  });
  const dimA = resolveBuildingDimensions(chunkA);
  const dimB = resolveBuildingDimensions(chunkB);
  const meshA = kit.create(chunkA, createBuildingGeometry(chunkA, { originX: 0, originZ: 0 }, dimA).geometry, 0, { originX: 0, originZ: 0 }, dimA);
  const meshB = kit.create(chunkB, createBuildingGeometry(chunkB, { originX: 1024, originZ: 0 }, dimB).geometry, 0, { originX: 1024, originZ: 0 }, dimB);
  assert.deepEqual(meshA.userData.building.facadeLook, meshB.userData.building.facadeLook);

  // 检查接缝处墙面顶点编码完全一致
  const readSeamMeta = (mesh, ox) => {
    const p = mesh.geometry.attributes.position;
    const c = mesh.geometry.attributes.color;
    const role = mesh.geometry.attributes.surfaceRole;
    for (let i = 0; i < p.count; i += 1) {
      if (role.getX(i) === 0 && Math.abs(p.getX(i) + ox - 1024) < 1e-5 && Math.abs(p.getZ(i) - 100) < 1e-5) {
        return unpackFacadeVertexMetadata(c.getX(i), c.getY(i), c.getZ(i));
      }
    }
    return null;
  };
  const seamA = readSeamMeta(meshA, 0);
  const seamB = readSeamMeta(meshB, 1024);
  assert.ok(seamA?.valid && seamB?.valid);
  assert.deepEqual(seamA, seamB);
  meshA.geometry.dispose();
  meshB.geometry.dispose();
  kit.dispose();
  surfaces.dispose();
});

test('3. 逐窗哈希与亮灯统计：128×128 窗格确定性、差异性、占空率 ±3%、日/昏/夜层次与非窗区/短墙/屋顶/基础为 0', () => {
  const N = 128;
  const seedA = 0x123456;
  const seedB = 0x654321;

  // 确定性与同行/跨层/跨栋差异
  let sameRowDiff = 0;
  let crossFloorDiff = 0;
  let crossBuildingDiff = 0;
  for (let floor = 0; floor < N; floor += 1) {
    for (let bay = 0; bay < N; bay += 1) {
      const h = windowHash(seedA, bay, floor, FACADE_WINDOW_SALTS.enabled);
      assert.equal(h, windowHash(seedA, bay, floor, FACADE_WINDOW_SALTS.enabled));
      assert.ok(h >= 0 && h < 1);
      if (bay + 1 < N && h !== windowHash(seedA, bay + 1, floor, FACADE_WINDOW_SALTS.enabled)) sameRowDiff += 1;
      if (floor + 1 < N && h !== windowHash(seedA, bay, floor + 1, FACADE_WINDOW_SALTS.enabled)) crossFloorDiff += 1;
      if (h !== windowHash(seedB, bay, floor, FACADE_WINDOW_SALTS.enabled)) crossBuildingDiff += 1;
    }
  }
  assert.ok(sameRowDiff > N * (N - 1) * 0.99);
  assert.ok(crossFloorDiff > N * (N - 1) * 0.99);
  assert.ok(crossBuildingDiff > N * N * 0.99);

  // 占空率统计（128×128 = 16384 窗格，目标 ±3%）
  const rateChecks = [
    { name: 'commercialGround', nightClass: FACADE_NIGHT_CLASS.COMMERCIAL, isGround: true, target: FACADE_NIGHT_OCCUPANCY.commercialGround },
    { name: 'ordinaryGround', nightClass: FACADE_NIGHT_CLASS.DOMESTIC, isGround: true, target: FACADE_NIGHT_OCCUPANCY.ordinaryGround },
    { name: 'domesticUpper', nightClass: FACADE_NIGHT_CLASS.DOMESTIC, isGround: false, target: FACADE_NIGHT_OCCUPANCY.domesticUpper },
    { name: 'officeUpper', nightClass: FACADE_NIGHT_CLASS.OFFICE, isGround: false, target: FACADE_NIGHT_OCCUPANCY.officeUpper },
    { name: 'industrial', nightClass: FACADE_NIGHT_CLASS.INDUSTRIAL, isGround: false, target: FACADE_NIGHT_OCCUPANCY.industrial },
  ];

  const nightRates = {};
  for (const check of rateChecks) {
    let litNight = 0;
    let litDay = 0;
    for (let floor = 0; floor < N; floor += 1) {
      for (let bay = 0; bay < N; bay += 1) {
        if (evaluateWindowLight(seedA, bay, floor, { nightClass: check.nightClass, isGround: check.isGround, cityNightGlow: 1.0 }).lit) litNight += 1;
        if (evaluateWindowLight(seedA, bay, floor, { nightClass: check.nightClass, isGround: check.isGround, cityNightGlow: 0.0 }).lit) litDay += 1;
      }
    }
    const rate = litNight / (N * N);
    nightRates[check.name] = rate;
    assert.equal(litDay, 0, `${check.name} must have 0 lit windows at day`);
    assert.ok(Math.abs(rate - check.target) <= 0.03, `${check.name} rate ${rate.toFixed(4)} outside ${check.target} ± 0.03`);
  }

  // 夜晚首层密度高于标准层
  assert.ok(nightRates.commercialGround > nightRates.domesticUpper);
  assert.ok(nightRates.ordinaryGround > nightRates.domesticUpper);

  // 黄昏（0.35）暖灯先亮，冷灯几乎未亮
  let sunsetWarm = 0;
  let sunsetCool = 0;
  for (let floor = 0; floor < N; floor += 1) {
    for (let bay = 0; bay < N; bay += 1) {
      const res = evaluateWindowLight(seedA, bay, floor, { nightClass: FACADE_NIGHT_CLASS.DOMESTIC, isGround: false, cityNightGlow: 0.35 });
      if (res.lit) {
        if (res.tone === 'warm') sunsetWarm += 1;
        if (res.tone === 'cool') sunsetCool += 1;
      }
    }
  }
  assert.ok(sunsetWarm > 0, 'sunset must light warm windows');
  assert.equal(sunsetCool, 0, 'sunset (0.35) must not light cool windows (start >= 0.52)');

  // 构筑物/短墙/屋顶/基础不发光：检查 shelter 返回 0，且短回墙 facadeBays === 0、屋顶与基础 color.b > 0
  assert.equal(evaluateWindowLight(seedA, 0, 0, { nightClass: FACADE_NIGHT_CLASS.SHELTER, isGround: false, cityNightGlow: 1.0 }).intensity, 0);
  const surfaces = createPixelPalette();
  const kit = createBuildingKit({ surfaces, enhancedFacades: true });
  const shortBuilding = {
    id: 'short-return',
    height: 12,
    polygon: [[0, 0], [0.9, 0], [0.9, 10], [0, 10], [0, 0]],
    assetSource: { key: 'way/short-return', tags: { building: 'apartments', 'building:levels': '4' } },
  };
  const dim = resolveBuildingDimensions(shortBuilding);
  const geom = createBuildingGeometry(shortBuilding, ENTRY, dim).geometry;
  const mesh = kit.create(shortBuilding, geom, 60, ENTRY, dim, { sampleGround: () => 58 });
  const role = mesh.geometry.attributes.surfaceRole;
  const bays = mesh.geometry.attributes.facadeBays;
  const color = mesh.geometry.attributes.color;
  let sawRoof = false;
  let sawFoundation = false;
  let sawShortWall = false;
  for (let i = 0; i < role.count; i += 1) {
    const r = role.getX(i);
    if (r === 1) {
      sawRoof = true;
      assert.ok(color.getZ(i) > 0, 'roof must not carry negative wall encoding');
    } else if (r === 3) {
      sawFoundation = true;
      assert.ok(color.getZ(i) > 0, 'foundation must not carry negative wall encoding');
    } else if (r === 0 && bays.getX(i) === 0) {
      sawShortWall = true;
    }
  }
  assert.ok(sawRoof && sawFoundation && sawShortWall);
  geom.dispose();
  kit.dispose();
  surfaces.dispose();
});

test('4. GLSL 与雾契约：旧 API 原串不变；增强 shader 双路径合法、导数全在顶层无分支、smoothstep 全升序、发光在 fog_fragment 前', () => {
  const surfaces = createPixelPalette();
  const palette = createBuildingMaterialPalette();
  const emissiveTex = new THREE.DataTexture(new Uint8Array(68 * 68 * 4), 68, 68, THREE.RGBAFormat);

  // 旧 API（默认 enhancedFacades=false）原串严格不变
  const legacyMat = useFacadeAtlas(
    createCityMaterial(0xffffff, { map: surfaces.texture('buildingAtlas'), vertexColors: true }),
    { layers: surfaces.texture('buildingRoles'), palette, rows: 12, emissiveMap: emissiveTex },
  );
  const legacyShader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  legacyMat.onBeforeCompile(legacyShader);
  const sha256 = source => createHash('sha256').update(source).digest('hex');
  assert.equal(sha256(legacyShader.vertexShader), '577f669c22e818b6ffd24cdc202d6c66f8910e0b3150fe02b8b54d7e79725d51');
  assert.equal(sha256(legacyShader.fragmentShader), 'de392320ff3a6e06e1328f59857da86a4d1bb7b8554f6a8035f025622c848ad0');
  const legacyNoEmission = useFacadeAtlas(legacyMat.clone(), {
    layers: surfaces.texture('buildingRoles'), palette, rows: 12,
  });
  const legacyNoEmissionShader = {
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  legacyNoEmission.onBeforeCompile(legacyNoEmissionShader);
  assert.equal(sha256(legacyNoEmissionShader.vertexShader), sha256(legacyShader.vertexShader));
  assert.equal(sha256(legacyNoEmissionShader.fragmentShader), '655eb45fd089c65f03c10ffa09dce997cb6352a7e581c03bef2c3c10b5412d04');
  legacyNoEmission.dispose();
  assert.match(
    legacyShader.fragmentShader,
    /totalEmissiveRadiance \+= textureGrad\(cityEmissiveMap, cityFacadeUv, cityFacadeDx, cityFacadeDy\)\.rgb \* cityNightGlow;/,
  );
  assert.doesNotMatch(legacyShader.fragmentShader, /cityWindowHash/);

  // 增强 shader（有图 & 无图双路径）
  const assertSafeFloatLiterals = shader => {
    for (const source of [shader.vertexShader, shader.fragmentShader]) {
      assert.doesNotMatch(source, /\b\d+\.\d{10,}/);
      assert.doesNotMatch(source, /1\.0\s*\/\s*16777216\.0/);
    }
    assert.match(shader.fragmentShader, /uintBitsToFloat\(0x33800000u\)/);
  };
  const checkEnhanced = (withEmissive) => {
    const mat = useFacadeAtlas(
      createCityMaterial(0xffffff, { map: surfaces.texture('buildingAtlas'), vertexColors: true }),
      { layers: surfaces.texture('buildingRoles'), palette, rows: withEmissive ? 12 : 3, emissiveMap: withEmissive ? emissiveTex : null, enhancedFacades: true },
    );
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.lambert.vertexShader,
      fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
    };
    mat.onBeforeCompile(shader);

    // Cache key 隔离
    assert.notEqual(mat.customProgramCacheKey(), legacyMat.customProgramCacheKey());
    assert.match(mat.customProgramCacheKey(), new RegExp(`enhanced-3-emissive-${withEmissive ? 1 : 0}$`));

    // Vertex shader 还原 vColor.rgb 并输出 flat highp uvec2
    assert.match(shader.vertexShader, /flat varying highp uvec2 vCityFacadeMeta;/);
    assert.match(shader.vertexShader, /vColor\.rgb = vec3\(color\.r\);/);
    assert.match(shader.vertexShader, /flat varying highp uint vCityOfficeMarker;/);
    assert.match(shader.vertexShader, /vCityOfficeMarker = uint\(-color\.r\);\s*vColor\.rgb = vec3\(1\.0\);/);

    // Fragment shader 导数全部位于 map_fragment 顶层，且早于注入块中的任何 if 分支
    const fs = shader.fragmentShader;
    assertSafeFloatLiterals(shader);
    const dxMatches = [...fs.matchAll(/\bdFdx\s*\(/g)];
    const dyMatches = [...fs.matchAll(/\bdFdy\s*\(/g)];
    assert.equal(dxMatches.length, 1, 'must compute dFdx exactly once');
    assert.equal(dyMatches.length, 1, 'must compute dFdy exactly once');
    assert.doesNotMatch(fs, /\bfwidth\s*\(/);
    const firstCityIf = fs.indexOf('if (vFacadeBays');
    assert.ok(firstCityIf > 0);
    assert.ok(dxMatches[0].index < firstCityIf, 'dFdx must be before any pixel branch');
    assert.ok(dyMatches[0].index < firstCityIf, 'dFdy must be before any pixel branch');
    const beforeDerivatives = fs.slice(fs.indexOf('void main'),dyMatches[0].index);
    assert.equal([...beforeDerivatives].reduce((depth,char)=>depth+(char==='{'?1:char==='}'?-1:0),0),1);
    assert.match(fs, /uniform sampler2D citySwatchLut;/);
    assert.match(fs, /texelFetch\(citySwatchLut,\s*ivec2\(min\(int\(swatch\),\s*15\),\s*0\),\s*0\)\.rgb/);
    assert.match(fs, /texelFetch\(citySwatchLut,\s*ivec2\(min\(int\(swatch\),\s*15\),\s*1\),\s*0\)\.rgb/);
    assert.match(fs, /texelFetch\(citySwatchLut,\s*ivec2\(min\(int\(swatch\),\s*15\),\s*2\),\s*0\)\.rgb/);
    assert.ok(shader.uniforms.citySwatchLut?.value?.isDataTexture, 'citySwatchLut uniform must bind a DataTexture');
    assert.equal(shader.uniforms.citySwatchLut.value.image.width, 16);
    assert.equal(shader.uniforms.citySwatchLut.value.image.height, 3);
    for(const call of fs.matchAll(/cityFacadeSeam\([^,]+,\s*(0\.\d+)\)/g))assert.ok(Number(call[1])>0);

    // 校验所有 smoothstep(edge0, edge1, x) 严格升序（edge0 < edge1）
    const smoothstepMatches = [...fs.matchAll(/smoothstep\(\s*([^,]+?)\s*,\s*([^,]+?)\s*,/g)];
    assert.ok(smoothstepMatches.length >= 6, 'expected enhanced smoothstep calls');
    for (const [, edge0, edge1] of smoothstepMatches) {
      const n0 = Number(edge0);
      const n1 = Number(edge1);
      if (Number.isFinite(n0) && Number.isFinite(n1)) {
        assert.ok(n0 < n1, `smoothstep must be ascending: smoothstep(${edge0}, ${edge1}, ...)`);
      } else {
        // 符号表达式校验：cityTopLimit - 0.18 < cityTopLimit、cityStart < cityStart + 0.10、0.0 < cityEdgeWidth.*
        const okSymbolic = (edge0 === 'cityTopLimit - 0.18' && edge1 === 'cityTopLimit')
          || (edge0 === 'cityStart' && edge1 === 'cityStart + 0.10')
          || (edge0 === '0.0' && /^(cityEdgeWidth\.[xy]|width)$/.test(edge1));
        assert.ok(okSymbolic, `unexpected symbolic smoothstep(${edge0}, ${edge1}, ...)`);
      }
    }

    // 发光写入在 emissivemap_fragment 后、fog_fragment 之前
    const emissiveIncludePos = fs.indexOf('#include <emissivemap_fragment>');
    const emissiveWritePos = fs.indexOf('totalEmissiveRadiance += cityGlassCoverage');
    const fogIncludePos = fs.indexOf('#include <fog_fragment>');
    assert.ok(emissiveIncludePos >= 0 && emissiveWritePos > emissiveIncludePos, 'emissive write must follow emissivemap_fragment');
    assert.ok(fogIncludePos > emissiveWritePos, 'emissive write must precede fog_fragment');
    for (const write of fs.matchAll(/\btotalEmissiveRadiance\s*\+=/g)) {
      assert.ok(write.index > emissiveIncludePos && write.index < fogIncludePos);
    }
    assert.match(fs, /cityRepeatUv = vec2\(3\.0 \/ 64\.0\);\s*cityFacadeDx = vec2\(0\.0\);\s*cityFacadeDy = vec2\(0\.0\);/);
    assert.match(fs, /cityFloorHash < 0\.52 && cityRandOn < 0\.81/);
    assert.match(fs, /cityTotalFloors >= 10u/);
    assert.match(fs, /min\(cityEmission \* cityFacadeNightStrength, vec3\(0\.98\)\)/);

    // 有图/无图路径区分
    if (withEmissive) {
      assert.match(fs, /textureGrad\(cityEmissiveMap/);
      assert.match(fs, /mix\(0\.85, 1\.15/);
    } else {
      assert.doesNotMatch(fs, /textureGrad\(cityEmissiveMap/);
    }

    return mat;
  };

  for (const emissiveMap of [null, emissiveTex]) {
    const skyMat = useFacadeAtlas(legacyMat.clone(), {
      layers: surfaces.texture('buildingRoles'), palette, emissiveMap, enhancedFacades: true, skyUniforms: {},
    });
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.lambert.vertexShader,
      fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
    };
    skyMat.onBeforeCompile(shader);
    assertSafeFloatLiterals(shader);
    assert.match(shader.fragmentShader, /uniform vec3 uFacadeSkyTop/);
    skyMat.dispose();
  }

  const enhWith = checkEnhanced(true);
  const enhWithout = checkEnhanced(false);
  assert.notEqual(enhWith.customProgramCacheKey(), enhWithout.customProgramCacheKey());

  // 确认 world.mjs 已启用 enhancedFacades: true 与 1.2s 平滑过渡
  const worldSource = readFileSync(path.join(ROOT, 'src', 'world.mjs'), 'utf8') + '\n' + readFileSync(path.join(ROOT, 'src', 'world-clock.mjs'), 'utf8');
  assert.match(worldSource, /enhancedFacades:\s*true/);
  assert.match(worldSource, /facadeGlowDuration\s*=[^;\n]*1\.2/);

  legacyMat.dispose();
  enhWith.dispose();
  enhWithout.dispose();
  emissiveTex.dispose();
  palette.dispose();
  surfaces.dispose();
});

test('增强立面参考值覆盖日照、标牌、屋顶细节及各夜景分支', () => {
  const C = FACADE_NIGHT_CLASS;
  const makeMeta = (nightClass, swatch = 1, topFloorCount = 1, flags = 1) =>
    unpackFacadeVertexMetadata(...packFacadeVertexMetadata({ wallSeed: 17, topFloorCount, nightClass, flags, swatch }));
  const ground = { u: 0.5, v: 0.85, bays: 4, tileZone: 0, frameAlpha: 1, metadata: makeMeta(C.COMMERCIAL) };
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);
  const day = evaluateFacadeDetail(ground);
  close(day.wall, 0.92);
  close(day.frame, 0.81);
  close(day.signMix, 0.38);
  assert.ok(day.glass[2] > 1);
  assert.deepEqual(day.emissive, [0, 0, 0]);
  close(evaluateFacadeDetail({ ...ground, v: 0.2 }).frame, 1.01);
  close(evaluateFacadeDetail({ ...ground, v: 0.73 }).storefront, 0.87);
  close(evaluateFacadeDetail({ ...ground, u: 0.01, v: 0.5 }).storefront, 0.92);
  const sign = evaluateFacadeDetail({ ...ground, cityNightGlow: 1 });
  const neon = FACADE_SIGN_EMISSION[FACADE_SIGN_COLORS.indexOf(day.signRgb)];
  sign.emissive.forEach((channel, i) => close(channel, 0.7 * (0.10 * [1, 0.8, 0.54][i] + 0.90 * neon[i])));
  assert.deepEqual(evaluateFacadeDetail({ ...ground, cityNightGlow: 1, fw: [0.55, 0] }).emissive, [0, 0, 0]);
  assert.deepEqual(evaluateFacadeDetail({ ...ground, cityNightGlow: 1, bays: 0 }).emissive, [0, 0, 0]);
  for (const roofMarker of [-1, -2]) {
    const roof = { u: 1, v: 1.32, roofMarker, cityNightGlow: 1 };
    close(evaluateFacadeDetail(roof).roof, 1.05532);
    close(evaluateFacadeDetail({ ...roof, u: roof.u + 1024 / 4 }).roof, 1.05532);
    assert.deepEqual(evaluateFacadeDetail(roof).emissive, [0, 0, 0]);
  }
  const night = { u: 0.5, v: 0.5, bays: 64, tileZone: 0, glassAlpha: 1, cityNightGlow: 1 };
  for (const [nightClass, expected] of [
    [C.CIVIC, [0.48, 0.432, 0.3456]],
    [C.INDUSTRIAL, [0.77, 0.88, 1].map(c=>c * 0.43 * (0.45 + 0.55 * 7 / 27))],
  ]) {
    const bay = Array.from({length:64}, (_,i)=>i).find(i => windowHash(17, i, 0, FACADE_WINDOW_SALTS.enabled) < (nightClass===C.CIVIC?0.58:0.16));
    const actual = evaluateFacadeDetail({ ...night, u: bay + 0.5, metadata: makeMeta(nightClass) }).emissive;
    actual.forEach((channel, i) => close(channel, expected[i]));
  }
  const litBay = Array.from({length:64}, (_,i)=>i).find(i => evaluateWindowLight(17, i, 0, { isGround: true }).lit);
  const legacy = evaluateWindowLight(17, litBay, 0, { isGround: true });
  const protectedResult = evaluateFacadeDetail({ ...night, u: litBay + 0.5, metadata: makeMeta(C.DOMESTIC, 0) });
  assert.deepEqual(protectedResult.emissive, legacy.colour.map(c=>c*legacy.intensity));
  const warmBay = Array.from({length:64}, (_,i)=>i).find(i => evaluateWindowLight(17, i, 0, { isGround: true }).lit
    && windowHash(17, i, 0, FACADE_WINDOW_SALTS.temperature)<0.12);
  const domestic = evaluateFacadeDetail({ ...night, u: warmBay + 0.5, v: 0.25, metadata: makeMeta(C.DOMESTIC) });
  assert.ok(domestic.emissive[0] > 0.62 * 0.85 + 0.10);
  assert.deepEqual(evaluateFacadeDetail({ ...night, metadata: makeMeta(C.SHELTER) }).emissive, [0, 0, 0]);
  assert.deepEqual(evaluateFacadeDetail(night).emissive, [0, 0, 0]);
});

test('办公楼分层亮灯约 42%，冠沿覆盖 10 层边界和无窗墙', () => {
  const office = FACADE_NIGHT_CLASS.OFFICE;
  const crown = encodeOfficeSeed(0x7fffff, true);
  assert.equal(crown, -16777216);
  assert.equal(Math.fround(crown), crown);
  assert.equal(encodeOfficeSeed(0, false), -1);
  assert.equal(encodeOfficeSeed(0, true), -8388609);
  assert.equal(encodeOfficeSeed(0x7fffff, false), -8388608);
  const meta = (floors, flags=1, swatch=1) =>
    unpackFacadeVertexMetadata(...(packFacadeVertexMetadata({ wallSeed: 17, topFloorCount: floors, nightClass: office, flags, swatch }) ?? [1,1,1]));
  for (const floors of [1, 9, 10, 32766, 32767]) {
    const inputs = { metadata: meta(floors, 3), u: 0.5, v: floors - 0.06, bays: 0, officeMarker: crown, cityNightGlow: 1 };
    const expected = floors >= 10 && floors <= 32766 ? [0.83, 0.91, 1].map(c=>c*0.23) : [0, 0, 0];
    assert.deepEqual(evaluateFacadeDetail(inputs).emissive, expected);
    assert.deepEqual(evaluateFacadeDetail({ ...inputs, cityNightGlow: 0.35 }).emissive, [0, 0, 0]);
    assert.deepEqual(evaluateFacadeDetail({ ...inputs, officeMarker: encodeOfficeSeed(0x7fffff, false) }).emissive, [0, 0, 0]);
  }
  const rim = { metadata: meta(9), v: 8.94, bays: 0, officeMarker: crown, cityNightGlow: 1 };
  assert.ok(evaluateFacadeDetail(rim).emissive[2] > 0);
  assert.equal(evaluateFacadeDetail({ ...rim, metadata: meta(9, 0) }).emissive[2], 0);
  assert.equal(evaluateFacadeDetail({ ...rim, metadata: meta(9, 1, 0) }).emissive[2], 0);
  assert.equal(evaluateFacadeDetail({ ...rim, fw: [0, 0.14] }).emissive[2], 0);
  let active = 0;
  const metadata = meta(1024, 0);
  for (const seed of [0, 0x7fffff]) for (let floor=0; floor<1024; floor++) for (let bay=0; bay<32; bay++) {
    const rgb = evaluateFacadeDetail({ u:bay+0.5, v:floor+0.5, bays:64,
      metadata, officeMarker:encodeOfficeSeed(seed,false), glassAlpha:1, cityNightGlow:1 }).emissive;
    const lit = windowHash(seed,0,floor,0x3c6ef372)<0.52 && windowHash(metadata.wallSeed,bay,floor,0x1a2b3c4d)<0.81;
    assert.deepEqual(rgb, lit?[0.84,0.93,1.0].map(c=>c*0.55):[0,0,0]);
    active+=Number(lit);
  }
  assert.ok(Math.abs(active/(2*1024*32) - 0.4212) < 0.03);
});

test('5. 合批与编码精度：Float32 精确无舍入、合批前后 color/Uint16 调色板完整保留、Object.hasOwn 原型链键安全拒绝', async () => {
  // Float32 边界往返无舍入验证
  const edgeCases = [
    { shade: 1.0, wallSeed: 0, topFloorCount: 1, nightClass: 0, flags: 0, swatch: 0 },
    { shade: 1.0, wallSeed: FACADE_LOOK_MAX_UINT24, topFloorCount: FACADE_LOOK_MAX_FLOORS, nightClass: 7, flags: 3, swatch: 15 },
    { shade: 0.79, wallSeed: 0xabcdef, topFloorCount: 42, nightClass: 2, flags: 1, swatch: 8 },
  ];
  for (const input of edgeCases) {
    const [r, g, b] = packFacadeVertexMetadata(input);
    assert.ok(Math.abs(b) <= FACADE_LOOK_MAX_UINT24, `|B|=${Math.abs(b)} must be <= 16777215 for exact float32`);
    const fr = Math.fround(r);
    const fg = Math.fround(g);
    const fb = Math.fround(b);
    assert.equal(fg, g, 'wallSeed must survive Float32 without rounding');
    assert.equal(fb, b, 'packed B must survive Float32 without rounding');
    const decoded = unpackFacadeVertexMetadata(fr, fg, fb);
    assert.equal(decoded.valid, true);
    assert.equal(decoded.wallSeed, input.wallSeed);
    assert.equal(decoded.topFloorCount, input.topFloorCount);
    assert.equal(decoded.nightClass, input.nightClass);
    assert.equal(decoded.flags, input.flags);
    assert.equal(decoded.swatch, input.swatch);
  }
  assert.equal(packFacadeVertexMetadata({ shade: 1.0, wallSeed: 1234567, topFloorCount: 99999, nightClass: 3, flags: 2, swatch: 9 }), null);

  // 合批前后 color 编码与 Uint16 facadePalette 完整无损，0 新增 Draw Call
  const surfaces = createPixelPalette();
  const kit = createBuildingKit({ surfaces, enhancedFacades: true });
  const group = new THREE.Group();
  const buildings = [
    makeBuilding('batch-a', { building: 'yes' }),
    makeBuilding('batch-b', { building: 'apartments', 'building:material': 'brick' }),
    { id: 'batch-unsplit', height: 21, polygon: RECT_RING }, // 无 sourceType 走未切墙路径
  ];
  for (let i = 0; i < buildings.length; i += 1) {
    const b = buildings[i];
    const d = resolveBuildingDimensions(b);
    const g = createBuildingGeometry(b, ENTRY, d).geometry;
    const mesh = kit.create(b, g, 0, ENTRY, d);
    mesh.position.x = i * 25;
    group.add(mesh);
  }
  const expandAttr = (geom, attrName) => {
    const a = geom.attributes[attrName];
    if (!geom.index) return [...a.array];
    const out = [];
    const idx = geom.index;
    const item = a.itemSize;
    for (let i = 0; i < idx.count; i += 1) {
      const base = idx.getX(i) * item;
      for (let k = 0; k < item; k += 1) out.push(a.array[base + k]);
    }
    return out;
  };
  const expected = {};
  for (const attr of ['color', 'facadePalette', 'facadeTile', 'facadeBays', 'surfaceRole', 'uv']) {
    expected[attr] = group.children.flatMap((m) => expandAttr(m.geometry, attr));
  }
  const sharedMaterial = group.children[0].material;
  assert.ok(group.children.every((m) => m.material === sharedMaterial));
  mergeStaticMeshes(group, sharedMaterial);
  assert.equal(group.children.length, 1, 'all enhanced buildings must batch into 1 draw call');
  const merged = group.children[0].geometry;
  assert.equal(merged.attributes.facadePalette.array.constructor, Uint16Array);
  for (const [attr, values] of Object.entries(expected)) {
    assert.deepEqual(expandAttr(merged, attr), values, `merged ${attr} mismatch`);
  }
  merged.dispose();
  kit.dispose();

  // 原型链键（'toString' / 'constructor' / 'valueOf'）安全拒绝
  const protoKeys = ['toString', 'constructor', 'valueOf', '__proto__'];
  const matPalette = createBuildingMaterialPalette();
  for (const key of protoKeys) {
    assert.equal(resolveBuildingAsset({ assetSource: { tags: { building: key } } }).family, 'unknown');
    assert.equal(sourceColour(key), null);
    assert.throws(() => surfacePixels(key), RangeError);
    assert.throws(() => matPalette.register(resolveBuildingMaterials({}), key), RangeError);

    const matRes = resolveBuildingMaterials({ assetSource: { tags: { 'building:material': key, 'building:colour': key } } });
    assert.equal(matRes.roles.wall.colour, null);
    assert.ok(matRes.unresolvedInputs.length >= 2);

    const picked = selectFacadeProfile(
      { id: 'proto-test', height: 20 },
      { family: key, profile: { index: 0 }, sourceKey: 'way/proto' },
      { residential: [1] },
    );
    assert.equal(picked, 0);
  }
  matPalette.dispose();

  // manifest 动态家族容器使用 Object.create(null) 抵御原型链键
  const extPalette = createPixelPalette();
  const w = 544;
  const h = 68 * 3;
  const blank = new Uint8Array(w * h * 4);
  const mask = new Uint8Array(w * h * 4);
  const res = await extPalette.loadExternalTextures({
    fetcher: async (url) => {
      if (url === '/data/texture-manifest.json') {
        return {
          ok: true,
          json: async () => ({
            schemaVersion: 1,
            atlas: { columns: 8, rows: 3, tileSize: 68, path: 'a.png', rolesMaskPath: 'm.png' },
            facades: [{ baseFamily: 'constructor', profileIndex: 0, tileIndex: 0, heightBand: 'any', references: [] }],
            surfaces: [{ slotKey: 'surfaces/toString', path: 'bad.png' }],
          }),
        };
      }
      return { ok: true, blob: async () => ({ url }) };
    },
    decodeImage: async (blob) => ({ data: blob.url.includes('m.png') ? mask : blank, width: w, height: h }),
  });
  assert.equal(res.facadeAtlasLoaded, true);
  assert.equal(Object.getPrototypeOf(extPalette.getFacadeMeta().variants), null);
  assert.equal(Object.getPrototypeOf(extPalette.getFacadeMeta().variantProfiles), null);
  extPalette.dispose();
  surfaces.dispose();
});

test('6. 回归：增强 vertex shader USE_COLOR 守卫与 Float32 24 位无进位精确还原（超界回退旧路径）', () => {
  const surfaces = createPixelPalette();
  const palette = createBuildingMaterialPalette();
  const mat = useFacadeAtlas(
    createCityMaterial(0xffffff, { map: surfaces.texture('buildingAtlas'), vertexColors: true }),
    { layers: surfaces.texture('buildingRoles'), palette, rows: 3, enhancedFacades: true },
  );
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  mat.onBeforeCompile(shader);

  // 截取注入的 color_vertex 块，确认 #if defined( USE_COLOR ) 外不引用 color，且不含 + 0.5 进位
  const startIdx = shader.vertexShader.indexOf('vCityFacadeMeta = uvec2(0u);');
  assert.ok(startIdx >= 0, 'enhanced vertex shader must initialize vCityFacadeMeta');
  const injectedBlock = shader.vertexShader.slice(startIdx, shader.vertexShader.indexOf('#endif', startIdx) + '#endif'.length);
  const beforeGuard = injectedBlock.slice(0, injectedBlock.indexOf('#if defined( USE_COLOR )'));
  assert.doesNotMatch(beforeGuard, /\bcolor\b/, 'must not reference color attribute outside #if defined( USE_COLOR )');
  assert.match(injectedBlock, /color\.b <= -513\.0 && color\.b >= -16776704\.0/);
  assert.match(injectedBlock, /uint cityTopFloors = cityPacked >> 9u;/);
  assert.match(injectedBlock, /if \(cityTopFloors >= 1u && cityTopFloors <= 32766u\)/);
  assert.match(injectedBlock, /#if defined\( USE_COLOR \)[\s\S]*uint cityPacked = uint\(-color\.b\) - 1u;[\s\S]*uint citySeed = uint\(color\.g\);[\s\S]*#endif/);
  assert.doesNotMatch(injectedBlock, /color\.[bg]\s*\+\s*0\.5/, 'must not add 0.5 to 24-bit float32 integers');

  // 模拟 WebGL2 vertex shader 的 float32 条件与转换逻辑，校验 topFloorCount 1..32766 精确还原及越界回退旧路径
  const simulateVertexDecode = (r, g, b) => {
    const fg = Math.fround(g);
    const fb = Math.fround(b);
    if (fb <= -513.0 && fb >= -16776704.0 && fb === Math.floor(fb) && fg >= 0.0 && fg <= 16777215.0 && fg === Math.floor(fg)) {
      const packed = ((-fb) >>> 0) - 1;
      const topFloors = packed >>> 9;
      if (topFloors >= 1 && topFloors <= 32766) {
        return { vCityFacadeWall: 1.0, seed: fg >>> 0, packed, topFloors };
      }
    }
    return { vCityFacadeWall: 0.0, seed: 0, packed: 0, topFloors: 0 };
  };

  const minPacked = packFacadeVertexMetadata({
    shade: 1.0,
    wallSeed: 0,
    topFloorCount: 1,
    nightClass: 0,
    flags: 0,
    swatch: 0,
  });
  assert.deepEqual(minPacked, [1.0, 0, -513]);
  assert.equal(unpackFacadeVertexMetadata(...minPacked)?.topFloorCount, 1);
  assert.equal(simulateVertexDecode(...minPacked).vCityFacadeWall, 1.0);
  assert.equal(simulateVertexDecode(...minPacked).topFloors, 1);

  const maxPacked = packFacadeVertexMetadata({
    shade: 1.0,
    wallSeed: FACADE_LOOK_MAX_UINT24,
    topFloorCount: FACADE_LOOK_MAX_FLOORS,
    nightClass: 7,
    flags: 3,
    swatch: 15,
  });
  assert.deepEqual(maxPacked, [1.0, 16777215, -16776704]);
  assert.equal(Math.fround(maxPacked[1]), 16777215);
  const decodedMax = simulateVertexDecode(...maxPacked);
  assert.equal(decodedMax.vCityFacadeWall, 1.0);
  assert.equal(decodedMax.seed, 16777215, 'float32 16777215 must decode back to 16777215 without rounding to 16777216');
  assert.equal(decodedMax.packed, -maxPacked[2] - 1);
  assert.equal(decodedMax.topFloors, 32766);
  assert.equal(unpackFacadeVertexMetadata(...maxPacked)?.topFloorCount, 32766);

  // 严格拒绝 topFloorCount = 0（color.b = -1..-512）与 topFloorCount = 32767（color.b = -16776705..-16777215）
  assert.equal(packFacadeVertexMetadata({ shade: 1.0, wallSeed: 12, topFloorCount: 0, nightClass: 0, flags: 0, swatch: 0 }), null);
  assert.equal(packFacadeVertexMetadata({ shade: 1.0, wallSeed: 12, topFloorCount: 32767, nightClass: 0, flags: 0, swatch: 0 }), null);
  assert.equal(packFacadeVertexMetadata({ shade: 1.0, wallSeed: 12, topFloorCount: 1.5, nightClass: 0, flags: 0, swatch: 0 }), null);
  assert.equal(packFacadeVertexMetadata({ shade: 1.0, wallSeed: -1, topFloorCount: 1, nightClass: 0, flags: 0, swatch: 0 }), null);
  assert.equal(packFacadeVertexMetadata({ shade: 1.0, wallSeed: 16777216, topFloorCount: 1, nightClass: 0, flags: 0, swatch: 0 }), null);
  assert.equal(packFacadeVertexMetadata({ shade: 1.0, wallSeed: 12, topFloorCount: 1, nightClass: 8, flags: 0, swatch: 0 }), null);
  assert.equal(packFacadeVertexMetadata({ shade: 1.0, wallSeed: 12, topFloorCount: 1, nightClass: 0, flags: 4, swatch: 0 }), null);
  assert.equal(packFacadeVertexMetadata({ shade: 1.0, wallSeed: 12, topFloorCount: 1, nightClass: 0, flags: 0, swatch: 16 }), null);

  for (const badB of [-1, -512, -16776705, -16777215]) {
    assert.equal(simulateVertexDecode(1, 12, badB).vCityFacadeWall, 0.0, `vertex shader must reject color.b=${badB}`);
    assert.equal(unpackFacadeVertexMetadata(1, 12, badB), null, `unpackFacadeVertexMetadata must reject color.b=${badB}`);
  }

  // 其他超界与非整数值回退 vCityFacadeWall = 0.0 与 null
  assert.equal(simulateVertexDecode(1, 16777216, -513).vCityFacadeWall, 0.0);
  assert.equal(simulateVertexDecode(1, -1, -513).vCityFacadeWall, 0.0);
  assert.equal(simulateVertexDecode(1, 12.5, -513).vCityFacadeWall, 0.0);
  assert.equal(simulateVertexDecode(1, 12, -16777216).vCityFacadeWall, 0.0);
  assert.equal(simulateVertexDecode(1, 12, -0.5).vCityFacadeWall, 0.0);
  assert.equal(unpackFacadeVertexMetadata(1, 16777216, -513), null);
  assert.equal(unpackFacadeVertexMetadata(1, 12, -16777216), null);
  assert.equal(unpackFacadeVertexMetadata(1, 12.5, -513), null);

  mat.dispose();
  palette.dispose();
  surfaces.dispose();
});

test('7. 回归：显式 building:colour 红墙受保护样本在白天跳过 cityTrim，双图集路径与基线完全一致', () => {
  const meta = loadManifestMeta();
  const surfaces = createPixelPalette();
  const palette = createBuildingMaterialPalette();
  const emissiveTex = new THREE.DataTexture(new Uint8Array(68 * 68 * 4), 68, 68, THREE.RGBAFormat);

  // 校验所有未受保护的非构筑物建筑 swatch >= 1，仅受保护/构筑物为 0
  const redWallBuilding = makeBuilding('prot-red-wall', { 'building:colour': 'red' });
  const redDim = resolveBuildingDimensions(redWallBuilding);
  const redAsset = resolveBuildingAsset(redWallBuilding);
  const redLookExt = resolveFacadeLook(redWallBuilding, redAsset, redDim, {
    facadeRows: meta.rows,
    facadeVariants: meta.variantProfiles,
    facadeReferences: meta.references,
    fallbackProfileIndex: 0,
  });
  const redLookProc = resolveFacadeLook(redWallBuilding, redAsset, redDim, {
    facadeRows: 3,
    facadeVariants: null,
    facadeReferences: null,
    fallbackProfileIndex: 0,
  });
  assert.equal(redLookExt.protected, true);
  assert.equal(redLookExt.swatch, 0);
  assert.equal(redLookProc.protected, true);
  assert.equal(redLookProc.swatch, 0);

  // 双图集（外部 PNG 图集 rows=12 + 程序化图集 rows=3）下检查 map_fragment 对 citySwatch == 0u 的早退逻辑
  for (const rows of [3, meta.rows]) {
    const mat = useFacadeAtlas(
      createCityMaterial(0xffffff, { map: surfaces.texture('buildingAtlas'), vertexColors: true }),
      { layers: surfaces.texture('buildingRoles'), palette, rows, emissiveMap: rows > 3 ? emissiveTex : null, enhancedFacades: true },
    );
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.lambert.vertexShader,
      fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
    };
    mat.onBeforeCompile(shader);
    const fs = shader.fragmentShader;
    const swatchBranch = fs.match(/if \(citySwatch == 0u\) \{([\s\S]*?)\} else \{/);
    assert.ok(swatchBranch, `rows=${rows}: must have explicit citySwatch == 0u early bypass branch`);
    const bypassBody = swatchBranch[1];
    assert.doesNotMatch(bypassBody, /cityTrim/, `rows=${rows}: citySwatch == 0u must skip cityTrim completely`);
    assert.doesNotMatch(bypassBody, /citySwatch_wall/, `rows=${rows}: citySwatch == 0u must skip swatch scaling`);
    assert.match(bypassBody, /if \(vCityPalette < 0\.5\) cityFacadeColour = textureGrad\(map, cityFacadeUv, cityFacadeDx, cityFacadeDy\);/);
    assert.match(bypassBody, /else cityFacadeColour = cityWallSample \* vec4\(vCityWall, 1\.0\) \+ cityGlassSample \* vec4\(vCityGlass, 1\.0\) \+ cityFrameSample \* vec4\(vCityFrame, 1\.0\) \+ cityRoofSample \* vec4\(vCityRoof, 1\.0\);/);
    mat.dispose();
  }

  emissiveTex.dispose();
  palette.dispose();
  surfaces.dispose();
});

test('8. 回归：2.7 米未切短墙禁止夜间亮灯，宽未切长墙正常保留夜窗亮灯', () => {
  const surfaces = createPixelPalette();
  const kit = createBuildingKit({ surfaces, enhancedFacades: true });
  // 无 sourceType 走 applyFacadeUV 未切墙路径：短边 2.7m（< bayWidth 4m）× 长边 12m（>= bayWidth 4m）
  const unsplitBuilding = {
    id: 'unsplit-narrow-2m7',
    height: 14,
    polygon: [[0, 0], [2.7, 0], [2.7, 12], [0, 12], [0, 0]],
  };
  const dim = resolveBuildingDimensions(unsplitBuilding);
  const geom = createBuildingGeometry(unsplitBuilding, ENTRY, dim).geometry;
  const mesh = kit.create(unsplitBuilding, geom, 0, ENTRY, dim);

  const p = mesh.geometry.attributes.position;
  const n = mesh.geometry.attributes.normal;
  const c = mesh.geometry.attributes.color;
  const bays = mesh.geometry.attributes.facadeBays;
  const role = mesh.geometry.attributes.surfaceRole;

  let shortWallVerts = 0;
  let longWallVerts = 0;
  for (let i = 0; i < p.count; i += 1) {
    if (role.getX(i) !== 0) continue;
    assert.equal(bays.getX(i), -1, 'unsplit wall must preserve facadeBays === -1 contract');
    const meta = unpackFacadeVertexMetadata(c.getX(i), c.getY(i), c.getZ(i));
    assert.equal(meta.valid, true);
    assert.equal(meta.unsplitGround, true);
    const isShortWall = Math.abs(n.getZ(i)) > 0.5; // 沿 X 轴 2.7m 墙面的法线指向 ±Z
    if (isShortWall) {
      shortWallVerts += 1;
      assert.equal(meta.nightClass, FACADE_NIGHT_CLASS.SHELTER, '2.7m unsplit short wall must pack nightClass === 5 (SHELTER)');
      const light = evaluateWindowLight(meta.wallSeed, 0, 0, { nightClass: meta.nightClass, isGround: true, cityNightGlow: 1.0 });
      assert.equal(light.lit, false, '2.7m unsplit short wall must never light at night');
      assert.equal(light.intensity, 0);
    } else {
      longWallVerts += 1;
      assert.notEqual(meta.nightClass, FACADE_NIGHT_CLASS.SHELTER, '12m unsplit long wall must keep active nightClass');
    }
  }
  assert.ok(shortWallVerts > 0 && longWallVerts > 0, 'must test both 2.7m short wall and 12m long wall vertices');

  geom.dispose();
  kit.dispose();
  surfaces.dispose();
});

test('9. 回归：无 ID 足迹在旋转起点、反转绕序、互换孔洞顺序后 canonicalFootprintKey 与 resolveFacadeLook 完全一致', () => {
  const meta = loadManifestMeta();
  const outer = [[0, 0], [30, 0], [30, 20], [0, 20], [0, 0]];
  const holeA = [[4, 4], [10, 4], [10, 10], [4, 10], [4, 4]];
  const holeB = [[18, 6], [25, 6], [25, 14], [18, 14], [18, 6]];

  const baseFootprint = { polygon: outer, holes: [holeA, holeB] };
  const rotatedOuter = { polygon: [[30, 20], [0, 20], [0, 0], [30, 0], [30, 20]], holes: [holeA, holeB] };
  const reversedOuter = { polygon: [...outer].reverse(), holes: [holeA, holeB] };
  const swappedAndReversedHoles = {
    polygon: [[30, 0], [0, 0], [0, 20], [30, 20]], // 无闭合点 + 反转 + 旋转
    holes: [
      [[25, 14], [18, 14], [18, 6], [25, 6]], // holeB 旋转且无闭合点
      [...holeA].reverse(), // holeA 反转
    ],
  };

  const baseKey = canonicalFootprintKey(baseFootprint);
  assert.equal(canonicalFootprintKey(rotatedOuter), baseKey);
  assert.equal(canonicalFootprintKey(reversedOuter), baseKey);
  assert.equal(canonicalFootprintKey(swappedAndReversedHoles), baseKey);

  // resolveFacadeLook 在无 ID 足迹下全部输出 100% 一致
  const opts = {
    facadeRows: meta.rows,
    facadeVariants: meta.variantProfiles,
    facadeReferences: meta.references,
    fallbackProfileIndex: 0,
  };
  const makeNoId = (fp) => ({ height: 54, polygon: fp.polygon, holes: fp.holes });
  const baseBuilding = makeNoId(baseFootprint);
  const baseLook = resolveFacadeLook(baseBuilding, resolveBuildingAsset(baseBuilding), resolveBuildingDimensions(baseBuilding), opts);
  for (const variant of [rotatedOuter, reversedOuter, swappedAndReversedHoles]) {
    const b = makeNoId(variant);
    const look = resolveFacadeLook(b, resolveBuildingAsset(b), resolveBuildingDimensions(b), opts);
    assert.deepEqual(look, baseLook);
  }
});

test('10. 回归：受保护（显式 building:colour=red）未切墙经 applyFacadeUV 后 UV 与旧路径逐值 100% 相同', () => {
  const building = {
    id: 'unsplit-protected-red',
    height: 15,
    polygon: [[0, 0], [16, 0], [16, 10], [0, 10], [0, 0]],
    assetSource: { key: 'way/unsplit-protected-red', tags: { 'building:colour': 'red', 'building:levels': '3.5' } },
  };
  const dimensions = resolveBuildingDimensions(building);
  const asset = resolveBuildingAsset(building);
  const facadeLook = resolveFacadeLook(building, asset, dimensions);
  assert.equal(facadeLook.protected, true);
  assert.equal(facadeLook.swatch, 0);

  const rings = [building.polygon];
  const geomLegacy = createBuildingGeometry(building, ENTRY, dimensions).geometry;
  const geomProtected = createBuildingGeometry(building, ENTRY, dimensions).geometry;

  applyFacadeUV(geomLegacy, { rings, dimensions, repeatHeightMeters: 3.2, vOriginMeters: 0.7 });
  applyFacadeUV(geomProtected, { rings, dimensions, repeatHeightMeters: 3.2, vOriginMeters: 0.7, facadeLook });

  const uvLegacy = geomLegacy.attributes.uv.array;
  const uvProtected = geomProtected.attributes.uv.array;
  assert.equal(uvProtected.length, uvLegacy.length);
  for (let i = 0; i < uvLegacy.length; i += 1) {
    assert.equal(uvProtected[i], uvLegacy[i], `protected unsplit UV mismatch at index ${i}`);
  }

  geomLegacy.dispose();
  geomProtected.dispose();
});

test('11. 回归：180 m² 浮点边界无 ID 足迹在反转/旋转/孔洞重排后 footprintMetrics().area 逐 bit 相等且选型完全一致', () => {
  const meta = loadManifestMeta();
  // 旋转 3-4-5 矩形（15×12 = 180 m²，带浮点偏移），以及 20×10 含双 10 m² 孔洞（净面积 180 m²）
  const rotated180 = [
    [0.1, 0.2],
    [9.1, 12.2],
    [-0.5, 19.4],
    [-9.5, 7.4],
    [0.1, 0.2],
  ];
  const holedOuter = [
    [0.3, 0.7],
    [20.3, 0.7],
    [20.3, 10.7],
    [0.3, 10.7],
    [0.3, 0.7],
  ];
  const hole1 = [
    [1.3, 1.7],
    [5.3, 1.7],
    [5.3, 4.2],
    [1.3, 4.2],
    [1.3, 1.7],
  ];
  const hole2 = [
    [10.3, 5.7],
    [14.3, 5.7],
    [14.3, 8.2],
    [10.3, 8.2],
    [10.3, 5.7],
  ];

  const groups = [
    [
      { polygon: rotated180 },
      { polygon: [...rotated180].reverse() },
      { polygon: [rotated180[2], rotated180[3], rotated180[0], rotated180[1]] },
      { polygon: [rotated180[1], rotated180[0], rotated180[3], rotated180[2], rotated180[1]] },
    ],
    [
      { polygon: holedOuter, holes: [hole1, hole2] },
      { polygon: [...holedOuter].reverse(), holes: [[...hole2].reverse(), [...hole1].reverse()] },
      {
        polygon: [holedOuter[2], holedOuter[3], holedOuter[0], holedOuter[1]],
        holes: [
          [hole2[2], hole2[3], hole2[0], hole2[1]],
          [hole1[1], hole1[2], hole1[3], hole1[0]],
        ],
      },
    ],
  ];

  const opts = {
    facadeRows: meta.rows,
    facadeVariants: meta.variantProfiles,
    facadeReferences: meta.references,
    fallbackProfileIndex: 0,
  };

  for (const variants of groups) {
    const baseMetrics = footprintMetrics(variants[0]);
    const baseKey = canonicalFootprintKey(variants[0]);
    const baseBuilding = { height: 12, polygon: variants[0].polygon, holes: variants[0].holes };
    const baseLook = resolveFacadeLook(
      baseBuilding,
      resolveBuildingAsset(baseBuilding),
      resolveBuildingDimensions(baseBuilding),
      opts,
    );
    assert.ok(Math.abs(baseMetrics.area - 180) < 1e-9, `expected ~180 m², got ${baseMetrics.area}`);

    for (const variant of variants.slice(1)) {
      const m = footprintMetrics(variant);
      assert.equal(Object.is(m.area, baseMetrics.area), true, `area must be bit-identical: ${m.area} vs ${baseMetrics.area}`);
      assert.equal(Object.is(m.aspectRatio, baseMetrics.aspectRatio), true, 'aspectRatio must be bit-identical');
      assert.equal(canonicalFootprintKey(variant), baseKey);

      const b = { height: 12, polygon: variant.polygon, holes: variant.holes };
      const look = resolveFacadeLook(b, resolveBuildingAsset(b), resolveBuildingDimensions(b), opts);
      assert.equal(look.profileIndex, baseLook.profileIndex);
      assert.equal(look.swatch, baseLook.swatch);
      assert.deepEqual(look, baseLook);
    }
  }
});

test('12. 回归：工厂不再钳制 32766，未切墙与已切墙越界楼层均回退旧颜色路径', () => {
  const surfaces = createPixelPalette();
  const kit = createBuildingKit({ surfaces, enhancedFacades: true });
  const cases = [
    { id: 'overflow-unsplit', height: 54, levels: 32767, polygon: RECT_RING },
    makeBuilding('overflow-split', { 'building:levels': '32768' }),
  ];

  for (const building of cases) {
    const dimensions = resolveBuildingDimensions(building);
    const { geometry } = createBuildingGeometry(building, ENTRY, dimensions);
    const mesh = kit.create(building, geometry, 0, ENTRY, dimensions);
    if (mesh.userData.building.sourceType) {
      assert.equal(mesh.userData.building.upperFloors, 32767, 'split case must reach upperFloors = 32767');
    }
    const role = mesh.geometry.attributes.surfaceRole;
    const color = mesh.geometry.attributes.color;
    let wallVertices = 0;
    for (let i = 0; i < role.count; i += 1) {
      if (role.getX(i) !== 0) continue;
      wallVertices += 1;
      assert.ok(color.getZ(i) >= 0, `${building.id}: overflowing wall must use legacy non-negative color.b`);
    }
    assert.ok(wallVertices > 0, `${building.id}: factory test must inspect wall vertices`);
    geometry.dispose();
  }

  kit.dispose();
  surfaces.dispose();
});

test('13. 回归：两层楼首层不触发墙顶收边，二层与真单层楼保留墙顶收边元数据', () => {
  const surfaces = createPixelPalette();
  const kit = createBuildingKit({ surfaces, enhancedFacades: true });
  const makeSplitMesh = (id, levels, height) => {
    const building = makeBuilding(id, { 'building:levels': String(levels) }, { height });
    const dimensions = resolveBuildingDimensions(building);
    const { geometry } = createBuildingGeometry(building, ENTRY, dimensions);
    return kit.create(building, geometry, 0, ENTRY, dimensions);
  };
  const topFloorsByZone = (mesh) => {
    const result = { 0: [], 1: [] };
    const role = mesh.geometry.attributes.surfaceRole;
    const tile = mesh.geometry.attributes.facadeTile;
    const color = mesh.geometry.attributes.color;
    for (let i = 0; i < role.count; i += 1) {
      if (role.getX(i) !== 0) continue;
      const zone = Math.floor(tile.getX(i) + 0.5) % 3;
      if (zone !== 0 && zone !== 1) continue;
      const meta = unpackFacadeVertexMetadata(color.getX(i), color.getY(i), color.getZ(i));
      assert.equal(meta?.valid, true);
      result[zone].push(meta.topFloorCount);
    }
    return result;
  };

  const twoStorey = makeSplitMesh('cornice-two-storey', 2, 7);
  const twoZones = topFloorsByZone(twoStorey);
  assert.ok(twoZones[0].length > 0 && twoZones[1].length > 0, 'two-storey case must contain ground and upper wall bands');
  assert.ok(twoZones[0].every((count) => count >= 2), 'two-storey ground floor must never be marked as wall top');
  assert.ok(twoZones[1].every((count) => count === 1), 'two-storey upper band must retain one top floor');
  twoStorey.geometry.dispose();

  const oneStorey = makeSplitMesh('cornice-one-storey', 1, 3.5);
  const oneZones = topFloorsByZone(oneStorey);
  assert.ok(oneZones[0].length > 0, 'one-storey case must contain a ground wall band');
  assert.ok(oneZones[0].every((count) => count === 1), 'true one-storey ground floor must be marked as wall top');
  assert.equal(oneZones[1].length, 0);
  oneStorey.geometry.dispose();

  // 回归：已切墙总层数 32767（首层 1 + 上层 32766）时，首层传 32767 由打包器拒绝并回退旧颜色路径
  const split32767 = makeSplitMesh('split-total-32767', 32767, 32767 * 3);
  assert.equal(split32767.userData.building.upperFloors, 32766);
  {
    const role = split32767.geometry.attributes.surfaceRole;
    const tile = split32767.geometry.attributes.facadeTile;
    const color = split32767.geometry.attributes.color;
    let groundVerts = 0;
    for (let i = 0; i < role.count; i += 1) {
      if (role.getX(i) !== 0) continue;
      if (Math.floor(tile.getX(i) + 0.5) % 3 === 0) {
        groundVerts += 1;
        assert.ok(color.getZ(i) >= 0, 'split 32767-total-floor ground band must fallback to legacy non-negative color.b');
      }
    }
    assert.ok(groundVerts > 0);
  }
  split32767.geometry.dispose();

  // 回归：非 3 行/12 行图集（如 8 行图集）高层 unknown 保留原选型 0
  const bHigh = makeBuilding('unknown-high-8rows', {}, { height: 60 });
  const assetHigh = resolveBuildingAsset(bHigh);
  const dimsHigh = resolveBuildingDimensions(bHigh);
  const look8 = resolveFacadeLook(bHigh, assetHigh, dimsHigh, {
    facadeRows: 8,
    facadeVariants: { commercial: [18, 19, 24, 31], unknown: [0] },
    fallbackProfileIndex: 0,
  });
  assert.equal(look8.profileIndex, 0, '8-row atlas must keep fallback profile 0 for high unknown');

  kit.dispose();
  surfaces.dispose();
});

test('分区上下文对 null/undefined 高度与空对象安全且 Z-条带索引与原判区等价', () => {
  const districts = JSON.parse(readFileSync(path.join(ROOT, 'data', 'district-boundaries.geojson'), 'utf8'));
  const waterBodies = JSON.parse(readFileSync(path.join(ROOT, 'data', 'water-bodies.json'), 'utf8'));
  const ctx = createDistrictFacadeContext({ districts, waterBodies });
  const unindexed = { districts: ctx.districts, riverSegments: ctx.riverSegments };
  const tianxinAnchor = { x: -3400, z: 400 };
  const withNull = districtSwatch({ key: 'way/null-h', anchor: tianxinAnchor, family: 'residential', tags: {}, heightMeters: null }, ctx);
  const withUndef = districtSwatch({ key: 'way/null-h', anchor: tianxinAnchor, family: 'residential', tags: {}, heightMeters: undefined }, ctx);
  assert.equal(withNull.district, '天心区');
  assert.deepEqual(withNull, withUndef);
  assert.ok(withNull.swatch >= 1 && withNull.swatch <= 3, `null height must not coerce to <24 old-town swatch: ${withNull.swatch}`);
  assert.doesNotThrow(() => districtSwatch({ key: 'way/empty-ctx', anchor: tianxinAnchor, family: 'commercial', tags: {}, heightMeters: 30 }, {}));

  const samples = [
    { x: -3400, z: 400 }, { x: -2600, z: 0 }, { x: -6200, z: 800 },
    { x: -2400, z: -3200 }, { x: 1800, z: 3200 }, { x: -12000, z: -8000 },
    { x: 15000, z: -2000 },
  ];
  for (const anchor of samples) {
    const fast = districtSwatch({ key: `way/${anchor.x}_${anchor.z}`, anchor, family: 'residential', tags: {}, heightMeters: 12 }, ctx);
    const ref = districtSwatch({ key: `way/${anchor.x}_${anchor.z}`, anchor, family: 'residential', tags: {}, heightMeters: 12 }, unindexed);
    assert.deepEqual(fast, ref);
  }
});

test('WP-B1：全图商业双层裙楼暖光橱窗与腰线/幕墙分节着色器契约', () => {
  const C = FACADE_NIGHT_CLASS;
  const meta = (nightClass, topFloorCount = 4, flags = 1, swatch = 4) =>
    unpackFacadeVertexMetadata(...packFacadeVertexMetadata({ wallSeed: 29, topFloorCount, nightClass, flags, swatch }));
  const bay = Array.from({ length: 64 }, (_, i) => i).find(
    i => windowHash(29, i, 1, FACADE_WINDOW_SALTS.enabled) < 0.68,
  );
  const podiumComm = evaluateFacadeDetail({
    u: bay + 0.5, v: 0.5, bays: 8, tileZone: 1, glassAlpha: 1, cityNightGlow: 1,
    metadata: meta(C.COMMERCIAL, 4, 1, 4),
  });
  const groundComm = evaluateFacadeDetail({
    u: bay + 0.5, v: 0.5, bays: 8, tileZone: 0, glassAlpha: 1, cityNightGlow: 1,
    metadata: meta(C.COMMERCIAL, 4, 1, 4),
  });
  assert.ok(podiumComm.emissive[0] > 0.25 && podiumComm.emissive[0] > podiumComm.emissive[2], '2F 商业裙楼应呈暖光橱窗');
  assert.ok(podiumComm.emissive[0] < groundComm.emissive[0] + 0.35, '2F 商业裙楼亮度应克制不过曝');

  const surfaces = createPixelPalette();
  const palette = createBuildingMaterialPalette();
  const mat = useFacadeAtlas(
    createCityMaterial(0xffffff, { map: surfaces.texture('buildingAtlas'), vertexColors: true }),
    { layers: surfaces.texture('buildingRoles'), palette, rows: 12, enhancedFacades: true, skyUniforms: {} },
  );
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  mat.onBeforeCompile(shader);
  assert.match(shader.fragmentShader, /bool cityPodiumShop =/);
  assert.match(shader.fragmentShader, /bool cityCurtainClass =/);
  assert.match(shader.fragmentShader, /float citySpandrel =/);
  assert.match(shader.fragmentShader, /float cityCurtainSheen =/);
  mat.dispose();
  palette.dispose();
  surfaces.dispose();
});
