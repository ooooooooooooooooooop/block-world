import test from 'node:test';
import assert from 'node:assert/strict';
import { createWalkQuery } from '../src/walk-trace.mjs';
import { createPlanarIndex } from '../src/planar-index.mjs';
import {
  overlapsParallelOtherCarriageway,
  segmentOverlapsCarriagewayLongitudinally,
} from '../src/walk-road-bands.mjs';

test('createWalkQuery fast key preserves -0/0, null/undefined, cached null hits, and eviction semantics', () => {
  let surfaceCalls = 0;
  let occCalls = 0;
  const q = createWalkQuery({
    surfaceAt(x, z, y) {
      surfaceCalls++;
      return x === 1 ? null : x + z + (y ?? 0);
    },
    occupancyAt(x, z, y) {
      occCalls++;
      return x === 0 && z === 0 && y === 0 ? undefined : { x, z, y };
    },
    maxEntries: 3,
  });

  // -0 and +0 normalize to the same key (matching JSON.stringify([-0, 0, null]))
  assert.equal(q.surfaceAt(-0, 0, null), 0);
  assert.equal(q.surfaceAt(0, -0, undefined), 0);
  assert.equal(surfaceCalls, 1);

  // Cached null values must be reused without recomputing
  assert.equal(q.surfaceAt(1, 2, null), null);
  assert.equal(q.surfaceAt(1, 2, undefined), null);
  assert.equal(surfaceCalls, 2);

  // Distinct y=0 vs y=null must not collide
  assert.equal(q.surfaceAt(2, 3, null), 5);
  assert.equal(q.surfaceAt(2, 3, 0), 5);
  assert.equal(surfaceCalls, 4);
  assert.equal(q.evidence().surface.evicted, 1);

  // Cached undefined values must be reused without recomputing
  assert.equal(q.occupancyAt(0, 0, 0), undefined);
  assert.equal(q.occupancyAt(-0, -0, -0), undefined);
  assert.equal(occCalls, 1);

  assert.throws(() => q.surfaceAt(NaN, 0, 0), RangeError);
  assert.throws(() => q.surfaceAt(0, Infinity, 0), RangeError);
  assert.throws(() => q.surfaceAt(0, 0, NaN), RangeError);
  q.dispose();
});

test('createPlanarIndex.overlaps fast-rejects disjoint ranges and admits touching bounds', () => {
  const index = createPlanarIndex(
    [
      { id: 'a', minX: 10, maxX: 20, minZ: 30, maxZ: 40 },
      { id: 'b', minX: 50, maxX: 60, minZ: 70, maxZ: 80 },
    ],
    (item) => item,
    { cellSize: 16 },
  );
  assert.equal(index.overlaps(-100, -100, 0, 0), false);
  assert.equal(index.overlaps(100, 100, 200, 200), false);
  assert.equal(index.overlaps(10, 30), true);
  assert.equal(index.overlaps(25, 45, 45, 65), true); // inside overall envelope
  assert.deepEqual(index.query(-100, -100, 0, 0), []);
});

test('walk-road-bands spatial indexes match unindexed geometry and invalidate on array mutation', () => {
  const makeRoad = (id, x0, z0, x1, z1, width = 8) => ({
    id,
    kind: 'primary',
    width,
    points: [
      { x: x0, y: 60, z: z0 },
      { x: x1, y: 60, z: z1 },
    ],
    crossSection: {
      width,
      bands: [{ role: 'carriageway', side: 'centre', min: -width / 2, max: width / 2, y: 0 }],
    },
  });

  const roads = [];
  for (let i = 0; i < 400; i++) {
    roads.push(makeRoad(`far-${i}`, 1000 + i * 25, 1000, 1000 + i * 25, 1080));
  }
  const nearRoad = makeRoad('near-1', 0, 0, 60, 0, 8);
  roads.push(nearRoad);

  // Longitudinal segment along near-1
  assert.equal(
    segmentOverlapsCarriagewayLongitudinally({ x: 10, y: 60, z: 0.5 }, { x: 40, y: 60, z: 0.5 }, roads),
    true,
  );
  // Perpendicular crossing should not count as longitudinal occupancy
  assert.equal(
    segmentOverlapsCarriagewayLongitudinally({ x: 20, y: 60, z: -15 }, { x: 20, y: 60, z: 15 }, roads),
    false,
  );
  // Mutating roads array in-place must invalidate cached spatial index
  roads.push(makeRoad('added-later', -200, -200, -140, -200, 8));
  assert.equal(
    segmentOverlapsCarriagewayLongitudinally({ x: -190, y: 60, z: -200 }, { x: -150, y: 60, z: -200 }, roads),
    true,
  );

  // overlapsParallelOtherCarriageway with plain Array motorRoadIndex
  const motorIndex = roads.map((r) => {
    const hw = r.width / 2;
    const [a, b] = r.points;
    return {
      road: r,
      halfW: hw,
      bounds: { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) },
      segs: [{ a, b, minX: Math.min(a.x, b.x) - hw, maxX: Math.max(a.x, b.x) + hw, minZ: Math.min(a.z, b.z) - hw, maxZ: Math.max(a.z, b.z) + hw }],
    };
  });
  assert.equal(
    overlapsParallelOtherCarriageway(
      [{ x: 10, y: 60, z: 0.5 }, { x: 40, y: 60, z: 0.5 }],
      { id: 'self-road' },
      motorIndex,
    ),
    true,
  );
  assert.equal(
    overlapsParallelOtherCarriageway(
      [{ x: 10, y: 60, z: 0.5 }, { x: 40, y: 60, z: 0.5 }],
      nearRoad,
      motorIndex,
    ),
    false,
  );
});
