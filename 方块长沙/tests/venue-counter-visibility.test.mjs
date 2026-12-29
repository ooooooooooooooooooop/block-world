import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  COUNTER_VISIBILITY_DEFAULTS,
  createVenueInstance,
  evaluateCounterVisibilityOcclusion,
  projectBoxToNdcRect,
} from '../src/venue-runtime.mjs';
import { getVenue } from '../src/venue-registry.mjs';

function makeCamera({ pos, lookAt, aspect = 16 / 10, fov = 58 }) {
  const camera = new THREE.PerspectiveCamera(fov, aspect, 0.1, 100);
  camera.position.set(pos.x, pos.y, pos.z);
  camera.lookAt(lookAt.x, lookAt.y, lookAt.z);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return camera;
}

function stepFrames(instance, camera, count, dt = 1 / 30) {
  for (let i = 0; i < count; i++) {
    instance.update(dt, instance.playerAvatar.position);
    instance.scene.onBeforeRender(null, instance.scene, camera, null);
  }
}

test('counter visibility: fades smoothly when player is in service range between camera and clerk, and restores outside', () => {
  const venue = getVenue('youlan-tea');
  assert.ok(venue, 'youlan-tea venue must exist');
  const instance = createVenueInstance(THREE, { venueId: venue.id });
  try {
    const station = instance.stations[0];
    const clerkPos = venue.clerk.position;

    // 1. Far from counter (outside SERVICE_COUNTER_MAX_DIST) -> must NOT fade even if camera looks toward clerk
    const outOfRangePos = { x: 2.8, y: 0, z: 3.1 };
    instance.syncPlayerAvatar({ position: outOfRangePos, yaw: 0, visible: true, dt: 1 / 30 });
    const farCam = makeCamera({
      pos: { x: 3.2, y: 1.75, z: 3.8 },
      lookAt: { x: clerkPos.x, y: 1.4, z: clerkPos.z },
    });
    stepFrames(instance, farCam, 12);
    let st = instance.getCounterVisibilityState();
    assert.equal(st.inServiceRange, false);
    assert.equal(st.fading, false);
    assert.equal(st.opacity, 1);
    assert.equal(st.activeCloneCount, 0);

    // 2. Inside service station, camera behind player looking straight through player at clerk -> fades
    const standPos = { x: station.position.x + 0.35, y: 0, z: station.position.z + 0.15 };
    instance.syncPlayerAvatar({ position: standPos, yaw: 0.35, visible: true, dt: 1 / 30 });
    const dx = clerkPos.x - standPos.x;
    const dz = clerkPos.z - standPos.z;
    const len = Math.hypot(dx, dz);
    const camBehind = makeCamera({
      pos: { x: standPos.x - (dx / len) * 1.15, y: 1.62, z: standPos.z - (dz / len) * 1.15 },
      lookAt: { x: clerkPos.x, y: 1.38, z: clerkPos.z },
    });
    stepFrames(instance, camBehind, 18);
    st = instance.getCounterVisibilityState();
    assert.equal(st.inServiceRange, true);
    assert.equal(st.betweenTarget, true);
    assert.equal(st.fading, true);
    assert.ok(st.overlapRatio >= COUNTER_VISIBILITY_DEFAULTS.closeBoomEnterOverlap, `expected overlapRatio >= threshold, got ${st.overlapRatio}`);
    assert.ok(st.opacity <= COUNTER_VISIBILITY_DEFAULTS.fadeOpacity + 0.05, `expected smooth fade near ${COUNTER_VISIBILITY_DEFAULTS.fadeOpacity}, got ${st.opacity}`);
    assert.ok(st.opacity >= 0.15, 'must retain silhouette visibility, not vanish completely');
    assert.ok(st.activeCloneCount > 0, 'must use isolated cloned materials while fading');

    // Verify depthWrite=false & transparent=true on cloned avatar meshes
    let checkedMeshCount = 0;
    instance.playerAvatar.traverse(node => {
      if (!node.isMesh) return;
      for (const mat of [node.material].flat()) {
        assert.equal(mat.userData?.counterVisibilityClone, true);
        assert.equal(mat.userData?.shared, false);
        assert.equal(mat.transparent, true);
        assert.equal(mat.depthWrite, false);
        checkedMeshCount += 1;
      }
    });
    assert.ok(checkedMeshCount > 0);

    // 3. Walk away outside service range -> smoothly restores to opaque and disposes all cloned materials
    instance.syncPlayerAvatar({ position: outOfRangePos, yaw: 0, visible: true, dt: 1 / 30 });
    stepFrames(instance, farCam, 35);
    st = instance.getCounterVisibilityState();
    assert.equal(st.inServiceRange, false);
    assert.equal(st.fading, false);
    assert.equal(st.opacity, 1);
    assert.equal(st.activeCloneCount, 0);
    assert.equal(st.cloneCreatedCount, st.cloneDisposedCount);
  } finally {
    instance.dispose();
  }
});

