import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  makeBlockPerson,
  CHARACTER_BODY,
  CHARACTER_PART_BUDGET,
  CHARACTER_SURFACE_PART_LIMITS,
} from '../src/character.mjs';
import { PLAYER_APPEARANCE_OPTIONS } from '../src/player-appearance.mjs';
import { createPixelPalette } from '../src/pixel-surfaces.mjs';
import {
  createThirdPersonRig,
  createPassageCameraClearance,
  snapshotCameraOccluders,
} from '../src/camera-rig.mjs';
import {
  findFirstOpaqueHit,
  clearCameraRayIndexCache,
  isPointNearMeshAabb,
} from '../src/camera-ray-index.mjs';
import { createCityLighting, CITY_LIGHTING } from '../src/city-lighting.mjs';
import { createEnvironmentLighting } from '../src/environment-lighting.mjs';
import { createCityMaterialLibrary } from '../src/city-materials.mjs';
import { resolveArtProfileConfig, NEXT_GEN4_PROFILE_ID } from '../src/art-profile.mjs';

function collectMeshes(root) {
  const meshes = [];
  root.traverse((node) => { if (node.isMesh) meshes.push(node); });
  return meshes;
}

function disposePerson(root) {
  const meshes = collectMeshes(root);
  for (const m of meshes) m.geometry.dispose();
  for (const mat of new Set(meshes.map((m) => m.material))) mat.dispose();
}

test('R9-E character: all 6 hair styles cover the back of the head without bald block gaps, keep nape skin and clear face', () => {
  const surfaces = createPixelPalette();
  const raycaster = new THREE.Raycaster();
  const headCenterY = CHARACTER_BODY.crownY - CHARACTER_BODY.headHeight / 2;

  for (let hairStyle = 0; hairStyle < PLAYER_APPEARANCE_OPTIONS.hairStyle.length; hairStyle++) {
    const styleName = PLAYER_APPEARANCE_OPTIONS.hairStyle[hairStyle];
    const person = makeBlockPerson({
      surfaces,
      legacyBody: true,
      playerAppearance: { hairStyle },
    });
    const { root } = person;
    root.updateMatrixWorld(true);
    const meshes = collectMeshes(root);
    const head = root.getObjectByName('head');
    const hairMeshes = meshes.filter((m) => m.name.startsWith('hair-'));
    assert.ok(head, `${styleName}: head mesh exists`);
    assert.ok(hairMeshes.length >= 3, `${styleName}: has hair parts`);
    assert.ok(meshes.length <= CHARACTER_PART_BUDGET, `${styleName}: within total part budget`);
    assert.ok(hairMeshes.length <= CHARACTER_SURFACE_PART_LIMITS.hair, `${styleName}: within hair surface budget`);
    assert.equal(root.getObjectsByProperty('isPointLight', true).length, 0);

    const headBox = new THREE.Box3().setFromObject(head);
    const maxHairBackZ = Math.max(...hairMeshes.map((m) => new THREE.Box3().setFromObject(m).max.z));
    assert.ok(
      maxHairBackZ >= headBox.max.z + 0.008,
      `${styleName}: back hair (${maxHairBackZ.toFixed(4)}) must protrude cleanly behind head (${headBox.max.z.toFixed(4)})`,
    );

    // Sample a rear grid across the occipital zone (y in [headCenterY - 0.03, headCenterY + 0.11], x in [-0.07, 0.07]).
    const targets = [head, ...hairMeshes];
    for (const x of [-0.068, -0.034, 0, 0.034, 0.068]) {
      for (const dy of [-0.03, 0.0, 0.04, 0.08, 0.11]) {
        raycaster.set(new THREE.Vector3(x, headCenterY + dy, 0.5), new THREE.Vector3(0, 0, -1));
        const hits = raycaster.intersectObjects(targets, false);
        assert.ok(hits.length > 0, `${styleName}: rear ray (${x}, ${dy}) hits head/hair`);
        assert.ok(
          hits[0].object.name.startsWith('hair-'),
          `${styleName}: rear ray at x=${x}, dy=${dy} hit ${hits[0].object.name} instead of hair`,
        );
      }
    }

    // Lower nape (below hairline) remains intentionally exposed skin (offset for hanging ponytail tail).
    const napeSampleX = styleName === 'ponytail' ? -0.055 : 0;
    raycaster.set(new THREE.Vector3(napeSampleX, headCenterY - 0.105, 0.5), new THREE.Vector3(0, 0, -1));
    const napeHits = raycaster.intersectObjects(targets, false);
    assert.ok(napeHits.length > 0 && napeHits[0].object === head, `${styleName}: nape keeps natural skin exposure`);

    // Front face eye-level must not be occluded by hair.
    raycaster.set(new THREE.Vector3(0, CHARACTER_BODY.eyeY, -0.5), new THREE.Vector3(0, 0, 1));
    const faceHits = raycaster.intersectObjects(targets, false);
    assert.ok(faceHits.length > 0 && faceHits[0].object === head, `${styleName}: front face remains unobstructed`);

    disposePerson(root);
  }
  surfaces.dispose();
});

