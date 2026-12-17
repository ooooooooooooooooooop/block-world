import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import {
  CANOPY_PROJECTION_RANGE,
  DOORWAY_CLEARANCE_HALF_WIDTH,
  MAX_CHUNK_DRAW_CALLS,
  MAX_ROOF_ADDITION_HEIGHT,
  MIN_CANOPY_CLEARANCE_METERS,
  NEON_TRIM_CLEARANCE,
  createBuildingCrownPodiumBatch,
} from '../src/building-crown-podium.mjs';
import { facadeReliefEdges, planFacadeRelief } from '../src/facade-relief.mjs';
import { FACADE_RULES } from '../src/building-facade.mjs';

const officeBuilding = {
  id: 'tower-office-01',
  family: 'office',
  polygon: [
    [1000, 2000],
    [1028, 2000],
    [1028, 2020],
    [1000, 2020],
  ],
  baseElevation: 40,
  dimensions: { heightMeters: 36, minHeightMeters: 0 },
  roof: { status: 'flat', topMeters: 36 },
  layout: { baseTop: 4.5, groundFloorHeight: 4.5 },
};

const commercialBuilding = {
  id: 'mall-commercial-02',
  family: 'commercial',
  polygon: [
    [1040, 2000],
    [1064, 2000],
    [1064, 2018],
    [1040, 2018],
  ],
  baseElevation: 40,
  dimensions: { heightMeters: 18, minHeightMeters: 0 },
  roof: { status: 'flat', topMeters: 18 },
  layout: { baseTop: 4.2, groundFloorHeight: 4.2 },
};

const apartmentBuilding = {
  id: 'apt-modern-03',
  family: 'residential',
  polygon: [
    [1000, 2032],
    [1022, 2032],
    [1022, 2048],
    [1000, 2048],
  ],
  baseElevation: 40,
  dimensions: { heightMeters: 24, minHeightMeters: 0 },
  roof: { status: 'flat', topMeters: 24 },
};

function decomposeInstance(mesh, index) {
  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  mesh.getMatrixAt(index, mat);
  mat.decompose(pos, quat, scale);
  return { pos, quat, scale };
}

test('rooftop pieces stay strictly <= 2.5 m above roof top and never mutate inputs', () => {
  const buildings = [
    structuredClone(officeBuilding),
    structuredClone(commercialBuilding),
    structuredClone(apartmentBuilding),
  ];
  const snapshot = structuredClone(buildings);

  const batch = createBuildingCrownPodiumBatch({
    buildings,
    qualityTier: 'high',
    originX: 1000,
    originZ: 2000,
  });

  try {
    assert.deepEqual(buildings, snapshot, 'input buildings must never be mutated');

    const stats = batch.getStats();
    assert.ok(stats.roofPieceCount > 0, 'expected rooftop refinement pieces');
    assert.ok(stats.podiumPieceCount > 0, 'expected podium storefront and canopy pieces');
    assert.ok(
      stats.maxRoofAdditionHeight > 0 && stats.maxRoofAdditionHeight <= MAX_ROOF_ADDITION_HEIGHT,
      `maxRoofAdditionHeight=${stats.maxRoofAdditionHeight} exceeded ${MAX_ROOF_ADDITION_HEIGHT} m`
    );

    // Verify actual instanced matrices for rooftop foliage and upper-elevation arch boxes
    const roofTops = new Map([
      ['tower-office-01', 40 + 36],
      ['mall-commercial-02', 40 + 18],
      ['apt-modern-03', 40 + 24],
    ]);

    const foliageMesh = batch.root.children.find((m) => m.userData.crownPodiumBatch === 'foliage');
    assert.ok(foliageMesh && foliageMesh.count > 0, 'expected voxel rooftop garden foliage clusters');

    for (let i = 0; i < foliageMesh.count; i++) {
      const { pos, scale } = decomposeInstance(foliageMesh, i);
      const topY = pos.y + scale.y * 0.5;
      // Match to nearest building roof top below topY
      const matchingRoof = [...roofTops.values()]
        .filter((ry) => topY >= ry - 0.01)
        .sort((a, b) => (topY - a) - (topY - b))[0];
      assert.ok(matchingRoof != null, 'foliage must sit on a valid roof');
      assert.ok(
        topY - matchingRoof <= MAX_ROOF_ADDITION_HEIGHT + 1e-6,
        `foliage top ${topY - matchingRoof} m exceeds ${MAX_ROOF_ADDITION_HEIGHT} m`
      );
    }

    const archMesh = batch.root.children.find((m) => m.userData.crownPodiumBatch === 'arch');
    assert.ok(archMesh && archMesh.count > 0, 'expected rooftop parapet/mechanical/frame arch batch');
    for (let i = 0; i < archMesh.count; i++) {
      const { pos, scale } = decomposeInstance(archMesh, i);
      const topY = pos.y + scale.y * 0.5;
      // Ignore podium pieces near baseElevation (40..46 m); verify all rooftop pieces
      if (topY > 48) {
        const matchingRoof = [...roofTops.values()]
          .filter((ry) => topY >= ry - 0.01)
          .sort((a, b) => (topY - a) - (topY - b))[0];
        assert.ok(matchingRoof != null);
        assert.ok(
          topY - matchingRoof <= MAX_ROOF_ADDITION_HEIGHT + 1e-6,
          `arch roof piece height ${topY - matchingRoof} m exceeds ${MAX_ROOF_ADDITION_HEIGHT} m`
        );
      }
    }
  } finally {
    batch.dispose();
  }
});

