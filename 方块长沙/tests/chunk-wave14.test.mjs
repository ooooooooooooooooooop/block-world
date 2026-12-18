import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createChunkPipeline } from '../src/chunk-pipeline.mjs';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';
import { createResourceRegistry } from '../src/frame-metrics.mjs';
import { snapshotCameraOccluders, snapshotCameraOccludersSteps } from '../src/camera-rig.mjs';

function makeHarness({
  nowStart = 0,
  maxUploadBytesPerFrame = 512 * 1024,
  maxMaterialVariantsPerFrame = 1,
  sliceTargetMs = 2,
  frameBudgetMs = 20,
} = {}) {
  let clock = nowStart;
  const now = () => clock;
  const advance = (ms) => { clock += ms; };
  const resourceRegistry = createResourceRegistry({ now });
  const scheduler = createFrameBudgetScheduler({ now, frameBudgetMs, quotas: { chunks: 12, sim: 1, present: 1, render: 2, ui: 1, headroom: 1 } });
  const published = [];
  const released = [];
  const errors = [];

  const sidecar = new Map();

  const pipeline = createChunkPipeline({
    scheduler,
    resourceRegistry,
    now,
    useWorker: false,
    useSlicedPipeline: true,
    sliceTargetMs,
    maxUploadBytesPerFrame,
    maxMaterialVariantsPerFrame,
    stageSteps: ['stage'],
    onStage(_step, { key, staged, trackResource, queueUpload }) {
      const meta = sidecar.get(key) ?? {};
      staged.descriptors = meta.descriptors ?? [];
      for (const r of meta.resources ?? []) {
        trackResource({
          kind: r.kind ?? 'geometry',
          id: r.id,
          bytes: r.bytes ?? 0,
          release: () => released.push(r.id),
        });
      }
      for (const d of staged.descriptors) {
        queueUpload(d);
      }
      return 'done';
    },
    onPublish(key, staged) {
      published.push(key);
      return { key, count: staged.descriptors.length };
    },
    onError(err, key) {
      errors.push({ err, key });
    },
  });

  function runFrames(count, stepMs = 1) {
    for (let i = 0; i < count; i++) {
      scheduler.beginFrame(now());
      scheduler.drainBudget();
      if (stepMs) advance(stepMs);
    }
  }

  function makePayload(key, extra = {}) {
    sidecar.set(key, extra);
    return {
      key,
      terrain: { resolution: 2, size: 16, heights: [[0, 1], [2, 3]] },
    };
  }

  return { pipeline, scheduler, resourceRegistry, now, advance, published, released, errors, runFrames, makePayload };
}

test('wave14: ordinary neighbor chunk batch-uploads 709 descriptors within budget and publishes once', () => {
  const h = makeHarness({ maxUploadBytesPerFrame: 1024 * 1024, maxMaterialVariantsPerFrame: 64, sliceTargetMs: 10, frameBudgetMs: 20 });
  const total = 709;
  const calls = [];
  const descriptors = Array.from({ length: total }, (_, i) => ({
    bytes: 64,
    materialVariants: 0,
    upload({ offset, bytes, materialOffset, materialVariants }) {
      calls.push({ i, offset, bytes, materialOffset, materialVariants });
      h.advance(0.01);
    },
  }));

  const p = h.pipeline.requestChunk('1_0', h.makePayload('1_0', { descriptors }), { priority: 'near' });
  // At 32 descriptors per round, 709 items need ceil(709/32) = 23 rounds + staging/publish.
  // Before wave14 (urgent-only loop), this took >709 calls across >709 frames.
  h.runFrames(60);
  assert.equal(calls.length, total);
  assert.deepEqual(h.published, ['1_0']);
  assert.equal(h.errors.length, 0);
  return p.then((val) => {
    assert.equal(val.key, '1_0');
    assert.equal(val.count, total);
  });
});

test('wave14: partial upload retains both byte and material offsets and zero budget defers', () => {
  const h = makeHarness({ maxUploadBytesPerFrame: 100, maxMaterialVariantsPerFrame: 1, sliceTargetMs: 10, frameBudgetMs: 20 });
  const seen = [];
  const descriptors = [{
    bytes: 250,
    materialVariants: 3,
    upload({ offset, bytes, materialOffset, materialVariants }) {
      seen.push({ offset, bytes, materialOffset, materialVariants });
    },
  }];

  const p = h.pipeline.requestChunk('0_1', h.makePayload('0_1', { descriptors }), { priority: 'near' });
  h.runFrames(10);
  assert.equal(h.published.length, 1);
  assert.equal(seen[0].offset, 0);
  assert.equal(seen[0].materialOffset, 0);
  // Sum of uploaded bytes and variants must equal total descriptor size.
  const sumBytes = seen.reduce((s, x) => s + x.bytes, 0);
  const sumVariants = seen.reduce((s, x) => s + x.materialVariants, 0);
  assert.equal(sumBytes, 250);
  assert.equal(sumVariants, 3);
  return p;
});