test('R9-E camera-ray-index: doubleSided option catches backface-culled interiors and cache clears cleanly', () => {
  const enclosedBox = new THREE.Mesh(
    new THREE.BoxGeometry(4, 4, 4),
    new THREE.MeshBasicMaterial({ side: THREE.FrontSide }),
  );
  enclosedBox.position.set(0, 2, 0);
  enclosedBox.updateWorldMatrix(true, true);

  // Origin inside a FrontSide box looking outward: default FrontSide misses, doubleSided hits inner wall.
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, 0, 1), 0, 5);
  assert.equal(findFirstOpaqueHit(ray, [enclosedBox]), null);
  const innerHit = findFirstOpaqueHit(ray, [enclosedBox], { doubleSided: true });
  assert.ok(innerHit, 'doubleSided ray must detect inner wall of FrontSide enclosure');
  assert.ok(Math.abs(innerHit.distance - 2) < 1e-4);

  assert.equal(isPointNearMeshAabb(enclosedBox, new THREE.Vector3(0, 2, 0), 0.1), true);
  assert.equal(isPointNearMeshAabb(enclosedBox, new THREE.Vector3(10, 2, 0), 0.1), false);

  assert.doesNotThrow(() => clearCameraRayIndexCache());
  const afterClear = findFirstOpaqueHit(ray, [enclosedBox], { doubleSided: true });
  assert.ok(afterClear && Math.abs(afterClear.distance - 2) < 1e-4);
});

test('R9-E camera-rig: prevents underside/sculpture overhang clipping, enters safeCloseView, and clears cache on zone transitions', () => {
  const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 6000);
  const rig = createThirdPersonRig(camera);
  const clearance = createPassageCameraClearance(camera);

  // 1) Overhang / sculpture block right above & behind player (simulating Orange Isle spawn overhead black block).
  const overhang = new THREE.Mesh(
    new THREE.BoxGeometry(6, 2, 6),
    new THREE.MeshBasicMaterial({ side: THREE.FrontSide }),
  );
  // Bottom of overhang sits at y = 1.65 (right above standing eye 1.611), enclosing camera boom when pitched up or close.
  overhang.position.set(0, 2.65, 2.5);
  overhang.updateWorldMatrix(true, true);

  const pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: -0.22, dt: 1 / 60 };
  const blockedState = rig.update({ ...pose, occluders: [overhang] });
  assert.equal(blockedState.blocked, true, 'overhead block must pull camera boom in');
  assert.ok(camera.position.z < 2.8, 'camera pulled clear of overhang');

  // 2) Tight enclosure triggers safeCloseView + hideAvatar immediately (fast pull-in), then eases out cleanly.
  const tightWall = new THREE.Mesh(
    new THREE.BoxGeometry(6, 6, 0.4),
    new THREE.MeshBasicMaterial({ side: THREE.FrontSide }),
  );
  tightWall.position.set(0, 2, 0.65);
  tightWall.updateWorldMatrix(true, true);
  const tight = rig.update({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, dt: 1 / 60, occluders: [tightWall] });
  assert.equal(tight.blocked, true);
  assert.equal(tight.safeCloseView, true);
  assert.equal(tight.hideAvatar, true);
  assert.ok(tight.solvedDistance < 0.45);

  // Eased release when obstruction clears.
  const step1 = rig.update({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, dt: 1 / 60, occluders: [] });
  assert.ok(step1.solvedDistance > tight.solvedDistance && step1.solvedDistance < step1.idealDistance);

  // 3) Third-person near-clip protection compresses camera.near when face is close.
  camera.position.set(0, 1.6, 0.42);
  clearance.setNear(1 / 60, { yaw: Math.PI, pitch: 0, occluders: [tightWall], thirdPerson: true });
  assert.ok(camera.near < 0.06 && camera.near >= 0.015, `expected compressed near, got ${camera.near}`);
  clearance.setNear(0, { reset: true });
  assert.equal(camera.near, 0.1);

  // 4) Door / zone transition clears obstruction cache cleanly.
  const root = new THREE.Group();
  root.add(tightWall);
  snapshotCameraOccluders(root);
  rig.update({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, dt: 1 / 60, occluders: [tightWall], zoneKey: 'outdoor' });
  const reused = rig.update({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, dt: 1 / 60, occluders: [tightWall], zoneKey: 'outdoor' });
  assert.equal(reused.queryReused, true);
  assert.equal(reused.cacheCleared, false);

  const transitioned = rig.update({
    x: 0, y: 0, z: 0, yaw: 0, pitch: 0, dt: 1 / 60,
    occluders: [tightWall], zoneKey: 'mall-interior', portalTransition: true,
  });
  assert.equal(transitioned.cacheCleared, true);
  assert.equal(transitioned.queryReused, false);
});

