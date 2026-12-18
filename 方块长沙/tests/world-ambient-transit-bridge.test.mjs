import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createWorldAmbientTransitBridge } from '../src/world-ambient-transit-bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const AIR_MAGLEV_JSON = path.join(ROOT, 'data', 'transit', 'air-maglev-changsha.json');
const RAIL_JSON = path.join(ROOT, 'data', 'transit', 'rail-changsha.json');
const BRIDGE_SRC_PATH = path.join(ROOT, 'src', 'world-ambient-transit-bridge.mjs');

function collectNamedPositions(group) {
  const map = new Map();
  for (const child of group.children) {
    map.set(child.name, {
      visible: child.visible,
      x: child.position.x,
      y: child.position.y,
      z: child.position.z,
    });
  }
  return map;
}

function collectResources(group) {
  const geometries = new Set();
  const materials = new Set();
  let pointLights = 0;
  group.traverse((obj) => {
    if (obj.isPointLight || obj.type === 'PointLight') pointLights += 1;
    if (obj.geometry) geometries.add(obj.geometry);
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) materials.add(m);
      } else {
        materials.add(obj.material);
      }
    }
  });
  return { geometries, materials, pointLights };
}

test('low quality tier and enabled=false hide group with zero update overhead', () => {
  const parent = new THREE.Group();
  const bridge = createWorldAmbientTransitBridge({ parent, maxAircraft: 3, maxTrains: 2, enableMaglev: true });

  bridge.setQuality('low');
  assert.equal(bridge.group.visible, false);

  const before = collectNamedPositions(bridge.group);
  bridge.update(5.0, { hour: 12, weather: 'clear', renderOriginX: 100, renderOriginZ: -200, enabled: true });
  const evLow = bridge.evidence();
  assert.equal(evLow.quality, 'low');
  assert.equal(evLow.visible, false);
  assert.equal(evLow.elapsedSec, 0, 'low tier must short-circuit without stepping simulation');
  assert.equal(evLow.active.aircraft, 0);
  assert.equal(evLow.active.trains, 0);
  assert.equal(evLow.active.maglev, 0);
  assert.deepEqual(collectNamedPositions(bridge.group), before);

  // Switch to high, then disable via enabled: false
  bridge.setQuality('high');
  bridge.update(1.0, { hour: 12, weather: 'clear', enabled: true });
  const elapsedAfterHigh = bridge.evidence().elapsedSec;
  assert.ok(elapsedAfterHigh > 0);
  assert.equal(bridge.group.visible, true);

  bridge.update(4.0, { hour: 12, weather: 'clear', enabled: false });
  const evDisabled = bridge.evidence();
  assert.equal(evDisabled.enabled, false);
  assert.equal(evDisabled.visible, false);
  assert.equal(evDisabled.elapsedSec, elapsedAfterHigh, 'enabled=false must short-circuit without advancing elapsedSec');

  bridge.dispose();
});

test('high tier advances aircraft, rail trains, and maglev positions without allocating new geometry/material', () => {
  const parent = new THREE.Group();
  const bridge = createWorldAmbientTransitBridge({
    parent,
    maxAircraft: 3,
    maxTrains: 2,
    enableMaglev: true,
  });

  bridge.setQuality('high');
  const initialRes = collectResources(bridge.group);
  assert.ok(initialRes.geometries.size > 0);
  assert.ok(initialRes.materials.size > 0);
  assert.equal(initialRes.pointLights, 0);

  bridge.update(0.5, { hour: 12, weather: 'clear', renderOriginX: 0, renderOriginZ: 0 });
  const ev1 = bridge.evidence();
  assert.equal(ev1.visible, true);
  assert.equal(ev1.active.aircraft, 3);
  assert.equal(ev1.active.trains, 2);
  assert.equal(ev1.active.maglev, 1);

  const pos1 = collectNamedPositions(bridge.group);

  // Advance simulation time and verify positions move
  bridge.update(3.0, { hour: 12, weather: 'clear', renderOriginX: 0, renderOriginZ: 0 });
  const pos2 = collectNamedPositions(bridge.group);

  let aircraftMoved = 0;
  let trainsMoved = 0;
  let maglevMoved = 0;

  for (const [name, p2] of pos2.entries()) {
    const p1 = pos1.get(name);
    assert.ok(p1, `Child ${name} should stay pooled`);
    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y, p2.z - p1.z);
    if (name.startsWith('ambient-aircraft-') && p2.visible && dist > 1) aircraftMoved += 1;
    if (name.startsWith('rail-train-') && p2.visible && dist > 1) trainsMoved += 1;
    if (name === 'ambient-maglev-express' && p2.visible && dist > 1) maglevMoved += 1;
  }

  assert.equal(aircraftMoved, 3, 'All 3 pooled aircraft should advance on high tier');
  assert.ok(trainsMoved >= 1, 'Pooled rail trains should advance on high tier');
  assert.equal(maglevMoved, 1, 'Pooled maglev should advance on high tier');

  // Verify zero geometry/material allocations occurred during update()
  const afterRes = collectResources(bridge.group);
  assert.equal(afterRes.geometries.size, initialRes.geometries.size);
  assert.equal(afterRes.materials.size, initialRes.materials.size);
  for (const g of afterRes.geometries) assert.ok(initialRes.geometries.has(g));
  for (const m of afterRes.materials) assert.ok(initialRes.materials.has(m));

  // Verify medium tier scales active caps down without creating/destroying pool objects
  bridge.setQuality('medium');
  bridge.update(0.5, { hour: 18.2, weather: 'rain' });
  const evMed = bridge.evidence();
  assert.equal(evMed.quality, 'medium');
  assert.equal(evMed.active.aircraft, 2);
  assert.equal(evMed.active.trains, 1);
  assert.equal(evMed.active.maglev, 1);

  bridge.dispose();
});

