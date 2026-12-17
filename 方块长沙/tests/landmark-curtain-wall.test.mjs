import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createMuseumExterior, setLandmarkTime} from '../src/landmarks.mjs';
import {disposeTree, mergeStaticMeshes} from '../src/world.mjs';

const chunkData = JSON.parse(readFileSync('data/chunks/-6_8.json', 'utf8'));
const MUSEUM_CASES = [
  {id: '1272447370', name: 'Xie Zilong', expectedColliders: 3},
  {id: '1272447369', name: 'Li Zijian', expectedColliders: 7},
];

test('modern museum exteriors add mullions, transoms, stone joints, entrance canopy and steps with 0 extra DrawCalls and 0 Lights', () => {
  for (const {id, name, expectedColliders} of MUSEUM_CASES) {
    const entry = {
      key: chunkData.key,
      originX: chunkData.ix * 1024,
      originZ: chunkData.iz * 1024,
      buildings: [],
      surfaceEvidence: [],
    };
    const building = chunkData.buildings.find(b => b.id === id);
    assert.ok(building, `missing museum building ${id}`);

    const {root, spot, evidence} = createMuseumExterior(building, entry, () => 36);
    assert.ok(spot && Number.isFinite(spot.x) && Number.isFinite(spot.z));
    assert.equal(evidence.estimated, true);

    // Colliders remain strictly identical to baseline prisms (no collision added for canopy/steps/mullions)
    assert.equal(entry.buildings.length, expectedColliders, `${name} collider count changed`);

    // Curtain wall & stone detail metadata
    const cw = root.userData.curtainWall;
    assert.ok(cw, `${name} missing curtainWall metadata`);
    assert.equal(cw.estimated, true);
    assert.equal(cw.provenance, 'authored-estimate');
    assert.ok(cw.mullionCount > 0, `${name} mullionCount must be > 0`);
    assert.ok(cw.transomCount > 0, `${name} transomCount must be > 0`);
    assert.ok(cw.stoneJointCount > 0, `${name} stoneJointCount must be > 0`);
    assert.equal(cw.canopyParts, 3, `${name} should have canopy + 2 columns`);
    assert.equal(cw.stepCount, 3, `${name} should have 3 entrance steps`);

    // Decorative detail mesh has raycast disabled
    const detailMesh = root.children.find(c => c.name === 'museum-curtain-wall-details');
    assert.ok(detailMesh && detailMesh.isMesh, `${name} missing detail mesh`);
    assert.notEqual(detailMesh.raycast, THREE.Mesh.prototype.raycast);

    // No Light anywhere in subtree, all vertex attributes finite (no NaN)
    let lights = 0;
    root.traverse(obj => {
      if (obj.isLight) lights++;
      if (obj.isMesh) {
        for (const [attrName, attr] of Object.entries(obj.geometry.attributes)) {
          for (let i = 0; i < attr.array.length; i++) {
            assert.ok(Number.isFinite(attr.array[i]), `${name} non-finite ${attrName}[${i}]`);
          }
        }
      }
    });
    assert.equal(lights, 0, `${name} added Light`);

    // Merge by material: DrawCall count must stay strictly at 2 (1 stone + 1 glass)
    for (const material of new Set(root.children.map(o => o.material))) {
      mergeStaticMeshes(root, material);
    }
    assert.equal(root.children.length, 2, `${name} DrawCall count changed after batching`);

    // Lighting transitions remain intact
    const finish = root.userData.museumFinish;
    for (const [mode, expected] of [['day', 0], ['sunset', 0.16], ['night', 0.32], ['day', 0]]) {
      setLandmarkTime(root, mode);
      assert.equal(finish.emissiveIntensity, expected);
    }

    // Determinism check against a fresh build
    const entry2 = {
      key: chunkData.key,
      originX: chunkData.ix * 1024,
      originZ: chunkData.iz * 1024,
      buildings: [],
      surfaceEvidence: [],
    };
    const {root: root2} = createMuseumExterior(building, entry2, () => 36);
    assert.deepEqual(root2.userData.curtainWall, cw);

    // Idempotent dispose
    disposeTree(root);
    disposeTree(root);
    disposeTree(root2);
    disposeTree(root2);
  }
});