test('counter visibility: does not trigger when turned away, camera between player and clerk, or blocked by wall', () => {
  const venue = getVenue('youlan-tea');
  const instance = createVenueInstance(THREE, { venueId: venue.id });
  try {
    const station = instance.stations[0];
    const clerkPos = venue.clerk.position;
    const standPos = { x: station.position.x + 0.25, y: 0, z: station.position.z + 0.1 };
    instance.syncPlayerAvatar({ position: standPos, yaw: Math.PI, visible: true, dt: 1 / 30 });

    // 1. Turned away toward exit door (clerk behind camera)
    const turnedAwayCam = makeCamera({
      pos: { x: standPos.x, y: 1.65, z: standPos.z - 0.8 },
      lookAt: { x: 0, y: 1.3, z: 3.5 },
    });
    stepFrames(instance, turnedAwayCam, 12);
    let st = instance.getCounterVisibilityState();
    assert.equal(st.fading, false);
    assert.equal(st.opacity, 1);

    // 2. Back against counter / camera placed between player and clerk
    const camInFrontOfPlayer = makeCamera({
      pos: {
        x: (standPos.x + clerkPos.x) * 0.5,
        y: 1.55,
        z: (standPos.z + clerkPos.z) * 0.5,
      },
      lookAt: { x: clerkPos.x, y: 1.38, z: clerkPos.z },
    });
    stepFrames(instance, camInFrontOfPlayer, 12);
    st = instance.getCounterVisibilityState();
    assert.equal(st.betweenTarget, false);
    assert.equal(st.fading, false);
    assert.equal(st.opacity, 1);

    // 3. Wall-blocked evaluation prevents see-through across walls
    const dx = clerkPos.x - standPos.x;
    const dz = clerkPos.z - standPos.z;
    const len = Math.hypot(dx, dz);
    const alignedCam = makeCamera({
      pos: { x: standPos.x - (dx / len) * 1.4, y: 1.62, z: standPos.z - (dz / len) * 1.4 },
      lookAt: { x: clerkPos.x, y: 1.38, z: clerkPos.z },
    });
    const wallBlocked = evaluateCounterVisibilityOcclusion({
      camera: alignedCam,
      playerPosition: standPos,
      playerYaw: 0,
      avatarLocalBounds: { minX: -0.35, maxX: 0.35, minY: 0, maxY: 1.85, minZ: -0.35, maxZ: 0.35 },
      targetBoxes: [{
        minX: clerkPos.x - 0.32, maxX: clerkPos.x + 0.32,
        minY: 0.92, maxY: 1.82,
        minZ: clerkPos.z - 0.26, maxZ: clerkPos.z + 0.26,
      }],
      inServiceRange: true,
      wasFading: false,
      isBlockedByWall: () => true,
    });
    assert.equal(wallBlocked.shouldFade, false);
    assert.equal(wallBlocked.betweenTarget, false);
  } finally {
    instance.dispose();
  }
});

