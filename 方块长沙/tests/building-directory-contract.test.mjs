import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BUILDING_DIRECTORY_DEFAULTS,
  createBuildingDirectory,
  defaultBuildingClassifier,
  defaultProvenanceValidator,
  extractRealBuildingName,
} from '../src/world/building-directory.mjs';

function makeRectPolygon(minX, minZ, maxX, maxZ) {
  return [
    [minX, minZ],
    [maxX, minZ],
    [maxX, maxZ],
    [minX, maxZ],
  ];
}

test('building-directory: multi-chunk incremental indexing, update, eviction, and clear', () => {
  const dir = createBuildingDirectory({ cellSizeM: 40 });

  const r1 = dir.indexChunk('0_0', [
    {
      id: 'b-1',
      sourceKey: 'osm:way/101',
      name: 'Alpha Hall',
      tags: { amenity: 'library' },
      polygon: makeRectPolygon(2, 2, 12, 14),
    },
    {
      id: 'b-2',
      sourceKey: 'osm:way/102',
      name: 'Beta Market',
      tags: { shop: 'supermarket' },
      polygon: makeRectPolygon(35, 5, 45, 15), // spans cells (0,0) and (1,0)
    },
  ]);

  assert.equal(r1.indexedCount, 2);
  assert.equal(r1.skippedCount, 0);
  assert.equal(r1.bucketCount, 2);

  const r2 = dir.indexChunk('1_0', [
    {
      id: 'b-3',
      sourceKey: 'osm:way/103',
      name: 'Gamma Studio',
      tags: { office: 'design' },
      polygon: makeRectPolygon(82, 4, 94, 16), // cell (2,0)
    },
  ]);

  assert.equal(r2.indexedCount, 1);
  let stats = dir.getStats();
  assert.equal(stats.chunkCount, 2);
  assert.equal(stats.buildingCount, 3);
  assert.equal(stats.bucketCount, 3);
  assert.equal(stats.totalBucketEntries, 4);

  // Incremental re-index of chunk '0_0' replaces old buildings cleanly.
  const r1Updated = dir.indexChunk('0_0', [
    {
      id: 'b-1-new',
      sourceKey: 'osm:way/101-v2',
      name: 'Alpha Annex',
      tags: { amenity: 'community_centre' },
      polygon: makeRectPolygon(4, 4, 10, 10), // only cell (0,0)
    },
  ]);

  assert.equal(r1Updated.indexedCount, 1);
  stats = dir.getStats();
  assert.equal(stats.chunkCount, 2);
  assert.equal(stats.buildingCount, 2);
  assert.equal(stats.bucketCount, 2); // cell (1,0) freed because Beta Market was replaced
  assert.equal(stats.totalBucketEntries, 2);

  const nearOldBeta = dir.queryNearby({ x: 40, z: 10, maxDistanceM: 20 });
  assert.equal(nearOldBeta.some((item) => item.name === 'Beta Market'), false);

  // Evict chunk '0_0' and verify complete memory release of its buckets.
  assert.equal(dir.evictChunk('0_0'), true);
  assert.equal(dir.evictChunk('0_0'), false); // idempotent
  stats = dir.getStats();
  assert.equal(stats.chunkCount, 1);
  assert.equal(stats.buildingCount, 1);
  assert.equal(stats.bucketCount, 1);
  assert.equal(stats.totalBucketEntries, 1);

  const nearGamma = dir.queryNearby({ x: 85, z: 10, maxDistanceM: 20 });
  assert.equal(nearGamma.length, 1);
  assert.equal(nearGamma[0].name, 'Gamma Studio');

  // Clear removes all chunks and buckets.
  dir.clear();
  stats = dir.getStats();
  assert.equal(stats.chunkCount, 0);
  assert.equal(stats.buildingCount, 0);
  assert.equal(stats.bucketCount, 0);
  assert.equal(stats.totalBucketEntries, 0);
  assert.equal(stats.lastQuery, null);
});

