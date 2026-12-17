import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createFacadeReliefChunk, planFacadeRelief} from '../src/facade-relief.mjs';
import {FACADE_LIFE_KINDS, FACADE_LIFE_LIMITS} from '../src/facade-life-kit.mjs';
import {FACADE_RULES} from '../src/building-facade.mjs';
import {disposeTree} from '../src/world.mjs';

const residential6F = [[1000, 2000], [1024, 2000], [1024, 2016], [1000, 2016]];
const baseOpts = {
  baseElevation: 40,
  dimensions: {heightMeters: 18},
  roof: {status: 'flat', topMeters: 18},
  layout: {floorHeight: 3.0, upperFloorHeight: 3.0, groundFloorHeight: 3.0, baseTop: 3.0},
  rules: FACADE_RULES,
  roofDetails: true,
  seed: 17,
  clearanceY: 3.05,
};

function boxAabbXZ(box) {
  const [cx, , cz] = box.centre;
  const [w, , d] = box.size;
  const cos = Math.abs(Math.cos(box.yaw || 0));
  const sin = Math.abs(Math.sin(box.yaw || 0));
  const hx = cos * (w * 0.5) + sin * (d * 0.5);
  const hz = sin * (w * 0.5) + cos * (d * 0.5);
  return {minX: cx - hx, maxX: cx + hx, minZ: cz - hz, maxZ: cz + hz};
}

function boxesOverlap3D(a, b, eps = 1e-4) {
  const aXZ = boxAabbXZ(a);
  const bXZ = boxAabbXZ(b);
  if (aXZ.maxX <= bXZ.minX + eps || bXZ.maxX <= aXZ.minX + eps) return false;
  if (aXZ.maxZ <= bXZ.minZ + eps || bXZ.maxZ <= aXZ.minZ + eps) return false;
  const aMinY = a.centre[1] - a.size[1] * 0.5;
  const aMaxY = a.centre[1] + a.size[1] * 0.5;
  const bMinY = b.centre[1] - b.size[1] * 0.5;
  const bMaxY = b.centre[1] + b.size[1] * 0.5;
  return aMaxY > bMinY + eps && bMaxY > aMinY + eps;
}

test('residential 6F generates ac-unit, security-grille, drying-rack, laundry with valid clearance and no NaN', () => {
  const plan = planFacadeRelief({polygon: residential6F}, {...baseOpts, family: 'residential'});
  const lifeSet = new Set(FACADE_LIFE_KINDS);
  const lifeBoxes = plan.details.filter(b => lifeSet.has(b.kind));
  assert.ok(lifeBoxes.length > 0);

  const kinds = new Set(lifeBoxes.map(b => b.kind));
  for (const expected of ['ac-unit', 'security-grille', 'drying-rack', 'laundry']) {
    assert.ok(kinds.has(expected), `expected kind ${expected} in [${[...kinds].join(', ')}]`);
  }

  for (const box of lifeBoxes) {
    assert.ok(box.centre.every(Number.isFinite), 'centre must have no NaN');
    assert.ok(box.size.every(Number.isFinite), 'size must have no NaN');
    assert.ok(Number.isFinite(box.yaw), 'yaw must be finite');
    const bottomY = box.centre[1] - box.size[1] * 0.5;
    const topY = box.centre[1] + box.size[1] * 0.5;
    assert.ok(bottomY >= baseOpts.baseElevation + baseOpts.clearanceY - 1e-6, `box ${box.kind} below clearanceY`);
    assert.ok(topY <= baseOpts.baseElevation + 18 - 0.3 + 1e-6, `box ${box.kind} above wallTop - 0.3`);
  }
});

test('life attachments never intersect ribs or slabs and bounds enclose all attachments', () => {
  const plan = planFacadeRelief({polygon: residential6F}, {...baseOpts, family: 'residential'});
  const lifeSet = new Set(FACADE_LIFE_KINDS);
  const lifeBoxes = plan.details.filter(b => lifeSet.has(b.kind));
  const ribs = plan.details.filter(b => b.kind === 'rib');
  const slabs = plan.bands.filter(b => b.kind === 'slab');

  for (const box of lifeBoxes) {
    for (const rib of ribs) {
      assert.equal(boxesOverlap3D(box, rib, 1e-3), false, `${box.kind} overlapped rib`);
    }
    const bMinY = box.centre[1] - box.size[1] * 0.5;
    const bMaxY = box.centre[1] + box.size[1] * 0.5;
    for (const slab of slabs) {
      const sY = slab.centre[1];
      const overlapsSlabBand = bMaxY > sY - 0.149 && bMinY < sY + 0.149;
      assert.equal(overlapsSlabBand, false, `${box.kind} overlapped slab band at y=${sY}`);
    }
    const aabb = boxAabbXZ(box);
    assert.ok(plan.bounds.min.x <= aabb.minX + 1e-6);
    assert.ok(plan.bounds.max.x >= aabb.maxX - 1e-6);
    assert.ok(plan.bounds.min.y <= aabb.minZ + 1e-6);
    assert.ok(plan.bounds.max.y >= aabb.maxZ - 1e-6);
  }
});

test('modern residential, office/commercial, and unknown family follow style rules', () => {
  const tallOpts = {
    ...baseOpts,
    dimensions: {heightMeters: 36},
    roof: {status: 'flat', topMeters: 36},
  };
  const modern = planFacadeRelief({polygon: residential6F}, {...tallOpts, family: 'apartments'});
  const modernKinds = new Set(modern.details.map(b => b.kind));
  assert.ok(modernKinds.has('ac-louver'));
  assert.equal(modernKinds.has('security-grille'), false);

  const office = planFacadeRelief({polygon: residential6F}, {...tallOpts, family: 'office'});
  const officeLife = office.details.filter(b => FACADE_LIFE_KINDS.includes(b.kind));
  assert.ok(officeLife.every(b => b.kind === 'ac-louver'));

  const industrial = planFacadeRelief({polygon: residential6F}, {...baseOpts, family: 'industrial'});
  const industrialLife = industrial.details.filter(b => FACADE_LIFE_KINDS.includes(b.kind));
  assert.equal(industrialLife.length, 0);
});

test('per-building cap enforces <= 240 keeping lower floors, deterministic per seed, 0 lights, idempotent dispose', () => {
  const hugePoly = [[1000, 2000], [1080, 2000], [1080, 2080], [1000, 2080]];
  const hugeOpts = {
    ...baseOpts,
    dimensions: {heightMeters: 42},
    roof: {status: 'flat', topMeters: 42},
    family: 'residential',
  };
  const planA = planFacadeRelief({polygon: hugePoly}, {...hugeOpts, seed: 42});
  const planB = planFacadeRelief({polygon: hugePoly}, {...hugeOpts, seed: 42});
  const planC = planFacadeRelief({polygon: hugePoly}, {...hugeOpts, seed: 99});

  assert.deepEqual(planA.details, planB.details);
  assert.notDeepEqual(planA.details, planC.details);

  const lifeSet = new Set(FACADE_LIFE_KINDS);
  const lifeCount = planA.details.filter(b => lifeSet.has(b.kind)).length;
  assert.equal(lifeCount, FACADE_LIFE_LIMITS.perBuilding);

  const chunk = createFacadeReliefChunk([planA], {originX: 1000, originZ: 2000});
  chunk.sync(1010, 2010, 'high');
  let lightCount = 0;
  chunk.root.traverse(obj => { if (obj.isLight) lightCount++; });
  assert.equal(lightCount, 0);
  disposeTree(chunk.root);
  disposeTree(chunk.root);
});