test('counter visibility: hysteresis band prevents rapid flicker at overlap threshold', () => {
  const targetBox = { minX: -0.3, maxX: 0.3, minY: 1.0, maxY: 1.8, minZ: -3.25, maxZ: -2.75 };
  const cam = makeCamera({
    pos: { x: 0, y: 1.45, z: 0.8 },
    lookAt: { x: 0, y: 1.4, z: -3.0 },
    aspect: 16 / 10,
  });
  const avatarLocalBounds = { minX: -0.3, maxX: 0.3, minY: 0, maxY: 1.8, minZ: -0.25, maxZ: 0.25 };

  // Find an x offset where overlapRatio lands strictly inside (exitOverlap, enterOverlap)
  let midPos = null;
  let midRatio = 0;
  for (let x = 0.05; x <= 1.2; x += 0.01) {
    const res = evaluateCounterVisibilityOcclusion({
      camera: cam,
      playerPosition: { x, y: 0, z: -0.9 },
      avatarLocalBounds,
      targetBoxes: [targetBox],
      inServiceRange: true,
      wasFading: false,
    });
    if (res.overlapRatio > COUNTER_VISIBILITY_DEFAULTS.exitOverlap + 0.005
      && res.overlapRatio < COUNTER_VISIBILITY_DEFAULTS.enterOverlap - 0.005) {
      midPos = { x, y: 0, z: -0.9 };
      midRatio = res.overlapRatio;
      break;
    }
  }
  assert.ok(midPos, 'must find a mid-hysteresis overlap position');
  assert.ok(midRatio > COUNTER_VISIBILITY_DEFAULTS.exitOverlap && midRatio < COUNTER_VISIBILITY_DEFAULTS.enterOverlap);

  const fromOpaque = evaluateCounterVisibilityOcclusion({
    camera: cam,
    playerPosition: midPos,
    avatarLocalBounds,
    targetBoxes: [targetBox],
    inServiceRange: true,
    wasFading: false,
  });
  const fromFading = evaluateCounterVisibilityOcclusion({
    camera: cam,
    playerPosition: midPos,
    avatarLocalBounds,
    targetBoxes: [targetBox],
    inServiceRange: true,
    wasFading: true,
  });
  assert.equal(fromOpaque.shouldFade, false, 'should not start fading inside hysteresis band');
  assert.equal(fromFading.shouldFade, true, 'should keep fading inside hysteresis band');
});

test('counter visibility: strictly respects upstream visible=false (first-person / clamped boom)', () => {
  const venue = getVenue('youlan-tea');
  const instance = createVenueInstance(THREE, { venueId: venue.id });
  try {
    const station = instance.stations[0];
    const clerkPos = venue.clerk.position;
    const standPos = { x: station.position.x + 0.35, y: 0, z: station.position.z + 0.15 };
    const dx = clerkPos.x - standPos.x;
    const dz = clerkPos.z - standPos.z;
    const len = Math.hypot(dx, dz);
    const camBehind = makeCamera({
      pos: { x: standPos.x - (dx / len) * 1.1, y: 1.62, z: standPos.z - (dz / len) * 1.1 },
      lookAt: { x: clerkPos.x, y: 1.38, z: clerkPos.z },
    });

    // First enter fading state
    instance.syncPlayerAvatar({ position: standPos, yaw: 0.35, visible: true, dt: 1 / 30 });
    stepFrames(instance, camBehind, 12);
    assert.equal(instance.getCounterVisibilityState().fading, true);

    // Switch to first-person (upstream sets visible=false)
    instance.syncPlayerAvatar({ position: standPos, yaw: 0.35, visible: false, dt: 1 / 30 });
    stepFrames(instance, camBehind, 6);
    assert.equal(instance.playerAvatar.visible, false, 'must never override upstream visible=false');
    const st = instance.getCounterVisibilityState();
    assert.equal(st.fading, false);
    assert.equal(st.activeCloneCount, 0);
    assert.equal(st.cloneCreatedCount, st.cloneDisposedCount);
  } finally {
    instance.dispose();
  }
});