test('compatible with GEN-4 facadeReliefEdges and maintains clearance from crown neon strips', () => {
  const reliefPlan = planFacadeRelief(officeBuilding, {
    baseElevation: 40,
    dimensions: officeBuilding.dimensions,
    roof: officeBuilding.roof,
    rules: FACADE_RULES,
    roofDetails: true,
    office: true,
    seed: 3,
    clearanceY: 4.5,
  });

  // 1. Paired with a building whose family comes from GEN-4 facadeReliefEdges
  const buildingWithoutFamily = structuredClone(officeBuilding);
  delete buildingWithoutFamily.family;

  const reliefEntries = [
    {
      buildingId: officeBuilding.id,
      family: 'office',
      edges: facadeReliefEdges(reliefPlan),
    },
    // 2. Standalone GEN-4 facadeReliefEdges entry without a matching building polygon
    {
      buildingId: 'gen4-crown-only-99',
      family: 'commercial',
      edges: {
        bands: [],
        corners: [],
        crown: [
          { start: [1100, 62, 2000], end: [1116, 62, 2000], runId: '0:0' },
          { start: [1116, 62, 2000], end: [1116, 62, 2012], runId: '0:1' },
          { start: [1116, 62, 2012], end: [1100, 62, 2012], runId: '0:2' },
          { start: [1100, 62, 2012], end: [1100, 62, 2000], runId: '0:3' },
        ],
      },
    },
  ];
  const reliefSnapshot = structuredClone(reliefEntries);

  const batch = createBuildingCrownPodiumBatch({
    buildings: [buildingWithoutFamily],
    facadeReliefEdges: reliefEntries,
    qualityTier: 'high',
    originX: 1000,
    originZ: 2000,
  });

  try {
    assert.deepEqual(reliefEntries, reliefSnapshot, 'facadeReliefEdges must not be mutated');
    const stats = batch.getStats();
    assert.equal(stats.buildingCount, 2, 'should process both paired building and standalone GEN-4 entry');
    assert.ok(stats.drawCalls <= MAX_CHUNK_DRAW_CALLS);
    assert.ok(stats.maxRoofAdditionHeight <= MAX_ROOF_ADDITION_HEIGHT);

    // Check parapet instances for gen4-crown-only-99 are inset inward & vertically clear of crown Y=62
    const archMesh = batch.root.children.find((m) => m.userData.crownPodiumBatch === 'arch');
    let foundCrownOnlyParapet = false;
    for (let i = 0; i < archMesh.count; i++) {
      const { pos, scale } = decomposeInstance(archMesh, i);
      if (pos.x >= 99 && pos.x <= 117 && pos.y >= 62 && pos.y <= 64.5) {
        foundCrownOnlyParapet = true;
        const bottomY = pos.y - scale.y * 0.5;
        assert.ok(
          bottomY >= 62 + NEON_TRIM_CLEARANCE.verticalGapMeters - 1e-4,
          'parapet must leave vertical clearance above GEN-4 crown edge to prevent Z-fighting'
        );
      }
    }
    assert.ok(foundCrownOnlyParapet, 'expected parapet pieces derived from standalone GEN-4 crown edges');
  } finally {
    batch.dispose();
  }
});