test('building-directory: strict O(1) cell scan bound on 39.99999999999999 floating-point boundary and per-bucket cap', () => {
  const dir = createBuildingDirectory({
    cellSizeM: 40,
    maxRadiusM: 80,
    maxResultsCap: 16,
    maxPerBucket: 32,
  });

  // Place buildings across the 40m boundary and populate a dense bucket (> maxPerBucket).
  const denseBuildings = [];
  for (let i = 0; i < 120; i++) {
    denseBuildings.push({
      id: `dense-${i}`,
      name: `Tower ${String(i).padStart(3, '0')}`,
      polygon: makeRectPolygon(10 + (i % 5), 10 + (i % 5), 14 + (i % 5), 14 + (i % 5)),
    });
  }
  denseBuildings.push({
    id: 'cross-edge',
    name: 'Boundary Pavilion',
    polygon: makeRectPolygon(40.5, 40.5, 45.5, 45.5),
  });
  dir.indexChunk('dense_chunk', denseBuildings);

  // Floating-point boundary: 39.99999999999999 sits right before cell 1.
  const edgeCoord = 39.99999999999999;

  // Radius 28m -> gridSpan = 1 -> strictly 3x3 = 9 cells.
  const near28 = dir.queryNearby({ x: edgeCoord, z: edgeCoord, maxDistanceM: 28, limit: 8 });
  let stats = dir.getStats();
  assert.equal(stats.lastQuery.gridSpan, 1);
  assert.equal(stats.lastQuery.cellsScanned, 9);
  assert.ok(stats.lastQuery.cellsScanned <= stats.lastQuery.maxCellsBound);
  assert.ok(near28.some((b) => b.name === 'Boundary Pavilion'));
  // Dense bucket has 120 entries, but traversal is strictly capped at maxPerBucket (32) + 1 in cell (1,1).
  assert.ok(stats.lastQuery.recordsVisited <= 33);
  assert.ok(stats.lastQuery.recordsVisited <= stats.lastQuery.maxRecordsBound);

  // Oversized radius (500m) is clamped to maxRadiusM (80m) -> gridSpan = 2 -> strictly 5x5 = 25 cells.
  dir.queryNearby({ x: edgeCoord, z: -edgeCoord, maxDistanceM: 500, limit: 16 });
  stats = dir.getStats();
  assert.equal(stats.lastQuery.gridSpan, 2);
  assert.equal(stats.lastQuery.cellsScanned, 25);
  assert.equal(stats.lastQuery.maxCellsBound, 25);
  assert.ok(stats.lastQuery.recordsVisited <= stats.lastQuery.maxRecordsBound);
});

test('building-directory: fixed-length ordered top-K precision, deduplication, and filter predicate', () => {
  const dir = createBuildingDirectory({
    cellSizeM: 40,
    maxRadiusM: 80,
    maxResultsCap: 4,
    maxPerBucket: 32,
  });

  dir.indexChunk('0_0', [
    // Exact distances from origin (0, 0):
    { id: 'd-far', name: 'Far House', bounds: { minX: 25, maxX: 30, minZ: 0, maxZ: 4 } }, // 25.00
    { id: 'd-1004', name: 'Shop C', bounds: { minX: 10.04, maxX: 14, minZ: 0, maxZ: 4 } }, // 10.04
    { id: 'd-1001', name: 'Shop A', bounds: { minX: 10.01, maxX: 14, minZ: 0, maxZ: 4 } }, // 10.01
    { id: 'd-1002', name: 'Shop B', bounds: { minX: 10.02, maxX: 14, minZ: 0, maxZ: 4 } }, // 10.02
    { id: 'd-tie-b', name: 'Cafe Zebra', bounds: { minX: 5, maxX: 8, minZ: 0, maxZ: 2 }, tags: { amenity: 'cafe' } }, // 5.00
    { id: 'd-tie-a', name: 'Cafe Apple', bounds: { minX: -8, maxX: -5, minZ: 0, maxZ: 2 }, tags: { amenity: 'cafe' } }, // 5.00
    // Cross-cell building spanning cells (-1,0) and (0,0), containing (0,0) -> distance 0.
    {
      id: 'd-span',
      sourceKey: 'osm:way/span-1',
      name: 'Central Atrium',
      bounds: { minX: -5, maxX: 5, minZ: -5, maxZ: 5 },
      tags: { building: 'civic' },
    },
  ]);

  // Request limit=10 exceeds maxResultsCap=4 -> capped to 4.
  const top4 = dir.queryNearby({ x: 0, z: 0, maxDistanceM: 30, limit: 10 });
  assert.equal(top4.length, 4);
  assert.deepEqual(
    top4.map((b) => b.name),
    ['Central Atrium', 'Cafe Apple', 'Cafe Zebra', 'Shop A'],
  );
  assert.equal(top4[0].exactDistanceM, 0);
  assert.equal(top4[0].distanceMeters, 0);

  // Verify sub-0.1m precision ordering among Shop A (10.01), Shop B (10.02), Shop C (10.04).
  const shopsOnly = dir.queryNearby({
    x: 0,
    z: 0,
    maxDistanceM: 30,
    limit: 3,
    filter: (item) => item.name.startsWith('Shop '),
  });
  assert.deepEqual(
    shopsOnly.map((b) => b.name),
    ['Shop A', 'Shop B', 'Shop C'],
  );
  assert.ok(shopsOnly[0].exactDistanceM < shopsOnly[1].exactDistanceM);
  assert.ok(shopsOnly[1].exactDistanceM < shopsOnly[2].exactDistanceM);

  // Returned tags are defensive copies.
  shopsOnly[0].tags.injected = 'mutated';
  const shopsAgain = dir.queryNearby({
    x: 0,
    z: 0,
    maxDistanceM: 30,
    limit: 1,
    filter: (item) => item.name === 'Shop A',
  });
  assert.equal(shopsAgain[0].tags.injected, undefined);
});

