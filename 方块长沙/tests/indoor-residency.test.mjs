import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createIndoorResidencyManager } from '../src/indoor-residency.mjs';
import { createWuyiKit } from '../src/wuyi.mjs';
import { createBuildingGeometry } from '../src/building-facade.mjs';
import { WUYI } from '../src/wuyi-data.mjs';

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('indoor residency manager: state transitions and distance hysteresis debounce', async () => {
  const states = [];
  let loadCount = 0;
  let hydrateCount = 0;
  let evictCount = 0;
  const deferred = createDeferred();

  const mgr = createIndoorResidencyManager({
    portals: [{ x: 0, z: 0 }],
    radiusHydrate: 90,
    radiusEvict: 160,
    evictCooldownMs: 8000,
    loadData: () => {
      loadCount += 1;
      return deferred.promise;
    },
    hydrate: (data) => {
      hydrateCount += 1;
      states.push('hydrated:' + data.ok);
      return data;
    },
    evict: ({ reason }) => {
      evictCount += 1;
      states.push('evicted:' + reason);
    },
  });

  assert.equal(mgr.getState(), 'unloaded');

  // Outside hydrate radius (90..160m) -> stays unloaded.
  mgr.update({ x: 120, z: 0 }, 0);
  assert.equal(mgr.getState(), 'unloaded');
  assert.equal(loadCount, 0);

  // Within hydrate radius (<= 90m) -> enters hydrating.
  mgr.update({ x: 90, z: 0 }, 100);
  assert.equal(mgr.getState(), 'hydrating');
  assert.equal(loadCount, 1);

  deferred.resolve({ ok: true });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(mgr.getState(), 'resident');
  assert.equal(hydrateCount, 1);

  // Inside hysteresis band (90..160m) -> remains resident.
  mgr.update({ x: 140, z: 0 }, 5000);
  assert.equal(mgr.getState(), 'resident');
  assert.equal(mgr.evictPending, false);

  // Outside evict radius (>= 160m), timer starts but not yet elapsed.
  mgr.update({ x: 160, z: 0 }, 10000);
  assert.equal(mgr.getState(), 'resident');
  assert.equal(mgr.evictPending, true);

  // After 7.999s -> still resident.
  mgr.update({ x: 180, z: 0 }, 17999);
  assert.equal(mgr.getState(), 'resident');
  assert.equal(evictCount, 0);

  // Re-approach inside evict radius -> cancels pending evict timer.
  mgr.update({ x: 150, z: 0 }, 18000);
  assert.equal(mgr.evictPending, false);
  assert.equal(mgr.getState(), 'resident');

  // Move outside again -> needs full 8s cooldown from new timestamp.
  mgr.update({ x: 200, z: 0 }, 20000);
  assert.equal(mgr.evictPending, true);
  mgr.update({ x: 200, z: 0 }, 27999);
  assert.equal(mgr.getState(), 'resident');

  mgr.update({ x: 200, z: 0 }, 28000);
  assert.equal(mgr.getState(), 'unloaded');
  assert.equal(evictCount, 1);
  assert.deepEqual(states, ['hydrated:true', 'evicted:cooldown']);
});

test('indoor residency manager: coalesces concurrent requestHydrate calls', async () => {
  const deferred = createDeferred();
  let loadCount = 0;
  let hydrateCount = 0;

  const mgr = createIndoorResidencyManager({
    loadData: () => {
      loadCount += 1;
      return deferred.promise;
    },
    hydrate: (data) => {
      hydrateCount += 1;
      return data;
    },
  });

  const p1 = mgr.requestHydrate('a');
  const p2 = mgr.requestHydrate('b');
  assert.equal(p1, p2);
  assert.equal(loadCount, 1);

  deferred.resolve({ value: 42 });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { value: 42 });
  assert.deepEqual(r2, { value: 42 });
  assert.equal(hydrateCount, 1);
  assert.equal(mgr.getState(), 'resident');
});

test('indoor residency manager: dispose mid-hydrate discards stale result without mounting', async () => {
  const deferred = createDeferred();
  let hydrateCount = 0;
  let discardCount = 0;
  let discardedReason = null;

  const mgr = createIndoorResidencyManager({
    loadData: () => deferred.promise,
    hydrate: () => {
      hydrateCount += 1;
    },
    discard: (_data, meta) => {
      discardCount += 1;
      discardedReason = meta.reason;
    },
  });

  const p = mgr.requestHydrate('explicit');
  assert.equal(mgr.getState(), 'hydrating');

  mgr.dispose();
  assert.equal(mgr.isDisposed, true);
  assert.equal(mgr.getState(), 'unloaded');

  deferred.resolve({ temp: true });
  const result = await p;
  assert.equal(result, null);
  assert.equal(hydrateCount, 0);
  assert.equal(discardCount, 1);
  assert.equal(discardedReason, 'disposed');
});

test('createWuyiKit defers IFS interior loading until portal proximity or explicit request', async () => {
  const prevDocument = globalThis.document;
  globalThis.document = {
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        ownerDocument: null,
        getContext: () => ctx,
      };
      const ctx = {
        canvas,
        save() {}, restore() {}, scale() {}, translate() {}, rotate() {},
        beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, ellipse() {},
        fill() {}, stroke() {}, fillRect() {}, strokeRect() {}, clearRect() {},
        fillText() {}, strokeText() {},
        measureText: (t) => ({ width: String(t).length * 10 }),
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
      };
      return canvas;
    },
  };
  const kit = createWuyiKit();
  const entry = {
    key: '-3_0',
    originX: -3072,
    originZ: 0,
    group: new THREE.Group(),
    buildingBases: new Map(),
    furniture: [],
    pedestrianPaths: [],
    roads: [],
  };

  try {
    const podiumId = '527545435';
    const feature = WUYI.features[podiumId];
    assert.ok(feature, 'IFS podium feature must exist');
    const building = { id: podiumId, name: feature.name, polygon: feature.polygon, holes: feature.holes ?? [], tags: feature.tags ?? {} };
    const { geometry } = createBuildingGeometry(building, entry, { heightMeters: 42, bodyHeightMeters: 42, minHeightMeters: 0 });
    assert.ok(geometry, 'IFS podium base geometry should be built');

    const group = kit.detailBuilding(building, geometry, 0, entry, { sampleGround: () => 0 });

    assert.ok(group, 'IFS podium group should be built');
    assert.equal(group.userData.interiorLoaded, false);
    assert.equal(kit.isInteriorLoaded(), false);
    assert.ok(group.userData.indoorResidency, 'IFS podium should expose indoorResidency');
    assert.equal(group.userData.indoorResidency.getState(), 'unloaded');

    // Explicit hydration triggers loading & mounts interior.
    await kit.requestInteriorHydrate('test');
    assert.equal(kit.isInteriorLoaded(), true);
    assert.equal(group.userData.interiorLoaded, true);
    assert.equal(group.userData.indoorResidency.getState(), 'resident');

    // Moving far away (>= 160m) for >= 8s safely evicts back to unloaded.
    const portal = group.userData.indoorResidency.portals[0];
    kit.updateIndoorResidency({ x: portal.x + 250, z: portal.z + 250 }, 1000);
    assert.equal(group.userData.indoorResidency.getState(), 'resident');
    kit.updateIndoorResidency({ x: portal.x + 250, z: portal.z + 250 }, 9500);
    assert.equal(group.userData.indoorResidency.getState(), 'unloaded');
    assert.equal(group.userData.interiorLoaded, false);

    kit.releaseEntry(entry);
    assert.equal(group.userData.indoorResidency.isDisposed, true);
  } finally {
    kit.dispose();
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});
