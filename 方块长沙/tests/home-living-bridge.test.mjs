import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as THREE from 'three';
import { FURNITURE_CATALOG } from '../src/home-furniture.mjs';
import { SNACK_WHEEL_SLICES, createHomeLivingBridge } from '../src/home-living-bridge.mjs';
import { CHIME_NOTES } from '../src/home-toys.mjs';

function createInstrumentedThree() {
  const live = new Set();
  const calls = { geometries: 0, materials: 0 };
  const track = resource => {
    live.add(resource);
    resource.addEventListener('dispose', () => {
      assert.equal(live.delete(resource), true, 'resource disposed twice');
    });
  };
  const trackedGeometry = Base => class extends Base {
    constructor(...args) {
      super(...args);
      calls.geometries += 1;
      track(this);
    }
  };
  class MeshStandardMaterial extends THREE.MeshStandardMaterial {
    constructor(...args) {
      super(...args);
      calls.materials += 1;
      track(this);
    }
  }
  class ForbiddenPointLight extends THREE.PointLight {
    constructor(...args) {
      super(...args);
      assert.fail('home-living-bridge must not allocate a PointLight');
    }
  }
  const api = {
    ...THREE,
    BoxGeometry: trackedGeometry(THREE.BoxGeometry),
    CylinderGeometry: trackedGeometry(THREE.CylinderGeometry),
    ConeGeometry: trackedGeometry(THREE.ConeGeometry),
    SphereGeometry: trackedGeometry(THREE.SphereGeometry),
    MeshStandardMaterial,
    PointLight: ForbiddenPointLight,
  };
  return { api, live, calls };
}

test('lazy mount, anchor positioning, home switching and zero-leak GPU disposal', () => {
  const { api, live } = createInstrumentedThree();
  const parent = new THREE.Group();

  const bridge = createHomeLivingBridge({ THREE: api, parent });
  assert.equal(parent.children.length, 0);
  assert.equal(live.size, 0);

  const initialStats = bridge.getFurnitureStats();
  assert.equal(initialStats.mounted, false);
  assert.equal(initialStats.disposed, false);
  assert.equal(initialStats.instances, 0);
  assert.equal(initialStats.geometries, 0);
  assert.equal(initialStats.materials, 0);

  const mountA = bridge.setHome({
    homeId: 'taiping-loft',
    anchor: { x: 12, y: 3, z: -8 },
    placements: [
      { instanceId: 'lamp-1', furnitureId: 'floor-lamp', slotId: '1', x: -0.5, z: 0, yaw: 0 },
      { instanceId: 'fan-1', furnitureId: 'oscillating-fan', slotId: '1', x: 0.5, z: 0, yaw: 0 },
    ],
  });
  assert.equal(mountA.mounted, true);
  assert.equal(mountA.homeId, 'taiping-loft');
  assert.equal(parent.children.length, 1);
  assert.deepEqual(parent.children[0].position.toArray(), [12, 3, -8]);
  assert.ok(live.size > 0);
  assert.equal(bridge.getFurnitureStats().instances, 2);

  const liveAfterA = live.size;
  const mountB = bridge.setHome({
    homeId: 'wuyi-studio',
    anchor: { x: -4, y: 1.5, z: 20 },
    placements: [
      { instanceId: 'sofa-1', furnitureId: 'fabric-sofa', slotId: '1', x: 0, z: 0, yaw: 0 },
    ],
  });
  assert.equal(mountB.mounted, true);
  assert.equal(mountB.homeId, 'wuyi-studio');
  assert.equal(parent.children.length, 1, 'old home root must be removed from parent');
  assert.deepEqual(parent.children[0].position.toArray(), [-4, 1.5, 20]);
  assert.equal(bridge.getFurnitureStats().instances, 1);
  assert.ok(live.size > 0 && live.size <= liveAfterA, 'old GPU resources must be disposed on switch');

  // Invalid home switch must not corrupt active home or leak GPU resources
  const liveBeforeError = live.size;
  assert.throws(() => bridge.setHome({ homeId: 'non-existent-home' }), RangeError);
  assert.equal(bridge.getHomeState().homeId, 'wuyi-studio');
  assert.equal(live.size, liveBeforeError);

  // Unmount via homeId: null
  const unmounted = bridge.setHome({ homeId: null });
  assert.equal(unmounted.mounted, false);
  assert.equal(parent.children.length, 0);
  assert.equal(live.size, 0);

  bridge.dispose();
  assert.equal(live.size, 0);
});

