import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as THREE from 'three';
import { createHomeFurnitureRuntime } from '../src/home-furniture-runtime.mjs';
import {
  FURNITURE_CATALOG,
  createFurnitureLedger,
  interactWithFurniture,
  placeFurniture,
} from '../src/home-furniture.mjs';
import { createHomeLivingBridge } from '../src/home-living-bridge.mjs';

function createTrackedThree() {
  const live = new Set();
  const track = resource => {
    live.add(resource);
    resource.addEventListener('dispose', () => {
      assert.equal(live.delete(resource), true, 'GPU resource disposed twice');
    });
  };
  const wrapGeometry = Base => class extends Base {
    constructor(...args) {
      super(...args);
      track(this);
    }
  };
  class TrackedMaterial extends THREE.MeshStandardMaterial {
    constructor(...args) {
      super(...args);
      track(this);
    }
  }
  class ForbiddenPointLight extends THREE.PointLight {
    constructor(...args) {
      super(...args);
      assert.fail('PointLight must not be allocated by home living runtime');
    }
  }
  return {
    live,
    api: {
      ...THREE,
      BoxGeometry: wrapGeometry(THREE.BoxGeometry),
      CylinderGeometry: wrapGeometry(THREE.CylinderGeometry),
      ConeGeometry: wrapGeometry(THREE.ConeGeometry),
      SphereGeometry: wrapGeometry(THREE.SphereGeometry),
      MeshStandardMaterial: TrackedMaterial,
      PointLight: ForbiddenPointLight,
    },
  };
}

test('default skipInvalid=false keeps strict RangeError contract on runtime and bridge', () => {
  const { api, live } = createTrackedThree();
  const badAndGood = [
    { instanceId: 'bad-1', furnitureId: 'nonexistent-sofa', slotId: '1', x: 0, z: 0, yaw: 0 },
    { instanceId: 'good-lamp', furnitureId: 'floor-lamp', slotId: '1', x: 0, z: 0, yaw: 0 },
  ];

  assert.throws(
    () => createHomeFurnitureRuntime(api, { homeId: 'wuyi-studio', placements: badAndGood }),
    RangeError,
  );
  assert.equal(live.size, 0, 'failed strict constructor must not leak GPU resources');

  const parent = new THREE.Group();
  const bridge = createHomeLivingBridge({ THREE: api, parent });
  assert.throws(
    () => bridge.setHome({ homeId: 'wuyi-studio', placements: badAndGood }),
    RangeError,
  );
  assert.equal(bridge.getHomeState().mounted, false);
  assert.equal(parent.children.length, 0);
  assert.equal(live.size, 0);

  // Strict syncPlacements must also throw by default
  bridge.setHome({ homeId: 'wuyi-studio', placements: [] });
  assert.throws(
    () => bridge.syncPlacements(badAndGood),
    RangeError,
  );
  assert.equal(bridge.getFurnitureStats().instances, 0);

  bridge.dispose();
  assert.equal(live.size, 0);
});

test('skipInvalid=true preserves valid furniture, records skipped reasons, and never crashes', () => {
  const { api, live } = createTrackedThree();
  const parent = new THREE.Group();
  const bridge = createHomeLivingBridge({ THREE: api, parent });

  const mixedPlacements = [
    { instanceId: 'corrupt-unknown', furnitureId: 'unknown-corrupt-item', slotId: '1', x: 0, z: 0, yaw: 0 },
    { instanceId: 'good-lamp', furnitureId: 'floor-lamp', slotId: '1', x: 0, z: 0, yaw: 0 },
    { instanceId: 'corrupt-oob', furnitureId: 'fabric-sofa', slotId: '1', x: 99, z: 99, yaw: 0 },
    { instanceId: 'good-lamp', furnitureId: 'floor-lamp', slotId: '2', x: 0, z: 0, yaw: 0 },
    null,
  ];

  const mountRes = bridge.setHome({
    homeId: 'wuyi-studio',
    anchor: { x: 10, y: 0, z: -5 },
    placements: mixedPlacements,
    skipInvalid: true,
  });

  assert.equal(mountRes.mounted, true);
  assert.equal(mountRes.homeId, 'wuyi-studio');
  assert.equal(mountRes.skippedCount, 4);
  assert.equal(mountRes.skipped.length, 4);
  assert.equal(mountRes.skipped[0].instanceId, 'corrupt-unknown');
  assert.match(mountRes.skipped[0].reason, /Unknown furniture/);
  assert.equal(mountRes.skipped[1].instanceId, 'corrupt-oob');
  assert.equal(mountRes.skipped[1].reason, 'out-of-bounds');
  assert.equal(mountRes.skipped[2].instanceId, 'good-lamp');
  assert.match(mountRes.skipped[2].reason, /Duplicate/);

  assert.equal(bridge.getHomeState().mounted, true);
  assert.equal(bridge.getHomeState().skippedCount, 4);
  assert.equal(bridge.getFurnitureStats().instances, 1);
  assert.equal(parent.children.length, 1);
  assert.ok(parent.children[0].getObjectByName('furniture-good-lamp'));

  // Valid furniture remains interactive
  const toggled = bridge.toggleFurnitureInteraction('good-lamp');
  assert.equal(toggled.ok, true);
  assert.equal(toggled.value, 'on');

  // Skipped corrupt item is not falsely indexed as interactive
  const corruptInteract = bridge.toggleFurnitureInteraction('corrupt-unknown');
  assert.equal(corruptInteract.ok, false);

  bridge.dispose();
  assert.equal(parent.children.length, 0);
  assert.equal(live.size, 0);
});

