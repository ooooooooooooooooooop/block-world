import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GATE_KIT_SPECS, gateDetailItems, gateEaveGeometry } from '../src/historic-gate-kit.mjs';
import { createStreetscapeKit } from '../src/streetscape-details.mjs';

const sampleFrame = {
  x: 100,
  z: 200,
  ux: 1,
  uz: 0,
  half: 4,
  feet: [
    { x: 96, z: 200, y: 50, radius: 0.4 },
    { x: 104, z: 200, y: 50, radius: 0.4 },
  ],
};

test('GATE_KIT_SPECS marks all dimensions and palettes as estimated', () => {
  assert.equal(GATE_KIT_SPECS.estimated, true);
  assert.equal(GATE_KIT_SPECS.provenance, 'authored-estimate');
  for (const key of ['columnBase', 'columnShaft', 'columnBand', 'drumStone', 'beam', 'queTi', 'douGong', 'plaque', 'dripTile', 'lantern', 'eave']) {
    assert.equal(GATE_KIT_SPECS[key].estimated, true, `${key} should be marked estimated`);
  }
});

test('gateDetailItems generates >= 40 deterministic, NaN-free items without lowering clearance', () => {
  const opts = { floor: 50, beamBottom: 54.08, lanternBottom: 53.48, yaw: 0, shade: 0, reused: false, labelIndex: 3 };
  const first = gateDetailItems(sampleFrame, opts);
  const second = gateDetailItems(sampleFrame, opts);

  assert.deepEqual(first, second);
  assert.ok(first.length >= 40, `expected >= 40 items, got ${first.length}`);

  for (const item of first) {
    for (const field of ['x', 'y', 'z', 'ry', 'sx', 'sy', 'sz', 'color', 'glow', 'label', 'shade']) {
      assert.ok(Number.isFinite(item[field]), `non-finite ${field}`);
    }
  }

  const labelItems = first.filter(item => item.label > 0);
  assert.equal(labelItems.length, 1);
  assert.equal(labelItems[0].label, 3);

  const glowItems = first.filter(item => item.glow > 0);
  assert.equal(glowItems.length, 10);
  for (const item of glowItems) {
    assert.ok(item.y - item.sy / 2 >= opts.lanternBottom, 'glow lantern body must stay above lanternBottom');
  }

  const nonColumnItems = first.filter(item => Math.abs(Math.abs(item.x - sampleFrame.x) - sampleFrame.half) > 0.6);
  for (const item of nonColumnItems) {
    assert.ok(item.y - item.sy / 2 >= opts.lanternBottom - 1e-6, 'span items must not drop below lanternBottom');
  }
});

test('gateDetailItems default labelIndex is neutral 0 and reused gate upgrades lanterns only', () => {
  const neutral = gateDetailItems(sampleFrame, { floor: 50, beamBottom: 54.08, lanternBottom: 53.48, yaw: 0, shade: 0, reused: false });
  assert.ok(neutral.every(item => item.label === 0));

  const reusedItems = gateDetailItems(
    { x: 10, z: 20, ux: 0, uz: 1, half: 3.5 },
    { floor: 48, beamBottom: 52.08, lanternBottom: 51.48, yaw: -Math.PI / 2, shade: 1, reused: true },
  );
  assert.equal(reusedItems.length, 62);
  assert.equal(reusedItems.filter(item => item.glow > 0).length, 20);
  assert.ok(reusedItems.every(item => item.y - item.sy / 2 >= 51.48 - 1e-6));
  assert.ok(reusedItems.every(item => item.label === 0));
});

test('gateEaveGeometry merges curved eaves into 1 draw call, has no NaN/Light, and disposes idempotently', () => {
  assert.equal(gateEaveGeometry([], { x: 0, z: 0 }), null);
  assert.deepEqual(gateDetailItems(null, { floor: 50, beamBottom: 54.08, lanternBottom: 53.48 }), []);

  const frames = [
    { x: 100, z: 200, ux: 1, uz: 0, half: 4, floor: 50, beamBottom: 54.08 },
    { x: 140, z: 220, ux: 0, uz: 1, half: 3.6, floor: 50, beamBottom: 54.08 },
  ];
  const geoA = gateEaveGeometry(frames, { x: 0, z: 0 });
  const geoB = gateEaveGeometry(frames, { x: 0, z: 0 });
  assert.ok(geoA instanceof THREE.BufferGeometry);

  const posA = geoA.getAttribute('position').array;
  const posB = geoB.getAttribute('position').array;
  assert.ok(posA.length > 0);
  assert.deepEqual(Array.from(posA), Array.from(posB));
  for (let i = 0; i < posA.length; i++) {
    assert.ok(Number.isFinite(posA[i]), 'eave vertex must be finite');
  }

  geoA.dispose();
  geoA.dispose();
  geoB.dispose();
});

test('non-gate chunk baseline remains unchanged with 0 historic-gate-eave draw calls and 0 Lights', () => {
  const kit = createStreetscapeKit({ surfaces: { texture: () => null }, createMaterial: color => new THREE.MeshLambertMaterial({ color }) });
  const entry = {
    key: '0_0',
    originX: 0,
    originZ: 0,
    terrain: { size: 1024 },
    group: new THREE.Group(),
    roads: [],
  };
  const details = kit.buildChunkDetails(entry, { heightAt: () => 50 });
  assert.equal(details.historic.eaveMesh, null);
  assert.equal(details.historic.drawCalls, 0);
  let lightCount = 0;
  entry.group.traverse(child => {
    if (child.isLight) lightCount++;
  });
  assert.equal(lightCount, 0);
  kit.dispose();
  kit.dispose();
});