test('counter visibility: isolates materials without mutating shared materials or clerk NPCs', () => {
  const venue = getVenue('youlan-tea');
  const instance = createVenueInstance(THREE, {
    venueId: venue.id,
    playerAppearance: {
      hat: 4,
      bag: 3,
      hairStyle: 6,
      glasses: 2,
    },
  });
  try {
    // Snapshot original avatar materials and all non-avatar (clerk/room) materials
    const originalAvatarMats = new Map();
    instance.playerAvatar.traverse(node => {
      if (!node.isMesh) return;
      for (const mat of [node.material].flat()) {
        if (mat && !originalAvatarMats.has(mat)) {
          originalAvatarMats.set(mat, {
            opacity: mat.opacity,
            transparent: mat.transparent,
            depthWrite: mat.depthWrite,
          });
        }
      }
    });
    const clerkMats = new Map();
    const clerkGroup = instance.root.getObjectByName('clerk');
    assert.ok(clerkGroup, 'clerk group must exist');
    clerkGroup.traverse(node => {
      if (!node.isMesh) return;
      for (const mat of [node.material].flat()) {
        if (mat && !clerkMats.has(mat)) {
          clerkMats.set(mat, {
            opacity: mat.opacity,
            transparent: mat.transparent,
            depthWrite: mat.depthWrite,
          });
        }
      }
    });

    const station = instance.stations[0];
    const clerkPos = venue.clerk.position;
    const standPos = { x: station.position.x + 0.35, y: 0, z: station.position.z + 0.15 };
    const dx = clerkPos.x - standPos.x;
    const dz = clerkPos.z - standPos.z;
    const len = Math.hypot(dx, dz);
    const camBehind = makeCamera({
      pos: { x: standPos.x - (dx / len) * 1.05, y: 1.62, z: standPos.z - (dz / len) * 1.05 },
      lookAt: { x: clerkPos.x, y: 1.38, z: clerkPos.z },
    });
    instance.syncPlayerAvatar({ position: standPos, yaw: 0.35, visible: true, dt: 1 / 30 });
    stepFrames(instance, camBehind, 15);
    assert.equal(instance.getCounterVisibilityState().fading, true);

    // Original avatar materials must be untouched
    for (const [mat, snap] of originalAvatarMats.entries()) {
      assert.equal(mat.opacity, snap.opacity, 'original avatar material opacity must not mutate');
      assert.equal(mat.transparent, snap.transparent, 'original avatar material transparent must not mutate');
      assert.equal(mat.depthWrite, snap.depthWrite, 'original avatar material depthWrite must not mutate');
    }
    // Clerk NPC materials must be untouched
    for (const [mat, snap] of clerkMats.entries()) {
      assert.equal(mat.opacity, snap.opacity, 'clerk material opacity must not mutate');
      assert.equal(mat.transparent, snap.transparent, 'clerk material transparent must not mutate');
      assert.equal(mat.depthWrite, snap.depthWrite, 'clerk material depthWrite must not mutate');
    }
  } finally {
    instance.dispose();
  }
});

