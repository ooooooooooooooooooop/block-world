import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  evaluateCameraLivingFeel,
  createThirdPersonRig,
  createWalkingStride,
  STEP_METRES,
} from '../src/camera-rig.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('walking stroll produces gentle anti-dizzy footstep bob (<= 0.035m) and subtle sway', () => {
  let maxBob = 0;
  let maxSway = 0;
  let minBob = 0;
  for (let i = 0; i < 120; i++) {
    const timeSec = i * 0.03;
    const feel = evaluateCameraLivingFeel({
      speedMps: 1.45,
      mode: 'walk',
      idleSec: 0,
      timeSec,
      nearWaterfront: false,
      reducedMotion: false,
    });
    assert.ok(Math.abs(feel.bobOffsetY) <= 0.035, `bob ${feel.bobOffsetY} exceeded 0.035m`);
    assert.ok(Math.abs(feel.swayOffsetX) <= 0.018, `sway ${feel.swayOffsetX} exceeded 0.018m`);
    assert.ok(feel.fovDeltaDeg >= 0 && feel.fovDeltaDeg <= 7.5);
    assert.equal(feel.horizonLiftDeg, 0);
    maxBob = Math.max(maxBob, feel.bobOffsetY);
    minBob = Math.min(minBob, feel.bobOffsetY);
    maxSway = Math.max(maxSway, Math.abs(feel.swayOffsetX));
  }
  assert.ok(maxBob > 0.008 && maxBob <= 0.035, `expected noticeable gentle walk bob, got ${maxBob}`);
  assert.ok(minBob < -0.008 && minBob >= -0.035, `expected symmetric walk bob, got ${minBob}`);
  assert.ok(maxSway > 0.003 && maxSway <= 0.018, `expected gentle walk sway, got ${maxSway}`);

  // Even fast sprint remains strictly clamped within 0.035m
  for (let i = 0; i < 60; i++) {
    const sprint = evaluateCameraLivingFeel({
      speedMps: 6.5,
      mode: 'run',
      timeSec: i * 0.025,
    });
    assert.ok(Math.abs(sprint.bobOffsetY) <= 0.035);
  }
});

test('running, cycling, e-bike and driving smoothly expand FOV within [0, 7.5] deg', () => {
  const walkCalm = evaluateCameraLivingFeel({ speedMps: 1.2, mode: 'walk', timeSec: 1.0 });
  const runFast = evaluateCameraLivingFeel({ speedMps: 5.5, mode: 'run', timeSec: 1.0 });
  const bikeCruise = evaluateCameraLivingFeel({ speedMps: 6.5, mode: 'bike', timeSec: 1.0 });
  const ebikeCruise = evaluateCameraLivingFeel({ speedMps: 9.5, mode: 'ebike', timeSec: 1.0 });
  const carFast = evaluateCameraLivingFeel({ speedMps: 18.0, mode: 'car', timeSec: 1.0 });
  const extremeSpeed = evaluateCameraLivingFeel({ speedMps: 90.0, mode: 'car', nearWaterfront: true, timeSec: 1.0 });

  assert.equal(walkCalm.fovDeltaDeg, 0);
  assert.ok(runFast.fovDeltaDeg > 2.5 && runFast.fovDeltaDeg <= 4.5);
  assert.ok(bikeCruise.fovDeltaDeg > 3.0 && bikeCruise.fovDeltaDeg <= 5.5);
  assert.ok(ebikeCruise.fovDeltaDeg > 5.0 && ebikeCruise.fovDeltaDeg <= 6.6);
  assert.equal(carFast.fovDeltaDeg, 7.5);
  assert.equal(extremeSpeed.fovDeltaDeg, 7.5);

  // Monotonic progression across speeds for ebike mode
  let prev = -1;
  for (const speedMps of [0, 1.5, 3, 5, 7, 9, 12, 20]) {
    const { fovDeltaDeg } = evaluateCameraLivingFeel({ speedMps, mode: 'ebike', timeSec: 0.5 });
    assert.ok(fovDeltaDeg >= prev, `non-monotonic FOV at ${speedMps} m/s: ${fovDeltaDeg} < ${prev}`);
    assert.ok(fovDeltaDeg >= 0 && fovDeltaDeg <= 7.5);
    prev = fovDeltaDeg;
  }
});

