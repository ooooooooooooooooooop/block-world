import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createThirdPersonRig } from '../src/camera-rig.mjs';
import { createWorld, resolveWallSlideStep } from '../src/world.mjs';
import { fixture } from './helpers/city-route-world.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, '../src');

function setupCamera() {
  const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 500);
  return { camera, rig: createThirdPersonRig(camera) };
}

test('WP-5 overhead cap: instant clamp down on dt=0 and dt>0, smooth exponential recovery on exit, instant converge on dt=0 exit', () => {
  const { camera, rig } = setupCamera();
  const basePose = { x: 0, y: 0, z: 0, yaw: 0, pitch: -0.45, dt: 0, occluders: [] };

  // Open sky baseline height
  rig.update(basePose);
  const openY = camera.position.y;
  assert.ok(openY > 2.75, `expected open-sky camera height > 2.75m, got ${openY}`);

  // 1) Enter 2.75m overhead roof with dt=0: instant clamp below 2.75m
  const lowRoof = new THREE.Mesh(new THREE.BoxGeometry(12, 0.3, 12), new THREE.MeshBasicMaterial());
  lowRoof.position.set(0, 2.9, 0); // bottom at y = 2.75
  lowRoof.updateWorldMatrix(true, true);
  const underEv = rig.update({ ...basePose, dt: 0, occluders: [lowRoof] });
  assert.equal(underEv.underOverhead, true);
  assert.ok(camera.position.y < 2.75, `expected instant clamp < 2.75m, got ${camera.position.y}`);
  const clampedY = camera.position.y;

  // 2) Exit roof with dt > 0: smooth monotonic rise toward openY (no 1-frame snap)
  const samples = [];
  for (let i = 0; i < 60; i++) {
    const ev = rig.update({ ...basePose, dt: 1 / 60, occluders: [] });
    assert.equal(ev.underOverhead, false);
    samples.push(camera.position.y);
  }
  assert.ok(samples[0] > clampedY, `first recovery frame should rise above clampedY (${samples[0]} vs ${clampedY})`);
  assert.ok(samples[0] < openY - 0.05, `first recovery frame should not snap immediately to openY (${samples[0]} vs ${openY})`);
  for (let i = 1; i < samples.length; i++) {
    assert.ok(samples[i] >= samples[i - 1] - 1e-6, `recovery must be monotonically non-decreasing at step ${i}`);
  }
  assert.ok(Math.abs(samples[samples.length - 1] - openY) < 0.01, `camera should converge to openY (${samples[samples.length - 1]} vs ${openY})`);

  // 3) Re-enter low roof with dt > 0: still clamps down instantaneously (zero penetration)
  rig.update({ ...basePose, dt: 1 / 60, occluders: [lowRoof] });
  assert.ok(camera.position.y < 2.75, `re-entry with dt>0 must clamp immediately, got ${camera.position.y}`);

  // 4) Exit roof with dt = 0: preserves instant dt=0 convergence semantics
  rig.update({ ...basePose, dt: 0, occluders: [] });
  assert.ok(Math.abs(camera.position.y - openY) < 1e-4, `dt=0 exit should converge immediately (${camera.position.y} vs ${openY})`);
});

test('WP-5 wall slide residual tangential velocity: probes 0.25*moveDt safely, attenuates velocity without forcing position when blocked', () => {
  // Wall along z = 0 (open for z < 0), plus a side pillar blocking x >= -0.005.
  // From x = -0.04, z = -0.05 moving toward nx = 0.04, nz = 0.05 (moveDt = 0.05):
  // - Primary tangent scales [1, 0.75, 0.5] land at x = 0.04, 0.02, 0.00 (all >= -0.005, blocked).
  // - Corner deflection rotates into z >= 0 or x >= -0.005 (blocked).
  // - Residual 0.25*moveDt tangent probe lands at x = -0.04 + 0.08 * 0.25 = -0.02 (and -0.02 + 0.004 = -0.016 < -0.005), clear!
  const wallClearance = (_x, z) => -z;
  const residualClearMoveIssue = (x, z) => (
    z >= -0.0001 || x >= -0.005 ? { code: 'building-collision' } : null
  );
  const residualSlid = resolveWallSlideStep({
    x: -0.04, z: -0.05, nx: 0.04, nz: 0.05, moveDt: 0.05,
    issueCode: 'building-collision',
    clearance: wallClearance,
    moveIssue: residualClearMoveIssue,
  });
  assert.equal(residualSlid.slid, true);
  assert.equal(residualSlid.reason, 'tangent-residual');
  assert.ok(residualSlid.x > -0.04 && residualSlid.x < -0.005, `unexpected residualSlid.x=${residualSlid.x}`);
  assert.ok(residualSlid.z < 0, 'residual slide must not penetrate wall');

  // Fully trapped in tight corner: must NOT force position, only return attenuated tangential velocity
  const trappedMoveIssue = (x, z) => (
    z >= -0.0001 || x >= -0.039 ? { code: 'building-collision' } : null
  );
  const trapped = resolveWallSlideStep({
    x: -0.04, z: -0.05, nx: 0.04, nz: 0.05, moveDt: 0.05,
    issueCode: 'building-collision',
    clearance: wallClearance,
    moveIssue: trappedMoveIssue,
  });
  assert.equal(trapped.slid, false);
  assert.equal(trapped.reason, 'blocked');
  assert.equal(trapped.x, -0.04);
  assert.equal(trapped.z, -0.05);
  assert.ok(trapped.vx > 0 && trapped.vx < (0.08 / 0.05), `expected attenuated tangential vx, got ${trapped.vx}`);
  assert.equal(trapped.vz, 0);
});

