import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { CHANGSHA_INTERIOR_ARCHETYPES } from '../src/changsha-building-interiors.mjs';
import { createOsmBuildingVenueSpec, ensureChangshaBuildingInteriors, VENUES } from '../src/venue-registry.mjs';
await ensureChangshaBuildingInteriors();
import {
  createVenueInstance,
  createVenueTransitionController,
} from '../src/venue-runtime.mjs';
import {
  createInteriorPolish,
  createSharedMaterialPool,
  resolveSurfaceForFloorFinish,
} from '../src/venue-interior-polish.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ALL_ARCHETYPE_IDS = Object.keys(CHANGSHA_INTERIOR_ARCHETYPES);

function outsideOf(door, lateral = 0.25, forward = 1.6) {
  const { x, z, yaw } = door;
  return {
    x: x + lateral * Math.cos(yaw) + forward * Math.sin(yaw),
    y: 10,
    z: z - lateral * Math.sin(yaw) + forward * Math.cos(yaw),
  };
}

function countSceneLights(scene) {
  let pointLights = 0;
  let ambientOrHemi = 0;
  scene.traverse(node => {
    if (node.isPointLight) pointLights++;
    if (node.isHemisphereLight || node.isAmbientLight) ambientOrHemi++;
  });
  return { pointLights, ambientOrHemi };
}

function trackSceneResources(scene) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  scene.traverse(node => {
    if (node.geometry) geometries.add(node.geometry);
    for (const mat of [node.material].flat()) {
      if (!mat) continue;
      materials.add(mat);
      if (mat.map) textures.add(mat.map);
    }
  });
  const counts = {
    geometryTotal: geometries.size,
    materialTotal: materials.size,
    textureTotal: textures.size,
    geometryDisposed: 0,
    materialDisposed: 0,
    textureDisposed: 0,
  };
  for (const g of geometries) g.addEventListener('dispose', () => counts.geometryDisposed++);
  for (const m of materials) m.addEventListener('dispose', () => counts.materialDisposed++);
  for (const tex of textures) tex.addEventListener('dispose', () => counts.textureDisposed++);
  return counts;
}

test('all legacy VENUES build polished entrances, differentiated materials, decals, short transitions, and 0 PointLight', t => {
  for (const venue of VENUES) {
    const instance = createVenueInstance(THREE, { venueId: venue.id });
    t.after(instance.dispose);

    const { pointLights, ambientOrHemi } = countSceneLights(instance.scene);
    assert.equal(pointLights, 0, `${venue.id}: PointLight count must be 0`);
    assert.ok(ambientOrHemi >= 1, `${venue.id}: must have ambient/hemisphere lighting`);

    // Entrance & exit visual cues
    assert.ok(instance.root.getObjectByName('exit-door'), `${venue.id}: missing exit-door`);
    assert.ok(instance.root.getObjectByName('entry-mat'), `${venue.id}: missing entry-mat`);
    assert.ok(instance.root.getObjectByName('exit-sign-glow'), `${venue.id}: missing exit-sign-glow`);
    assert.ok(instance.root.getObjectByName('entry-threshold'), `${venue.id}: missing entry-threshold`);
    assert.ok(instance.root.getObjectByName('entry-glow'), `${venue.id}: missing entry-glow decal`);
    assert.ok(instance.root.getObjectByName('entry-mat-shadow'), `${venue.id}: missing entry-mat-shadow`);

    // Material differentiation (wood/stone/metal/glass/fabric)
    const doorMat = instance.root.getObjectByName('exit-door').material;
    const handleMat = instance.root.getObjectByName('door-handle').material;
    const glassMat = instance.root.getObjectByName('door-glazing').material;
    const matMat = instance.root.getObjectByName('entry-mat').material;
    assert.ok(handleMat.metalness > doorMat.metalness, `${venue.id}: metal handle should have higher metalness`);
    assert.equal(glassMat.transparent, true, `${venue.id}: door glazing should be transparent`);
    assert.ok(matMat.roughness > glassMat.roughness, `${venue.id}: fabric mat should be rougher than glass`);

    // Short arrival transition: never black screen at t=0, settles after update(dt)
    assert.equal(instance.transition.phase, 'entering');
    assert.equal(instance.transition.progress, 0);
    const lights = [];
    instance.scene.traverse(n => {
      if (n.isHemisphereLight || n.isAmbientLight) lights.push(n);
    });
    assert.ok(lights.every(l => l.intensity > 0), `${venue.id}: initial light intensity must be > 0 (no black screen)`);
    const initialIntensity = lights[0].intensity;
    instance.update(0.1, instance.entrance);
    assert.equal(instance.transition.phase, 'entering');
    assert.ok(lights[0].intensity > initialIntensity);
    instance.update(0.1, instance.entrance);
    instance.update(0.1, instance.entrance);
    assert.equal(instance.transition.phase, 'settled');
    assert.equal(instance.transition.progress, 1);
  }
});

