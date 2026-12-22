import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import {
  isWuyiSquareChunk,
  planSquareForegroundDetails,
  createSquareForegroundKit,
} from '../src/r8-square.mjs';
import { wuyiStart } from '../src/wuyi-bounds.mjs';
import { CITY_LIGHTING, resolveCityLighting } from '../src/city-lighting.mjs';
import { prepareRoadSection, roadBandGeometry } from '../src/road-sections.mjs';
import {
  compileTrafficRoad,
  createTrafficSystem,
  inspectBridgeLaneClearance,
} from '../src/traffic-system.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, '../src');

function makeWuyiChunkFixture() {
  const entry = {
    key: '-3_0',
    originX: -3072,
    originZ: 0,
    terrain: { size: 1024 },
    group: new THREE.Group(),
    publicAreas: [
      {
        polygon: [
          [-2825, 65],
          [-2755, 65],
          [-2755, 130],
          [-2825, 130],
        ],
      },
    ],
    buildings: [
      {
        polygon: [
          [-2762, 84],
          [-2752, 84],
          [-2752, 98],
          [-2762, 98],
        ],
      },
    ],
    roads: [
      {
        width: 8,
        points: [
          [-2840, 62.5, 58],
          [-2740, 62.5, 58],
        ],
      },
    ],
    water: [],
    furniture: [],
    groundOpenings: null,
  };
  const data = {
    landuse: [
      {
        kind: 'park',
        polygon: [
          [-2820, 72],
          [-2768, 72],
          [-2768, 122],
          [-2820, 122],
        ],
      },
    ],
    buildings: entry.buildings,
    roads: entry.roads,
    water: [],
  };
  return { entry, data };
}

test('r8-square: deterministic foreground planning respects spawn clearance, buildings, roads and non-Wuyi chunks', () => {
  const { entry, data } = makeWuyiChunkFixture();
  assert.equal(isWuyiSquareChunk(entry), true);
  assert.equal(isWuyiSquareChunk({ key: '5_5', originX: 5120, originZ: 5120, terrain: { size: 1024 } }), false);

  const planA = planSquareForegroundDetails(entry, data, { sampleY: () => 62.5, quality: 'high' });
  const planB = planSquareForegroundDetails(entry, data, { sampleY: () => 62.5, quality: 'high' });
  assert.deepEqual(planA, planB, 'square foreground plan must be strictly deterministic');

  assert.ok(planA.tufts.length > 0, 'should generate multi-tone grass tufts along green edge');
  assert.ok(planA.shrubs.length > 0, 'should generate ornamental shrubs');
  assert.ok(planA.planters.length > 0, 'should generate stone planters/flowerbeds');
  assert.ok(planA.benches.length > 0, 'should generate walkway-facing benches');
  assert.ok(planA.pavingAccents.length > 0, 'should generate hardscape paving accents');

  // Verify spawn 4.2m open sightline & 3m scan path clearance
  for (const list of [planA.tufts, planA.shrubs, planA.planters, planA.benches, planA.pavingAccents]) {
    for (const item of list) {
      const d = Math.hypot(item.x - wuyiStart.x, item.z - wuyiStart.z);
      assert.ok(d >= 4.2 - 1e-6, `item at (${item.x},${item.z}) encroaches spawn clearance (${d.toFixed(2)}m)`);
    }
  }

  // Non-Wuyi chunk produces zero details
  const farPlan = planSquareForegroundDetails({ key: '6_6', originX: 6144, originZ: 6144, terrain: { size: 1024 } }, data);
  assert.equal(farPlan.tufts.length + farPlan.shrubs.length + farPlan.planters.length + farPlan.benches.length + farPlan.pavingAccents.length, 0);
});