test('R9-E lighting: 03:45 deep night and 05:19 dawn lift crushed blacks while compressing sculpture highlights with zero PointLight', () => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  scene.fog = new THREE.Fog(0x000000, 600, 2100);
  const sun = new THREE.DirectionalLight();
  const renderer = { toneMappingExposure: 1 };
  const materials = createCityMaterialLibrary();
  const artProfile = resolveArtProfileConfig(NEXT_GEN4_PROFILE_ID, 'high');

  const lighting = createCityLighting(scene, sun, {
    renderer,
    materials,
    artProfile,
    initialHour: 3.75, // 03:45 deep night
    initialWeather: 'clear',
  });

  const deepNight = lighting.evidence().resolvedLights;
  const groundNightColor = new THREE.Color(deepNight.hemiGroundHex);
  // 03:45 deep night must lift hemisphere fill out of crushed black without bleaching the sky.
  assert.ok(deepNight.hemiIntensity >= 0.74 && deepNight.hemiIntensity <= 1.05, `03:45 hemi=${deepNight.hemiIntensity}`);
  assert.ok(groundNightColor.r > 0.035 && groundNightColor.g > 0.045, 'night ground bounce keeps green/red channel readability');
  assert.ok(deepNight.exposure <= 1.07, `night exposure compressed to prevent sculpture blow-out: ${deepNight.exposure}`);

  // 05:19 dawn (near zero direct sunlight) must stay readable instead of crushing road/clothing to black.
  lighting.setTimeOfDay(5 + 19 / 60, 'clear');
  const dawn = lighting.evidence().resolvedLights;
  assert.ok(dawn.hemiIntensity >= 0.65, `05:19 dawn hemi=${dawn.hemiIntensity}`);

  // 12:00 noon stays bright and unaffected by night highlight compression.
  lighting.setTimeOfDay(12, 'clear');
  const noon = lighting.evidence().resolvedLights;
  assert.ok(noon.sunIntensity > deepNight.sunIntensity * 4, 'noon key light remains much brighter than night');

  // Base CITY_LIGHTING.night constants aligned with R22 night ambient floor (0.26).
  assert.equal(CITY_LIGHTING.night.hemi, 0.26);
  assert.equal(CITY_LIGHTING.night.key, 0.15);

  // Environment lighting modulates full-night additive light pool shoulder while keeping facade glow and zero PointLights.
  const envParent = new THREE.Group();
  scene.add(envParent);
  let lastFacadeGlow = null;
  const envLighting = createEnvironmentLighting(envParent, {
    setFacadeGlow: (v) => { lastFacadeGlow = v; },
  });
  envLighting.setLightingSample({ time: 'sunset', glow: { lamp: 0.25, facade: 0.35 } });
  assert.equal(envLighting.evidence().lampGlow, 0.25);
  assert.equal(lastFacadeGlow, 0.35);

  envLighting.setLightingSample({ time: 'night', glow: { lamp: 1, facade: 1 } });
  const nightEnv = envLighting.evidence();
  assert.ok(nightEnv.lampGlow > 0.85 && nightEnv.lampGlow < 0.95, `soft night lamp shoulder=${nightEnv.lampGlow}`);
  assert.equal(nightEnv.facadeGlow, 1);
  assert.equal(lastFacadeGlow, 1);
  assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);

  envLighting.dispose();
  lighting.dispose();
  materials.dispose();
});

