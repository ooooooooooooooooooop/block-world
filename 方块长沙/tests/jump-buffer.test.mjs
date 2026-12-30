import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/world.mjs';
import { fixture } from './helpers/city-route-world.mjs';

async function createFlatWorld(t) {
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
  return world;
}

function measureBaselineAirtimeFrames(world, dt) {
  const groundY = world.getState().y;
  let frame = 0;
  let maxHeight = 0;
  world.update(dt, { jump: true }, false, ++frame);
  maxHeight = Math.max(maxHeight, world.getState().y - groundY);
  let frames = 1;
  for (let i = 0; i < 200; i++) {
    world.update(dt, { jump: false }, false, ++frame);
    const h = world.getState().y - groundY;
    maxHeight = Math.max(maxHeight, h);
    frames++;
    if (h <= 1e-6) return { frames, maxHeight, frame };
  }
  throw new Error('baseline jump never landed');
}

test('jump buffer triggers immediate takeoff when jump is pressed 70-100ms before landing (standing and running)', async (t) => {
  const dt = 1 / 60;
  const baselineWorld = await createFlatWorld(t);
  const { frames: landFrames } = measureBaselineAirtimeFrames(baselineWorld, dt);

  for (const run of [false, true]) {
    const world = await createFlatWorld(t);
    const groundY = world.getState().y;
    let frame = 0;
    const pressOffsetFrames = 5; // ~83ms before touchdown (inside 120ms buffer)
    const pressAt = landFrames - pressOffsetFrames;
    assert.ok(pressAt > 10, `invalid pressAt=${pressAt}`);

    // First jump takeoff
    world.update(dt, { forward: run ? 1 : 0, run, jump: true }, false, ++frame);
    assert.ok(world.getState().y - groundY > 0.05, 'first jump must lift off');

    let secondTakeoffHeight = 0;
    for (let step = 2; step <= landFrames + 1; step++) {
      const pressNow = step === pressAt;
      world.update(dt, { forward: run ? 1 : 0, run, jump: pressNow }, false, ++frame);
      const h = world.getState().y - groundY;
      if (step === landFrames) {
        assert.ok(h <= 1e-6, `expected touchdown at frame ${landFrames}, got h=${h}`);
      }
      if (step === landFrames + 1) {
        secondTakeoffHeight = h;
      }
    }

    assert.ok(
      secondTakeoffHeight > 0.05,
      `expected immediate buffered takeoff on frame after landing (run=${run}), got h=${secondTakeoffHeight}`,
    );
  }
});

test('jump buffer expires when pressed too early (220ms before landing) and does not jump on touchdown', async (t) => {
  const dt = 1 / 60;
  const baselineWorld = await createFlatWorld(t);
  const { frames: landFrames } = measureBaselineAirtimeFrames(baselineWorld, dt);

  const world = await createFlatWorld(t);
  const groundY = world.getState().y;
  let frame = 0;
  const pressAt = landFrames - 13; // ~217ms before touchdown (outside 120ms buffer)

  world.update(dt, { jump: true }, false, ++frame);
  for (let step = 2; step <= landFrames + 10; step++) {
    world.update(dt, { jump: step === pressAt }, false, ++frame);
    const h = world.getState().y - groundY;
    if (step >= landFrames) {
      assert.ok(h <= 1e-6, `expired buffer must not trigger jump at step ${step}, got h=${h}`);
    }
  }
});

test('holding Space continuously never auto-jumps after landing', async (t) => {
  const dt = 1 / 60;
  const baselineWorld = await createFlatWorld(t);
  const { frames: landFrames } = measureBaselineAirtimeFrames(baselineWorld, dt);

  const world = await createFlatWorld(t);
  const groundY = world.getState().y;
  let frame = 0;

  world.update(dt, { jump: true }, false, ++frame);
  for (let step = 2; step <= landFrames + 15; step++) {
    world.update(dt, { jump: true }, false, ++frame);
    const h = world.getState().y - groundY;
    if (step >= landFrames) {
      assert.ok(h <= 1e-6, `holding jump must not auto-hop at step ${step}, got h=${h}`);
    }
  }
});

test('repeated mid-air jump taps never double-jump and preserve exact apex height', async (t) => {
  const dt = 1 / 60;
  const baselineWorld = await createFlatWorld(t);
  const { frames: landFrames, maxHeight: baselineApex } = measureBaselineAirtimeFrames(baselineWorld, dt);

  const world = await createFlatWorld(t);
  const groundY = world.getState().y;
  let frame = 0;
  let maxHeight = 0;

  world.update(dt, { jump: true }, false, ++frame);
  maxHeight = Math.max(maxHeight, world.getState().y - groundY);

  // Tap repeatedly during mid-air (stopping well before the 120ms landing buffer window)
  for (let step = 2; step <= landFrames; step++) {
    const tap = step < landFrames - 15 && step % 4 === 0;
    world.update(dt, { jump: tap }, false, ++frame);
    maxHeight = Math.max(maxHeight, world.getState().y - groundY);
  }

  assert.ok(
    Math.abs(maxHeight - baselineApex) < 1e-5,
    `mid-air taps must not alter apex: got ${maxHeight}, baseline ${baselineApex}`,
  );
  assert.ok(world.getState().y - groundY <= 1e-6, 'must land at baseline frame with no double jump');
});

