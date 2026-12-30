import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planSquareForegroundDetails } from '../src/r8-square.mjs';
import { WUYI_DISTRICT_CHUNKS, WUYI_SAMPLE_BOUNDS, inWuyi, wuyiStart } from '../src/wuyi-bounds.mjs';

const SPAWN_CLEAR_RADIUS_M = 4.2;
const BUILDING_MARGIN_M = 2.4;
const ROAD_MARGIN_M = 2.8;
const FURNITURE_MARGIN_M = 2.0;

function pointInRingRef(x, z, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1];
    const xj = ring[j][0], zj = ring[j][1];
    if (((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / ((zj - zi) || 1e-9) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInAreaRef(x, z, area) {
  if (!pointInRingRef(x, z, area?.polygon)) return false;
  if (Array.isArray(area.holes) && area.holes.some((hole) => pointInRingRef(x, z, hole))) return false;
  return true;
}

function distToSegmentSqRef(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-9) return (px - ax) ** 2 + (pz - az) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  return (px - (ax + dx * t)) ** 2 + (pz - (az + dz * t)) ** 2;
}

function isBlockedReference(x, z, context, marginScale = 1) {
  if (Math.hypot(x - wuyiStart.x, z - wuyiStart.z) < SPAWN_CLEAR_RADIUS_M) return true;
  if (context.openings?.at?.(x, z)) return true;
  if (Array.isArray(context.water) && context.water.some((w) => pointInAreaRef(x, z, w))) return true;
  if (Array.isArray(context.buildings)) {
    const mSq = (BUILDING_MARGIN_M * marginScale) ** 2;
    for (const b of context.buildings) {
      if (pointInAreaRef(x, z, b)) return true;
      const poly = b?.polygon;
      if (Array.isArray(poly) && poly.length >= 3) {
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const c = poly[(i + 1) % poly.length];
          if (distToSegmentSqRef(x, z, a[0], a[1], c[0], c[1]) < mSq) return true;
        }
      }
    }
  }
  if (Array.isArray(context.roads)) {
    const margin = ROAD_MARGIN_M * marginScale;
    for (const road of context.roads) {
      const pts = road?.points;
      if (!Array.isArray(pts) || pts.length < 2) continue;
      const halfW = (Number.isFinite(road.width) ? road.width : 5) * 0.5 + margin;
      const halfWSq = halfW * halfW;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const ax = Array.isArray(a) ? a[0] : a.x;
        const az = Array.isArray(a) ? a[2] : a.z;
        const bx = Array.isArray(b) ? b[0] : b.x;
        const bz = Array.isArray(b) ? b[2] : b.z;
        if (!Number.isFinite(ax) || !Number.isFinite(bx)) continue;
        if (distToSegmentSqRef(x, z, ax, az, bx, bz) < halfWSq) return true;
      }
    }
  }
  if (Array.isArray(context.furniture)) {
    const fMargin = FURNITURE_MARGIN_M * marginScale;
    for (const f of context.furniture) {
      if (!Number.isFinite(f?.x) || !Number.isFinite(f?.z)) continue;
      const r = Math.max(f.halfAlong ?? 0.6, f.halfAcross ?? 0.6) + fMargin;
      if ((x - f.x) ** 2 + (z - f.z) ** 2 < r * r) return true;
    }
  }
  return false;
}

test('planSquareForegroundDetails respects all clearance invariants and stays fast on real Wuyi chunk -3_0', () => {
  const chunk = JSON.parse(readFileSync(new URL('../data/chunks/-3_0.json', import.meta.url), 'utf8'));
  const entry = {
    key: '-3_0',
    originX: -3072,
    originZ: 0,
    terrain: { size: 1024 },
    furniture: [
      { x: wuyiStart.x + 10, z: wuyiStart.z + 10, halfAlong: 1.2, halfAcross: 0.8 },
    ],
    publicAreas: [
      {
        id: 'synthetic-wuyi-plaza',
        polygon: [
          [wuyiStart.x - 45, wuyiStart.z - 45],
          [wuyiStart.x + 45, wuyiStart.z - 45],
          [wuyiStart.x + 45, wuyiStart.z + 45],
          [wuyiStart.x - 45, wuyiStart.z + 45],
        ],
      },
    ],
    groundOpenings: null,
  };
  const context = {
    buildings: chunk.buildings ?? [],
    roads: chunk.roads ?? [],
    water: chunk.water ?? [],
    furniture: entry.furniture,
    openings: null,
  };

  const t0 = performance.now();
  const plan = planSquareForegroundDetails(entry, chunk, { quality: 'medium' });
  const elapsedMs = performance.now() - t0;

  assert.ok(plan.tufts.length > 0, 'expected grass tufts in Wuyi Square');
  assert.ok(plan.pavingAccents.length > 0, 'expected paving accents in Wuyi Square');
  assert.ok(elapsedMs < 2000, `expected indexed planner well under 2000ms, got ${elapsedMs.toFixed(1)}ms`);

  for (const item of plan.tufts) {
    assert.ok(inWuyi(item.x, item.z));
    assert.equal(isBlockedReference(item.x, item.z, context, 0.7), false);
  }
  for (const item of plan.shrubs) {
    assert.ok(inWuyi(item.x, item.z));
    assert.equal(isBlockedReference(item.x, item.z, context, 0.85), false);
  }
  for (const item of plan.planters) {
    assert.ok(inWuyi(item.x, item.z));
    assert.equal(isBlockedReference(item.x, item.z, context, 1.0), false);
  }
  for (const item of plan.benches) {
    assert.ok(inWuyi(item.x, item.z));
    assert.equal(isBlockedReference(item.x, item.z, context, 1.0), false);
  }
  for (const item of plan.pavingAccents) {
    assert.ok(inWuyi(item.x, item.z));
    assert.equal(isBlockedReference(item.x, item.z, context, 0.75), false);
  }
});

test('planSquareForegroundDetails returns deterministic results across all Wuyi district chunks', () => {
  for (const key of WUYI_DISTRICT_CHUNKS) {
    const [cx, cz] = key.split('_').map(Number);
    const chunk = JSON.parse(readFileSync(new URL(`../data/chunks/${key}.json`, import.meta.url), 'utf8'));
    const entry = {
      key,
      originX: cx * 1024,
      originZ: cz * 1024,
      terrain: { size: 1024 },
      furniture: [],
      publicAreas: [],
      groundOpenings: null,
    };
    const a = planSquareForegroundDetails(entry, chunk, { quality: 'high' });
    const b = planSquareForegroundDetails(entry, chunk, { quality: 'high' });
    assert.deepEqual(a, b, `expected deterministic plan for chunk ${key}`);
    for (const group of Object.values(a)) {
      for (const item of group) {
        assert.ok(
          item.x >= WUYI_SAMPLE_BOUNDS.minX && item.x <= WUYI_SAMPLE_BOUNDS.maxX &&
          item.z >= WUYI_SAMPLE_BOUNDS.minZ && item.z <= WUYI_SAMPLE_BOUNDS.maxZ,
          `item outside Wuyi bounds in ${key}`,
        );
      }
    }
  }
});