test('repeated setHome and homeId switching are idempotent with zero 3D node or GPU leaks', () => {
  const { api, live } = createTrackedThree();
  const parent = new THREE.Group();
  const bridge = createHomeLivingBridge({ THREE: api, parent });

  // Empty initial mount (0-save first entry)
  const first = bridge.setHome({
    homeId: 'wuyi-studio',
    anchor: { x: 1, y: 0, z: 2 },
    placements: [],
    skipInvalid: true,
  });
  assert.equal(first.mounted, true);
  assert.equal(first.skippedCount, 0);
  assert.equal(parent.children.length, 1);
  const baseLive = live.size;
  assert.ok(baseLive > 0);

  // Repeated 10 mounts/switches must never accumulate parent children or leaked GPU resources
  const homes = ['wuyi-studio', 'taiping-loft', 'xiangjiang-flat'];
  for (let i = 0; i < 10; i++) {
    const targetHome = homes[i % homes.length];
    const res = bridge.setHome({
      homeId: targetHome,
      anchor: { x: i, y: 0, z: -i },
      placements: [
        { instanceId: `lamp-${i}`, furnitureId: 'floor-lamp', slotId: '1', x: 0, z: 0, yaw: 0 },
      ],
      skipInvalid: true,
    });
    assert.equal(res.mounted, true);
    assert.equal(res.homeId, targetHome);
    assert.equal(parent.children.length, 1, `iteration ${i}: parent must keep exactly 1 home root`);
    assert.equal(bridge.getFurnitureStats().instances, 1);
  }

  // Final cleanup
  bridge.dispose();
  assert.equal(parent.children.length, 0);
  assert.equal(live.size, 0);
});

