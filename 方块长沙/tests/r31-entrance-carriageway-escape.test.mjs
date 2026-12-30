import assert from 'node:assert/strict';
import test from 'node:test';
import { computeBuildingEntrance } from '../src/world/retail-frontage.mjs';

const polygon = [[0, 0], [20, 0], [20, 20], [0, 20]];
const front = { kind: 'residential', width: 5.5, points: [[-5, -3], [25, -3]] };
const rear = { kind: 'footway', width: 2, points: [[-5, 26], [25, 26]] };
const choose = (road, shape = polygon) => computeBuildingEntrance({ polygon: shape }, { roads: [road, rear] });

test('R31 a fully covered exit yields to an open rear facade', () => {
  assert.deepEqual(choose(front).doorCenter, { x: 10, y: null, z: 20 });
});

test('R31 a lane covering 1.5 m but clear at 3.5 m keeps the original door', () => {
  const lane = { ...front, width: 3, points: [[-5, -1.8], [25, -1.8]] };
  assert.deepEqual(choose(lane).doorCenter, { x: 10, y: null, z: 0 });
});

test('R31 pedestrian surfaces never penalize the front facade', () => {
  for (const kind of ['pedestrian', 'footway', 'walkway', 'sidewalk', 'path', 'steps', 'cycleway', 'corridor', 'bridleway']) {
    assert.deepEqual(choose({ ...front, kind }).doorCenter, { x: 10, y: null, z: 0 }, kind);
  }
});

test('R31 reversing polygon winding preserves the complete entrance', () => {
  assert.deepEqual(choose(front, [...polygon].reverse()), choose(front));
});

test('R31 all four sides covered still return a valid door', () => {
  const corners = [[-3, -3], [23, -3], [23, 23], [-3, 23]];
  const roads = corners.map((a, i) => ({ ...front, points: [a, corners[(i + 1) % 4]] }));
  const result = computeBuildingEntrance({ polygon }, { roads });
  assert.ok(Number.isFinite(result.yaw));
  assert.ok([0, 20].includes(result.doorCenter.x) || [0, 20].includes(result.doorCenter.z));
});

// Hold the closest walkable road fixed so the door isolates corridor coverage.
function indexedFrontCovered(roads, z = 0) {
  const shape = polygon.map(([x, dz]) => [x, z + dz]);
  const result = computeBuildingEntrance({ polygon: shape }, { roads });
  assert.equal(result.doorCenter.x, 10);
  assert.ok([z, z + 20].includes(result.doorCenter.z));
  return result.doorCenter.z === z + 20;
}

function context(z, ...lanes) {
  const shift = road => ({ ...road, points: road.points.map(([x, dz]) => [x, z + dz]) });
  return [shift({ ...front, kind: 'sidewalk' }), shift(rear), ...lanes.map(shift)];
}

const laneAt = (z, width) => ({ kind: 'motorway', width, points: [[-80, z], [110, z]] });

test('R31 wide carriageway centreline in the adjacent grid cell', () => {
  // Samples z=1..4.2 are in row 0, the road centre z=-2 in row -1.
  assert.equal(indexedFrontCovered(context(6, laneAt(-8, 13)), 6), true);
});

test('R31 nearer sidewalk does not mask an overlapping carriageway', () => {
  assert.equal(indexedFrontCovered(context(0)), false);
  assert.equal(indexedFrontCovered(context(0, laneAt(-4, 6))), true);
});

test('R31 separate lanes jointly cover all samples', () => {
  const near = laneAt(-2.5, 1.8), far = laneAt(-4.25, 1.8);
  for (const lane of [near, far]) assert.equal(indexedFrontCovered(context(0, lane)), false);
  assert.equal(indexedFrontCovered(context(0, near, far)), true);
});

test('R31 indexed decisions match a full scan at grid boundaries and exact lane edges', () => {
  for (const z of [-128, -61, 0, 4, 64, 130]) {
    for (const width of [1, 2, 3.99, 4, 5, 12]) {
      const roads = context(z, laneAt(-3, width), laneAt(-1, 1), laneAt(-80, 8));
      const expected = [1.8, 2.2, 2.6, 3, 3.5, 4, 4.5, 5].every(d =>
        roads.some(({ kind, width, points: [[ax, az], [bx, bz]] }) => {
          if (kind !== 'motorway') return false;
          const dx = bx - ax, dz = bz - az;
          const t = Math.min(1, Math.max(0, ((10 - ax) * dx + (z - d - az) * dz) / (dx*dx + dz*dz)));
          return Math.hypot(10 - (ax + dx*t), z - d - (az + dz*t)) <= width / 2;
        }));
      for (let i = 0; i < 2; i++) assert.equal(indexedFrontCovered(roads, z), expected, JSON.stringify({ z, width, i }));
    }
  }
});