test('counter visibility: 30 repeated enter/exit cycles and fade cycles leak zero cloned materials', () => {
  const venue = getVenue('youlan-tea');
  const station = venue.stations[0];
  const clerkPos = venue.clerk.position;
  const standPos = { x: station.position.x + 0.35, y: 0, z: station.position.z + 0.15 };
  const dx = clerkPos.x - standPos.x;
  const dz = clerkPos.z - standPos.z;
  const len = Math.hypot(dx, dz);
  const camBehind = makeCamera({
    pos: { x: standPos.x - (dx / len) * 1.1, y: 1.62, z: standPos.z - (dz / len) * 1.1 },
    lookAt: { x: clerkPos.x, y: 1.38, z: clerkPos.z },
  });
  const outOfRangePos = { x: 2.8, y: 0, z: 3.1 };
  const farCam = makeCamera({
    pos: { x: 3.2, y: 1.75, z: 3.8 },
    lookAt: { x: clerkPos.x, y: 1.4, z: clerkPos.z },
  });

  // 30 full venue create -> fade -> dispose cycles
  for (let i = 0; i < 30; i++) {
    const instance = createVenueInstance(THREE, { venueId: venue.id });
    instance.syncPlayerAvatar({ position: standPos, yaw: 0.35, visible: true, dt: 1 / 30 });
    stepFrames(instance, camBehind, 8);
    assert.ok(instance.getCounterVisibilityState().activeCloneCount > 0);
    instance.dispose();
    const st = instance.getCounterVisibilityState();
    assert.equal(st.activeCloneCount, 0, `cycle ${i}: activeCloneCount must be 0 after dispose`);
    assert.equal(st.cloneCreatedCount, st.cloneDisposedCount, `cycle ${i}: all created clones must be disposed`);
  }

  // 30 fade-in / fade-out cycles inside one persistent venue instance
  const persistent = createVenueInstance(THREE, { venueId: venue.id });
  try {
    for (let i = 0; i < 30; i++) {
      persistent.syncPlayerAvatar({ position: standPos, yaw: 0.35, visible: true, dt: 1 / 30 });
      stepFrames(persistent, camBehind, 10);
      assert.equal(persistent.getCounterVisibilityState().fading, true);

      persistent.syncPlayerAvatar({ position: outOfRangePos, yaw: 0, visible: true, dt: 1 / 30 });
      stepFrames(persistent, farCam, 35);
      const st = persistent.getCounterVisibilityState();
      assert.equal(st.fading, false);
      assert.equal(st.activeCloneCount, 0, `in-venue cycle ${i}: clones must be released on full restore`);
      assert.equal(st.cloneCreatedCount, st.cloneDisposedCount);
    }
  } finally {
    persistent.dispose();
  }
});

test('projectBoxToNdcRect: returns null when target box is entirely behind camera', () => {
  const cam = makeCamera({ pos: { x: 0, y: 1.5, z: 0 }, lookAt: { x: 0, y: 1.5, z: -5 } });
  const behind = projectBoxToNdcRect(
    { minX: -0.5, maxX: 0.5, minY: 1.0, maxY: 2.0, minZ: 1.0, maxZ: 2.0 },
    cam,
  );
  assert.equal(behind, null);
});

test('counter visibility: gracefully handles NaN camera matrices and NaN coordinates without NaN opacity', () => {
  const venue = getVenue('youlan-tea');
  const instance = createVenueInstance(THREE, { venueId: venue.id });
  try {
    const station = instance.stations[0];
    const clerkPos = venue.clerk.position;
    const standPos = { x: station.position.x + 0.35, y: 0, z: station.position.z + 0.15 };
    instance.syncPlayerAvatar({ position: standPos, yaw: 0.35, visible: true, dt: 1 / 30 });

    const nanCam = makeCamera({
      pos: { x: standPos.x, y: 1.62, z: standPos.z + 1.1 },
      lookAt: { x: clerkPos.x, y: 1.38, z: clerkPos.z },
    });
    nanCam.matrixWorldInverse.elements[0] = Number.NaN;
    assert.equal(
      projectBoxToNdcRect({ minX: -0.5, maxX: 0.5, minY: 0, maxY: 1.8, minZ: -0.5, maxZ: 0.5 }, nanCam),
      null,
    );

    stepFrames(instance, nanCam, 5);
    const st1 = instance.getCounterVisibilityState();
    assert.equal(Number.isFinite(st1.opacity), true);
    assert.equal(st1.fading, false);
    assert.equal(st1.opacity, 1);

    // Also test NaN projectionMatrix after already fading
    const validCam = makeCamera({
      pos: { x: standPos.x - 0.5, y: 1.62, z: standPos.z + 0.9 },
      lookAt: { x: clerkPos.x, y: 1.38, z: clerkPos.z },
    });
    stepFrames(instance, validCam, 12);
    assert.equal(instance.getCounterVisibilityState().fading, true);

    validCam.projectionMatrix.elements[5] = Number.NaN;
    stepFrames(instance, validCam, 30);
    const st2 = instance.getCounterVisibilityState();
    assert.equal(Number.isFinite(st2.opacity), true, 'opacity must stay finite on NaN projection matrix');
    assert.equal(st2.fading, false, 'must safely recover to non-fading on invalid matrix');
    assert.equal(st2.opacity, 1, 'must never leave avatar permanently invisible');
  } finally {
    instance.dispose();
  }
});

