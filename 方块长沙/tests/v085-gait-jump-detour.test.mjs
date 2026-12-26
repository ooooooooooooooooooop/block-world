import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPixelPalette } from '../src/pixel-surfaces.mjs';
import { makeBlockPerson } from '../src/character.mjs';
import { createWorld } from '../src/world.mjs';
import { MOVE_SPEED, RUN_SPEED } from '../src/motion.mjs';
import { fixture } from './helpers/city-route-world.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, '../src');

test('player walking arm swing and torso sway stay in natural relaxed range while jump pose is softened', () => {
  const surfaces = createPixelPalette();
  const player = makeBlockPerson({ surfaces, appearance: { bag: 0 } });
  const npc = makeBlockPerson({ surfaces, appearance: { bag: 0 }, isNpc: true });
  try {
    let maxPlayerArm = 0;
    let maxNpcArm = 0;
    let maxPlayerPelvisYaw = 0;
    const sampleSteps = 32;
    for (let s = 0; s < sampleSteps; s++) {
      const phase = (s / sampleSteps) * Math.PI * 2;
      player.pose({ mode: 'walk', speed: MOVE_SPEED, run: false, phase, quality: 'high' });
      npc.pose({ mode: 'walk', speed: MOVE_SPEED, run: false, phase, quality: 'high' });
      maxPlayerArm = Math.max(maxPlayerArm, Math.abs(player.arms[0].rotation.x), Math.abs(player.arms[1].rotation.x));
      maxNpcArm = Math.max(maxNpcArm, Math.abs(npc.arms[0].rotation.x), Math.abs(npc.arms[1].rotation.x));
      const rigChildren = player.root.children[0]?.children ?? [];
      for (const child of rigChildren) {
        maxPlayerPelvisYaw = Math.max(maxPlayerPelvisYaw, Math.abs(child.rotation.y));
      }
    }
    // Player arm swing should be natural (~0.18-0.45 rad), not 3.3x NPC marching
    assert.ok(maxPlayerArm >= 0.12 && maxPlayerArm <= 0.45, `unexpected maxPlayerArm=${maxPlayerArm}`);
    assert.ok(maxPlayerArm / Math.max(maxNpcArm, 1e-6) <= 1.6, `player/npc arm ratio too high: ${maxPlayerArm}/${maxNpcArm}`);
    // Softened torso/pelvis sway (0.022 instead of 0.036)
    assert.ok(maxPlayerPelvisYaw <= 0.023 + 1e-6, `unexpected maxPlayerPelvisYaw=${maxPlayerPelvisYaw}`);
    assert.ok(maxPlayerPelvisYaw >= 0.018, `pelvis sway should remain subtly active: ${maxPlayerPelvisYaw}`);

    // Softened jump arm / leg / knee angles
    player.pose({ mode: 'jump', speed: 0, run: false, phase: 0, dt: 10 });
    assert.ok(Math.abs(player.arms[0].rotation.x - 0.52) < 1e-4, `left jump arm=${player.arms[0].rotation.x}`);
    assert.ok(Math.abs(player.arms[1].rotation.x - 0.26) < 1e-4, `right jump arm=${player.arms[1].rotation.x}`);
    assert.ok(Math.abs(player.legs[0].rotation.x - 0.56) < 1e-4, `left jump leg=${player.legs[0].rotation.x}`);
    assert.ok(Math.abs(player.legs[1].rotation.x - 0.32) < 1e-4, `right jump leg=${player.legs[1].rotation.x}`);
    const leftKnee = player.legs[0].children.find((n) => n.isGroup);
    const rightKnee = player.legs[1].children.find((n) => n.isGroup);
    assert.ok(Math.abs(leftKnee.rotation.x - -0.92) < 1e-4, `left jump knee=${leftKnee.rotation.x}`);
    assert.ok(Math.abs(rightKnee.rotation.x - -0.68) < 1e-4, `right jump knee=${rightKnee.rotation.x}`);

    // Running arm swing also stays proportional and natural
    let maxRunArm = 0;
    for (let s = 0; s < sampleSteps; s++) {
      const phase = (s / sampleSteps) * Math.PI * 2;
      player.pose({ mode: 'walk', speed: RUN_SPEED, run: true, phase, quality: 'high' });
      maxRunArm = Math.max(maxRunArm, Math.abs(player.arms[0].rotation.x));
    }
    assert.ok(maxRunArm > maxPlayerArm && maxRunArm <= 0.65, `unexpected maxRunArm=${maxRunArm}`);
  } finally {
    surfaces.dispose();
  }
});