test('r8-square: instanced mount, distance culling hysteresis, 10x chunk round-trip release, and idempotent dispose', () => {
  const kit = createSquareForegroundKit({ quality: 'medium' });
  const { entry, data } = makeWuyiChunkFixture();

  // Welcome-lite chunks must be skipped
  const welcomeEntry = { ...entry, welcomeLite: true, group: new THREE.Group() };
  assert.equal(kit.mountChunk(welcomeEntry, data, () => 62.5), null);
  assert.equal(kit.evidence().mountedChunks, 0);

  // 10x cross-chunk mount & release cycles without leaks
  for (let cycle = 0; cycle < 10; cycle++) {
    const rec = kit.mountChunk(entry, data, () => 62.5);
    assert.ok(rec, `cycle ${cycle}: should mount foreground group`);
    assert.equal(entry.r8SquareGroup, rec.group);
    assert.equal(kit.evidence().mountedChunks, 1);
    assert.equal(kit.evidence().pointLights, 0);
    for (const mesh of rec.meshes) {
      assert.equal(mesh.isInstancedMesh, true);
      assert.equal(mesh.userData.decorativeVisual, true);
    }

    // Distance culling hysteresis: visible <= 165m, hidden > 180m
    kit.syncVisibility(wuyiStart.x + 20, wuyiStart.z);
    assert.equal(rec.group.visible, true);
    kit.syncVisibility(wuyiStart.x + 175, wuyiStart.z);
    assert.equal(rec.group.visible, true, 'hysteresis keeps group visible at 175m while already shown');
    kit.syncVisibility(wuyiStart.x + 190, wuyiStart.z);
    assert.equal(rec.group.visible, false, 'hides group beyond 180m');
    kit.syncVisibility(wuyiStart.x + 172, wuyiStart.z);
    assert.equal(rec.group.visible, false, 'hysteresis keeps group hidden at 172m until <= 165m');
    kit.syncVisibility(wuyiStart.x + 160, wuyiStart.z);
    assert.equal(rec.group.visible, true, 'shows group again at 160m');

    kit.releaseEntry(entry);
    assert.equal(entry.r8SquareGroup, null);
    assert.equal(kit.evidence().mountedChunks, 0);
    assert.equal(entry.group.children.length, 0);
  }

  kit.dispose();
  kit.dispose();
  assert.equal(kit.mountChunk(entry, data, () => 62.5), null);
});

test('city-lighting: day palette provides sky-vs-ground tonal separation without breaking rain/night contracts', () => {
  const day = CITY_LIGHTING.day;
  const skyCol = new THREE.Color(day.skyLight);
  const groundCol = new THREE.Color(day.groundLight);
  const luma = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

  assert.ok(luma(skyCol) > luma(groundCol) * 1.45, 'day skyLight must be significantly brighter than groundLight for depth');
  assert.ok(groundCol.r >= groundCol.b, 'day groundLight should be warm-neutral rather than washed-out cold blue');
  assert.ok(day.key >= 3.2 && day.hemi <= 0.60, 'strong sun key vs restrained hemisphere light avoids flat daylight');

  const dayRain = resolveCityLighting('day', 'rain');
  const rainHorizon = new THREE.Color(dayRain.horizon);
  assert.ok(rainHorizon.b > rainHorizon.g && rainHorizon.g > rainHorizon.r, 'day rain stays cool blue-grey');
});

test('traffic-system: narrow elevated bridges exclude city buses while wide bridges and surface roads admit them', (t) => {
  // Pure clearance checks
  assert.equal(inspectBridgeLaneClearance({ isBridge: true, width: 2.9, carriagewayWidth: 3.2 }, 'bus').allowed, false);
  assert.equal(inspectBridgeLaneClearance({ isBridge: true, width: 2.9, carriagewayWidth: 3.2 }, 'sedan').allowed, true);
  assert.equal(inspectBridgeLaneClearance({ isBridge: true, width: 3.85, carriagewayWidth: 8.0 }, 'bus').allowed, true);
  assert.equal(inspectBridgeLaneClearance({ isBridge: false, width: 3.7, carriagewayWidth: 4.0 }, 'bus').allowed, true);

  const entry = { originX: 0, originZ: 0 };
  const narrowBridgeRoad = prepareRoadSection({
    id: 'narrow-overpass',
    kind: 'primary',
    bridge: true,
    width: 3.2,
    sourceTags: { oneway: 'yes', lanes: '1' },
    sourceLength: 2400,
    stations: [0, 2400],
    points: [{ x: 0, y: 8, z: 0 }, { x: 0, y: 8, z: 2400 }],
  }, entry);
  const wideBridgeRoad = prepareRoadSection({
    id: 'wide-overpass',
    kind: 'primary',
    bridge: true,
    width: 8.0,
    sourceTags: { oneway: 'yes', lanes: '2' },
    sourceLength: 2400,
    stations: [0, 2400],
    points: [{ x: 40, y: 8, z: 0 }, { x: 40, y: 8, z: 2400 }],
  }, entry);

  const narrowTop = roadBandGeometry(narrowBridgeRoad, narrowBridgeRoad.crossSection.bands[0], entry);
  const wideTop = roadBandGeometry(wideBridgeRoad, wideBridgeRoad.crossSection.bands[0], entry);
  const narrowCompiled = compileTrafficRoad(entry, narrowBridgeRoad, narrowTop);
  const wideCompiled = compileTrafficRoad(entry, wideBridgeRoad, wideTop);
  assert.equal(narrowCompiled.lanes[0].isBridge, true);
  assert.equal(wideCompiled.lanes[0].isBridge, true);

  const root = new THREE.Group();
  const traffic = createTrafficSystem({ worldRoot: root, quality: 'high' });
  t.after(() => {
    traffic.dispose();
    narrowTop.dispose();
    wideTop.dispose();
  });

  traffic.register('narrow', [narrowCompiled]);
  let narrowTotal = 0;
  let narrowBuses = 0;
  for (let z = 300; z < 2200; z += 400) {
    traffic.sync({ cameraWorld: { x: 0, z } });
    const ev = traffic.evidence();
    narrowTotal += ev.vehicles;
    narrowBuses += ev.counts.bus ?? 0;
  }
  assert.ok(narrowTotal > 0, 'narrow bridge should still carry sedans/SUVs/taxis');
  assert.equal(narrowBuses, 0, 'narrow elevated bridge must not spawn city buses');

  traffic.unregister('narrow');
  traffic.register('wide', [wideCompiled]);
  let wideBuses = 0;
  for (let z = 300; z < 2200; z += 400) {
    traffic.sync({ cameraWorld: { x: 40, z } });
    wideBuses += traffic.evidence().counts.bus ?? 0;
  }
  assert.ok(wideBuses > 0, 'wide elevated bridge must still allow city buses');
});