test('stopMovement clears buffered jump so opening phone/overlay cancels pending jump', async (t) => {
  const dt = 1 / 60;
  const baselineWorld = await createFlatWorld(t);
  const { frames: landFrames } = measureBaselineAirtimeFrames(baselineWorld, dt);

  const world = await createFlatWorld(t);
  const groundY = world.getState().y;
  let frame = 0;
  const pressAt = landFrames - 5; // ~83ms before landing

  world.update(dt, { jump: true }, false, ++frame);
  for (let step = 2; step <= landFrames + 5; step++) {
    world.update(dt, { jump: step === pressAt }, false, ++frame);
    if (step === pressAt) {
      // Simulate opening phone / input blur calling stopMovement()
      world.stopMovement();
    }
    if (step >= landFrames) {
      const h = world.getState().y - groundY;
      assert.ok(h <= 1e-6, `stopMovement must cancel buffered jump, got h=${h} at step ${step}`);
    }
  }
});

test('jump buffer works at low FPS (12-15 FPS) and handles non-finite/negative dt safely', async (t) => {
  for (const fps of [12, 15]) {
    const dt = 1 / fps;
    const baselineWorld = await createFlatWorld(t);
    const { frames: landFrames } = measureBaselineAirtimeFrames(baselineWorld, dt);

    const world = await createFlatWorld(t);
    const groundY = world.getState().y;
    let frame = 0;
    // At 12-15 FPS (dt = 67-83ms), landFrames is the final airborne frame (< 83ms before touchdown).
    const pressAt = landFrames;

    world.update(dt, { jump: true }, false, ++frame);
    for (let step = 2; step <= landFrames; step++) {
      world.update(dt, { jump: step === pressAt }, false, ++frame);
      if (step === pressAt) {
        // Inject bad dt frames while buffer is active; must not NaN or corrupt state
        world.update(NaN, { jump: false }, false, ++frame);
        world.update(-0.05, { jump: false }, false, ++frame);
        world.update(0, { jump: false }, false, ++frame);
      }
    }
    assert.ok(world.getState().y - groundY <= 1e-6, `expected touchdown at frame ${landFrames} (${fps} FPS)`);

    // Next frame after touchdown must immediately jump from the buffered tap
    world.update(dt, { jump: false }, false, ++frame);
    const nextH = world.getState().y - groundY;
    assert.ok(Number.isFinite(nextH) && nextH > 0.1, `expected buffered takeoff at ${fps} FPS, got h=${nextH}`);
  }
});

test('sub-frame quick tap via input.jumpEdges buffers and fires on landing', async (t) => {
  const dt = 1 / 60;
  const baselineWorld = await createFlatWorld(t);
  const { frames: landFrames } = measureBaselineAirtimeFrames(baselineWorld, dt);

  const world = await createFlatWorld(t);
  const groundY = world.getState().y;
  let frame = 0;
  const pressAt = landFrames - 4; // ~67ms before touchdown

  world.update(dt, { jump: true }, false, ++frame);
  for (let step = 2; step <= landFrames + 1; step++) {
    const input = step === pressAt
      ? { jump: false, jumpEdges: [false, true, false] }
      : { jump: false };
    world.update(dt, input, false, ++frame);
    if (step === landFrames + 1) {
      const h = world.getState().y - groundY;
      assert.ok(h > 0.05, `sub-frame jumpEdges tap should trigger buffered jump on landing, got h=${h}`);
    }
  }
});

test('riding and dismount suppressJump isolate jump buffer with zero unintended takeoff', async (t) => {
  const dt = 1 / 60;
  const { options } = fixture(t);
  const terrain = { size: 128, resolution: 17, heights: Array(289).fill(10) };
  const road = { id: 1, kind: 'pedestrian', width: 14, walkable: true, points: [[64, 10, 12], [64, 10, 127]] };
  const chunk = { key: '0_0', ix: 0, iz: 0, terrain, roads: [road], buildings: [], water: [] };
  const world = await createWorld({
    canvas: options.canvas,
    rendererFactory: options.rendererFactory,
    sourceModelFactory: options.sourceModelFactory,
    manifest: { schemaVersion: 1, chunkSize: 128, start: { x: 64, z: 64 }, chunks: { '0_0': chunk } },
  });
  t.after(world.dispose);

  const mounted = world.requestVehicleMount('bike', { fromDock: true });
  assert.equal(mounted.accepted, true, `bike mount must succeed: ${JSON.stringify(mounted)}`);
  assert.equal(world.getState().mobility.mode, 'ride');

  let frame = 0;
  // Press and hold Space while riding (braking, must never jump or arm jump buffer)
  for (let i = 0; i < 5; i++) {
    world.update(dt, { jump: true }, false, ++frame);
    const s = world.getState();
    assert.ok(Math.abs(s.y - s.groundY) < 1e-5, `must not jump while riding at frame ${i}`);
  }

  // Dismount while holding Space -> suppressJump must keep player grounded
  world.requestBikeDismount();
  for (let i = 0; i < 10; i++) {
    world.update(dt, { jump: true }, false, ++frame);
    const s = world.getState();
    assert.ok(Math.abs(s.y - s.groundY) < 1e-5, `dismount with Space held must not jump at frame ${i}`);
  }
  assert.equal(world.getState().mobility.mode, 'walk');

  // Releasing Space after dismount must also not fire any stale buffered jump
  for (let i = 0; i < 5; i++) {
    world.update(dt, { jump: false }, false, ++frame);
    const s = world.getState();
    assert.ok(Math.abs(s.y - s.groundY) < 1e-5, `releasing Space after dismount must not jump at frame ${i}`);
  }

  // Subsequent fresh Space tap after release works normally
  world.update(dt, { jump: true }, false, ++frame);
  const s = world.getState();
  assert.ok(s.y - s.groundY > 0.05, 'fresh jump after dismount release must lift off normally');
});