test('floating renderOriginX and renderOriginZ shift all pooled transit entities consistently', () => {
  const airMaglevData = JSON.parse(fs.readFileSync(AIR_MAGLEV_JSON, 'utf8'));
  const railData = JSON.parse(fs.readFileSync(RAIL_JSON, 'utf8'));

  const bridge = createWorldAmbientTransitBridge({
    maxAircraft: 3,
    maxTrains: 2,
    enableMaglev: true,
    airMaglevData,
    railData,
  });

  bridge.setQuality('ultra');
  bridge.update(1.0, {
    hour: 10.5,
    weather: 'clear',
    cameraPos: { x: 5868, y: 40, z: 5551 },
    renderOriginX: 0,
    renderOriginZ: 0,
  });
  const basePos = collectNamedPositions(bridge.group);

  const ox = 5868.5;
  const oz = 5551.25;
  // Zero dtSec so world positions stay frozen while floating origin shifts
  bridge.update(0, {
    hour: 10.5,
    weather: 'clear',
    cameraPos: { x: 5868, y: 40, z: 5551 },
    renderOriginX: ox,
    renderOriginZ: oz,
  });
  const shiftedPos = collectNamedPositions(bridge.group);

  let checkedVisible = 0;
  for (const [name, p0] of basePos.entries()) {
    const p1 = shiftedPos.get(name);
    assert.ok(p1);
    assert.equal(p1.visible, p0.visible);
    if (!p0.visible) continue;
    checkedVisible += 1;
    assert.ok(Math.abs((p1.x - p0.x) - (-ox)) < 1e-4, `${name} X floating origin mismatch`);
    assert.ok(Math.abs(p1.y - p0.y) < 1e-6, `${name} Y should not change with XZ floating origin`);
    assert.ok(Math.abs((p1.z - p0.z) - (-oz)) < 1e-4, `${name} Z floating origin mismatch`);
  }
  assert.ok(checkedVisible >= 6, 'Expected aircraft + trains + maglev + viaduct to all be shifted');

  const ev = bridge.evidence();
  assert.deepEqual(ev.renderOrigin, { x: ox, z: oz });
  assert.equal(ev.sources.runwayCount, 2);
  assert.equal(ev.sources.railNetworkValid, true);
  assert.ok(ev.sources.viaductCounts.piers > 0);

  bridge.dispose();
});

test('enforces zero PointLight, zero requestAnimationFrame, and idempotent dispose', () => {
  const src = fs.readFileSync(BRIDGE_SRC_PATH, 'utf8');
  assert.equal(/\bPointLight\b/.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), false, 'Bridge must not reference PointLight in code');
  assert.equal(/\brequestAnimationFrame\b/.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), false, 'Bridge must not use requestAnimationFrame');

  const parent = new THREE.Group();
  const bridge = createWorldAmbientTransitBridge({ parent, maxAircraft: 3, maxTrains: 2, enableMaglev: true });
  bridge.update(1.0, { hour: 20, weather: 'clear' });

  const res = collectResources(bridge.group);
  assert.equal(res.pointLights, 0);
  assert.equal(parent.children.includes(bridge.group), true);

  const first = bridge.dispose();
  assert.deepEqual(first, { ok: true, alreadyDisposed: false });
  assert.equal(parent.children.includes(bridge.group), false);
  assert.equal(bridge.group.children.length, 0);
  assert.equal(bridge.group.visible, false);
  assert.equal(bridge.evidence().disposed, true);

  // Second dispose is idempotent, and post-dispose calls are safe no-ops
  const second = bridge.dispose();
  assert.deepEqual(second, { ok: true, alreadyDisposed: true });
  assert.doesNotThrow(() => {
    bridge.setQuality('ultra');
    bridge.update(2.0, { hour: 12, weather: 'clear' });
  });
  assert.equal(bridge.group.visible, false);
});