test('syncPlacements, lamp/fan toggle interactions, and animation stepping', () => {
  const { api, live } = createInstrumentedThree();
  const parent = new THREE.Group();
  const bridge = createHomeLivingBridge({
    THREE: api,
    parent,
    homeId: 'taiping-loft',
    anchor: { x: 1, y: 0, z: 2 },
    placements: [
      { instanceId: 'lamp-1', furnitureId: 'floor-lamp', slotId: '1', x: -0.6, z: 0, yaw: 0 },
    ],
  });

  // Sync adds oscillating fan
  const synced = bridge.syncPlacements([
    { instanceId: 'lamp-1', furnitureId: 'floor-lamp', slotId: '1', x: -0.6, z: 0, yaw: 0 },
    { instanceId: 'fan-1', furnitureId: 'oscillating-fan', slotId: '1', x: 0.6, z: 0, yaw: 0 },
  ]);
  assert.deepEqual(synced.sort(), ['fan-1', 'lamp-1']);
  assert.equal(bridge.getFurnitureStats().instances, 2);

  // Lamp toggle: off -> on -> off
  const root = bridge.getHomeState().root;
  const lampGroup = root.getObjectByName('furniture-lamp-1');
  const bulb = lampGroup.getObjectByName('lamp-bulb');
  const bulbMatOff = bulb.material;

  const lampOn = bridge.toggleFurnitureInteraction('lamp-1');
  assert.equal(lampOn.ok, true);
  assert.equal(lampOn.type, 'toggle');
  assert.equal(lampOn.previousValue, 'off');
  assert.equal(lampOn.value, 'on');
  assert.notEqual(bulb.material, bulbMatOff);

  const lampOff = bridge.toggleFurnitureInteraction('lamp-1', { type: 'toggle', value: 'off' });
  assert.equal(lampOff.ok, true);
  assert.equal(lampOff.value, 'off');
  assert.equal(bulb.material, bulbMatOff);

  // Fan toggle & animation: off -> no rotation; on -> rotor & head animate
  const fanGroup = root.getObjectByName('furniture-fan-1');
  const rotor = fanGroup.getObjectByName('fan-rotor');
  const head = fanGroup.getObjectByName('fan-head');

  bridge.update(0.1);
  assert.equal(rotor.rotation.z, 0);
  assert.equal(head.rotation.y, 0);

  const fanOn = bridge.toggleFurnitureInteraction('fan-1', 'on');
  assert.equal(fanOn.ok, true);
  assert.equal(fanOn.value, 'on');
  bridge.update(0.1);
  assert.notEqual(rotor.rotation.z, 0);
  assert.notEqual(head.rotation.y, 0);

  // Invalid interaction calls fail safely without throwing
  assert.equal(bridge.toggleFurnitureInteraction('missing-id').ok, false);
  assert.equal(bridge.toggleFurnitureInteraction('lamp-1', 'nonexistent-state').ok, false);

  bridge.dispose();
  assert.equal(live.size, 0);
});