test('enforces <= 4 draw calls, decorative/estimated userData, zero raycast hits, and zero PointLight', async () => {
  const batch = createBuildingCrownPodiumBatch({
    buildings: [officeBuilding, commercialBuilding, apartmentBuilding],
    qualityTier: 'ultra',
    originX: 1000,
    originZ: 2000,
  });

  try {
    const stats = batch.getStats();
    assert.ok(stats.drawCalls >= 1 && stats.drawCalls <= MAX_CHUNK_DRAW_CALLS);
    assert.ok(stats.activeDrawCalls <= MAX_CHUNK_DRAW_CALLS);
    assert.ok(batch.root.children.length <= MAX_CHUNK_DRAW_CALLS);

    // Metadata and PointLight check across entire subtree
    let pointLightCount = 0;
    batch.root.traverse((obj) => {
      if (obj.isPointLight) pointLightCount++;
      assert.equal(obj.userData.decorative, true, `${obj.name} missing decorative=true`);
      assert.equal(obj.userData.decorativeVisual, true, `${obj.name} missing decorativeVisual=true`);
      assert.equal(obj.userData.estimated, true, `${obj.name} missing estimated=true`);
      assert.equal(typeof obj.raycast, 'function');
    });
    assert.equal(pointLightCount, 0, 'PointLight count must be 0');

    // Raycast from street level and roof level must yield 0 hits
    const streetRay = new THREE.Raycaster(new THREE.Vector3(14, 42, -5), new THREE.Vector3(0, 0, 1));
    assert.deepEqual(streetRay.intersectObject(batch.root, true), []);
    const roofRay = new THREE.Raycaster(new THREE.Vector3(14, 82, 10), new THREE.Vector3(0, -1, 0));
    assert.deepEqual(roofRay.intersectObject(batch.root, true), []);

    // Verify podium canopies sit within 1.0~1.4 m depth and clear pedestrian doorways (>= 3.0 m)
    const canopyMesh = batch.root.children.find((m) => m.userData.crownPodiumBatch === 'canopyGlass');
    assert.ok(canopyMesh && canopyMesh.count > 0, 'expected cantilevered podium glass canopies');
    for (let i = 0; i < canopyMesh.count; i++) {
      const { pos, scale } = decomposeInstance(canopyMesh, i);
      const canopyBottomY = pos.y - scale.y * 0.5;
      assert.ok(
        canopyBottomY >= 40 + MIN_CANOPY_CLEARANCE_METERS,
        `canopy glass minY=${canopyBottomY} below 40 + ${MIN_CANOPY_CLEARANCE_METERS}`
      );
      assert.ok(
        scale.z + 0.10 >= CANOPY_PROJECTION_RANGE.min - 1e-3 &&
          scale.z + 0.10 <= CANOPY_PROJECTION_RANGE.max + 1e-3,
        `canopy projection ${scale.z + 0.10} outside [1.0, 1.4] m`
      );
    }

    // Night factor smoothly increases storefront emissive glow without lights
    const storefrontMesh = batch.root.children.find((m) => m.userData.crownPodiumBatch === 'storefrontGlow');
    assert.ok(storefrontMesh && storefrontMesh.count > 0, 'expected translucent storefront glazing');
    const dayEmissive = storefrontMesh.material.emissiveIntensity;
    assert.equal(batch.setNightFactor(1), true);
    assert.ok(storefrontMesh.material.emissiveIntensity > dayEmissive);

    // Static source check: zero PointLight and zero requestAnimationFrame in module source
    const source = await readFile(new URL('../src/building-crown-podium.mjs', import.meta.url), 'utf8');
    assert.equal(/\bPointLight\s*(?:\?\.\s*)?\(/.test(source), false);
    assert.equal(/\brequestAnimationFrame\s*(?:\?\.\s*)?\(/.test(source), false);
  } finally {
    batch.dispose();
  }
});

test('LOD switching, low quality tier, protected/pitched roofs, and dispose cleanup work cleanly', () => {
  const pitchedAndProtected = [
    { ...officeBuilding, id: 'pitched-1', roof: { status: 'pitched', eavesMeters: 14, topMeters: 18 } },
    { ...commercialBuilding, id: 'walkable-2', walkableRoof: true },
    { ...apartmentBuilding, id: 'structure-3', structure: true },
  ];
  const skippedBatch = createBuildingCrownPodiumBatch({
    buildings: pitchedAndProtected,
    qualityTier: 'high',
    originX: 1000,
    originZ: 2000,
  });
  try {
    assert.equal(skippedBatch.getStats().roofPieceCount, 0, 'pitched/walkable/structure roofs must not get roof pieces');
  } finally {
    skippedBatch.dispose();
  }

  const lowBatch = createBuildingCrownPodiumBatch({
    buildings: [officeBuilding, commercialBuilding],
    qualityTier: 'low',
    originX: 1000,
    originZ: 2000,
  });
  try {
    assert.equal(lowBatch.getStats().drawCalls, 0);
    assert.equal(lowBatch.root.children.length, 0);
  } finally {
    lowBatch.dispose();
  }

  const distantOffice = {
    ...officeBuilding,
    id: 'distant-office',
    polygon: officeBuilding.polygon.map(([x, z]) => [x + 260, z]),
  };
  const lodBatch = createBuildingCrownPodiumBatch({
    buildings: [officeBuilding, distantOffice],
    qualityTier: 'high',
    originX: 1000,
    originZ: 2000,
  });

  const released = [];
  for (const mesh of lodBatch.root.children) {
    for (const res of [mesh, mesh.geometry, mesh.material]) {
      res.addEventListener('dispose', () => released.push(res));
    }
  }
  const expectedResourceCount = lodBatch.root.children.length * 3;

  // Medium LOD at (1010, 2010) keeps only near office; distant office at x+350 is culled
  assert.equal(lodBatch.updateLod(1010, 2010, 'medium'), true);
  const mediumCount = lodBatch.getStats().activeInstances;
  assert.ok(mediumCount > 0);
  assert.equal(lodBatch.updateLod(1010, 2010, 'medium'), false, 'unchanged LOD selection must not rebuild');

  // High LOD brings distant office in as well
  assert.equal(lodBatch.updateLod(1010, 2010, 'high'), true);
  assert.ok(lodBatch.getStats().activeInstances > mediumCount);

  // Far away camera culls everything
  assert.equal(lodBatch.updateLod(5000, 5000, 'high'), true);
  assert.equal(lodBatch.getStats().activeInstances, 0);
  assert.equal(lodBatch.getStats().activeDrawCalls, 0);

  // Dispose releases all geometries, materials, and instanced meshes
  lodBatch.dispose();
  assert.equal(lodBatch.root.children.length, 0);
  assert.equal(new Set(released).size, expectedResourceCount);
  // Idempotent second dispose
  lodBatch.dispose();
});

test('all canopy beams, frames, brackets, and glazing enforce minY >= groundY + 3.0 m and skip too-low ground floors', () => {
  const groundY = 40;
  const lowGroundFloorBuilding = {
    id: 'shop-34m-ground',
    family: 'commercial',
    polygon: [
      [1000, 2000],
      [1014, 2000],
      [1014, 2010],
      [1000, 2010],
    ],
    baseElevation: groundY,
    dimensions: { heightMeters: 14, minHeightMeters: 0 },
    roof: { status: 'flat', topMeters: 14 },
    layout: { baseTop: 3.4, groundFloorHeight: 3.4 },
  };

  const batch34 = createBuildingCrownPodiumBatch({
    buildings: [lowGroundFloorBuilding],
    qualityTier: 'high',
    originX: 1000,
    originZ: 2000,
  });

  try {
    const canopyGlassMesh = batch34.root.children.find((m) => m.userData.crownPodiumBatch === 'canopyGlass');
    const archMesh = batch34.root.children.find((m) => m.userData.crownPodiumBatch === 'arch');
    assert.ok(canopyGlassMesh && canopyGlassMesh.count > 0, 'expected canopy glass for 3.4 m ground floor');
    assert.ok(archMesh && archMesh.count > 0, 'expected canopy structural beams/brackets in arch batch');

    for (let i = 0; i < canopyGlassMesh.count; i++) {
      const { pos, scale } = decomposeInstance(canopyGlassMesh, i);
      const minY = pos.y - scale.y * 0.5;
      const maxY = pos.y + scale.y * 0.5;
      assert.ok(minY >= groundY + MIN_CANOPY_CLEARANCE_METERS, `canopy glass minY=${minY} < ${groundY + 3.0}`);
      assert.ok(maxY <= groundY + 3.4, `canopy glass maxY=${maxY} exceeded 2F floor ${groundY + 3.4}`);
    }

    let canopyArchCount = 0;
    for (let i = 0; i < archMesh.count; i++) {
      const { pos, scale } = decomposeInstance(archMesh, i);
      const minY = pos.y - scale.y * 0.5;
      const maxY = pos.y + scale.y * 0.5;
      // Podium canopy structural pieces sit above storefront sill (~40.5 m) and below roof (~54 m)
      if (pos.y > groundY + 2.0 && pos.y < groundY + 5.0) {
        canopyArchCount++;
        assert.ok(
          minY >= groundY + MIN_CANOPY_CLEARANCE_METERS,
          `canopy beam/frame/bracket minY=${minY} violates >= ${groundY + 3.0} m clearance`
        );
        assert.ok(
          maxY <= groundY + 3.4,
          `canopy beam/frame/bracket maxY=${maxY} intrudes into 2F sill above ${groundY + 3.4} m`
        );
      }
    }
    assert.ok(canopyArchCount > 0, 'expected canopy fascia beam and side bracket instances to be checked');
  } finally {
    batch34.dispose();
  }

  // Ground floor too short (3.1 m) to satisfy both >= 3.0 m clearance and 2F sill margin -> skip canopy
  const tooLowGroundFloorBuilding = {
    ...lowGroundFloorBuilding,
    id: 'shop-31m-ground',
    layout: { baseTop: 3.1, groundFloorHeight: 3.1 },
  };
  const batch31 = createBuildingCrownPodiumBatch({
    buildings: [tooLowGroundFloorBuilding],
    qualityTier: 'high',
    originX: 1000,
    originZ: 2000,
  });

  try {
    const canopyGlassMesh = batch31.root.children.find((m) => m.userData.crownPodiumBatch === 'canopyGlass');
    assert.equal(canopyGlassMesh?.count ?? 0, 0, 'too-low ground floor (3.1 m) must skip canopy glass');

    const archMesh = batch31.root.children.find((m) => m.userData.crownPodiumBatch === 'arch');
    let canopyArchCount = 0;
    if (archMesh) {
      for (let i = 0; i < archMesh.count; i++) {
        const { pos } = decomposeInstance(archMesh, i);
        if (pos.y > groundY + 2.0 && pos.y < groundY + 5.0) {
          canopyArchCount++;
        }
      }
    }
    assert.equal(canopyArchCount, 0, 'too-low ground floor (3.1 m) must skip canopy beams/brackets');
  } finally {
    batch31.dispose();
  }
});

test('narrow street-facing walls (5 m / 6 m) always preserve doorway clearance and never block entrances', () => {
  const groundY = 40;
  // 5 m x 6 m commercial footprint: both 5 m and 6 m walls are too narrow for doorway + storefront bays
  const narrowShop = {
    id: 'narrow-shop-5x6',
    family: 'commercial',
    polygon: [
      [1000, 2000],
      [1005, 2000],
      [1005, 2006],
      [1000, 2006],
    ],
    baseElevation: groundY,
    dimensions: { heightMeters: 12, minHeightMeters: 0 },
    roof: { status: 'flat', topMeters: 12 },
    layout: { baseTop: 4.0, groundFloorHeight: 4.0 },
  };

  const narrowBatch = createBuildingCrownPodiumBatch({
    buildings: [narrowShop],
    qualityTier: 'high',
    originX: 1000,
    originZ: 2000,
  });

  try {
    const storefrontMesh = narrowBatch.root.children.find((m) => m.userData.crownPodiumBatch === 'storefrontGlow');
    assert.equal(
      storefrontMesh?.count ?? 0,
      0,
      '5 m and 6 m facades must skip storefront bays rather than cancelling center doorway clearance'
    );

    const archMesh = narrowBatch.root.children.find((m) => m.userData.crownPodiumBatch === 'arch');
    if (archMesh) {
      for (let i = 0; i < archMesh.count; i++) {
        const { pos } = decomposeInstance(archMesh, i);
        // No storefront mullion frame at ground sill level (~groundY + 0.47 m)
        assert.equal(
          pos.y > groundY + 0.1 && pos.y < groundY + 1.5,
          false,
          '5 m and 6 m facades must not place storefront sill frames across doorway'
        );
      }
    }
  } finally {
    narrowBatch.dispose();
  }

  // 7.6 m x 5.4 m commercial footprint: 7.6 m wall has usableLen=6.3 (<7.0) yet fits doorway + flanking bays;
  // 5.4 m wall must skip bays. Every placed storefront piece must stay strictly outside center doorway clearance.
  const mediumNarrowShop = {
    id: 'medium-narrow-shop-76x54',
    family: 'commercial',
    polygon: [
      [1000, 2000],
      [1007.6, 2000],
      [1007.6, 2005.4],
      [1000, 2005.4],
    ],
    baseElevation: groundY,
    dimensions: { heightMeters: 12, minHeightMeters: 0 },
    roof: { status: 'flat', topMeters: 12 },
    layout: { baseTop: 4.0, groundFloorHeight: 4.0 },
  };

  const mediumBatch = createBuildingCrownPodiumBatch({
    buildings: [mediumNarrowShop],
    qualityTier: 'high',
    originX: 1000,
    originZ: 2000,
  });

  try {
    const storefrontMesh = mediumBatch.root.children.find((m) => m.userData.crownPodiumBatch === 'storefrontGlow');
    assert.ok(storefrontMesh && storefrontMesh.count > 0, '7.6 m walls should place flanking storefront bays');
    const doorMinX = 7.6 * 0.5 - DOORWAY_CLEARANCE_HALF_WIDTH;
    const doorMaxX = 7.6 * 0.5 + DOORWAY_CLEARANCE_HALF_WIDTH;

    for (let i = 0; i < storefrontMesh.count; i++) {
      const { pos, scale } = decomposeInstance(storefrontMesh, i);
      // Only the north/south 7.6 m walls (z near 0 or 5.4) may have storefront bays
      const onLongWall = Math.abs(pos.z) < 0.25 || Math.abs(pos.z - 5.4) < 0.25;
      assert.ok(onLongWall, `5.4 m short wall must not receive storefront bay at (${pos.x}, ${pos.z})`);

      const bayMinX = pos.x - scale.x * 0.5;
      const bayMaxX = pos.x + scale.x * 0.5;
      const overlapsDoorway = bayMaxX > doorMinX + 1e-4 && bayMinX < doorMaxX - 1e-4;
      assert.equal(
        overlapsDoorway,
        false,
        `storefront bay [${bayMinX.toFixed(3)}, ${bayMaxX.toFixed(3)}] overlaps doorway [${doorMinX.toFixed(3)}, ${doorMaxX.toFixed(3)}]`
      );
    }
  } finally {
    mediumBatch.dispose();
  }
});
