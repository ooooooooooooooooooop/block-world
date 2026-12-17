import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { loadRailNetwork } from '../src/rail-network.mjs';
import { createVoxelRailTrain } from '../src/rail-train-voxel.mjs';
import { createRailViaductKit, RAIL_VIADUCT_SPECS } from '../src/rail-viaduct-kit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_PATH = path.resolve(ROOT, 'data/transit/rail-changsha.json');

function countPointLights(root) {
  let count = 0;
  root.traverse(obj => {
    if (obj.isPointLight || obj.isLight) count += 1;
  });
  return count;
}

test('rail-viaduct-kit uses InstancedMesh for piers and catenary masts, labels estimated specs, 0 PointLight, idempotent dispose', () => {
  const network = loadRailNetwork(JSON.parse(fs.readFileSync(DATA_PATH, 'utf8')));
  const sampleSegments = network.viaductSegments.slice(0, 6);
  assert.ok(sampleSegments.length > 0, 'Expected real OSM viaduct segments');

  const kit = createRailViaductKit({
    segments: sampleSegments,
    sampleGroundY: () => 45,
  });

  assert.equal(kit.specs.estimated, true);
  assert.ok(typeof kit.specs.basis === 'string' && kit.specs.basis.length > 20);
  assert.equal(RAIL_VIADUCT_SPECS.estimated, true);

  assert.ok(kit.instancedMeshes.piers instanceof THREE.InstancedMesh);
  assert.ok(kit.instancedMeshes.catenaryMasts instanceof THREE.InstancedMesh);
  assert.ok(kit.instancedMeshes.girders instanceof THREE.InstancedMesh);
  assert.ok(kit.counts.piers > 0);
  assert.ok(kit.counts.catenaryMasts > 0);
  assert.ok(kit.counts.girders > 0);
  assert.equal(kit.counts.pointLights, 0);
  assert.equal(countPointLights(kit.root), 0);

  const d1 = kit.dispose();
  const d2 = kit.dispose();
  assert.equal(d1.ok, true);
  assert.equal(d1.alreadyDisposed, false);
  assert.equal(d2.ok, true);
  assert.equal(d2.alreadyDisposed, true);
  assert.equal(kit.isDisposed(), true);
});

test('createVoxelRailTrain builds stepped-nose EMU with emissive windows, 0 PointLight, and idempotent dispose', () => {
  for (const service of ['high-speed', 'intercity', 'conventional']) {
    const train = createVoxelRailTrain({ service, carCount: 4 });
    assert.equal(train.service, service);
    assert.equal(train.carCount, 4);
    assert.ok(train.noseSteps >= 4);
    assert.ok(train.metrics.voxelInstances > 50);
    assert.equal(train.metrics.pointLights, 0);
    assert.equal(countPointLights(train.root), 0);

    // Emissive cabin window material exists and updates
    const winMesh = train.root.getObjectByName('rail-train-part-windowGlow');
    assert.ok(winMesh instanceof THREE.InstancedMesh);
    assert.ok(winMesh.material.emissiveIntensity > 0);
    assert.equal(train.setCabinLights(1.5), true);
    assert.equal(winMesh.material.emissiveIntensity, 1.5);
    assert.equal(train.setCabinLights(NaN), false);

    // Pose updates cleanly & rejects NaN
    assert.equal(train.setPose({ x: 100, y: 12, z: -200, yaw: 0.5 }), true);
    assert.equal(train.setPose({ x: NaN, y: 0, z: 0 }), false);
    assert.equal(train.setPose(null), false);

    // Idempotent dispose
    assert.equal(train.dispose().alreadyDisposed, false);
    assert.equal(train.dispose().alreadyDisposed, true);
    assert.equal(train.isDisposed(), true);
  }
});

test('viaduct kit and voxel train strictly defend against null/NaN inputs and contain 0 rAF / 0 PointLight', () => {
  const emptyKit = createRailViaductKit(null);
  assert.equal(emptyKit.counts.piers, 0);
  assert.equal(emptyKit.counts.catenaryMasts, 0);
  emptyKit.dispose();

  const nanKit = createRailViaductKit({
    segments: [null, { points: [[NaN, 0], [10, NaN]] }, { points: [[0, 0], [100, 0]] }],
    pierSpanMeters: NaN,
    beamDepthMeters: -5,
    clearanceMeters: NaN,
  });
  assert.ok(nanKit.counts.piers > 0);
  assert.equal(nanKit.specs.pierSpanMeters, RAIL_VIADUCT_SPECS.pierSpanMeters);
  nanKit.dispose();

  const badTrain = createVoxelRailTrain(null);
  assert.equal(badTrain.service, 'high-speed');
  badTrain.dispose();

  // Static guard: 0 requestAnimationFrame and 0 PointLight across all 4 WP-19 src modules
  for (const rel of [
    'src/rail-network.mjs',
    'src/rail-ride-session.mjs',
    'src/rail-train-voxel.mjs',
    'src/rail-viaduct-kit.mjs',
  ]) {
    const src = fs.readFileSync(path.resolve(ROOT, rel), 'utf8');
    assert.equal(/\brequestAnimationFrame\b/.test(src), false, `${rel} must not use requestAnimationFrame`);
    assert.equal(/\bnew\s+THREE\.PointLight\b|\bPointLight\s*\(/.test(src), false, `${rel} must not construct PointLight`);
  }
});