test('wave14: urgent (explicit/underfoot) chunk preempts ordinary neighbor chunk', () => {
  const h = makeHarness({ maxUploadBytesPerFrame: 1024 * 1024, maxMaterialVariantsPerFrame: 64, sliceTargetMs: 10, frameBudgetMs: 20 });
  const order = [];
  const makeDesc = (label, count) => Array.from({ length: count }, () => ({
    bytes: 64,
    materialVariants: 0,
    upload() {
      order.push(label);
      h.advance(0.1);
    },
  }));

  h.pipeline.requestChunk('n_0', h.makePayload('n_0', { descriptors: makeDesc('neighbor', 40) }), { priority: 'near' });
  h.pipeline.requestChunk('u_0', h.makePayload('u_0', { descriptors: makeDesc('urgent', 4) }), { priority: 'explicit' });

  h.runFrames(15);
  assert.equal(order[0], 'urgent');
  assert.equal(h.published[0], 'u_0');
  assert.ok(h.published.includes('n_0'));
});

test('wave14: cancel releases tracked resources exactly once and never publishes', async () => {
  const h = makeHarness({ maxUploadBytesPerFrame: 64, maxMaterialVariantsPerFrame: 1, sliceTargetMs: 10, frameBudgetMs: 20 });
  const descriptors = Array.from({ length: 10 }, () => ({
    bytes: 64,
    materialVariants: 0,
    upload() {},
  }));
  const p = h.pipeline.requestChunk('c_0', h.makePayload('c_0', {
    resources: [{ kind: 'geometry', id: 'g-cancel-1', bytes: 64 }],
    descriptors,
  }), { priority: 'near' });

  h.runFrames(2);
  h.pipeline.cancelChunk('c_0');
  h.pipeline.cancelChunk('c_0');
  await assert.rejects(() => p);
  h.runFrames(5);
  assert.equal(h.published.length, 0);
  assert.deepEqual(h.released, ['g-cancel-1']);
});

test('wave14: snapshotCameraOccludersSteps matches synchronous snapshotCameraOccluders', () => {
  const root = new THREE.Group();
  for (let i = 0; i < 80; i++) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshBasicMaterial());
    mesh.position.set(i * 2, 1, 0);
    mesh.userData = { building: true };
    root.add(mesh);
  }
  root.updateMatrixWorld(true);

  const sync = snapshotCameraOccluders(root);
  const iter = snapshotCameraOccludersSteps(root, 16);
  let step = iter.next();
  let yields = 0;
  while (!step.done) {
    yields++;
    step = iter.next();
  }
  assert.ok(yields >= 1);
  assert.equal(step.value.length, sync.length);
  for (let i = 0; i < sync.length; i++) {
    assert.deepEqual(step.value[i].box?.min.toArray(), sync[i].box?.min.toArray());
    assert.deepEqual(step.value[i].box?.max.toArray(), sync[i].box?.max.toArray());
  }
});

test('wave14: uploadStep performs zero uploads when sliceDeadline is already expired', () => {
  let clock = 10;
  const now = () => clock;
  const tasks = [];
  const scheduler = {
    enqueueTask(task) { tasks.push(task); return task; },
    cancelTask() {},
    promoteTask() {},
  };
  const resourceRegistry = createResourceRegistry({ now });
  let uploadCalls = 0;
  const published = [];
  const pipeline = createChunkPipeline({
    scheduler,
    resourceRegistry,
    now,
    useWorker: false,
    useSlicedPipeline: true,
    sliceTargetMs: 2,
    maxUploadBytesPerFrame: 1024,
    maxMaterialVariantsPerFrame: 16,
    stageSteps: ['stage'],
    onStage(_step, { queueUpload }) {
      queueUpload({ bytes: 64, materialVariants: 0, upload() { uploadCalls++; } });
    },
    onPublish(key) { published.push(key); },
  });

  const payload = { key: 'zero_dl', terrain: { resolution: 2, size: 16, heights: [[0, 1], [2, 3]] } };
  pipeline.requestChunk('zero_dl', payload, { priority: 'near' });
  // Run decode + stage with valid deadline
  const task = tasks[0];
  let kind = 'chunk-fetch';
  const ctxValid = { frameId: 1, now, deadline: 100, setKind(k) { kind = k; } };
  let guard = 0;
  while (kind !== 'chunk-upload' && guard++ < 20) {
    task.step(ctxValid);
  }
  assert.equal(kind, 'chunk-upload');
  // Now invoke uploadStep with an already-expired deadline (ctx.deadline <= ctx.now())
  const ctxExpired = { frameId: 2, now, deadline: 5, setKind(k) { kind = k; } };
  const status = task.step(ctxExpired);
  assert.equal(status, 'continue');
  assert.equal(uploadCalls, 0);
  assert.equal(published.length, 0);
  // Confirm normal deadline DOES upload and publish
  const ctxOk = { frameId: 3, now, deadline: 100, setKind(k) { kind = k; } };
  task.step(ctxOk); // upload
  task.step(ctxOk); // publish
  assert.equal(uploadCalls, 1);
  assert.deepEqual(published, ['zero_dl']);
});
