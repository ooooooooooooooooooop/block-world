import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { entranceLocal, entranceTreads } from '../src/metro-entrance-profile.mjs';
import { decorateSurfaceMetroExits } from '../src/wuyi-metro-render.mjs';
import { SURFACE_METRO_EXITS } from '../src/wuyi-metro-exits.mjs';

const terrainY = 50;
const baseY = terrainY + 0.1;
const entry = { originX: -3072, originZ: 0, terrain: { size: 1024 } };
const group = new THREE.Group();
decorateSurfaceMetroExits(group, entry, () => terrainY, {});
assert.deepEqual(SURFACE_METRO_EXITS.map(exit => exit.id).sort(), ['1', '2', '4', '5', '7', '8']);

for (const exit of SURFACE_METRO_EXITS) {
  test(`exit ${exit.id} has continuous grounded sides and preserves the descent`, () => {
    const meshes = group.children.filter(mesh => mesh.userData.entranceTread?.id === exit.id);
    const profile = exit.profile;
    const treads = entranceTreads(profile);
    const skirts = group.children.filter(mesh => mesh.userData.entranceSkirt === exit.id);
    assert.equal(skirts.length, 1);
    const [skirt] = skirts;
    const { width, height, depth } = skirt.geometry.parameters;
    const center = entranceLocal(exit, entry.originX + skirt.position.x, entry.originZ + skirt.position.z);
    assert.ok(Math.abs(center.lateral) < 1e-6 && width === profile.width);
    assert.ok(Math.abs(center.along - depth / 2 + profile.approach) < 1e-6);
    assert.ok(Math.abs(center.along + depth / 2 - profile.landingLength) < 1e-6);
    assert.ok(Math.abs(skirt.position.y + height / 2 - baseY) < 1e-6);
    assert.ok(skirt.position.y - height / 2 < terrainY);
    assert.equal(meshes.length, treads.length);
    for (const [i, mesh] of meshes.entries()) {
      const tread = treads[i];
      const near = (value, expected, label) =>
        assert.ok(Math.abs(value - expected) <= 1e-6, `${tread.kind} ${i} ${label}: ${value} vs ${expected}`);
      mesh.geometry.computeBoundingBox();
      const { min, max } = mesh.geometry.boundingBox;
      near(mesh.position.y + max.y, baseY + tread.top, 'walking surface');
      if (tread.kind === 'descent') continue;
      near(mesh.position.y + min.y - baseY, 0, 'bottomGap');
      // Each full-height box closes both edges up to the next riser.
      for (const x of [min.x, max.x]) {
        for (const z of [min.z, max.z]) {
          const corner = mesh.localToWorld(new THREE.Vector3(x, min.y, z));
          const q = entranceLocal(exit, entry.originX + corner.x, entry.originZ + corner.z);
          near(q.lateral, -Math.sign(x) * profile.width / 2, 'side');
          near(q.along, z < 0 ? tread.start : tread.end, 'seam');
        }
      }
    }
  });
}