test('building-directory: city-agnostic pluggable classifier and archetype resolver injection & runtime registration', () => {
  // Simulate an arbitrary non-Changsha city ("Starport") with custom domain tags.
  const baseClassifier = (record) => {
    if (record.tags.district_role === 'orbital-dock') return 'spaceport-terminal';
    return null;
  };
  const baseArchetype = (record) => {
    if (record.buildingKind === 'spaceport-terminal') return 'starport-concourse-v1';
    return null;
  };

  const dir = createBuildingDirectory({
    classifier: baseClassifier,
    archetypeResolver: baseArchetype,
  });

  dir.indexChunk('starport_0_0', [
    {
      id: 'sp-1',
      name: 'Dock 9 Terminal',
      tags: { district_role: 'orbital-dock', cyber_tier: 'prime' },
      bounds: { minX: 0, maxX: 20, minZ: 0, maxZ: 20 },
    },
    {
      id: 'sp-2',
      name: 'Harbor Tea House',
      tags: { amenity: 'teahouse', custom_zone: 'old-pier' },
      bounds: { minX: 22, maxX: 30, minZ: 0, maxZ: 10 },
    },
  ]);

  let results = dir.queryNearby({ x: 10, z: 10, maxDistanceM: 30 });
  const dock = results.find((b) => b.id === 'sp-1');
  const tea = results.find((b) => b.id === 'sp-2');
  assert.equal(dock.buildingKind, 'spaceport-terminal');
  assert.equal(dock.archetype, 'starport-concourse-v1');
  assert.equal(tea.buildingKind, 'teahouse'); // fell back to defaultBuildingClassifier
  assert.equal(tea.archetype, null);
  assert.equal(tea.tags.custom_zone, 'old-pier'); // arbitrary custom tags preserved

  // Register runtime plugins AFTER indexing: takes effect immediately without re-indexing.
  const unregisterClassifier = dir.registerClassifier((record) => {
    if (record.tags.custom_zone === 'old-pier') return 'waterfront-pavilion';
    return null;
  });
  const unregisterArchetype = dir.registerArchetypeResolver((record) => {
    if (record.buildingKind === 'waterfront-pavilion') {
      return { templateId: 'pier-teahouse', floors: 2 };
    }
    return null;
  });

  assert.equal(dir.getStats().classifierCount, 2);
  assert.equal(dir.getStats().archetypeResolverCount, 2);

  results = dir.queryNearby({
    x: 10,
    z: 10,
    maxDistanceM: 30,
    filter: (item) => item.buildingKind === 'waterfront-pavilion',
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].name, 'Harbor Tea House');
  assert.deepEqual(results[0].archetype, { templateId: 'pier-teahouse', floors: 2 });

  // Unregistering reverts cleanly to previous plugin chain.
  unregisterClassifier();
  unregisterArchetype();
  results = dir.queryNearby({ x: 25, z: 5, maxDistanceM: 10 });
  const revertedTea = results.find((b) => b.id === 'sp-2');
  assert.equal(revertedTea.buildingKind, 'teahouse');
  assert.equal(revertedTea.archetype, null);
});

