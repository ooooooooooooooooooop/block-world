import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createVenueInstance } from '../src/venue-runtime.mjs';
import { ensureChangshaBuildingInteriors, createOsmBuildingVenueSpec } from '../src/venue-registry.mjs';
import { hospitalBenchRejection, planHospitalLayout, resolveHospitalEntryYaw } from '../src/r17-hospital-layout.mjs';

test('OSM 273260415 and default footprint: one triage worker, unobstructed entry rays and safe seats on rebuild', async () => {
  await ensureChangshaBuildingInteriors();
  const chunk = JSON.parse(readFileSync(new URL('../data/chunks/-3_0.json', import.meta.url), 'utf8'));
  const building = chunk.buildings.find(b => b.id === '273260415');
  const span = axis => {
    const values = building.polygon.map(p => p[axis]);
    return Number((Math.max(...values) - Math.min(...values)).toFixed(1));
  };
  for (const dims of [{}, { footprintWidthM: span(0), footprintDepthM: span(1) }]) {
    const venue = createOsmBuildingVenueSpec({ id: 'osm-' + building.id, buildingName: building.name,
      archetypeId: 'hospital-lobby', doorWorld: { x: 0, z: 0, yaw: 0 }, ...dims });
    for (const dt of [0, 0.016]) {
      const i = createVenueInstance(THREE, { venue });
      try {
        i.update(dt, i.entrance);
        i.scene.updateMatrixWorld(true);
        const workers = i.scene.getObjectsByProperty('name', 'hospital-triage-npc');
        assert.equal(workers.length, 1);
        const origin = new THREE.Vector3(i.entrance.x, 1.6, i.entrance.z);
        const head = workers[0].getWorldPosition(new THREE.Vector3());
        head.y += 1.55;
        const sign = i.root.getObjectByName('hospital-department-board-frame');
        const walls = i.root.children.filter(m => /^(ext|partition)-wall-/.test(m.name));
        assert.ok(walls.length > 0);
        for (const target of [head, sign.getWorldPosition(new THREE.Vector3())]) {
          const ray = new THREE.Raycaster(origin, target.clone().sub(origin).normalize(), 0, target.distanceTo(origin));
          assert.deepEqual(ray.intersectObjects(walls).map(h => h.object.name), []);
        }
        assert.equal(resolveHospitalEntryYaw(i), Math.atan2(head.x - origin.x, origin.z - head.z));
        assert.equal(i.hospitalLayout.benches.length, 2);
        const station = i.stations.find(s => s.id === 'triage').position;
        const atrium = venue.roomLayout.rooms.find(r => r.role === 'atrium');
        const aisleZ = atrium.bounds.z - venue.interior.depth / 2 + 0.75;
        const path = [i.entrance, { x: i.entrance.x, z: aisleZ }, { x: station.x, z: aisleZ }, station];
        let pos = i.entrance;
        for (const end of [...path.slice(1), ...path.slice(0, -1).reverse()]) {
          const dx = end.x - pos.x, dz = end.z - pos.z;
          const steps = Math.ceil(Math.hypot(dx, dz) / 0.1);
          for (let j = 0; j < steps; j++) pos = i.resolveIndoorMove(pos, { x: dx / steps, z: dz / steps });
          assert.ok(Math.hypot(end.x - pos.x, end.z - pos.z) < 0.01);
        }
        for (const [idx, p] of i.hospitalLayout.benches.entries()) {
          const seat = i.root.getObjectByName('hospital-waiting-bench-' + idx + '-seat');
          const size = new THREE.Box3().setFromObject(seat).getSize(new THREE.Vector3());
          assert.ok(Math.abs(size.x - 0.54) < 1e-6 && Math.abs(size.z - 1.16) < 1e-6);
          assert.ok(Math.hypot(p.x - origin.x, p.z - origin.z) >= 1.35);
        }
      } finally { i.dispose(); }
    }
  }
});

test('door threshold is inclusive, counter threshold is exclusive and rotated solids block', () => {
  const p = { x: 0, z: 0 };
  const check = (x, z) => hospitalBenchRejection(p, [{ x, z: 0 }], { x: 0, z }, []);
  assert.equal(check(1.349, 2), 'door');
  assert.equal(check(1.35, 1.55), 'counter');
  assert.equal(check(1.35, 1.551), null);
  assert.equal(hospitalBenchRejection(p, [], { x: 3, z: 0 },
    [{ x: 1, z: 0, halfX: 0.1, halfZ: 1, cos: 0, sin: 1 }]), 'collision');
});

test('narrow rooms stay empty and a fully blocked view retains the caller heading', () => {
  const layout = planHospitalLayout({ entrance: { x: 0, z: 5 }, doors: [], clerkZ: -1, signZ: -2,
    counter: { x: 0, z: 0, width: 2, depth: 1 }, rooms: [{ x: 0, z: 0, width: 1.2, depth: 5 }],
    colliders: [{ id: 'partition-wall-1', x: 0, z: 2, halfX: 4, halfZ: 0.06, cos: 1, sin: 0 }] });
  assert.deepEqual(layout.benches, []);
  assert.equal(layout.rejected.narrow, 1);
  assert.equal(layout.rejected.clerkOccluded, 1);
  assert.equal(resolveHospitalEntryYaw({ hospitalLayout: layout }, 0.42), 0.42);
  assert.equal(resolveHospitalEntryYaw({}, 0.42), 0.42);
});