test('counter visibility: same-frame repeated onBeforeRender is idempotent and extreme dt is clamped', () => {
  const venue = getVenue('youlan-tea');
  const instance = createVenueInstance(THREE, { venueId: venue.id });
  const origPerfNow = performance.now;
  try {
    let fakeNow = 1000;
    performance.now = () => fakeNow;

    const station = instance.stations[0];
    const clerkPos = venue.clerk.position;
    const standPos = { x: station.position.x + 0.35, y: 0, z: station.position.z + 0.15 };
    const dx = clerkPos.x - standPos.x;
    const dz = clerkPos.z - standPos.z;
    const len = Math.hypot(dx, dz);
    const camBehind = makeCamera({
      pos: { x: standPos.x - (dx / len) * 1.1, y: 1.62, z: standPos.z - (dz / len) * 1.1 },
      lookAt: { x: clerkPos.x, y: 1.38, z: clerkPos.z },
    });

    instance.syncPlayerAvatar({ position: standPos, yaw: 0.35, visible: true, dt: 1 / 60 });
    instance.scene.onBeforeRender(null, instance.scene, camBehind, null);
    const firstOpacity = instance.getCounterVisibilityState().opacity;
    assert.ok(firstOpacity < 1 && firstOpacity > COUNTER_VISIBILITY_DEFAULTS.fadeOpacity + 0.1,
      `first frame should fade gradually, got ${firstOpacity}`);

    // Same timestamp (dt === 0) repeated render calls must be idempotent, never snapping to 0.24
    instance.scene.onBeforeRender(null, instance.scene, camBehind, null);
    instance.scene.onBeforeRender(null, instance.scene, camBehind, null);
    assert.equal(instance.getCounterVisibilityState().opacity, firstOpacity,
      'same-frame repeated onBeforeRender must not snap opacity');

    // Extreme large / negative / Infinity dt must be clamped safely without NaN
    instance.update(30, standPos);
    instance.scene.onBeforeRender(null, instance.scene, camBehind, null);
    const afterBigDt = instance.getCounterVisibilityState().opacity;
    assert.equal(Number.isFinite(afterBigDt), true);
    assert.ok(afterBigDt >= COUNTER_VISIBILITY_DEFAULTS.fadeOpacity && afterBigDt < firstOpacity);

    instance.update(Number.POSITIVE_INFINITY, standPos);
    instance.update(-5, standPos);
    instance.scene.onBeforeRender(null, instance.scene, camBehind, null);
    assert.equal(Number.isFinite(instance.getCounterVisibilityState().opacity), true);
  } finally {
    performance.now = origPerfNow;
    instance.dispose();
  }
});