test('standing idle >= 1.5s introduces subtle natural breathing while < 1.5s stays still', () => {
  const beforeIdle = evaluateCameraLivingFeel({ speedMps: 0, mode: 'walk', idleSec: 1.2, timeSec: 1.13 });
  assert.equal(beforeIdle.bobOffsetY, 0);
  assert.equal(beforeIdle.swayOffsetX, 0);

  let peakBreathY = 0;
  for (let i = 0; i < 80; i++) {
    const feel = evaluateCameraLivingFeel({
      speedMps: 0,
      mode: 'walk',
      idleSec: 3.2,
      timeSec: i * 0.1,
    });
    assert.ok(Math.abs(feel.bobOffsetY) <= 0.01, `idle breath too large: ${feel.bobOffsetY}`);
    assert.ok(Math.abs(feel.swayOffsetX) <= 0.005);
    peakBreathY = Math.max(peakBreathY, Math.abs(feel.bobOffsetY));
  }
  assert.ok(peakBreathY > 0.004, `expected subtle breathing motion, got ${peakBreathY}`);

  // Already active right at idleSec = 1.5
  const onset = evaluateCameraLivingFeel({ speedMps: 0, mode: 'walk', idleSec: 1.5, timeSec: 1.136 });
  assert.ok(Math.abs(onset.bobOffsetY) > 0.001);
});

test('nearWaterfront gently lifts horizon for expansive Xiangjiang framing', () => {
  const inland = evaluateCameraLivingFeel({ speedMps: 2.0, mode: 'walk', nearWaterfront: false, timeSec: 0.5 });
  const riverWalk = evaluateCameraLivingFeel({ speedMps: 1.5, mode: 'walk', nearWaterfront: true, timeSec: 0.5 });
  const riverRide = evaluateCameraLivingFeel({ speedMps: 10.0, mode: 'ebike', nearWaterfront: true, timeSec: 0.5 });

  assert.equal(inland.horizonLiftDeg, 0);
  assert.ok(riverWalk.horizonLiftDeg > 1.2 && riverWalk.horizonLiftDeg <= 2.6);
  assert.ok(riverRide.horizonLiftDeg > riverWalk.horizonLiftDeg && riverRide.horizonLiftDeg <= 2.6);
});

test('reducedMotion strictly zeroes bob and sway and gently converges FOV', () => {
  const scenarios = [
    { speedMps: 1.5, mode: 'walk', timeSec: 0.4 },
    { speedMps: 5.0, mode: 'run', timeSec: 0.7 },
    { speedMps: 8.5, mode: 'ebike', timeSec: 1.2 },
    { speedMps: 18.0, mode: 'car', nearWaterfront: true, timeSec: 2.3 },
    { speedMps: 0, mode: 'walk', idleSec: 4.0, timeSec: 1.1 },
  ];
  for (const s of scenarios) {
    const feel = evaluateCameraLivingFeel({ ...s, reducedMotion: true });
    assert.strictEqual(feel.bobOffsetY, 0);
    assert.strictEqual(feel.swayOffsetX, 0);
    assert.ok(feel.fovDeltaDeg >= 0 && feel.fovDeltaDeg <= 1.8, `reducedMotion FOV too high: ${feel.fovDeltaDeg}`);
  }

  // Walking stride helper also honors reducedMotion
  const stride = createWalkingStride();
  stride.advance(STEP_METRES * 0.4, 0.25, () => {});
  const normalOffset = stride.offset(true);
  assert.ok(Math.abs(normalOffset.vertical) > 0 || Math.abs(normalOffset.lateral) > 0);
  const reducedOffset = stride.offset(true, { reducedMotion: true });
  assert.deepEqual(reducedOffset, { vertical: 0, lateral: 0 });
});

test('invalid and non-finite inputs safely zero without NaN, Infinity, or -0', () => {
  const cases = [
    undefined,
    null,
    'invalid',
    { speedMps: NaN, idleSec: Infinity, timeSec: -Infinity, mode: null },
    { speedMps: -10, idleSec: -5, timeSec: NaN, mode: 'unknown-mode', nearWaterfront: false },
    { speedMps: Infinity, idleSec: NaN, timeSec: null, mode: 123 },
  ];
  for (const input of cases) {
    const res = evaluateCameraLivingFeel(input);
    for (const [key, val] of Object.entries(res)) {
      assert.ok(Number.isFinite(val), `${key} must be finite, got ${val}`);
      assert.ok(!Object.is(val, -0), `${key} must not be -0`);
    }
    assert.equal(res.fovDeltaDeg, 0);
    assert.equal(res.bobOffsetY, 0);
    assert.equal(res.swayOffsetX, 0);
    assert.equal(res.horizonLiftDeg, 0);
  }
});

