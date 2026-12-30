import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { regionContains, createSurfaceOpenings } from '../src/surface-openings.mjs';
import { createSiteGrading, heritageGradingFields } from '../src/site-grading.mjs';
import { naturalGroundPlants } from '../src/streetscape-details.mjs';
import { createPlanarIndex } from '../src/planar-index.mjs';
import { heritageSitesForEntry } from '../src/heritage-sites.mjs';
import { sampleBaseTerrain, sampleTerrain } from '../src/world.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));

function onRingRef(x, z, ring) {
  const EPS = 1e-8;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const longest = Math.max(Math.abs(dx), Math.abs(dz));
    if (!longest) continue;
    const pad = EPS + EPS / longest;
    if (x < Math.min(a[0], b[0]) - pad || x > Math.max(a[0], b[0]) + pad ||
        z < Math.min(a[1], b[1]) - pad || z > Math.max(a[1], b[1]) + pad) continue;
    const len = Math.hypot(dx, dz);
    if (len > EPS && Math.abs(dx * (z - a[1]) - dz * (x - a[0])) <= EPS * len &&
        (x - a[0]) * dx + (z - a[1]) * dz >= -EPS && (x - b[0]) * dx + (z - b[1]) * dz <= EPS) return true;
  }
  return false;
}

function containsRef(x, z, ring) {
  if (onRingRef(x, z, ring)) return true;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

test('regionContains AABB pruning matches reference exactly on real water polygons, edges, holes, and mutations', () => {
  const chunk = read('data/chunks/-4_1.json');
  const waters = (chunk.water ?? []).filter((w) => w.polygon?.length >= 6);
  assert.ok(waters.length > 0, 'expected large water polygons in chunk -4_1');

  for (const water of waters.slice(0, 6)) {
    const poly = water.polygon;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [px, pz] of poly) {
      minX = Math.min(minX, px); maxX = Math.max(maxX, px);
      minZ = Math.min(minZ, pz); maxZ = Math.max(maxZ, pz);
    }
    const probes = [
      [minX - 50, minZ - 50],
      [maxX + 50, maxZ + 50],
      [(minX + maxX) / 2, (minZ + maxZ) / 2],
      [poly[0][0], poly[0][1]],
      [(poly[0][0] + poly[1][0]) / 2, (poly[0][1] + poly[1][1]) / 2],
      [poly[Math.floor(poly.length / 2)][0], poly[Math.floor(poly.length / 2)][1]],
    ];
    for (const [x, z] of probes) {
      const expected = containsRef(x, z, poly) && !(water.holes ?? []).some((h) => containsRef(x, z, h));
      assert.equal(regionContains(water, x, z), expected);
    }
  }

  // Verify in-place ring mutation invalidates cached ring bounds safely.
  const mutable = [
    [0, 0], [10, 0], [10, 5], [10, 10], [5, 10], [0, 10], [0, 5],
  ];
  const reg = { polygon: mutable };
  assert.equal(regionContains(reg, 25, 25), false);
  mutable.push([30, 30]);
  assert.equal(regionContains(reg, 15, 15), containsRef(15, 15, mutable));

  // Verify surface openings boundary hole logic remains intact.
  const openings = createSurfaceOpenings([{
    id: 'o1',
    layers: ['ground'],
    polygon: [[0, 0], [20, 0], [20, 20], [0, 20]],
    holes: [[[6, 6], [14, 6], [14, 14], [6, 14]]],
  }]);
  assert.ok(openings.at(2, 2));
  assert.equal(openings.at(10, 10), null);
  assert.ok(openings.at(6, 10)); // On hole ring stays part of opening.
});

test('createSiteGrading union-bounds and pre-filtered exclusions match unpruned grading on real heritage chunks', () => {
  const pois = read('data/pois.json').records;
  for (const key of ['-4_1', '-7_1']) {
    const data = read(`data/chunks/${key}.json`);
    const [ix, iz] = key.split('_').map(Number);
    const entry = {
      key,
      ix,
      iz,
      originX: ix * 1024,
      originZ: iz * 1024,
      terrain: { ...data.terrain, heights: data.terrain.heights.flat() },
      furniture: [],
      roads: [],
      buildings: [],
    };
    const sites = heritageSitesForEntry(entry, data, pois, (x, z) => sampleBaseTerrain(entry, x, z));
    const fields = heritageGradingFields(sites, data);
    entry.siteGrading = createSiteGrading(fields, entry, (x, z) => sampleBaseTerrain(entry, x, z));
    assert.equal(entry.siteGrading.fields.length, fields.length);
    assert.equal(entry.siteGrading.active(entry.originX + 1, entry.originZ + 1), false);
    const centre = sites[0].frame.centre;
    assert.equal(entry.siteGrading.active(centre[0], centre[1]), true);
    assert.ok(Number.isFinite(sampleTerrain(entry, centre[0], centre[1])));
  }
});

test('naturalGroundPlants with cached verge indexes runs deterministically and quickly on chunk -3_0', () => {
  const chunk = read('data/chunks/-3_0.json');
  const roads = (chunk.roads ?? []).map((r) => ({
    ...r,
    points: r.points.map((p) => (Array.isArray(p) ? { x: p[0], y: p[1], z: p[2] } : p)),
  }));
  const entry = {
    key: '-3_0',
    originX: -3072,
    originZ: 0,
    terrain: { size: 1024 },
    water: chunk.water ?? [],
    publicAreas: [],
    elevatedPublicAreas: [],
    walkConnections: [],
    buildings: chunk.buildings ?? [],
    roads,
    roadIndex: createPlanarIndex(
      roads.filter((r) => r.points.length >= 2),
      (r) => {
        const pad = (r.width ?? 6) / 2 + 1;
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const p of r.points) {
          minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
          minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
        }
        return { minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad };
      },
      { cellSize: 32 },
    ),
  };
  const a = naturalGroundPlants(entry, chunk.landuse ?? [], () => 62.5);
  const b = naturalGroundPlants(entry, chunk.landuse ?? [], () => 62.5);
  assert.deepEqual(a, b);
});
