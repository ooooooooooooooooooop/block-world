import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createG4CityLifeMicro,
  G4_CITY_LIFE_QUALITY_PRESETS,
} from '../src/g4-city-life-micro.mjs';

function snapshotInstanceMatrices(mesh) {
  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const out = [];
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, mat);
    pos.setFromMatrixPosition(mat);
    out.push({
      elements: Array.from(mat.elements),
      position: [pos.x, pos.y, pos.z],
    });
  }
  return out;
}

function maxPositionDelta(snapA, snapB) {
  assert.equal(snapA.length, snapB.length, 'Instance count must match across loop boundary');
  let maxErr = 0;
  for (let i = 0; i < snapA.length; i++) {
    const a = snapA[i].position;
    const b = snapB[i].position;
    const dist = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    if (dist > maxErr) maxErr = dist;
  }
  return maxErr;
}

function maxMatrixDelta(snapA, snapB) {
  assert.equal(snapA.length, snapB.length);
  let maxErr = 0;
  for (let i = 0; i < snapA.length; i++) {
    for (let j = 0; j < 16; j++) {
      const diff = Math.abs(snapA[i].elements[j] - snapB[i].elements[j]);
      if (diff > maxErr) maxErr = diff;
    }
  }
  return maxErr;
}

test('G4 City Life Micro guarantees exact 5.5s loop continuity (t=0 vs t=5.5 position error < 1e-4) and active motion mid-cycle', (t) => {
  const scene = new THREE.Scene();
  const micro = createG4CityLifeMicro({ quality: 'high', loopDurationSec: 5.5 });
  t.after(() => micro.dispose());
  micro.attach(scene);

  // Sunset activates all 3 groups simultaneously so we verify loop closure on gulls, lanterns, and traffic
  const duskState = { timeOfDay: 'sunset', weather: 'clear' };

  micro.update(0, duskState);
  const gullsT0 = snapshotInstanceMatrices(micro.meshes.gulls);
  const lanternsT0 = snapshotInstanceMatrices(micro.meshes.lanterns);
  const trafficT0 = snapshotInstanceMatrices(micro.meshes.traffic);

  assert.ok(gullsT0.length > 0, 'Gulls should be active at sunset');
  assert.ok(lanternsT0.length > 0, 'Lanterns should be active at sunset');
  assert.ok(trafficT0.length > 0, 'Traffic streaks should be active at sunset');

  // Verify motion actually occurs mid-cycle (t = 1.375s = 1/4 of 5.5s)
  micro.update(1.375, duskState);
  const gullsMid = snapshotInstanceMatrices(micro.meshes.gulls);
  const lanternsMid = snapshotInstanceMatrices(micro.meshes.lanterns);
  const trafficMid = snapshotInstanceMatrices(micro.meshes.traffic);

  assert.ok(maxPositionDelta(gullsT0, gullsMid) > 1.0, 'Gulls must actively circle during the loop');
  assert.ok(maxMatrixDelta(lanternsT0, lanternsMid) > 0.01, 'Lanterns must actively sway during the loop');
  assert.ok(maxPositionDelta(trafficT0, trafficMid) > 10.0, 'Traffic light ribbons must actively cruise along corridors');

  // Verify exact loop closure at t = 5.5s (and t = 11.0s)
  for (const periodTime of [5.5, 11.0]) {
    micro.update(periodTime, duskState);
    const gullsEnd = snapshotInstanceMatrices(micro.meshes.gulls);
    const lanternsEnd = snapshotInstanceMatrices(micro.meshes.lanterns);
    const trafficEnd = snapshotInstanceMatrices(micro.meshes.traffic);

    assert.ok(maxPositionDelta(gullsT0, gullsEnd) < 1e-4, `Gulls loop error at t=${periodTime} must be < 1e-4`);
    assert.ok(maxMatrixDelta(gullsT0, gullsEnd) < 1e-4, `Gulls full matrix error at t=${periodTime} must be < 1e-4`);
    assert.ok(maxPositionDelta(lanternsT0, lanternsEnd) < 1e-4, `Lanterns loop error at t=${periodTime} must be < 1e-4`);
    assert.ok(maxMatrixDelta(lanternsT0, lanternsEnd) < 1e-4, `Lanterns full matrix error at t=${periodTime} must be < 1e-4`);
    assert.ok(maxPositionDelta(trafficT0, trafficEnd) < 1e-4, `Traffic loop error at t=${periodTime} must be < 1e-4`);
    assert.ok(maxMatrixDelta(trafficT0, trafficEnd) < 1e-4, `Traffic full matrix error at t=${periodTime} must be < 1e-4`);
  }

  // Deterministic timeSec replay: jumping back to t=1.375 reproduces identical matrices
  micro.update(1.375, duskState);
  assert.equal(maxMatrixDelta(gullsMid, snapshotInstanceMatrices(micro.meshes.gulls)), 0);
  assert.equal(maxMatrixDelta(lanternsMid, snapshotInstanceMatrices(micro.meshes.lanterns)), 0);
  assert.equal(maxMatrixDelta(trafficMid, snapshotInstanceMatrices(micro.meshes.traffic)), 0);
});