test('building-directory: filters unnamed, invalid-geometry, and unverified/fabricated buildings without fabricating names', () => {
  const dir = createBuildingDirectory({
    provenanceValidator: (building) =>
      defaultProvenanceValidator(building) &&
      typeof building.sourceKey === 'string' &&
      building.sourceKey.startsWith('osm:'),
  });

  const summary = dir.indexChunk('0_0', [
    // Unnamed / blank / non-string names
    { id: 'u1', sourceKey: 'osm:way/1', polygon: makeRectPolygon(0, 0, 5, 5) },
    { id: 'u2', sourceKey: 'osm:way/2', name: '', polygon: makeRectPolygon(0, 0, 5, 5) },
    { id: 'u3', sourceKey: 'osm:way/3', name: '   \t\n ', polygon: makeRectPolygon(0, 0, 5, 5) },
    { id: 'u4', sourceKey: 'osm:way/4', name: 42, polygon: makeRectPolygon(0, 0, 5, 5) },
    // Fabricated / failed provenance
    { id: 'f1', sourceKey: 'osm:way/5', name: 'Fake Plaza', fabricated: true, polygon: makeRectPolygon(0, 0, 5, 5) },
    {
      id: 'f2',
      sourceKey: 'osm:way/6',
      name: 'Synthetic Mall',
      provenance: { synthetic: true },
      polygon: makeRectPolygon(0, 0, 5, 5),
    },
    { id: 'f3', sourceKey: 'guess:99', name: 'Unverified Tower', polygon: makeRectPolygon(0, 0, 5, 5) },
    // Invalid geometry
    { id: 'g1', sourceKey: 'osm:way/7', name: 'Broken Poly', polygon: [[0, 0], [1, 1]] },
    { id: 'g2', sourceKey: 'osm:way/8', name: 'NaN Bounds', bounds: { minX: NaN, maxX: 5, minZ: 0, maxZ: 5 } },
    // Valid building
    { id: 'ok-1', sourceKey: 'osm:way/200', name: '  Real Civic Center  ', polygon: makeRectPolygon(1, 1, 6, 6) },
  ]);

  assert.equal(summary.indexedCount, 1);
  assert.equal(summary.skippedCount, 9);

  const hits = dir.queryNearby({ x: 3, z: 3, maxDistanceM: 20 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, 'Real Civic Center');
  assert.equal(extractRealBuildingName({ name: '  ' }), null);
  assert.equal(defaultBuildingClassifier({ tags: { building: 'yes' } }), 'building');

  // Even a permissive provenanceValidator cannot bypass the real-name requirement.
  const permissiveDir = createBuildingDirectory({ provenanceValidator: () => true });
  const permSummary = permissiveDir.indexChunk('0_0', [
    { id: 'no-name', polygon: makeRectPolygon(0, 0, 4, 4) },
  ]);
  assert.equal(permSummary.indexedCount, 0);
  assert.equal(permSummary.skippedCount, 1);
});

test('building-directory: validates constructor options and handles invalid query inputs safely', () => {
  assert.equal(BUILDING_DIRECTORY_DEFAULTS.cellSizeM, 40);
  assert.throws(() => createBuildingDirectory({ cellSizeM: 0 }), RangeError);
  assert.throws(() => createBuildingDirectory({ maxRadiusM: -5 }), RangeError);
  assert.throws(() => createBuildingDirectory({ maxResultsCap: 2.5 }), RangeError);
  assert.throws(() => createBuildingDirectory({ maxPerBucket: 0 }), RangeError);
  assert.throws(() => createBuildingDirectory({ classifier: 'not-a-fn' }), TypeError);
  assert.throws(() => createBuildingDirectory({ archetypeResolver: {} }), TypeError);
  assert.throws(() => createBuildingDirectory({ provenanceValidator: 123 }), TypeError);

  const dir = createBuildingDirectory();
  assert.throws(() => dir.indexChunk('', []), TypeError);
  assert.throws(() => dir.registerClassifier(null), TypeError);
  assert.throws(() => dir.registerArchetypeResolver(null), TypeError);

  assert.deepEqual(dir.queryNearby({ x: NaN, z: 0 }), []);
  assert.deepEqual(dir.queryNearby({ x: 0, z: 0, maxDistanceM: -1 }), []);
  assert.deepEqual(dir.queryNearby({ x: 0, z: 0, limit: 0 }), []);
});