test('createThirdPersonRig safely integrates livingFeel with smooth FOV and keeps legacy path intact', () => {
  const camLegacy = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 6000);
  const rigLegacy = createThirdPersonRig(camLegacy);
  const pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, dt: 1 / 60 };
  const legacyEvidence = rigLegacy.update(pose);
  assert.equal(camLegacy.fov, 65);
  assert.equal('livingFeel' in legacyEvidence, false);

  const camFeel = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 6000);
  const rigFeel = createThirdPersonRig(camFeel);
  const ridingFeel = { speedMps: 10, mode: 'ebike', timeSec: 0.4, nearWaterfront: true, reducedMotion: false };
  const firstStep = rigFeel.update({ ...pose, livingFeel: ridingFeel, baseFov: 65, dt: 1 / 60 });
  assert.ok(firstStep.livingFeel.fovDeltaDeg > 5);
  assert.ok(camFeel.fov > 65 && camFeel.fov < 65 + firstStep.livingFeel.fovDeltaDeg, 'FOV eases smoothly when dt > 0');

  // After sufficient time, FOV converges smoothly to baseFov + fovDeltaDeg
  for (let i = 0; i < 90; i++) {
    rigFeel.update({ ...pose, livingFeel: ridingFeel, baseFov: 65, dt: 1 / 60 });
  }
  assert.ok(Math.abs(camFeel.fov - (65 + firstStep.livingFeel.fovDeltaDeg)) < 0.01);

  // Waterfront horizon lift tilts camera view slightly upward compared to legacy flat pose
  const feelDir = camFeel.getWorldDirection(new THREE.Vector3());
  const legacyDir = camLegacy.getWorldDirection(new THREE.Vector3());
  assert.ok(feelDir.y > legacyDir.y, `expected waterfront horizon lift: ${feelDir.y} vs ${legacyDir.y}`);

  // Photo mode stays steady and ignores livingFeel bob/FOV shifts
  const camPhoto = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 6000);
  const rigPhoto = createThirdPersonRig(camPhoto);
  rigPhoto.update({ ...pose, photo: true, livingFeel: ridingFeel, baseFov: 65, dt: 0 });
  assert.equal(camPhoto.fov, 65);
  assert.ok(Math.abs(camPhoto.position.z - 9) < 1e-10);

  // Reset clears smoothed FOV state
  rigFeel.reset();
  rigFeel.update({ ...pose, livingFeel: { speedMps: 0, mode: 'walk', timeSec: 0 }, baseFov: 65, dt: 0 });
  assert.equal(camFeel.fov, 65);
});

test('camera-rig.mjs obeys product constitution: zero PointLight and zero requestAnimationFrame', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/camera-rig.mjs'), 'utf8');
  assert.equal(/PointLight/.test(source), false, 'camera-rig.mjs must not add PointLight');
  assert.equal(/requestAnimationFrame/.test(source), false, 'camera-rig.mjs must not use requestAnimationFrame');
});

test('world.mjs wires reducedMotion/weather to stepUniversalVehicle and evaluateCameraLivingFeel to cameraRig.update', () => {
  const worldSource = fs.readFileSync(path.join(__dirname, '../src/world.mjs'), 'utf8');
  assert.match(
    worldSource,
    /import\s*\{[^}]*\bevaluateCameraLivingFeel\b[^}]*\}\s*from\s*['"]\.\/camera-rig\.mjs['"]/,
    'world.mjs must import evaluateCameraLivingFeel from ./camera-rig.mjs',
  );
  assert.match(
    worldSource,
    /stepUniversalVehicle\([\s\S]{0,240}\bweather\b[\s\S]{0,240}\breducedMotion\b/,
    'world.mjs must pass weather and reducedMotion into stepUniversalVehicle',
  );
  assert.match(
    worldSource,
    /evaluateCameraLivingFeel\(/,
    'world.mjs must evaluate camera living feel during gameplay',
  );
  assert.match(
    worldSource,
    /cameraRig\.update\(\{[\s\S]{0,260}\blivingFeel\b[\s\S]{0,120}\bbaseFov\b/,
    'world.mjs must forward livingFeel and baseFov into cameraRig.update',
  );
});