test('three Changsha home toys: dialect slips, pentatonic wind chime, and snack wheel', () => {
  const bridge = createHomeLivingBridge();

  // 1. Dialect slips
  const slipA = bridge.drawDialectSlip('2026-12-18');
  const slipB = bridge.drawDialectSlip('2026-12-18');
  assert.equal(slipA.id, slipB.id);
  assert.equal(typeof slipA.phrase, 'string');
  assert.equal(typeof slipA.pinyin, 'string');
  assert.equal(typeof slipA.meaning, 'string');
  assert.equal(slipB.drawCount, 2);

  const slipAuto1 = bridge.drawDialectSlip();
  const slipAuto2 = bridge.drawDialectSlip();
  assert.notEqual(slipAuto1.id, slipAuto2.id);

  // 2. Pentatonic wind chime (宫商角徵羽) + decay in update(dtSec)
  for (let i = 0; i < CHIME_NOTES.length; i++) {
    const plucked = bridge.pluckChime(i);
    assert.equal(plucked.note, CHIME_NOTES[i]);
    assert.equal(plucked.activeNote, CHIME_NOTES[i]);
    assert.ok(Math.abs(plucked.sway) > 0 || Math.abs(plucked.velocity) > 0);
    bridge.update(0.05);
  }
  for (let step = 0; step < 60; step++) {
    bridge.update(0.1);
  }
  const settledChime = bridge.getToysState().chime;
  assert.equal(settledChime.sway, 0);
  assert.equal(settledChime.velocity, 0);
  assert.equal(settledChime.activeNote, null);

  // 3. Snack wheel (臭豆腐 / 糖油粑粑 / 口味虾 / 茶颜悦色 等) + deceleration
  assert.ok(SNACK_WHEEL_SLICES.includes('坡子街臭豆腐'));
  assert.ok(SNACK_WHEEL_SLICES.includes('火宫殿糖油粑粑'));
  assert.ok(SNACK_WHEEL_SLICES.includes('口味虾'));
  assert.ok(SNACK_WHEEL_SLICES.includes('茶颜悦色'));

  const spun = bridge.spinSnackWheel('late-night-snack');
  assert.equal(spun.spinning, true);
  assert.ok(spun.velocity > 0);
  assert.equal(spun.spinCount, 1);

  for (let step = 0; step < 50; step++) {
    bridge.update(0.1);
  }
  const stoppedWheel = bridge.getToysState().spinner;
  assert.equal(stoppedWheel.spinning, false);
  assert.equal(stoppedWheel.velocity, 0);
  assert.ok(SNACK_WHEEL_SLICES.includes(stoppedWheel.selectedSlice));

  bridge.dispose();
});

test('dispose() cleans up resources, is idempotent, and blocks post-dispose calls', () => {
  const { api, live } = createInstrumentedThree();
  const parent = new THREE.Group();
  const bridge = createHomeLivingBridge({
    THREE: api,
    parent,
    homeId: 'xiangjiang-flat',
    placements: [
      { instanceId: 'table-1', furnitureId: 'solid-wood-coffee-table', slotId: '1', x: 0, z: 0, yaw: 0 },
    ],
  });

  assert.ok(live.size > 0);
  bridge.dispose();
  bridge.dispose(); // idempotent

  assert.equal(live.size, 0);
  assert.equal(parent.children.length, 0);
  const stats = bridge.getFurnitureStats();
  assert.equal(stats.mounted, false);
  assert.equal(stats.disposed, true);
  assert.equal(stats.instances, 0);
  assert.equal(stats.meshes, 0);
  assert.equal(stats.drawCalls, 0);
  assert.equal(stats.geometries, 0);
  assert.equal(stats.materials, 0);

  assert.throws(() => bridge.update(0.016));
  assert.throws(() => bridge.setHome({ homeId: 'taiping-loft' }));
  assert.throws(() => bridge.syncPlacements([]));
  assert.throws(() => bridge.toggleFurnitureInteraction('table-1'));
  assert.throws(() => bridge.drawDialectSlip());
  assert.throws(() => bridge.pluckChime(0));
  assert.throws(() => bridge.spinSnackWheel());
});

test('enforces zero PointLight, zero requestAnimationFrame, and preserves 1:1 furniture prices', async () => {
  const source = await readFile(new URL('../src/home-living-bridge.mjs', import.meta.url), 'utf8');
  assert.equal(/\bPointLight\b/.test(source), false, 'home-living-bridge.mjs must not reference PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(source), false, 'home-living-bridge.mjs must not use requestAnimationFrame');
  assert.equal(FURNITURE_CATALOG['floor-lamp'].price, 259);
  assert.equal(FURNITURE_CATALOG['oscillating-fan'].price, 199);
  assert.equal(FURNITURE_CATALOG['fabric-sofa'].price, 2699);
});