test('all 8 Changsha archetypes build contact shadows, room glow pools, exit signs, and 0 PointLight', t => {
  for (const [index, archetypeId] of ALL_ARCHETYPE_IDS.entries()) {
    const archetype = CHANGSHA_INTERIOR_ARCHETYPES[archetypeId];
    const spec = createOsmBuildingVenueSpec({
      id: `wave12-${archetypeId}`,
      buildingName: `测试-${archetype.nameZh}`,
      communityName: '天心区示例',
      archetypeId,
      footprintWidthM: archetype.recommendedFootprintM.defaultWidth,
      footprintDepthM: archetype.recommendedFootprintM.defaultDepth,
      floorNumber: archetype.typicalFloors.defaultFloor,
      doorWorld: { x: 40 + index * 20, y: 12, z: -30, yaw: 0 },
    });

    const instance = createVenueInstance(THREE, { venue: spec });
    t.after(instance.dispose);

    const { pointLights } = countSceneLights(instance.scene);
    assert.equal(pointLights, 0, `${archetypeId}: PointLight count must be 0`);

    for (const room of spec.roomLayout.rooms) {
      assert.ok(
        instance.root.getObjectByName(`room-glow-${room.id}`),
        `${archetypeId}: missing room glow decal for ${room.id}`,
      );
    }

    const hasExitSign = spec.roomLayout.rooms.some(room =>
      room.doorways.some(d => d.connectsTo === 'exterior' && instance.root.getObjectByName(`exit-sign-${d.id}`)),
    );
    assert.ok(hasExitSign, `${archetypeId}: missing exterior exit sign glow`);
  }
});

test('low quality degradation skips contact shadows/glow decals and settles immediately while keeping gameplay intact', t => {
  const instance = createVenueInstance(THREE, { venueId: 'youlan-tea', quality: 'low' });
  t.after(instance.dispose);

  assert.equal(instance.quality, 'low');
  assert.equal(instance.transition.phase, 'settled');
  assert.equal(instance.transition.progress, 1);
  assert.equal(instance.root.getObjectByName('entry-glow'), undefined);
  assert.equal(instance.root.getObjectByName('entry-mat-shadow'), undefined);
  assert.equal(instance.root.getObjectByName('side-table-shadow'), undefined);
  assert.ok(instance.root.getObjectByName('exit-door'));
  assert.ok(instance.root.getObjectByName('counter'));

  const moved = instance.resolveIndoorMove(instance.entrance, { x: 0, z: -0.5 }, 0.32);
  assert.ok(moved.z < instance.entrance.z);
  const { pointLights } = countSceneLights(instance.scene);
  assert.equal(pointLights, 0);
});