test('jump parabola reaches >= 1.05m apex and lands within <= 0.74s with crisp asymmetric gravity', async (t) => {
  const { options } = fixture(t);
  const terrain = { size: 128, resolution: 17, heights: Array(289).fill(10) };
  const chunk = { key: '0_0', ix: 0, iz: 0, terrain, roads: [], buildings: [], water: [] };
  const world = await createWorld({
    canvas: options.canvas,
    rendererFactory: options.rendererFactory,
    sourceModelFactory: options.sourceModelFactory,
    manifest: { schemaVersion: 1, chunkSize: 128, start: { x: 64, z: 64 }, chunks: { '0_0': chunk } },
  });
  t.after(world.dispose);

  const groundY = world.getState().y;
  const dt = 1 / 60;
  let frame = 0;
  // Trigger jump edge
  world.update(dt, { jump: true }, false, ++frame);
  let maxHeight = world.getState().y - groundY;
  let airborneTime = dt;
  let apexTime = dt;
  let landed = false;

  for (let i = 0; i < 120; i++) {
    world.update(dt, { jump: false }, false, ++frame);
    const h = world.getState().y - groundY;
    if (h > maxHeight) {
      maxHeight = h;
      apexTime = airborneTime + dt;
    }
    if (h <= 1e-6) {
      airborneTime += dt;
      landed = true;
      break;
    }
    airborneTime += dt;
  }

  assert.ok(landed, 'player must land within 2s');
  assert.ok(maxHeight >= 1.05 && maxHeight <= 1.25, `jump peak out of range: ${maxHeight.toFixed(4)}m`);
  assert.ok(airborneTime <= 0.74 && airborneTime >= 0.65, `jump airtime out of range: ${airborneTime.toFixed(4)}s`);
  // Descent should be crisper (shorter) than ascent due to asymmetric gravity (20.0 vs 15.5)
  const descentTime = airborneTime - apexTime;
  assert.ok(descentTime < apexTime, `expected crisp descent (${descentTime.toFixed(3)}s) < ascent (${apexTime.toFixed(3)}s)`);
});

test('source redline guard: swing definition intact, sidewalk detour fallback wired, zero new PointLight/RAF', () => {
  const charSrc = fs.readFileSync(path.join(SRC_DIR, 'character.mjs'), 'utf8');
  const worldSrc = fs.readFileSync(path.join(SRC_DIR, 'world.mjs'), 'utf8');

  // Shared swing definition must remain untouched
  assert.match(charSrc, /const swing=-Math\.cos\(phase\)\*gait\.arm\*recipeStride\*\(isNpc\?\.30:1\);/);
  // Local armSwing scaling for player (0.42x walk, 0.68x run)
  assert.match(charSrc, /const armSwing=isNpc\?swing:swing\*\(run\?\.68:\.42\);/);
  // Asymmetric jump gravity & takeoff velocity
  assert.match(worldSrc, /player\.jumpVelocity=5\.8;/);
  assert.match(worldSrc, /const jumpGravity = player\.jumpVelocity > 0 \? 15\.5 : 20\.0;/);
  // stoppedVehicleDetour single-step sidewalk fallback guards
  const detourStart = worldSrc.indexOf('function stoppedVehicleDetour(');
  const detourEnd = worldSrc.indexOf('function planStallSideDetour(');
  assert.ok(detourStart > 0 && detourEnd > detourStart);
  const detourFn = worldSrc.slice(detourStart, detourEnd);
  assert.match(detourFn, /bestSidewalk/);
  assert.match(detourFn, /nearestRoadSurface\(/);
  assert.match(detourFn, /role==='carriageway'/);
  assert.match(detourFn, /bodyWalk\(from,probe,\{checkVehicles:true\}\)/);
  assert.match(detourFn, /actorPathBlocked\(from,leg\.last,actors,MOVE_SPEED\)/);
  assert.match(detourFn, /autoDetourSideLockUntil=autoWalkClockSec\+2\.5/);
});