test('G4 City Life Micro switches visibility across day, dusk, and rainy night within <= 3 draw calls', (t) => {
  const scene = new THREE.Scene();
  const micro = createG4CityLifeMicro({ quality: 'high' });
  t.after(() => micro.dispose());
  micro.attach(scene);

  // Day / Morning: gulls active, lanterns converged, traffic streaks hidden
  micro.update(0.8, { timeOfDay: 'day', weather: 'clear' });
  let ev = micro.evidence();
  assert.equal(ev.groups.gulls.visible, true);
  assert.ok(ev.groups.gulls.count > 0);
  assert.equal(ev.groups.lanterns.visible, false);
  assert.equal(ev.groups.lanterns.emissiveIntensity, 0);
  assert.equal(ev.groups.traffic.visible, false);
  assert.equal(ev.drawCalls, 1);
  assert.ok(ev.drawCalls <= 3);

  micro.update(1.2, { timeOfDay: 'morning', weather: 'clear' });
  ev = micro.evidence();
  assert.equal(ev.groups.gulls.visible, true);
  assert.equal(ev.groups.lanterns.visible, false);
  assert.equal(ev.groups.traffic.visible, false);

  // Sunset / Dusk: all 3 groups active, total drawCalls <= 3
  micro.update(2.0, { timeOfDay: 'sunset', weather: 'clear' });
  ev = micro.evidence();
  assert.equal(ev.groups.gulls.visible, true);
  assert.equal(ev.groups.lanterns.visible, true);
  assert.ok(ev.groups.lanterns.emissiveIntensity > 1.0);
  assert.equal(ev.groups.traffic.visible, true);
  assert.equal(ev.drawCalls, 3);

  // Rainy Night (C2 miniature city): gulls hidden, lanterns brightly emissive, traffic ribbons active
  micro.update(2.75, { timeOfDay: 'night', weather: 'rain' });
  ev = micro.evidence();
  assert.equal(ev.groups.gulls.visible, false);
  assert.equal(ev.groups.gulls.count, 0);
  assert.equal(ev.groups.lanterns.visible, true);
  assert.ok(ev.groups.lanterns.emissiveIntensity > 2.0, 'Rainy night lanterns must have strong emissive glow');
  assert.equal(ev.groups.traffic.visible, true);
  assert.equal(ev.groups.traffic.count, G4_CITY_LIFE_QUALITY_PRESETS.high.trafficStreaks);
  assert.equal(ev.drawCalls, 2);
  assert.ok(ev.drawCalls <= 3);
});

test('G4 City Life Micro enforces low-tier 0 draw calls, 0 PointLight, InstancedMesh-only graph, and dispose() zeroing', () => {
  const scene = new THREE.Scene();
  const micro = createG4CityLifeMicro({ quality: 'ultra', loopDurationSec: 5.5 });
  micro.attach(scene);
  micro.update(1.0, { timeOfDay: 'sunset', weather: 'clear' });

  // Verify scene graph has strictly 0 lights (0 PointLight) and only InstancedMesh renderables
  let lightCount = 0;
  let instancedMeshCount = 0;
  scene.traverse((obj) => {
    if (obj.isLight || obj.isPointLight) lightCount++;
    if (obj.isInstancedMesh) instancedMeshCount++;
  });
  assert.equal(lightCount, 0, 'Must introduce 0 lights / 0 PointLight');
  assert.equal(instancedMeshCount, 3, 'Must consist of exactly 3 InstancedMesh groups');

  let ev = micro.evidence();
  assert.equal(ev.pointLights, 0);
  assert.equal(ev.loopPeriodSec, 5.5);
  assert.equal(ev.drawCalls, 3);
  assert.ok(ev.instanceCount > 0);
  assert.ok(ev.allocatedBytes > 0);

  // Low tier: 0 draw calls, 0 active instances
  micro.setQuality('low');
  micro.update(2.2, { timeOfDay: 'night', weather: 'rain' });
  ev = micro.evidence();
  assert.equal(ev.quality, 'low');
  assert.equal(ev.drawCalls, 0);
  assert.equal(ev.instanceCount, 0);
  assert.equal(micro.meshes.gulls.visible, false);
  assert.equal(micro.meshes.lanterns.visible, false);
  assert.equal(micro.meshes.traffic.visible, false);

  // Recovering from low back to medium works cleanly
  micro.setQuality('medium');
  ev = micro.evidence();
  assert.equal(ev.quality, 'medium');
  assert.equal(ev.drawCalls, 2);
  assert.ok(ev.instanceCount > 0);

  // dispose() detaches from scene, disposes all 3/3 InstancedMesh instances, and zeroes all accounting
  const disposedMeshNames = new Set();
  for (const [name, mesh] of Object.entries(micro.meshes)) {
    mesh.addEventListener('dispose', () => {
      disposedMeshNames.add(name);
    });
  }
  micro.dispose();
  assert.equal(disposedMeshNames.size, 3, 'dispose() must trigger dispose event on all 3/3 InstancedMesh instances');
  assert.deepEqual([...disposedMeshNames].sort(), ['gulls', 'lanterns', 'traffic']);
  assert.equal(scene.children.includes(micro.root), false);
  ev = micro.evidence();
  assert.equal(ev.disposed, true);
  assert.equal(ev.attached, false);
  assert.equal(ev.drawCalls, 0);
  assert.equal(ev.instanceCount, 0);
  assert.equal(ev.pointLights, 0);
  assert.equal(ev.allocatedBytes, 0);

  // Post-dispose update is a safe no-op
  micro.update(3.3, { timeOfDay: 'sunset', weather: 'clear' });
  assert.equal(micro.evidence().drawCalls, 0);
  assert.equal(micro.evidence().allocatedBytes, 0);
});