test('WP-V0814-01: blue-hour 18:59->19:00 and 05:29->05:30 environment lighting transitions smoothly without hard jump', () => {
  const parent = new THREE.Group();
  let lastFacade = 0;
  const envLighting = createEnvironmentLighting(parent, {
    setFacadeGlow: (v) => { lastFacade = v; },
  });
  envLighting.setDistrict('pozi-street');
  const hotEmitter = { id: 'lamp-1', x: 2, y: 3, z: 2, surfaceY: 0, range: 14, intensity: 320, color: 0xffffff };
  const player = { x: 0, y: 0, z: 0, groundY: 0 };

  const sampleAt = (hour) => {
    const t = hour >= 18.5 && hour <= 19.0
      ? (hour - 18.5) / 0.5
      : hour >= 5.0 && hour <= 5.5
        ? 1 - (hour - 5.0) / 0.5
        : (hour >= 19.0 || hour <= 5.0 ? 1 : 0);
    const smooth = t * t * (3 - 2 * t);
    return {
      time: hour >= 19.0 || hour < 5.0 ? 'night' : 'sunset',
      palette: { nightWeight: smooth },
      glow: { lamp: 0.92, facade: 0.9 },
    };
  };

  // Dusk boundary: 18:59 vs 19:00
  envLighting.setLightingSample(sampleAt(18 + 59 / 60));
  envLighting.update(player, [hotEmitter]);
  const duskPre = envLighting.evidence();
  const duskPreFacade = lastFacade;

  envLighting.setLightingSample(sampleAt(19.0));
  envLighting.update(player, [hotEmitter]);
  const duskPost = envLighting.evidence();
  const duskPostFacade = lastFacade;

  assert.ok(Math.abs(duskPost.lampGlow - duskPre.lampGlow) < 0.02, `18:59->19:00 lampGlow jump=${Math.abs(duskPost.lampGlow - duskPre.lampGlow)}`);
  assert.ok(Math.abs(duskPostFacade - duskPreFacade) < 0.02, `18:59->19:00 facadeGlow jump=${Math.abs(duskPostFacade - duskPreFacade)}`);
  assert.ok(duskPre.nightFactor > 0.99 && duskPost.nightFactor === 1);

  // Dawn boundary: 05:29 vs 05:30
  envLighting.setLightingSample(sampleAt(5 + 29 / 60));
  envLighting.update(player, [hotEmitter]);
  const dawnPre = envLighting.evidence();
  const dawnPreFacade = lastFacade;

  envLighting.setLightingSample(sampleAt(5.5));
  envLighting.update(player, [hotEmitter]);
  const dawnPost = envLighting.evidence();
  const dawnPostFacade = lastFacade;

  assert.ok(Math.abs(dawnPost.lampGlow - dawnPre.lampGlow) < 0.02, `05:29->05:30 lampGlow jump=${Math.abs(dawnPost.lampGlow - dawnPre.lampGlow)}`);
  assert.ok(Math.abs(dawnPostFacade - dawnPreFacade) < 0.02, `05:29->05:30 facadeGlow jump=${Math.abs(dawnPostFacade - dawnPreFacade)}`);
  assert.equal(dawnPost.nightFactor, 0);
  assert.equal(dawnPost.accentPoolCount, 0);

  // Quantized nightFactor cache stability: sub-0.0004 drift hits cache, 0.005 drift invalidates
  const emitters = [hotEmitter];
  envLighting.setLightingSample({ time: 'sunset', palette: { nightWeight: 0.5 }, glow: { lamp: 0.9, facade: 0.8 } });
  envLighting.update(player, emitters);
  const midEv1 = envLighting.evidence();
  const lamp1 = midEv1.selected.find((e) => e.id === 'lamp-1');
  assert.ok(lamp1, 'expected lamp-1 in selected emitters at nightWeight=0.5');

  envLighting.setLightingSample({ time: 'sunset', palette: { nightWeight: 0.5002 }, glow: { lamp: 0.9, facade: 0.8 } });
  envLighting.update(player, emitters);
  const midEv2 = envLighting.evidence();
  const lamp2 = midEv2.selected.find((e) => e.id === 'lamp-1');
  assert.equal(midEv2.accentPoolCount, midEv1.accentPoolCount);
  assert.equal(lamp2?.intensity, lamp1.intensity, 'sub-0.0004 drift must hit quantized cache without re-synthesizing intensity');

  envLighting.setLightingSample({ time: 'sunset', palette: { nightWeight: 0.505 }, glow: { lamp: 0.9, facade: 0.8 } });
  envLighting.update(player, emitters);
  const midEv3 = envLighting.evidence();
  const lamp3 = midEv3.selected.find((e) => e.id === 'lamp-1');
  assert.ok(lamp3 && lamp3.intensity < lamp1.intensity, '0.005 drift must invalidate quantized cache and recompute clamped intensity');
  assert.equal(parent.getObjectsByProperty('isPointLight', true).length, 0);

  envLighting.dispose();
});