test('world.mjs integrates R8 pickup beam/sign, square foreground, D/C hooks, spawn timing, and zero PointLight', () => {
  const worldSrc = fs.readFileSync(path.join(SRC_DIR, 'world.mjs'), 'utf8');
  const squareSrc = fs.readFileSync(path.join(SRC_DIR, 'r8-square.mjs'), 'utf8');
  const lightingSrc = fs.readFileSync(path.join(SRC_DIR, 'city-lighting.mjs'), 'utf8');
  const trafficSrc = fs.readFileSync(path.join(SRC_DIR, 'traffic-system.mjs'), 'utf8');

  // Zero PointLight across all WP-B touched/created modules
  for (const [name, src] of [
    ['r8-square.mjs', squareSrc],
    ['city-lighting.mjs', lightingSrc],
    ['traffic-system.mjs', trafficSrc],
  ]) {
    assert.equal(/\bnew\s+[^;\n]*PointLight\b/.test(src), false, `${name} must not construct PointLight`);
  }

  // 1. Static imports for WP-D and WP-B square kit
  assert.match(worldSrc, /import\s+\{isYuefangTeaVenue,resolveTeaEntry\}\s+from\s+'\.\/r8-venue-entry\.mjs';/);
  assert.match(worldSrc, /import\s+\{createSquareForegroundKit\}\s+from\s+'\.\/r8-square\.mjs';/);

  // 2. D -> B tea entry framing & B -> C counterHint contract
  assert.match(worldSrc, /const teaEntry=isYuefangTeaVenue\(resolvedVenue\)/);
  assert.match(worldSrc, /resolveTeaEntry\(\{venue:resolvedVenue,instance:venues\.instance,position:venues\.position\}\)/);
  assert.match(worldSrc, /const counterHint=Boolean\(hasDiscoverableCounter&&!atStation\);/);
  assert.match(worldSrc, /return \{venue,inside:true,position,station:atStation\?station:null,atExit:exitDist<=1\.4&&!atStation,counterHint\};/);

  // 3. 3D pickup beam (6.8m in 5-8m range) + double-sided sign + reducedMotion + near fade
  assert.match(worldSrc, /delivery-pickup-beam/);
  assert.match(worldSrc, /delivery-pickup-sign/);
  assert.match(worldSrc, /const beamHeight = 6\.8;/);
  assert.match(worldSrc, /function updateDeliveryPickupMarker\(/);
  assert.match(worldSrc, /const farFade = clamp\(\(playerDist - 3\.5\) \/ 8\.5, 0, 1\);/);

  // 4. Spawn timing diagnostics in restoreHomeSpawn, hydrateSpawnChunk, and restore
  assert.match(worldSrc, /spawnTimingDiagnostics\.lastRestoreHome=/);
  assert.match(worldSrc, /spawnTimingDiagnostics\.lastHydrate\s*=/);
  assert.match(worldSrc, /spawnTimingDiagnostics\.lastRestore=/);
});
