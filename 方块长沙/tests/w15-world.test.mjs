import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { canUseFastIndex, getOrBuildMeshBvh, hasOpaqueMaterial } from '../src/camera-ray-index.mjs';
import { createOsmBuildingVenueSpec } from '../src/venue-registry.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORLD_SRC = fs.readFileSync(path.join(__dirname, '..', 'src', 'world.mjs'), 'utf8');

test('WP15-C1: streetSeat no longer stands up on bare interact action', () => {
  assert.equal(
    WORLD_SRC.includes("if(action==='interact'&&streetSeat)return standStreetSeat();"),
    false,
    'expected direct E/interact stand-up path to be removed',
  );
  assert.equal(
    WORLD_SRC.includes("if(action==='stand')return standStreetSeat();"),
    true,
    'expected explicit stand action to remain',
  );
  assert.equal(
    WORLD_SRC.includes('if(!spot)return streetSeat?false:sitStreetSeat();'),
    true,
    'expected interact with no spot while seated to stay seated',
  );
});

test('WP15-C2: dynamic venue entrance inset and interior-facing entry yaw', () => {
  const northVenue = createOsmBuildingVenueSpec({
    venueId: 'test-north',
    displayName: '平和堂百货',
    kind: 'mall',
    doorWorld: { x: 100, y: 0, z: 200, yaw: 0 },
    roomLayout: {
      category: 'commercial',
      archetypeId: 'mall',
      buildingName: '平和堂百货',
      communityName: '五一广场',
      floorNumber: 1,
      footprint: { widthM: 12, depthM: 10 },
      entryPoint: { x: 6, z: 0, edge: 'north', roomId: 'lobby' },
      rooms: [
        { id: 'lobby', floorHeightM: 4, bounds: { x: 0, z: 0, width: 12, depth: 10 } },
      ],
    },
  });
  // entrance z should be inset inward (+Z) from north edge (-halfD = -5) by at least 0.55m
  assert.ok(northVenue.interior.entrance.z >= -5 + 0.55 - 1e-6, `got z=${northVenue.interior.entrance.z}`);

  assert.equal(WORLD_SRC.includes('function computeVenueEntryYaw(venue,pos)'), true);
  assert.equal(WORLD_SRC.includes('venueYaw=computeVenueEntryYaw(resolvedVenue,venues.position);'), true);
});

test('WP15-C3: camera-ray-index exports canUseFastIndex and world exports scheduleSpawnCameraWarmup', () => {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const mesh = new THREE.Mesh(geo, mat);
  assert.equal(canUseFastIndex(mesh), true);
  assert.equal(hasOpaqueMaterial(mesh), true);
  const bvh = getOrBuildMeshBvh(geo, 1024, false);
  assert.equal(bvh.ready, true);
  geo.dispose();
  mat.dispose();

  assert.equal(WORLD_SRC.includes('function scheduleSpawnCameraWarmup()'), true);
  assert.equal(WORLD_SRC.includes('scheduleSpawnCameraWarmup:{value:scheduleSpawnCameraWarmup}'), true);
});

test('WP15-C4: warmup iterates entry.cameraOccluders snapshot and guards generation + entry identity', () => {
  const fnStart = WORLD_SRC.indexOf('function scheduleSpawnCameraWarmup()');
  assert.ok(fnStart >= 0, 'scheduleSpawnCameraWarmup should exist');
  const fnBody = WORLD_SRC.slice(fnStart, WORLD_SRC.indexOf('let spawnChunkHydrated', fnStart));

  assert.equal(
    fnBody.includes('entry.cameraOccluders'),
    true,
    'expected warmup to iterate entry.cameraOccluders snapshot',
  );
  assert.equal(
    fnBody.includes('entry.group'),
    false,
    'expected warmup not to fall back to traversing entry.group',
  );
  assert.equal(
    fnBody.includes('spawnCameraWarmupGeneration !== scheduledGeneration'),
    true,
    'expected slice callback to guard warmup generation',
  );
  assert.equal(
    fnBody.includes('entries.get(key) !== scheduledEntry'),
    true,
    'expected slice callback to guard chunk entry identity against same-key reload',
  );
  assert.equal(
    WORLD_SRC.includes('if(entry.key===spawnCameraWarmupKey)cancelSpawnCameraWarmup();'),
    true,
    'expected chunk eviction to cancel warmup immediately',
  );
  assert.equal(
    WORLD_SRC.includes('disposed = true;\n    cancelSpawnCameraWarmup();') ||
      WORLD_SRC.includes('disposed = true;\r\n    cancelSpawnCameraWarmup();'),
    true,
    'expected dispose to cancel warmup immediately',
  );
});

test('WP15-C5: concave venue fallback targets a real interior point verified with midpoint check', () => {
  const fnStart = WORLD_SRC.indexOf('function computeVenueEntryYaw(venue,pos){');
  assert.ok(fnStart >= 0, 'computeVenueEntryYaw should exist');
  const fnEnd = WORLD_SRC.indexOf('function enterVenue(', fnStart);
  const fnSrc = WORLD_SRC.slice(fnStart, fnEnd);

  // Compile and execute computeVenueEntryYaw directly against an L-shaped concave venue
  const makeCompute = new Function('venues', `const finite = Number.isFinite; ${fnSrc}; return computeVenueEntryYaw;`);
  const lVenue = {
    roomLayout: {
      footprint: { widthM: 10, depthM: 10 },
      entryPoint: { x: 1, z: 0, edge: 'north', roomId: 'westWing' },
      rooms: [
        // West wing: x in [0, 3], z in [0, 10]
        { id: 'westWing', bounds: { x: 0, z: 0, width: 3, depth: 10 } },
        // South wing: x in [3, 10], z in [7, 10]
        { id: 'southWing', bounds: { x: 3, z: 7, width: 7, depth: 3 } },
      ],
    },
  };
  // Bounding box center (0, 0) -> layout (5, 5) is OUTSIDE both rooms.
  const isInsideL = (lx, lz) => {
    const x = lx + 5;
    const z = lz + 5;
    return lVenue.roomLayout.rooms.some((r) => {
      const b = r.bounds;
      return x >= b.x - 0.05 && x <= b.x + b.width + 0.05 && z >= b.z - 0.05 && z <= b.z + b.depth + 0.05;
    });
  };
  const computeYaw = makeCompute({ containsLocalPoint: isInsideL });
  const entryPos = { x: -3.5, z: -4.2 };
  const yaw = computeYaw(lVenue, entryPos);
  assert.ok(Number.isFinite(yaw));
  // Stepping 1m forward along computed yaw from entryPos must remain inside the L-shaped interior
  const dirX = Math.sin(yaw);
  const dirZ = -Math.cos(yaw);
  assert.equal(
    isInsideL(entryPos.x + dirX * 1.0, entryPos.z + dirZ * 1.0),
    true,
    `expected yaw=${yaw} to face inside concave L-shaped venue from (${entryPos.x}, ${entryPos.z})`,
  );
});