test('fast round-trips and mid-transition interruptions never lock input, lose character, black-screen, or leak resources', t => {
  let now = 0;
  const controller = createVenueTransitionController({
    checkOutdoorSafe: (p) => ({ ...p, y: 10 }),
    now: () => now,
  });
  t.after(controller.dispose);

  const venue = VENUES[2]; // youlan-tea
  const entry = outsideOf(venue.door);

  for (let round = 0; round < 6; round++) {
    // Interruption 1: beginEnter -> cancelEnter
    const cancelledTicket = controller.beginEnter({ portalId: venue.portalId, position: entry, active: true });
    assert.ok(cancelledTicket);
    assert.equal(controller.cancelEnter(cancelledTicket), true);
    assert.equal(controller.state, 'outside');

    // Enter & interrupt mid-transition (before 280ms transition settles)
    const ticket = controller.beginEnter({ portalId: venue.portalId, position: entry, active: true });
    const instance = createVenueInstance(THREE, { venueId: venue.id });
    const tracked = trackSceneResources(instance.scene);

    const spawn = controller.completeEnter(ticket, instance, entry);
    assert.deepEqual(spawn, instance.entrance);
    assert.equal(controller.state, 'inside');
    assert.equal(controller.transition.phase, 'entering');

    // Input must NOT be locked during transition
    const moved = controller.moveIndoor({ x: 0.2, z: -0.3 }, 0.32);
    assert.ok(moved.x > spawn.x && moved.z < spawn.z, 'player movement must work immediately during transition');
    controller.update(0.05);

    // Move back near entrance and exit as soon as door cooldown passes (mid-transition!)
    controller.moveIndoor({ x: spawn.x - moved.x, z: spawn.z - moved.z }, 0.32);
    now += 501;
    const landing = controller.exit({ active: true });
    assert.ok(landing && Number.isFinite(landing.x) && Number.isFinite(landing.z), 'character landing must not be lost');
    assert.equal(controller.state, 'outside');
    assert.equal(instance.disposed, true);

    // Repeated dispose on already-disposed instance must be idempotent and release everything exactly once
    instance.dispose();
    instance.dispose();
    assert.equal(tracked.geometryDisposed, tracked.geometryTotal);
    assert.equal(tracked.materialDisposed, tracked.materialTotal);
    assert.equal(tracked.textureDisposed, tracked.textureTotal);
    assert.equal(instance.scene.children.length, 0);
    assert.equal(instance.root.children.length, 0);

    now += 501;
  }

  // Repeated controller.dispose() is idempotent
  controller.dispose();
  controller.dispose();
  assert.equal(controller.state, 'outside');
});

test('missing material / missing THREE constructor fallback handles degraded environments without throwing', t => {
  const minimalThree = {
    Scene: THREE.Scene,
    Group: THREE.Group,
    Color: THREE.Color,
    Mesh: THREE.Mesh,
    BoxGeometry: THREE.BoxGeometry,
    MeshBasicMaterial: THREE.MeshBasicMaterial,
    HemisphereLight: THREE.HemisphereLight,
    AmbientLight: THREE.AmbientLight,
    // Intentionally omit MeshStandardMaterial, PlaneGeometry, DataTexture
  };

  const pool = createSharedMaterialPool(minimalThree);
  const matInvalidColor = pool.get(undefined, { surface: 'unknown-surface' });
  assert.ok(matInvalidColor instanceof THREE.MeshBasicMaterial);
  const matMetal = pool.get(0x334455, { surface: 'metal' });
  assert.ok(matMetal instanceof THREE.MeshBasicMaterial);
  assert.equal(pool.get(0x334455, { surface: 'metal' }), matMetal, 'shared material pool must reuse identical keys');
  pool.dispose();
  pool.dispose();
  assert.equal(pool.disposed, true);

  const instance = createVenueInstance(minimalThree, { venueId: 'pozi-noodles' });
  assert.ok(instance.root.getObjectByName('exit-door'));
  assert.ok(instance.root.getObjectByName('entry-glow'));
  instance.update(0.15, instance.entrance);
  instance.dispose();
  instance.dispose();
  assert.equal(instance.disposed, true);
});

test('interior polish rejects PointLight and maps floor finishes accurately', () => {
  const root = new THREE.Group();
  const polish = createInteriorPolish(THREE, { root });
  assert.throws(
    () => polish.registerLight({ isPointLight: true, intensity: 1 }),
    /point light/i,
  );
  polish.dispose();
  polish.dispose();
  assert.equal(polish.disposed, true);

  assert.equal(resolveSurfaceForFloorFinish('herringbone-oak-floor', 'living-dining'), 'wood');
  assert.equal(resolveSurfaceForFloorFinish('warm-marble-tile', 'atrium'), 'stone');
  assert.equal(resolveSurfaceForFloorFinish('recessed-entry-mat', 'entry'), 'fabric');
});

test('static guard: venue-interior-polish and venue-runtime have zero requestAnimationFrame and zero PointLight', () => {
  for (const rel of ['../src/venue-interior-polish.mjs', '../src/venue-runtime.mjs']) {
    const src = fs.readFileSync(path.resolve(__dirname, rel), 'utf8');
    assert.doesNotMatch(src, /\brequestAnimationFrame\b/, `${rel} must not use requestAnimationFrame`);
    assert.doesNotMatch(src, /\bnew\s+THREE\.PointLight\b/, `${rel} must not construct PointLight`);
  }
});
