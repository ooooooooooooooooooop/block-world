import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { createAdaptiveStartupBudget, driveStartupFrames } from '../src/startup-scheduler.mjs';
import { createFrameBudgetScheduler, DEFAULT_FRAME_BUDGET_MS, DEFAULT_STAGE_QUOTAS_MS } from '../src/frame-budget.mjs';
import { createPlacementIndex } from '../src/placement-index.mjs';
import { compactRenderGeometry } from '../src/exact-index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('adaptive startup budget enforces generation isolation and restores on completion/cancel/error/context-loss', async () => {
  const controller = createAdaptiveStartupBudget({ minBudgetMs: 2, maxBudgetMs: 12, safetyMarginMs: 2.5 });
  assert.equal(controller.active, false);

  const auth1 = controller.authorize('0_0');
  assert.equal(controller.isAuthorized(auth1, '0_0'), true);
  assert.equal(controller.isAuthorized(auth1, '1_0'), false);

  // New generation invalidates previous token
  const auth2 = controller.authorize('0_0');
  assert.equal(controller.isAuthorized(auth1, '0_0'), false);
  assert.equal(controller.isAuthorized(auth2, '0_0'), true);
  assert.equal(controller.release(auth1), false);
  assert.equal(controller.release(auth2), true);
  assert.equal(controller.active, false);

  // Completion restores state and cancels RAF
  const frames = new Map();
  let nextId = 1;
  let cancelled = 0;
  const scheduler = createFrameBudgetScheduler({ now: () => 0 });
  const req = fn => { const id = nextId++; frames.set(id, fn); return id; };
  const cancel = id => { if (frames.delete(id)) cancelled++; };

  await driveStartupFrames(Promise.resolve('ok'), {
    scheduler,
    requestFrame: req,
    cancelFrame: cancel,
    targetKey: '0_0',
    budgetController: controller,
  });
  assert.equal(controller.active, false);
  assert.equal(cancelled > 0, true);

  // Error path restores state
  await assert.rejects(
    driveStartupFrames(Promise.reject(new Error('boom')), {
      scheduler,
      requestFrame: req,
      cancelFrame: cancel,
      targetKey: '0_0',
      budgetController: controller,
    }),
    /boom/,
  );
  assert.equal(controller.active, false);

  // AbortSignal cancellation restores state
  const ac = new AbortController();
  const pending = driveStartupFrames(new Promise(resolve => setTimeout(resolve, 10)), {
    scheduler,
    requestFrame: req,
    cancelFrame: cancel,
    targetKey: '0_0',
    budgetController: controller,
    signal: ac.signal,
  });
  ac.abort();
  await pending;
  assert.equal(controller.active, false);

  // Context loss prevents boost authorization
  await driveStartupFrames(Promise.resolve(), {
    scheduler,
    requestFrame: req,
    cancelFrame: cancel,
    targetKey: '0_0',
    budgetController: controller,
    contextLost: true,
  });
  assert.equal(controller.active, false);

  // Gameplay defaults remain unchanged
  assert.equal(DEFAULT_FRAME_BUDGET_MS, 16.6);
  assert.equal(DEFAULT_STAGE_QUOTAS_MS.chunks, 2);
});

test('adaptive budget reduces available time when recent frame time exceeds target', () => {
  const controller = createAdaptiveStartupBudget({ minBudgetMs: 2, maxBudgetMs: 12, safetyMarginMs: 2.5 });
  const scheduler = createFrameBudgetScheduler({ now: () => 0 });
  const normalBudget = controller.computeBudgetMs(scheduler, { recentFrameMs: 16 });
  const slowBudget = controller.computeBudgetMs(scheduler, { recentFrameMs: 22 });
  assert.ok(normalBudget > slowBudget);
  assert.ok(slowBudget >= 2);
  assert.ok(normalBudget <= 12);
});

test('world.mjs and app.mjs wire WP16-01, WP16-02, and coalesced spawn hydration', () => {
  const worldSrc = fs.readFileSync(path.join(rootDir, 'src/world.mjs'), 'utf8');
  assert.match(worldSrc, /import\s*\{createPlacementIndex\}\s*from\s*'\.\/placement-index\.mjs'/);
  assert.match(worldSrc, /import\s*\{compactRenderGeometry\}\s*from\s*'\.\/exact-index\.mjs'/);
  assert.match(worldSrc, /(?:const\s+)?placementIndex=createPlacementIndex\(/);
  assert.match(worldSrc, /const compacted=compactRenderGeometry\(part\)/);
  assert.match(worldSrc, /placementIndex,/);

  const appSrc = fs.readFileSync(path.join(rootDir, 'src/app.mjs'), 'utf8');
  assert.match(appSrc, /createAdaptiveStartupBudget/);
  assert.match(appSrc, /function hydrateSpawnChunkCoalesced\(/);
  assert.match(appSrc, /startupBudgetController\.computeBudgetMs\(frameScheduler,\s*\{recentFrameMs\}\)/);
});

test('placementIndex and compactRenderGeometry work on real inputs and reduce static batch bytes', () => {
  const index = createPlacementIndex({
    roads: [{ id: 1, sourceKey: 'way/1', points: [{ x: 0, z: 0 }, { x: 10, z: 0 }] }],
    areas: [{ sourceKey: 'area/1', polygon: [[0, 0], [10, 0], [10, 10], [0, 10]] }],
    water: [],
    paths: [],
  });
  assert.equal(index.findRoad('way/1')?.id, 1);
  assert.equal(index.queryRoads(-2, 12, -2, 2).length, 1);

  // Non-indexed quad strip (2 triangles sharing 2 vertices -> 6 non-indexed vs 4 indexed)
  const positions = new Float32Array([
    0, 0, 0,  1, 0, 0,  1, 1, 0,
    0, 0, 0,  1, 1, 0,  0, 1, 0,
  ]);
  const normals = new Float32Array([
    0, 0, 1,  0, 0, 1,  0, 0, 1,
    0, 0, 1,  0, 0, 1,  0, 0, 1,
  ]);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  const origBytes = positions.byteLength + normals.byteLength;

  const compacted = compactRenderGeometry(geom);
  assert.notEqual(compacted, geom);
  assert.equal(compacted.attributes.position.count, 4);
  assert.equal(compacted.index.count, 6);
  const newBytes =
    compacted.attributes.position.array.byteLength +
    compacted.attributes.normal.array.byteLength +
    compacted.index.array.byteLength;
  assert.ok(newBytes < origBytes, `expected ${newBytes} < ${origBytes}`);
  geom.dispose();
  compacted.dispose();
});