test('app.mjs home drawer branch wires homeLiving.setHome with skipInvalid and non-silent error handling', async () => {
  const appSource = await readFile(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const start = appSource.indexOf("}else if(targetKind==='home'){");
  assert.ok(start > 0, 'home drawer branch must exist in app.mjs');
  const end = appSource.indexOf('card=buildHomeLivingCard(document,{', start);
  assert.ok(end > start, 'buildHomeLivingCard call must follow home drawer branch');
  const branch = appSource.slice(start, end);

  assert.match(branch, /!homeState\?\.mounted/, 'must guard mount check on !homeState?.mounted');
  assert.match(branch, /homeLiving\.setHome\(\{homeId,anchor,placements,skipInvalid:true\}\)/,
    'must call homeLiving.setHome with skipInvalid:true');
  assert.equal(/catch\{\s*\}/.test(branch), false, 'home branch must not silently swallow errors with empty catch{}');
  assert.match(branch, /if\(!store\)\{/, 'must explicitly handle store === null');
  assert.match(branch, /toast\(/, 'must surface honest toast feedback');
  assert.equal(/\bPointLight\b/.test(branch), false, 'home branch must not add any PointLight');
});

test('onToggleInteract flow resolves valid interaction type across catalog categories and rejects missing type', () => {
  const { api, live } = createTrackedThree();
  const parent = new THREE.Group();
  const bridge = createHomeLivingBridge({ THREE: api, parent });

  const sampleIds = [
    ['floor-lamp', 'toggle', 'on', 'off'],
    ['oscillating-fan', 'toggle', 'on', 'off'],
    ['fabric-sofa', 'sit', 'seated', 'vacant'],
    ['bluetooth-speaker', 'play', 'city-pop', 'folk'],
    ['bookshelf', 'store', 'filled', 'sparse'],
  ];

  for (const [furnitureId, expectedType, firstVal, secondVal] of sampleIds) {
    assert.ok(FURNITURE_CATALOG[furnitureId], `${furnitureId} must exist in FURNITURE_CATALOG`);
    const ledger0 = createFurnitureLedger({
      balance: 10000,
      housingOwnership: { 'wuyi-studio': true },
    });
    ledger0.furnitureOwned[furnitureId] = 1;
    const placed = placeFurniture(ledger0, {
      homeId: 'wuyi-studio',
      slotId: '1',
      furnitureId,
      instanceId: `inst-${furnitureId}`,
      x: 0,
      z: 0,
      yaw: 0,
      operationId: `op-place-${furnitureId}`,
    });
    assert.equal(placed.ok, true, `place ${furnitureId} must succeed`);

    const list = [{ instanceId: `inst-${furnitureId}`, ...placed.placement }];
    bridge.setHome({ homeId: 'wuyi-studio', placements: list, skipInvalid: true });

    // Negative regression: omitting type must fail with unknown-interaction
    const missingTypeRes = interactWithFurniture(placed.snapshot, {
      homeId: 'wuyi-studio',
      instanceId: `inst-${furnitureId}`,
      operationId: `op-missing-type-${furnitureId}`,
    });
    assert.equal(missingTypeRes.ok, false);
    assert.equal(missingTypeRes.code, 'unknown-interaction');

    // Positive: bridge.toggleFurnitureInteraction resolves type + value and ledger commits ok:true
    const toggle1 = bridge.toggleFurnitureInteraction(`inst-${furnitureId}`);
    assert.equal(toggle1.ok, true);
    assert.equal(toggle1.type, expectedType);
    assert.equal(toggle1.value, firstVal);

    const ledgerRes1 = interactWithFurniture(placed.snapshot, {
      homeId: 'wuyi-studio',
      instanceId: `inst-${furnitureId}`,
      type: toggle1.type,
      value: toggle1.value,
      operationId: `op-act-1-${furnitureId}`,
    });
    assert.equal(ledgerRes1.ok, true);
    assert.equal(ledgerRes1.interaction.type, expectedType);
    assert.equal(ledgerRes1.interaction.value, firstVal);

    // Sync back to bridge and toggle second time (e.g. 开灯 -> 关灯)
    bridge.syncPlacements(
      [{ instanceId: `inst-${furnitureId}`, ...ledgerRes1.placement }],
      { skipInvalid: true },
    );
    const toggle2 = bridge.toggleFurnitureInteraction(`inst-${furnitureId}`);
    assert.equal(toggle2.ok, true);
    assert.equal(toggle2.type, expectedType);
    assert.equal(toggle2.value, secondVal);

    const ledgerRes2 = interactWithFurniture(ledgerRes1.snapshot, {
      homeId: 'wuyi-studio',
      instanceId: `inst-${furnitureId}`,
      type: toggle2.type,
      value: toggle2.value,
      operationId: `op-act-2-${furnitureId}`,
    });
    assert.equal(ledgerRes2.ok, true);
    assert.equal(ledgerRes2.interaction.value, secondVal);
  }

  // Unknown / corrupt furniture fallback must never throw and returns ok:false without type
  const unknownToggle = bridge.toggleFurnitureInteraction('corrupt-nonexistent-id');
  assert.equal(unknownToggle.ok, false);
  assert.equal(unknownToggle.type, undefined);

  bridge.dispose();
  assert.equal(parent.children.length, 0);
  assert.equal(live.size, 0);
});

test('app.mjs onToggleInteract passes resolved type/value to interactWithFurniture with safe fallback and panel state sync', async () => {
  const appSource = await readFile(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const start = appSource.indexOf('const displayPlacements=placements.map(');
  assert.ok(start > 0, 'displayPlacements state projection must exist in app.mjs');
  const end = appSource.indexOf('onDrawDialect:', start);
  assert.ok(end > start, 'onDrawDialect must follow onToggleInteract');
  const block = appSource.slice(start, end);

  assert.match(block, /Object\.values\(item\.interactions\)/, 'must project interactions state for panel labels');
  assert.match(block, /toggleRes=homeLiving\?\.toggleFurnitureInteraction\?\.\(instanceId\)/,
    'must capture toggleFurnitureInteraction result');
  assert.match(block, /if\(!interactionType\)\{/, 'must guard unknown/non-interactive furniture');
  assert.match(block, /s\.interactWithFurniture\?\.\(\{[\s\S]*type:interactionType/,
    'must pass resolved type to store.interactWithFurniture');
  assert.match(block, /已开灯/, 'must show positive lamp-on toast');
  assert.match(block, /已关灯/, 'must show positive lamp-off toast');
  assert.equal(/catch\{\s*\}/.test(block), false, 'onToggleInteract must not use empty catch{}');
});