test('WP-5 real 3D jump: releasing Space mid-air keeps jumpAllowed active and lands cleanly with synced groundY', async (t) => {
  const { options } = fixture(t);
  const size = 128;
  const resolution = 17;
  const heights = new Array(resolution * resolution).fill(10);
  // Raise northern terrace (z <= 56) to 10.6m
  for (let row = 0; row < resolution; row++) {
    const z = (row / (resolution - 1)) * size;
    if (z <= 56) {
      for (let col = 0; col < resolution; col++) {
        heights[row * resolution + col] = 10.6;
      }
    }
  }
  const terrain = { size, resolution, heights };
  const chunk = { key: '0_0', ix: 0, iz: 0, terrain, roads: [], buildings: [], water: [] };
  const world = await createWorld({
    canvas: options.canvas,
    rendererFactory: options.rendererFactory,
    sourceModelFactory: options.sourceModelFactory,
    manifest: { schemaVersion: 1, chunkSize: size, start: { x: 64, z: 64 }, chunks: { '0_0': chunk } },
  });
  t.after(world.dispose);

  const dt = 1 / 60;
  let frame = 0;

  // 1) Standing in-place jump (!moving while airborne + justLanded support verification)
  world.update(dt, { forward: 0, jump: true }, false, ++frame);
  let sawAirborne = false;
  for (let i = 0; i < 60; i++) {
    world.update(dt, { forward: 0, jump: false }, false, ++frame);
    const s = world.getState();
    if (s.y > s.groundY + 0.2) sawAirborne = true;
  }
  assert.ok(sawAirborne, 'in-place jump must lift above groundY');
  const afterInPlace = world.getState();
  assert.equal(afterInPlace.groundHit, true);
  assert.ok(Math.abs(afterInPlace.y - afterInPlace.groundY) < 1e-5, 'in-place jump must land cleanly on groundY');

  // 2) Running jump onto raised terrace with Space released immediately after takeoff
  world.update(dt, { forward: 1, run: true, jump: true }, false, ++frame);
  for (let i = 0; i < 70; i++) {
    world.update(dt, { forward: 1, run: true, jump: false }, false, ++frame);
  }
  for (let i = 0; i < 10; i++) {
    world.update(dt, { forward: 0, jump: false }, false, ++frame);
  }

  const endState = world.getState();
  assert.equal(endState.blocked, null, `expected unblocked forward jump, got ${JSON.stringify(endState.blocked)}`);
  assert.equal(endState.groundHit, true);
  assert.ok(endState.z < 60, `expected forward progress onto ramp/terrace, got z=${endState.z.toFixed(3)}`);
  assert.ok(endState.groundY > 10.15, `expected groundY to rise onto terrace, got groundY=${endState.groundY.toFixed(3)}`);
  assert.ok(Math.abs(endState.y - endState.groundY) < 1e-5, 'player.y must match synced groundY after landing');
});

test('WP-5 source contract: jumpAllowed widens to airborne arc, landing standingSupport wired, regex locks intact', () => {
  const worldSrc = fs.readFileSync(path.join(SRC_DIR, 'world.mjs'), 'utf8');
  const camSrc = fs.readFileSync(path.join(SRC_DIR, 'camera-rig.mjs'), 'utf8');

  // Regex locks from v085-gait-jump-detour.test.mjs must remain character-identical
  assert.match(worldSrc, /player\.jumpVelocity=5\.8;/);
  assert.match(worldSrc, /const jumpGravity = player\.jumpVelocity > 0 \? 15\.5 : 20\.0;/);
  // WP-5 jumpAllowed & landing standingSupport contracts
  assert.match(worldSrc, /const jumpAllowed = player\.jumpOffset > 0 \|\| command\.jump;/);
  assert.match(worldSrc, /const justLanded = prevJumpOffset > 0 && player\.jumpOffset === 0;/);
  assert.match(worldSrc, /if \(justLanded \|\| \(player\.jumpOffset > 0 && !moving\)\)/);
  // WP-5 camera overheadCapY cross-frame recovery state
  assert.match(camSrc, /overheadCapY = null/);
  assert.match(camSrc, /1 - Math\.exp\(-8 \* dt\)/);
});