test('counter visibility: material arrays, missing clone()/dispose() custom materials, and early/repeated dispose are safe', () => {
  const venue = getVenue('youlan-tea');
  let injectedArrayMesh = null;
  let originalArrayRef = null;
  const nonClonableMat = { opacity: 1, transparent: false, depthWrite: true, userData: { shared: true } };
  const noDisposeCustomMat = {
    opacity: 0.9,
    transparent: false,
    depthWrite: true,
    userData: {},
    clone() {
      return { ...this, userData: { ...this.userData } };
    },
  };
  class SelectiveGroup extends THREE.Group {
    add(...objects) {
      if (this.name === 'venue-player-avatar' && !injectedArrayMesh && objects[0]?.traverse) {
        objects[0].traverse(node => {
          if (injectedArrayMesh || !node.isMesh || !node.material || typeof node.material.clone !== 'function') return;
          originalArrayRef = [node.material, nonClonableMat, noDisposeCustomMat];
          node.material = originalArrayRef;
          injectedArrayMesh = node;
        });
      }
      return super.add(...objects);
    }
  }
  const TestTHREE = { ...THREE, Group: SelectiveGroup };
  const inst2 = createVenueInstance(TestTHREE, { venueId: venue.id });
  try {
    assert.ok(injectedArrayMesh && Array.isArray(originalArrayRef), 'array material must be attached to an avatar mesh');
    const station = inst2.stations[0];
    const clerkPos = venue.clerk.position;
    const standPos = { x: station.position.x + 0.35, y: 0, z: station.position.z + 0.15 };
    const dx = clerkPos.x - standPos.x;
    const dz = clerkPos.z - standPos.z;
    const len = Math.hypot(dx, dz);
    const camBehind = makeCamera({
      pos: { x: standPos.x - (dx / len) * 1.1, y: 1.62, z: standPos.z - (dz / len) * 1.1 },
      lookAt: { x: clerkPos.x, y: 1.38, z: clerkPos.z },
    });

    inst2.syncPlayerAvatar({ position: standPos, yaw: 0.35, visible: true, dt: 1 / 30 });
    stepFrames(inst2, camBehind, 10);
    assert.equal(inst2.getCounterVisibilityState().fading, true);
    assert.equal(Array.isArray(injectedArrayMesh.material), true);
    assert.equal(injectedArrayMesh.material[1], nonClonableMat, 'non-clonable material must be skipped without throwing');
    assert.equal(nonClonableMat.opacity, 1, 'non-clonable shared material must not be mutated');
    assert.equal(nonClonableMat.transparent, false);
    assert.equal(injectedArrayMesh.material[2].userData.counterVisibilityClone, true);

    // Early dispose while mid-fade + repeated dispose calls must restore original array ref and release all clones
    inst2.dispose();
    assert.equal(injectedArrayMesh.material, originalArrayRef, 'original material array reference must be restored on dispose');
    assert.equal(inst2.scene.onBeforeRender, null);
    const stAfter = inst2.getCounterVisibilityState();
    assert.equal(stAfter.activeCloneCount, 0);
    assert.equal(stAfter.cloneCreatedCount, stAfter.cloneDisposedCount);

    // Repeated dispose and post-dispose calls must be no-op without throwing
    assert.doesNotThrow(() => {
      inst2.dispose();
      inst2.dispose();
      inst2.syncPlayerAvatar({ position: standPos, yaw: 0, visible: true, dt: 1 / 30 });
      inst2.update(1 / 30, standPos);
    });
  } finally {
    inst2.dispose();
  }
});

test('counter visibility: non-counter residential venue attaches no onBeforeRender hook (zero overhead)', () => {
  const residentialSpec = {
    id: 'test-flat',
    kind: 'residential',
    name: '测试住宅',
    interior: { width: 6, depth: 6, height: 3, counterZ: -2, entrance: { x: 0, y: 0, z: 2.2 } },
    stations: [],
  };
  const instance = createVenueInstance(THREE, { venueSpec: residentialSpec });
  try {
    assert.equal(
      instance.scene.onBeforeRender,
      THREE.Object3D.prototype.onBeforeRender,
      'non-counter venue should not attach custom onBeforeRender hook',
    );
  } finally {
    instance.dispose();
  }
});
